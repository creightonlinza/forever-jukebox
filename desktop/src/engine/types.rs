//! Data model for Forever Jukebox analysis, ported from
//! `packages/shared/src/engine/types.ts`.
//!
//! The TypeScript model links quanta by object reference (`beat.prev`,
//! `beat.parent`, `edge.src`). Rust uses indices into `TrackAnalysis::beats`
//! and `JukeboxGraphState::all_edges` instead, so everything here is a plain
//! value type that can be cloned and tested without reference cycles.

use serde::{Deserialize, Serialize};

/// Track metadata that the API returns alongside an analysis.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct TrackMeta {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artist: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tempo: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub time_signature: Option<f64>,
}

impl TrackMeta {
    /// `"Title — Artist"`, or whichever half exists.
    pub fn display(&self) -> String {
        match (self.title.as_deref(), self.artist.as_deref()) {
            (Some(title), Some(artist)) if !artist.is_empty() => format!("{title} — {artist}"),
            (Some(title), _) => title.to_string(),
            (None, Some(artist)) => artist.to_string(),
            (None, None) => "Untitled".to_string(),
        }
    }
}

/// A segment of the audio with timbre/pitch features.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Segment {
    pub start: f64,
    pub duration: f64,
    pub confidence: f64,
    pub loudness_start: f64,
    pub loudness_max: f64,
    pub loudness_max_time: f64,
    pub pitches: Vec<f64>,
    pub timbre: Vec<f64>,
    pub which: usize,
}

/// One quantum (section, bar, beat or tatum).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Beat {
    pub start: f64,
    pub duration: f64,
    pub confidence: f64,
    /// Index of this quantum inside its own list.
    pub which: usize,
    /// Index into the parent list (`bars` for a beat, `sections` for a bar).
    pub parent: Option<usize>,
    /// Indices into the child list (`beats` for a bar).
    pub children: Vec<usize>,
    pub index_in_parent: Option<usize>,
    /// Indices into `TrackAnalysis::segments`.
    pub overlapping_segments: Vec<usize>,
    /// First overlapping segment, as the API's `oseg`.
    pub oseg: Option<usize>,
    /// Edge ids into `JukeboxGraphState::all_edges`, in the order the graph
    /// builder added them.
    pub neighbors: Vec<usize>,
    pub all_neighbors: Vec<usize>,
    /// Longest forward reach in beats, computed by the graph builder.
    pub reach: Option<usize>,
}

/// A branch between two beats.
#[derive(Clone, Debug, PartialEq)]
pub struct Edge {
    pub id: usize,
    pub src: usize,
    pub dest: usize,
    pub distance: f64,
    pub deleted: bool,
}

/// The full analysis document for a track.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TrackAnalysis {
    pub sections: Vec<Beat>,
    pub bars: Vec<Beat>,
    pub beats: Vec<Beat>,
    pub tatums: Vec<Beat>,
    pub segments: Vec<Segment>,
    pub track: Option<TrackMeta>,
}

impl TrackAnalysis {
    pub fn beat_count(&self) -> usize {
        self.beats.len()
    }

    /// Beat start/duration in seconds, clamped to the analysis.
    pub fn beat_span(&self, index: usize) -> Option<(f64, f64)> {
        self.beats.get(index).map(|b| (b.start, b.duration))
    }

    /// Index of the beat whose `[start, start+duration)` window contains `time`.
    pub fn beat_at_time(&self, time: f64) -> Option<usize> {
        if self.beats.is_empty() {
            return None;
        }
        let idx = self
            .beats
            .partition_point(|beat| beat.start <= time)
            .saturating_sub(1);
        Some(idx.min(self.beats.len() - 1))
    }
}

/// Tunables exposed in the Tuning panel. Defaults match
/// `DEFAULT_JUKEBOX_CONFIG` in `JukeboxEngine.ts`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct JukeboxConfig {
    pub max_branches: usize,
    pub max_branch_threshold: f64,
    pub current_threshold: f64,
    pub just_backwards: bool,
    pub just_long_branches: bool,
    pub remove_sequential_branches: bool,
    pub min_random_branch_chance: f64,
    pub max_random_branch_chance: f64,
    pub random_branch_chance_delta: f64,
    pub min_long_branch: usize,
    pub min_long_branch_percent: Option<f64>,
}

impl Default for JukeboxConfig {
    fn default() -> Self {
        Self {
            max_branches: 4,
            max_branch_threshold: 80.0,
            current_threshold: 0.0,
            just_backwards: false,
            just_long_branches: false,
            remove_sequential_branches: false,
            min_random_branch_chance: 0.18,
            max_random_branch_chance: 0.5,
            random_branch_chance_delta: 0.02,
            min_long_branch: 0,
            min_long_branch_percent: Some(crate::engine::graph::DEFAULT_MIN_LONG_BRANCH_PERCENT),
        }
    }
}

/// Graph produced for a track at the current threshold.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct JukeboxGraphState {
    pub computed_threshold: f64,
    pub current_threshold: f64,
    /// Beat index of the last branch, or -1 when the track has none.
    pub last_branch_point: i64,
    pub total_beats: usize,
    pub longest_reach: f64,
    pub all_edges: Vec<Edge>,
}

/// Observable playback state, mirrored from `JukeboxState`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct JukeboxState {
    pub current_beat_index: usize,
    pub beats_played: usize,
    pub current_time: f64,
    pub last_jumped: bool,
    pub last_jump_time: Option<f64>,
    pub last_jump_from_index: Option<usize>,
    pub last_jump_to_index: Option<usize>,
    pub current_threshold: f64,
    pub last_branch_point: i64,
    pub cur_random_branch_chance: f64,
}
