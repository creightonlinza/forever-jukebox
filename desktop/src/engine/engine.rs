//! Playback state machine. Port of `engine/JukeboxEngine.ts` (anchor-free
//! subset: advance, branch, schedule jumps, report state).

use crate::engine::graph::{build_jump_graph, calculate_min_long_branch};
use crate::engine::random::{create_rng, RandomMode};
use crate::engine::selection::{select_next_beat_index, BranchState};
use crate::engine::types::{JukeboxConfig, JukeboxGraphState, JukeboxState, TrackAnalysis};

/// How often the web app ticks the engine.
pub const TICK_INTERVAL_MS: u64 = 50;
/// A jump must be scheduled at least this long before the beat ends.
pub const MIN_JUMP_SCHEDULE_LEAD_SECONDS: f64 = 0.08;

/// The audio side the engine drives. Mirrors `JukeboxPlayer` in the web app.
pub trait Player {
    fn play(&mut self);
    fn pause(&mut self);
    fn seek(&mut self, seconds: f64);
    /// Schedule a jump that must happen when playback reaches
    /// `source_start_seconds`; returns false when it cannot be scheduled.
    fn schedule_jump(&mut self, target_seconds: f64, source_start_seconds: f64) -> bool;
    fn cancel_scheduled_jump(&mut self);
    fn current_time(&self) -> f64;
    fn is_playing(&self) -> bool;
}

pub struct JukeboxEngine {
    pub player: Box<dyn Player>,
    pub config: JukeboxConfig,
    pub analysis: Option<TrackAnalysis>,
    pub graph: Option<JukeboxGraphState>,
    pub state: JukeboxState,
    branch: BranchState,
    rng: Box<dyn FnMut() -> f64>,
    /// Beat index a jump was already scheduled for, so it is not rescheduled.
    pending_jump_from: Option<usize>,
}

impl JukeboxEngine {
    pub fn new(player: Box<dyn Player>, config: JukeboxConfig) -> Self {
        Self {
            player,
            config,
            analysis: None,
            graph: None,
            state: JukeboxState::default(),
            branch: BranchState::default(),
            rng: create_rng(RandomMode::Random, 0),
            pending_jump_from: None,
        }
    }

    /// Swap in a seeded generator so a run can be reproduced.
    pub fn set_random(&mut self, mode: RandomMode, seed: u64) {
        self.rng = create_rng(mode, seed);
    }

    pub fn set_analysis(&mut self, analysis: TrackAnalysis) {
        if self.config.min_long_branch == 0 {
            self.config.min_long_branch = calculate_min_long_branch(
                analysis.beats.len(),
                self.config.min_long_branch_percent,
            );
        }
        self.analysis = Some(analysis);
        self.state = JukeboxState::default();
        self.pending_jump_from = None;
        self.rebuild();
    }

    /// Rebuild the jump graph at the current config and reset playback state.
    pub fn rebuild(&mut self) {
        let Some(analysis) = self.analysis.as_mut() else {
            return;
        };
        let graph = build_jump_graph(analysis, &self.config);
        self.state.current_threshold = graph.current_threshold;
        self.state.last_branch_point = graph.last_branch_point;
        self.branch.reset(&self.config);
        self.state.cur_random_branch_chance = self.branch.cur_random_branch_chance;
        self.pending_jump_from = None;
        self.player.cancel_scheduled_jump();
        self.graph = Some(graph);
    }

    pub fn start(&mut self) {
        self.branch.reset(&self.config);
        self.state.cur_random_branch_chance = self.branch.cur_random_branch_chance;
        self.state.current_beat_index = 0;
        self.pending_jump_from = None;
        self.player.cancel_scheduled_jump();
        self.player.seek(0.0);
        self.player.play();
    }

    pub fn stop(&mut self) {
        self.pending_jump_from = None;
        self.player.cancel_scheduled_jump();
        self.player.pause();
    }

    pub fn toggle_play(&mut self) {
        if self.player.is_playing() {
            self.player.pause();
        } else {
            self.player.play();
        }
    }

    pub fn seek(&mut self, beat_index: usize) {
        let Some(analysis) = self.analysis.as_ref() else {
            return;
        };
        let Some(beat) = analysis.beats.get(beat_index) else {
            return;
        };
        self.state.current_beat_index = beat_index;
        self.pending_jump_from = None;
        self.player.cancel_scheduled_jump();
        self.player.seek(beat.start);
    }

