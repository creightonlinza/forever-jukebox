//! Beat colours from timbre. Port of `engine/beatColors.ts`.

use crate::engine::types::TrackAnalysis;

/// `#RRGGBB`, as `Rgb(r, g, b)`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rgb(pub u8, pub u8, pub u8);

impl Rgb {
    pub const NO_SEGMENT: Rgb = Rgb(0x33, 0x33, 0x33);

    pub fn to_hex(self) -> String {
        format!("#{:02x}{:02x}{:02x}", self.0, self.1, self.2)
    }
}

/// One colour per beat, from timbre coefficients 1-3 normalized across the track.
pub fn compute_beat_colors(analysis: &TrackAnalysis) -> Vec<Rgb> {
    let mut min = [100.0f64; 3];
    let mut max = [-100.0f64; 3];
    for segment in &analysis.segments {
        for channel in 0..3 {
            let value = segment.timbre.get(channel + 1).copied().unwrap_or(0.0);
            if value < min[channel] {
                min[channel] = value;
            }
            if value > max[channel] {
                max[channel] = value;
            }
        }
    }

    analysis
        .beats
        .iter()
        .map(|beat| {
            let Some(segment_index) = beat.overlapping_segments.first() else {
                return Rgb::NO_SEGMENT;
            };
            let Some(segment) = analysis.segments.get(*segment_index) else {
                return Rgb::NO_SEGMENT;
            };
            let mut color = [0u8; 3];
            for channel in 0..3 {
                let value = segment.timbre.get(channel + 1).copied().unwrap_or(0.0);
                let range = max[channel] - min[channel];
                let norm = if range == 0.0 {
                    0.5
                } else {
                    (value - min[channel]) / range
                };
                color[channel] = (norm * 255.0).round().clamp(0.0, 255.0) as u8;
            }
            // The web app swaps channels here: `toHex(color[1], color[2], color[0])`.
            Rgb(color[1], color[2], color[0])
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::types::{Beat, Segment};

    fn segment(timbre: [f64; 12]) -> Segment {
        Segment {
            timbre: timbre.to_vec(),
            ..Default::default()
        }
    }

    #[test]
    fn maps_beats_to_timbre_colours() {
        let analysis = TrackAnalysis {
            beats: vec![
                Beat {
                    overlapping_segments: vec![0],
                    ..Default::default()
                },
                Beat {
                    overlapping_segments: vec![1],
                    ..Default::default()
                },
            ],
            segments: vec![
                segment([0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]),
                segment([0.0, 10.0, 10.0, 10.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]),
            ],
            ..Default::default()
        };
        let colors = compute_beat_colors(&analysis);
        assert_eq!(colors.len(), 2);
        assert_eq!(colors[0], Rgb(0, 0, 0));
        assert_eq!(colors[1], Rgb(255, 255, 255));
    }

    #[test]
    fn beats_without_a_segment_get_the_neutral_colour() {
        let analysis = TrackAnalysis {
            beats: vec![Beat::default()],
            ..Default::default()
        };
        assert_eq!(compute_beat_colors(&analysis), vec![Rgb::NO_SEGMENT]);
    }
}
