//! Audio: decode a track to memory and play it with sample-accurate beat
//! splicing, so a jukebox branch is a jump in the sample buffer rather than a
//! seek in a stream.

use std::io::{Read, Seek, SeekFrom};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::Arc;

use anyhow::{anyhow, Context, Result};
use rodio::{OutputStream, Sink, Source};
use symphonia::core::codecs::audio::AudioDecoderOptions;
use symphonia::core::codecs::registry::CodecRegistry;
use symphonia::core::common::Tier;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, TrackType};
use symphonia::core::io::{MediaSource, MediaSourceStream};
use symphonia::core::meta::MetadataOptions;
use symphonia_opus::OpusDecoder;

use crate::engine::Player;

/// A fully decoded track, interleaved `f32` samples.
pub struct DecodedTrack {
    pub samples: Arc<Vec<f32>>,
    pub sample_rate: u32,
    pub channels: u16,
}

impl DecodedTrack {
    pub fn duration_seconds(&self) -> f64 {
        let frames = self.samples.len() as f64 / self.channels.max(1) as f64;
        frames / self.sample_rate.max(1) as f64
    }

    pub fn frames(&self) -> u64 {
        self.samples.len() as u64 / self.channels.max(1) as u64
    }
}

/// Decode an encoded audio file (webm/opus, mp3, m4a, flac, wav, ogg).
pub fn decode_bytes(bytes: &[u8]) -> Result<DecodedTrack> {
    let mut codecs = CodecRegistry::new();
    symphonia::default::register_enabled_codecs(&mut codecs);
    // The server serves YouTube audio as WebM/Opus and symphonia has no
    // built-in Opus decoder, so register the pure-Rust one at the fallback tier.
    codecs.register_audio_decoder_at_tier::<OpusDecoder>(Tier::Fallback);

    let mss = MediaSourceStream::new(
        Box::new(BytesSource::new(bytes.to_vec())),
        Default::default(),
    );
    let mut hint = Hint::new();
    hint.with_extension("webm");
    let mut format = symphonia::default::get_probe()
        .probe(
            &hint,
            mss,
            FormatOptions::default(),
            MetadataOptions::default(),
        )
        .context("unsupported or corrupt audio stream")?;

    let track = format
        .default_track(TrackType::Audio)
        .ok_or_else(|| anyhow!("no audio track in stream"))?;
    let track_id = track.id;
    let params = track
        .codec_params
        .as_ref()
        .and_then(|params| params.audio())
        .cloned()
        .ok_or_else(|| anyhow!("audio track has no codec parameters"))?;
    let mut decoder = codecs
        .make_audio_decoder(&params, &AudioDecoderOptions::default())
        .context("no decoder for this audio codec")?;

    let mut samples: Vec<f32> = Vec::new();
    let mut chunk: Vec<f32> = Vec::new();
    let mut sample_rate = params.sample_rate.unwrap_or(44_100);
    let mut channels = params
        .channels
        .as_ref()
        .map(|channels| channels.count() as u16)
        .unwrap_or(2);

    while let Some(packet) = format.next_packet()? {
        if packet.track_id != track_id {
            continue;
        }
        match decoder.decode(&packet) {
            Ok(buffer) => {
                let spec = buffer.spec();
                sample_rate = spec.rate();
                channels = spec.channels().count() as u16;
                // `copy_to_vec_interleaved` fills the destination buffer, so
                // copy each packet into a scratch buffer and append it.
                chunk.clear();
                buffer.copy_to_vec_interleaved(&mut chunk);
                samples.extend_from_slice(&chunk);
            }
            // A damaged packet should not kill the whole track.
            Err(symphonia::core::errors::Error::DecodeError(_)) => continue,
            Err(err) => return Err(err).context("decode failed"),
        }
    }

    if samples.is_empty() {
        return Err(anyhow!("decoded no audio samples"));
    }
    // Drop any trailing partial frame so the buffer stays frame-aligned.
    let frame = channels.max(1) as usize;
    let usable = samples.len() - samples.len() % frame;
    samples.truncate(usable);

    Ok(DecodedTrack {
        samples: Arc::new(samples),
        sample_rate,
        channels: channels.max(1),
    })
}

/// Decode a file from disk.
pub fn decode_file(path: impl AsRef<std::path::Path>) -> Result<DecodedTrack> {
    let bytes = std::fs::read(path.as_ref())?;
    decode_bytes(&bytes)
}

/// A `MediaSource` over an in-memory buffer.
struct BytesSource {
    cursor: std::io::Cursor<Vec<u8>>,
    len: u64,
}

impl BytesSource {
    fn new(data: Vec<u8>) -> Self {
        let len = data.len() as u64;
        Self {
            cursor: std::io::Cursor::new(data),
            len,
        }
    }
}

impl Read for BytesSource {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        self.cursor.read(buf)
    }
}

impl Seek for BytesSource {
    fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> {
        self.cursor.seek(pos)
    }
}

impl MediaSource for BytesSource {
    fn is_seekable(&self) -> bool {
        true
    }

    fn byte_len(&self) -> Option<u64> {
        Some(self.len)
    }
}