    /// Advance the state machine; call once per UI frame.
    pub fn tick(&mut self) {
        let Some(analysis) = self.analysis.as_ref() else {
            return;
        };
        if analysis.beats.is_empty() {
            return;
        }

        let time = self.player.current_time();
        self.state.current_time = time;
        let index = beat_index_at(analysis, time);
        if index != self.state.current_beat_index {
            self.state.current_beat_index = index;
            self.state.beats_played = self.state.beats_played.saturating_add(1);
            if self.pending_jump_from != Some(index) {
                self.pending_jump_from = None;
            }
        }

        if !self.player.is_playing() {
            return;
        }
        let Some(graph) = self.graph.as_ref() else {
            return;
        };

        let beat = &analysis.beats[index];
        let beat_end = beat.start + beat.duration;
        let lead = MIN_JUMP_SCHEDULE_LEAD_SECONDS;
        if time + lead < beat_end || self.pending_jump_from == Some(index) {
            return;
        }

        // Only one decision per beat: mark it before touching the player.
        self.pending_jump_from = Some(index);
        let (next, jumped) = select_next_beat_index(
            analysis,
            graph,
            index,
            &mut self.branch,
            &self.config,
            &mut self.rng,
        );
        self.state.cur_random_branch_chance = self.branch.cur_random_branch_chance;

        if !jumped {
            self.state.last_jumped = false;
            return;
        }
        let Some(target) = analysis.beats.get(next) else {
            return;
        };
        if self.player.schedule_jump(target.start, beat_end) {
            self.state.last_jumped = true;
            self.state.last_jump_time = Some(time);
            self.state.last_jump_from_index = Some(index);
            self.state.last_jump_to_index = Some(next);
        }
    }
}

/// Binary search for the beat whose window contains `time`.
pub fn beat_index_at(analysis: &TrackAnalysis, time: f64) -> usize {
    let beats = &analysis.beats;
    if beats.is_empty() {
        return 0;
    }
    let mut low = 0usize;
    let mut high = beats.len();
    while low + 1 < high {
        let middle = (low + high) / 2;
        if beats[middle].start <= time {
            low = middle;
        } else {
            high = middle;
        }
    }
    low
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::types::Beat;

    #[derive(Default)]
    struct FakePlayer {
        time: f64,
        playing: bool,
        jumps: Vec<(f64, f64)>,
    }

    impl Player for FakePlayer {
        fn play(&mut self) {
            self.playing = true;
        }
        fn pause(&mut self) {
            self.playing = false;
        }
        fn seek(&mut self, seconds: f64) {
            self.time = seconds;
        }
        fn schedule_jump(&mut self, target: f64, source: f64) -> bool {
            self.jumps.push((target, source));
            true
        }
        fn cancel_scheduled_jump(&mut self) {}
        fn current_time(&self) -> f64 {
            self.time
        }
        fn is_playing(&self) -> bool {
            self.playing
        }
    }

    fn analysis(count: usize) -> TrackAnalysis {
        TrackAnalysis {
            beats: (0..count)
                .map(|index| Beat {
                    start: index as f64 * 0.5,
                    duration: 0.5,
                    which: index,
                    index_in_parent: Some(index % 4),
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        }
    }

    #[test]
    fn beat_index_at_finds_the_containing_beat() {
        let analysis = analysis(8);
        assert_eq!(beat_index_at(&analysis, 0.0), 0);
        assert_eq!(beat_index_at(&analysis, 0.49), 0);
        assert_eq!(beat_index_at(&analysis, 0.5), 1);
        assert_eq!(beat_index_at(&analysis, 99.0), 7);
    }

    #[test]
    fn set_analysis_builds_a_graph_and_resolves_min_long_branch() {
        let mut engine = JukeboxEngine::new(Box::new(FakePlayer::default()), JukeboxConfig::default());
        engine.set_analysis(analysis(100));
        assert_eq!(engine.config.min_long_branch, 20);
        assert!(engine.graph.is_some());
        assert_eq!(engine.state.last_branch_point, -1);
    }

    #[test]
    fn tick_tracks_the_current_beat() {
        let mut player = FakePlayer {
            playing: true,
            ..Default::default()
        };
        player.time = 1.6;
        let mut engine = JukeboxEngine::new(Box::new(player), JukeboxConfig::default());
        engine.set_analysis(analysis(16));
        engine.tick();
        assert_eq!(engine.state.current_beat_index, 3);
        assert!((engine.state.current_time - 1.6).abs() < 1e-9);
    }
}