const NO_JUMP: u64 = u64::MAX;

/// Playback position and splice requests, shared with the audio thread.
struct SharedPlayback {
    sample_rate: AtomicU32,
    frames: AtomicU64,
    /// Current frame index (one sample per channel).
    position: AtomicU64,
    /// Frame at which the pending jump fires, or `NO_JUMP`.
    jump_at: AtomicU64,
    /// Frame the pending jump lands on.
    jump_to: AtomicU64,
    /// Bumped on every seek/jump so the source can fade in without a click.
    generation: AtomicU64,
    finished: AtomicBool,
    volume_bits: AtomicU32,
}

impl SharedPlayback {
    fn new() -> Self {
        Self {
            sample_rate: AtomicU32::new(44_100),
            frames: AtomicU64::new(0),
            position: AtomicU64::new(0),
            jump_at: AtomicU64::new(NO_JUMP),
            jump_to: AtomicU64::new(NO_JUMP),
            generation: AtomicU64::new(0),
            finished: AtomicBool::new(true),
            volume_bits: AtomicU32::new(0.8f32.to_bits()),
        }
    }

    fn install(&self, track: &DecodedTrack) {
        self.frames.store(track.frames(), Ordering::Release);
        self.sample_rate
            .store(track.sample_rate, Ordering::Release);
        self.position.store(0, Ordering::Release);
        self.jump_at.store(NO_JUMP, Ordering::Release);
        self.jump_to.store(NO_JUMP, Ordering::Release);
        self.generation.fetch_add(1, Ordering::Release);
        self.finished.store(false, Ordering::Release);
    }

    fn duration_seconds(&self) -> f64 {
        self.frames.load(Ordering::Acquire) as f64 / self.rate() as f64
    }

    fn position_seconds(&self) -> f64 {
        self.position.load(Ordering::Acquire) as f64 / self.rate() as f64
    }

    fn rate(&self) -> u32 {
        self.sample_rate.load(Ordering::Acquire).max(1)
    }

    fn seek_frames(&self, frame: u64) {
        let frame = frame.min(self.frames.load(Ordering::Acquire));
        self.position.store(frame, Ordering::Release);
        self.generation.fetch_add(1, Ordering::Release);
        self.finished.store(false, Ordering::Release);
    }

    /// Called by the audio thread after a frame is consumed: fires a pending
    /// jump, which is what makes branching sample-accurate.
    fn advance(&self) {
        let next = self.position.fetch_add(1, Ordering::AcqRel) + 1;
        let at = self.jump_at.load(Ordering::Acquire);
        if at != NO_JUMP && next >= at {
            let to = self.jump_to.load(Ordering::Acquire);
            self.jump_at.store(NO_JUMP, Ordering::Release);
            self.jump_to.store(NO_JUMP, Ordering::Release);
            if to != NO_JUMP {
                self.position
                    .store(to.min(self.frames.load(Ordering::Acquire)), Ordering::Release);
                self.generation.fetch_add(1, Ordering::Release);
            }
        }
        if next >= self.frames.load(Ordering::Acquire) {
            self.finished.store(true, Ordering::Release);
        }
    }
}

/// The rodio source: reads interleaved samples from a decoded buffer, so a
/// branch is a buffer jump instead of a network seek.
struct PlaybackSource {
    samples: Arc<Vec<f32>>,
    channels: usize,
    sample_rate: u32,
    shared: Arc<SharedPlayback>,
    channel: usize,
    seen_generation: u64,
    fade_left: u32,
    fade_frames: u32,
}

impl PlaybackSource {
    fn new(track: &DecodedTrack, shared: Arc<SharedPlayback>) -> Self {
        let fade_frames = (track.sample_rate as f32 * 0.008).max(16.0) as u32;
        Self {
            samples: track.samples.clone(),
            channels: track.channels.max(1) as usize,
            sample_rate: track.sample_rate,
            seen_generation: shared.generation.load(Ordering::Acquire),
            shared,
            channel: 0,
            fade_left: 0,
            fade_frames,
        }
    }
}

impl Iterator for PlaybackSource {
    type Item = f32;

    fn next(&mut self) -> Option<f32> {
        let generation = self.shared.generation.load(Ordering::Acquire);
        if generation != self.seen_generation {
            self.seen_generation = generation;
            self.fade_left = self.fade_frames;
        }

        let frame = self.shared.position.load(Ordering::Acquire);
        let index = frame as usize * self.channels + self.channel;
        let sample = *self.samples.get(index)?;

        self.channel += 1;
        if self.channel >= self.channels {
            self.channel = 0;
            self.shared.advance();
        }

        let gain = if self.fade_left > 0 {
            self.fade_left -= 1;
            1.0 - (self.fade_left as f32 / self.fade_frames as f32)
        } else {
            1.0
        };
        Some(sample * gain)
    }
}

impl Source for PlaybackSource {
    fn current_span_len(&self) -> Option<usize> {
        None
    }

    fn channels(&self) -> rodio::ChannelCount {
        self.channels as rodio::ChannelCount
    }

    fn sample_rate(&self) -> rodio::SampleRate {
        self.sample_rate
    }

    fn total_duration(&self) -> Option<std::time::Duration> {
        Some(std::time::Duration::from_secs_f64(
            self.samples.len() as f64 / self.channels as f64 / self.sample_rate as f64,
        ))
    }
}

/// Volume knob shared with the UI, so the slider works mid-playback.
#[derive(Clone)]
pub struct VolumeHandle {
    shared: Arc<SharedPlayback>,
}

impl VolumeHandle {
    pub fn set(&self, volume: f32) {
        self.shared
            .volume_bits
            .store(volume.clamp(0.0, 1.5).to_bits(), Ordering::Release);
    }

    pub fn get(&self) -> f32 {
        f32::from_bits(self.shared.volume_bits.load(Ordering::Acquire))
    }
}

/// Owns the output device and the playing source.
pub struct PlayerHandle {
    _stream: OutputStream,
    sink: Sink,
    shared: Arc<SharedPlayback>,
    duration: f64,
}

impl PlayerHandle {
    pub fn new() -> Result<Self> {
        let stream = rodio::OutputStreamBuilder::open_default_stream()
            .map_err(|err| anyhow!("no audio output: {err}"))?;
        let sink = Sink::connect_new(stream.mixer());
        Ok(Self {
            _stream: stream,
            sink,
            shared: Arc::new(SharedPlayback::new()),
            duration: 0.0,
        })
    }

    pub fn volume_handle(&self) -> VolumeHandle {
        VolumeHandle {
            shared: self.shared.clone(),
        }
    }

    /// Replace the decoded track and start it from the beginning.
    pub fn load(&mut self, track: DecodedTrack) {
        self.sink.stop();
        self.shared.install(&track);
        self.duration = track.duration_seconds();
        let source = PlaybackSource::new(&track, self.shared.clone());
        self.sink.set_volume(self.volume_handle().get());
        self.sink.append(source);
        self.sink.play();
    }

    pub fn set_volume(&mut self, volume: f32) {
        self.volume_handle().set(volume);
        self.sink.set_volume(volume.clamp(0.0, 1.5));
    }

    pub fn position_seconds(&self) -> f64 {
        self.shared.position_seconds()
    }

    pub fn duration_seconds(&self) -> f64 {
        if self.duration > 0.0 {
            self.duration
        } else {
            self.shared.duration_seconds()
        }
    }

    pub fn is_playing(&self) -> bool {
        !self.sink.is_paused() && !self.sink.empty()
    }

    pub fn has_finished(&self) -> bool {
        self.shared.finished.load(Ordering::Acquire)
    }
}

impl Player for PlayerHandle {
    fn play(&mut self) {
        self.sink.play();
    }

    fn pause(&mut self) {
        self.sink.pause();
    }

    fn seek(&mut self, seconds: f64) {
        let frame = (seconds.max(0.0) * self.shared.rate() as f64) as u64;
        self.shared.seek_frames(frame);
    }

    fn schedule_jump(&mut self, target_seconds: f64, source_start_seconds: f64) -> bool {
        let frames = self.shared.frames.load(Ordering::Acquire);
        let rate = self.shared.rate() as f64;
        let target = (target_seconds.max(0.0) * rate) as u64;
        let at = (source_start_seconds.max(0.0) * rate) as u64;
        if target >= frames || at >= frames {
            return false;
        }
        if at <= self.shared.position.load(Ordering::Acquire) {
            return false;
        }
        self.shared.jump_to.store(target, Ordering::Release);
        self.shared.jump_at.store(at, Ordering::Release);
        true
    }

    fn cancel_scheduled_jump(&mut self) {
        self.shared.jump_at.store(NO_JUMP, Ordering::Release);
    }

    fn current_time(&self) -> f64 {
        self.shared.position_seconds()
    }

    fn is_playing(&self) -> bool {
        PlayerHandle::is_playing(self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn playback_advances_the_position() {
        let Some(path) = std::env::var_os("FJ_SAMPLE_AUDIO") else {
            return;
        };
        let bytes = std::fs::read(path).expect("read sample");
        let track = decode_bytes(&bytes).expect("decode");
        let mut handle = PlayerHandle::new().expect("audio output");
        handle.load(track);
        assert!(handle.is_playing(), "sink should be playing after load");
        std::thread::sleep(std::time::Duration::from_millis(400));
        let position = handle.position_seconds();
        assert!(
            position > 0.05,
            "playback position did not advance: {position}"
        );
    }

    #[test]
    fn decodes_the_sample_webm_when_available() {
        let Some(path) = std::env::var_os("FJ_SAMPLE_AUDIO") else {
            return;
        };
        let track = decode_file(path).expect("decode");
        println!(
            "decoded: samples={} channels={} rate={} frames={} duration={:.2}s",
            track.samples.len(),
            track.channels,
            track.sample_rate,
            track.frames(),
            track.duration_seconds()
        );
        assert_eq!(track.channels, 2);
        assert!(track.sample_rate >= 8_000);
        assert!(track.duration_seconds() > 5.0);
    }
}
