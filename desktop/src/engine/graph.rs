//! Jump graph construction. Port of `engine/graph.ts`.
//!
//! The TypeScript version links beats and edges by object reference; this port
//! keeps everything as indices: `Beat::all_neighbors` and `Beat::neighbors`
//! hold edge ids into `JukeboxGraphState::all_edges`, and every edge holds the
//! source/destination beat indices.

use crate::engine::types::{Beat, Edge, JukeboxConfig, JukeboxGraphState, Segment, TrackAnalysis};

const TIMBRE_WEIGHT: f64 = 1.0;
const PITCH_WEIGHT: f64 = 10.0;
const LOUD_START_WEIGHT: f64 = 1.0;
const LOUD_MAX_WEIGHT: f64 = 1.0;
const DURATION_WEIGHT: f64 = 100.0;
const CONFIDENCE_WEIGHT: f64 = 1.0;

pub const DEFAULT_MIN_LONG_BRANCH_PERCENT: f64 = 20.0;
pub const MIN_THRESHOLD: f64 = 2.0;
pub const MAX_THRESHOLD: f64 = 80.0;

const GOOD_MATCH_PERCENT: f64 = 50.0;
const FAIR_MATCH_PERCENT: f64 = 25.0;

const LATE_ANCHOR_BRANCH_TOLERANCE: f64 = 1.0;
const LATE_ANCHOR_IMMEDIATE_RATIO: f64 = 0.6;
const LATE_ANCHOR_EARLIEST_SLACK_PCT: f64 = 0.02;
const LATE_ANCHOR_EARLIEST_SLACK_MIN: usize = 4;
const LATE_ANCHOR_EXTRA_HOP_MAX_LANDING_PCT: f64 = 0.5;
const LATE_ANCHOR_NEARBY_SOURCE_WINDOW: usize = 4;
const LATE_ANCHOR_NEARBY_IMMEDIATE_RATIO: f64 = 0.8;

/// How good a branch between two beats is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MatchQuality {
    Good,
    Fair,
    Poor,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct BeatPairMatch {
    pub distance: f64,
    /// Branch-stats scale: 100 at distance 0, 0 at `MAX_THRESHOLD` or beyond.
    pub percent: f64,
    pub same_bar_position: bool,
    pub quality: MatchQuality,
}

impl Default for MatchQuality {
    fn default() -> Self {
        MatchQuality::Poor
    }
}

/// Reads a pinned threshold from a URL param or a stored config value.
pub fn parse_pinned_threshold(raw: Option<&serde_json::Value>) -> Option<f64> {
    let parsed = match raw {
        Some(serde_json::Value::String(text)) => text.trim().parse::<f64>().ok()?,
        Some(serde_json::Value::Number(number)) => number.as_f64()?,
        _ => return None,
    };
    if !parsed.is_finite() || parsed < MIN_THRESHOLD {
        return None;
    }
    Some(parsed.min(MAX_THRESHOLD).round())
}

pub fn calculate_min_long_branch(total_beats: usize, percent: Option<f64>) -> usize {
    let resolved = match percent {
        Some(value) if value.is_finite() && value > 0.0 => value.min(100.0),
        _ => DEFAULT_MIN_LONG_BRANCH_PERCENT,
    };
    ((total_beats.max(0) as f64 * resolved) / 100.0).floor() as usize
}

fn euclidean_distance(a: &[f64], b: &[f64]) -> f64 {
    let mut sum = 0.0;
    for index in 0..a.len() {
        let delta = b.get(index).copied().unwrap_or(0.0) - a[index];
        sum += delta * delta;
    }
    sum.sqrt()
}

fn segment_distance(a: &Segment, b: &Segment) -> f64 {
    let timbre = euclidean_distance(&a.timbre, &b.timbre);
    let pitch = euclidean_distance(&a.pitches, &b.pitches);
    let loud_start = (a.loudness_start - b.loudness_start).abs();
    let loud_max = (a.loudness_max - b.loudness_max).abs();
    let duration = (a.duration - b.duration).abs();
    let confidence = (a.confidence - b.confidence).abs();
    timbre * TIMBRE_WEIGHT
        + pitch * PITCH_WEIGHT
        + loud_start * LOUD_START_WEIGHT
        + loud_max * LOUD_MAX_WEIGHT
        + duration * DURATION_WEIGHT
        + confidence * CONFIDENCE_WEIGHT
}

/// The branch distance between two beats: segment likeness plus 100 when their
/// positions in the bar differ.
pub fn beat_pair_distance(a: &Beat, b: &Beat, segments: &[Segment]) -> f64 {
    if a.overlapping_segments.is_empty() {
        return f64::INFINITY;
    }
    let mut sum = 0.0;
    for (index, first) in a.overlapping_segments.iter().enumerate() {
        let mut distance = 100.0;
        if let Some(second) = b.overlapping_segments.get(index) {
            if first != second {
                if let (Some(seg1), Some(seg2)) = (segments.get(*first), segments.get(*second)) {
                    distance = segment_distance(seg1, seg2);
                }
            }
        }
        sum += distance;
    }
    let same_position = a.index_in_parent.is_some() && a.index_in_parent == b.index_in_parent;
    let pdistance = if same_position { 0.0 } else { 100.0 };
    sum / a.overlapping_segments.len() as f64 + pdistance
}

pub fn beat_pair_match(a: &Beat, b: &Beat, segments: &[Segment]) -> BeatPairMatch {
    let distance = beat_pair_distance(a, b, segments);
    let percent = if distance.is_finite() {
        (1.0 - distance / MAX_THRESHOLD).max(0.0) * 100.0
    } else {
        0.0
    };
    let percent = percent.round();
    let same_bar_position = a.index_in_parent.is_some() && a.index_in_parent == b.index_in_parent;
    let quality = if same_bar_position && percent >= GOOD_MATCH_PERCENT {
        MatchQuality::Good
    } else if same_bar_position && percent >= FAIR_MATCH_PERCENT {
        MatchQuality::Fair
    } else {
        MatchQuality::Poor
    };
    BeatPairMatch {
        distance,
        percent,
        same_bar_position,
        quality,
    }
}

/// Outcome of taking the best backward neighbour of one beat.
#[derive(Clone, Copy, Debug, PartialEq)]
struct NeighborOutcome {
    branches_to_target: f64,
    earliest_reachable: f64,
    immediate_backward: i64,
    distance: f64,
}

#[derive(Clone, Copy, Debug)]
struct AnchorTierRule {
    max_additional_branches: f64,
    min_immediate_backward: i64,
}

#[derive(Clone, Copy, Debug)]
struct AnchorSourceCandidate {
    index: usize,
    outcome: NeighborOutcome,
}

#[derive(Clone, Debug)]
struct AnchorDecisionContext {
    early_target_beat: usize,
    branches_to_target: Vec<f64>,
    earliest_by_beat: Vec<usize>,
}

/// Builds the jump graph over a mutable beat list.
struct Builder<'a> {
    beats: Vec<Beat>,
    edges: Vec<Edge>,
    segments: &'a [Segment],
}

impl<'a> Builder<'a> {
    fn new(beats: Vec<Beat>, segments: &'a [Segment]) -> Self {
        Self {
            beats,
            edges: Vec::new(),
            segments,
        }
    }

    fn len(&self) -> usize {
        self.beats.len()
    }

    fn edge_dest(&self, edge_id: usize) -> usize {
        self.edges.get(edge_id).map(|edge| edge.dest).unwrap_or(0)
    }

    fn edge_distance(&self, edge_id: usize) -> f64 {
        self.edges
            .get(edge_id)
            .map(|edge| edge.distance)
            .unwrap_or(f64::INFINITY)
    }

    fn edge_deleted(&self, edge_id: usize) -> bool {
        self.edges.get(edge_id).map(|edge| edge.deleted).unwrap_or(true)
    }

    fn calculate_nearest_neighbors_for_quantum(
        &mut self,
        source: usize,
        max_neighbors: usize,
        max_threshold: f64,
    ) {
        if self.beats[source].overlapping_segments.is_empty() {
            self.beats[source].all_neighbors.clear();
            return;
        }
        let mut candidates: Vec<(f64, usize)> = Vec::new();
        for target in 0..self.len() {
            if target == source {
                continue;
            }
            let distance = beat_pair_distance(&self.beats[source], &self.beats[target], self.segments);
            if distance < max_threshold {
                candidates.push((distance, target));
            }
        }
        candidates.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));

        self.beats[source].all_neighbors.clear();
        for (distance, target) in candidates.into_iter().take(max_neighbors) {
            let id = self.edges.len();
            self.edges.push(Edge {
                id,
                src: source,
                dest: target,
                distance,
                deleted: false,
            });
            self.beats[source].all_neighbors.push(id);
        }
    }

    fn precalculate_nearest_neighbors(&mut self, max_neighbors: usize, max_threshold: f64) {
        if self.len() == 0 {
            return;
        }
        if !self.beats[0].all_neighbors.is_empty() {
            // Edges were supplied up front (fixtures and rebuilds): keep them,
            // renumbering ids so they stay positional and grouped by source.
            let mut edges = Vec::new();
            for beat_index in 0..self.len() {
                let previous = std::mem::take(&mut self.beats[beat_index].all_neighbors);
                let mut renumbered = Vec::with_capacity(previous.len());
                for old_id in previous {
                    let Some(mut edge) = self.edges.get(old_id).cloned() else {
                        continue;
                    };
                    edge.id = edges.len();
                    edge.src = beat_index;
                    renumbered.push(edge.id);
                    edges.push(edge);
                }
                self.beats[beat_index].all_neighbors = renumbered;
            }
            self.edges = edges;
            return;
        }
        self.edges.clear();
        for source in 0..self.len() {
            self.calculate_nearest_neighbors_for_quantum(source, max_neighbors, max_threshold);
        }
    }

    fn extract_nearest_neighbors(
        &self,
        beat_index: usize,
        max_threshold: f64,
        config: &JukeboxConfig,
    ) -> Vec<usize> {
        let beat = &self.beats[beat_index];
        let mut neighbors = Vec::new();
        for edge_id in &beat.all_neighbors {
            if self.edge_deleted(*edge_id) {
                continue;
            }
            let dest = self.edge_dest(*edge_id);
            if config.just_backwards && dest > beat.which {
                continue;
            }
            if config.just_long_branches
                && (dest as i64 - beat.which as i64).abs() < config.min_long_branch as i64
            {
                continue;
            }
            if self.edge_distance(*edge_id) <= max_threshold {
                neighbors.push(*edge_id);
            }
        }
        neighbors
    }

    fn collect_nearest_neighbors(&mut self, max_threshold: f64, config: &JukeboxConfig) -> usize {
        let mut branching = 0;
        for beat_index in 0..self.len() {
            let neighbors = self.extract_nearest_neighbors(beat_index, max_threshold, config);
            if !neighbors.is_empty() {
                branching += 1;
            }
            self.beats[beat_index].neighbors = neighbors;
        }
        branching
    }

    fn longest_backward_branch(&self) -> f64 {
        let mut longest = 0i64;
        for (index, beat) in self.beats.iter().enumerate() {
            for edge_id in &beat.neighbors {
                let delta = index as i64 - self.edge_dest(*edge_id) as i64;
                if delta > longest {
                    longest = delta;
                }
            }
        }
        if self.len() == 0 {
            return 0.0;
        }
        (longest * 100) as f64 / self.len() as f64
    }

    fn calculate_earliest_reachable_by_beat(&self) -> Vec<usize> {
        let mut earliest: Vec<usize> = (0..self.len()).collect();
        for _ in 0..self.len() {
            let mut changed = false;
            for index in (0..self.len()).rev() {
                let current = earliest[index];
                let mut best = current;
                if index + 1 < self.len() {
                    best = best.min(earliest[index + 1]);
                }
                for edge_id in &self.beats[index].neighbors {
                    let dest = self.edge_dest(*edge_id);
                    if dest < self.len() {
                        best = best.min(earliest[dest]);
                    }
                }
                if best < current {
                    earliest[index] = best;
                    changed = true;
                }
            }
            if !changed {
                break;
            }
        }
        earliest
    }

    fn resolve_early_target_beat(&self, fallback_pct: f64) -> usize {
        let length = self.len();
        let fallback_beat = (length as f64 * fallback_pct / 100.0).floor() as usize;
        let late_hint_cap = (length as f64 * 0.55).floor() as usize;
        let late_source_start = (length as f64 * 0.66).floor() as usize;
        let mut first_backward = f64::INFINITY;
        let mut first_late_backward = f64::INFINITY;
        for (index, beat) in self.beats.iter().enumerate() {
            for edge_id in &beat.neighbors {
                let dest = self.edge_dest(*edge_id) as f64;
                if dest < index as f64 && dest < first_backward {
                    first_backward = dest;
                }
                if index >= late_source_start && dest < index as f64 && dest < first_late_backward {
                    first_late_backward = dest;
                }
            }
        }
        if !first_backward.is_finite() && !first_late_backward.is_finite() {
            return fallback_beat;
        }
        let bounded_late_hint = if first_late_backward.is_finite() {
            (first_late_backward as usize).min(late_hint_cap)
        } else {
            0
        };
        fallback_beat
            .max(if first_backward.is_finite() {
                first_backward as usize
            } else {
                0
            })
            .max(bounded_late_hint)
    }

    fn calculate_branches_to_early_target(&self, early_target: usize) -> Vec<f64> {
        let mut branches: Vec<f64> = (0..self.len())
            .map(|index| {
                if index <= early_target {
                    0.0
                } else {
                    f64::INFINITY
                }
            })
            .collect();
        for _ in 0..self.len() {
            let mut changed = false;
            for index in (0..self.len()).rev() {
                let mut best = branches[index];
                if index + 1 < self.len() {
                    best = best.min(branches[index + 1]);
                }
                for edge_id in &self.beats[index].neighbors {
                    let dest = self.edge_dest(*edge_id);
                    let cost = branches.get(dest).copied().unwrap_or(f64::INFINITY);
                    if cost.is_finite() {
                        best = best.min(cost + 1.0);
                    }
                }
                if best < branches[index] {
                    branches[index] = best;
                    changed = true;
                }
            }
            if !changed {
                break;
            }
        }
        branches
    }

    fn select_best_backward_neighbor_outcome(
        &self,
        beat_index: usize,
        context: &AnchorDecisionContext,
    ) -> Option<NeighborOutcome> {
        let beat = self.beats.get(beat_index)?;
        let mut best: Option<NeighborOutcome> = None;
        for edge_id in &beat.neighbors {
            let dest = self.edge_dest(*edge_id);
            let immediate = beat_index as i64 - dest as i64;
            if immediate <= 0 {
                continue;
            }
            let candidate = NeighborOutcome {
                branches_to_target: context
                    .branches_to_target
                    .get(dest)
                    .copied()
                    .unwrap_or(f64::INFINITY),
                earliest_reachable: context.earliest_by_beat.get(dest).copied().unwrap_or(dest)
                    as f64,
                immediate_backward: immediate,
                distance: self.edge_distance(*edge_id),
            };
            let better = match best {
                None => true,
                Some(current) => {
                    candidate.branches_to_target < current.branches_to_target
                        || (candidate.branches_to_target == current.branches_to_target
                            && candidate.earliest_reachable < current.earliest_reachable)
                        || (candidate.branches_to_target == current.branches_to_target
                            && candidate.earliest_reachable == current.earliest_reachable
                            && candidate.distance < current.distance)
                        || (candidate.branches_to_target == current.branches_to_target
                            && candidate.earliest_reachable == current.earliest_reachable
                            && candidate.distance == current.distance
                            && candidate.immediate_backward > current.immediate_backward)
                }
            };
            if better {
                best = Some(candidate);
            }
        }
        best
    }

    fn build_anchor_decision_context(&self) -> AnchorDecisionContext {
        let early_target_beat = self.resolve_early_target_beat(25.0);
        AnchorDecisionContext {
            early_target_beat,
            branches_to_target: self.calculate_branches_to_early_target(early_target_beat),
            earliest_by_beat: self.calculate_earliest_reachable_by_beat(),
        }
    }

    fn build_anchor_tier_rules(min_long_branch: usize) -> Vec<AnchorTierRule> {
        let min = min_long_branch as i64;
        vec![
            AnchorTierRule {
                max_additional_branches: 1.0,
                min_immediate_backward: min,
            },
            AnchorTierRule {
                max_additional_branches: 2.0,
                min_immediate_backward: 2.max((min as f64 * 0.5).floor() as i64),
            },
            AnchorTierRule {
                max_additional_branches: 3.0,
                min_immediate_backward: 1.max((min as f64 * 0.25).floor() as i64),
            },
        ]
    }

    fn compare_anchor_outcome_quality(a: &NeighborOutcome, b: &NeighborOutcome) -> f64 {
        let first = a.branches_to_target - b.branches_to_target;
        if first != 0.0 {
            return first;
        }
        let second = a.earliest_reachable - b.earliest_reachable;
        if second != 0.0 {
            return second;
        }
        let third = (b.immediate_backward - a.immediate_backward) as f64;
        if third != 0.0 {
            return third;
        }
        a.distance - b.distance
    }

    fn collect_anchor_tier_candidates(
        &self,
        start: usize,
        end: usize,
        rule: &AnchorTierRule,
        context: &AnchorDecisionContext,
    ) -> Vec<AnchorSourceCandidate> {
        let mut candidates = Vec::new();
        if end < start || end >= self.len() {
            return candidates;
        }
        for index in (start..=end).rev() {
            let Some(outcome) = self.select_best_backward_neighbor_outcome(index, context) else {
                continue;
            };
            if outcome.branches_to_target <= rule.max_additional_branches
                && outcome.earliest_reachable <= context.early_target_beat as f64
                && outcome.immediate_backward >= rule.min_immediate_backward
            {
                candidates.push(AnchorSourceCandidate { index, outcome });
            }
        }
        candidates
    }

    fn pick_latest_anchor_candidate(candidates: &[AnchorSourceCandidate]) -> AnchorSourceCandidate {
        let mut latest = candidates[0];
        for candidate in candidates.iter().skip(1) {
            if candidate.index > latest.index {
                latest = *candidate;
            }
        }
        latest
    }

    fn should_prefer_best_quality_over_latest(
        best_quality: &AnchorSourceCandidate,
        latest: &AnchorSourceCandidate,
    ) -> bool {
        let latest_is_nearby =
            latest.index.saturating_sub(best_quality.index) <= LATE_ANCHOR_NEARBY_SOURCE_WINDOW;
        let latest_needs_more_branches =
            latest.outcome.branches_to_target > best_quality.outcome.branches_to_target;
        let nearby_immediate_floor =
            (best_quality.outcome.immediate_backward as f64 * LATE_ANCHOR_NEARBY_IMMEDIATE_RATIO)
                .floor() as i64;
        let latest_is_meaningfully_shorter =
            latest.outcome.immediate_backward < nearby_immediate_floor;
        latest_is_nearby && latest_needs_more_branches && latest_is_meaningfully_shorter
    }

    fn filter_late_bias_anchor_candidates(
        &self,
        candidates: Vec<AnchorSourceCandidate>,
        best_quality: &AnchorSourceCandidate,
        rule: &AnchorTierRule,
    ) -> Vec<AnchorSourceCandidate> {
        let length = self.len();
        let earliest_slack = LATE_ANCHOR_EARLIEST_SLACK_MIN
            .max((length as f64 * LATE_ANCHOR_EARLIEST_SLACK_PCT).floor() as usize);
        let immediate_floor = rule.min_immediate_backward.max(
            (best_quality.outcome.immediate_backward as f64 * LATE_ANCHOR_IMMEDIATE_RATIO).floor()
                as i64,
        );
        let max_extra_hop_landing =
            (length as f64 * LATE_ANCHOR_EXTRA_HOP_MAX_LANDING_PCT).floor() as i64;
        candidates
            .into_iter()
            .filter(|candidate| {
                let landing = candidate.index as i64 - candidate.outcome.immediate_backward;
                let allow_by_landing_depth =
                    candidate.outcome.branches_to_target == 0.0 || landing <= max_extra_hop_landing;
                allow_by_landing_depth
                    && candidate.outcome.branches_to_target
                        <= best_quality.outcome.branches_to_target + LATE_ANCHOR_BRANCH_TOLERANCE
                    && candidate.outcome.earliest_reachable
                        <= best_quality.outcome.earliest_reachable + earliest_slack as f64
                    && candidate.outcome.immediate_backward >= immediate_floor
            })
            .collect()
    }

    fn find_best_tiered_anchor_source(
        &self,
        context: &AnchorDecisionContext,
        min_source_index: usize,
        min_long_branch: usize,
    ) -> Option<usize> {
        let rules = Self::build_anchor_tier_rules(min_long_branch);
        let preferred_late_start = min_source_index.max((self.len() as f64 * 0.8).floor() as usize);
        let ranges = [
            (preferred_late_start, self.len().saturating_sub(1)),
            (min_source_index, preferred_late_start.saturating_sub(1)),
        ];
        for rule in &rules {
            for (start, end) in ranges {
                if end < start {
                    continue;
                }
                let candidates = self.collect_anchor_tier_candidates(start, end, rule, context);
                if candidates.is_empty() {
                    continue;
                }
                let mut best_quality = candidates[0];
                for candidate in candidates.iter().skip(1) {
                    if Self::compare_anchor_outcome_quality(&candidate.outcome, &best_quality.outcome)
                        < 0.0
                    {
                        best_quality = *candidate;
                    }
                }
                let late_bias = self.filter_late_bias_anchor_candidates(
                    candidates.clone(),
                    &best_quality,
                    rule,
                );
                if !late_bias.is_empty() {
                    let latest = Self::pick_latest_anchor_candidate(&late_bias);
                    if Self::should_prefer_best_quality_over_latest(&best_quality, &latest) {
                        return Some(best_quality.index);
                    }
                    return Some(latest.index);
                }
                return Some(best_quality.index);
            }
        }
        None
    }

    fn insert_best_backward_branch(
        &mut self,
        threshold: f64,
        max_threshold: f64,
        min_source_index: usize,
        context: &AnchorDecisionContext,
        min_jump: i64,
    ) -> Option<usize> {
        let mut branches: Vec<(f64, f64, i64, f64, usize, usize)> = Vec::new();
        for index in 0..self.len() {
            if index < min_source_index {
                continue;
            }
            let all: Vec<usize> = self.beats[index].all_neighbors.clone();
            for edge_id in all {
                if self.edge_deleted(edge_id) {
                    continue;
                }
                let dest = self.edge_dest(edge_id);
                let delta = index as i64 - dest as i64;
                let distance = self.edge_distance(edge_id);
                if delta >= min_jump && distance < max_threshold {
                    if distance <= threshold {
                        continue;
                    }
                    branches.push((
                        context
                            .branches_to_target
                            .get(dest)
                            .copied()
                            .unwrap_or(f64::INFINITY),
                        context.earliest_by_beat.get(dest).copied().unwrap_or(dest) as f64,
                        delta,
                        distance,
                        index,
                        edge_id,
                    ));
                }
            }
        }
        if branches.is_empty() {
            return None;
        }
        branches.sort_by(|a, b| {
            a.0.partial_cmp(&b.0)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then(a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal))
                .then(a.3.partial_cmp(&b.3).unwrap_or(std::cmp::Ordering::Equal))
                .then(b.2.cmp(&a.2))
        });
        let (_, _, _, _, source, edge_id) = branches[0];
        self.beats[source].neighbors.push(edge_id);
        Some(source)
    }

    fn find_existing_anchor_source(
        &self,
        min_long_branch: usize,
        context: &AnchorDecisionContext,
    ) -> Option<usize> {
        let min_source_index = (self.len() as f64 * 0.66).floor() as usize;
        if let Some(tiered) =
            self.find_best_tiered_anchor_source(context, min_source_index, min_long_branch)
        {
            return Some(tiered);
        }

        let mut best_source: Option<usize> = None;
        let mut best_branches = f64::INFINITY;
        let mut best_earliest = f64::INFINITY;
        let mut best_distance = f64::INFINITY;
        let mut best_immediate = f64::NEG_INFINITY;

        for index in min_source_index..self.len() {
            for edge_id in &self.beats[index].neighbors {
                let dest = self.edge_dest(*edge_id);
                let immediate = index as i64 - dest as i64;
                if immediate <= 0 {
                    continue;
                }
                let target_branches = context
                    .branches_to_target
                    .get(dest)
                    .copied()
                    .unwrap_or(f64::INFINITY);
                if target_branches > 0.0 {
                    continue;
                }
                let earliest = context.earliest_by_beat.get(dest).copied().unwrap_or(dest) as f64;
                let distance = self.edge_distance(*edge_id);
                let better = best_source.is_none()
                    || target_branches < best_branches
                    || (target_branches == best_branches && earliest < best_earliest)
                    || (target_branches == best_branches
                        && earliest == best_earliest
                        && distance < best_distance)
                    || (target_branches == best_branches
                        && earliest == best_earliest
                        && distance == best_distance
                        && index > best_source.unwrap_or(0))
                    || (target_branches == best_branches
                        && earliest == best_earliest
                        && distance == best_distance
                        && Some(index) == best_source
                        && immediate as f64 > best_immediate);
                if better {
                    best_source = Some(index);
                    best_branches = target_branches;
                    best_earliest = earliest;
                    best_distance = distance;
                    best_immediate = immediate as f64;
                }
            }
        }
        best_source
    }

    fn calculate_reachability(&mut self) {
        let length = self.len();
        for (index, beat) in self.beats.iter_mut().enumerate() {
            beat.reach = Some(length - index);
        }
        for _ in 0..1000 {
            let mut changes = 0;
            for index in 0..length {
                let mut changed = false;
                let neighbors = self.beats[index].neighbors.clone();
                for edge_id in neighbors {
                    let dest = self.edge_dest(edge_id);
                    let dest_reach = self.beats[dest].reach.unwrap_or(0);
                    let reach = self.beats[index].reach.unwrap_or(0);
                    if dest_reach > reach {
                        self.beats[index].reach = Some(dest_reach);
                        changed = true;
                    }
                }
                if index + 1 < length {
                    let next_reach = self.beats[index + 1].reach.unwrap_or(0);
                    let reach = self.beats[index].reach.unwrap_or(0);
                    if next_reach > reach {
                        self.beats[index].reach = Some(next_reach);
                        changed = true;
                    }
                }
                if changed {
                    changes += 1;
                    let reach = self.beats[index].reach.unwrap_or(0);
                    for previous in 0..index {
                        if self.beats[previous].reach.unwrap_or(0) < reach {
                            self.beats[previous].reach = Some(reach);
                        }
                    }
                }
            }
            if changes == 0 {
                break;
            }
        }
    }

    fn find_best_last_beat(
        &self,
        context: &AnchorDecisionContext,
        min_long_branch: usize,
    ) -> (i64, f64) {
        let length = self.len();
        let min_last_branch_index = (length as f64 * 0.66).floor() as usize;
        if let Some(tiered) =
            self.find_best_tiered_anchor_source(context, min_last_branch_index, min_long_branch)
        {
            let distance_to_end = length - tiered;
            let reach = self.beats[tiered]
                .reach
                .map(|reach| ((reach as i64 - distance_to_end as i64) * 100) as f64 / length as f64)
                .unwrap_or(0.0);
            return (tiered as i64, reach);
        }

        let mut best_early_index: i64 = -1;
        let mut best_early_branches = f64::INFINITY;
        let mut best_early_reachable = f64::INFINITY;
        let mut best_early_immediate = f64::NEG_INFINITY;
        let mut best_early_distance = f64::INFINITY;
        let mut best_early_longest_reach = 0.0;
        let mut longest = 0i64;
        let mut longest_reach = 0.0;

        for index in (0..length).rev() {
            let distance_to_end = length - index;
            let reach = self.beats[index]
                .reach
                .map(|reach| ((reach as i64 - distance_to_end as i64) * 100) as f64 / length as f64)
                .unwrap_or(0.0);
            if let Some(outcome) = self.select_best_backward_neighbor_outcome(index, context) {
                if index >= min_last_branch_index
                    && outcome.earliest_reachable <= context.early_target_beat as f64
                {
                    let better = best_early_index < 0
                        || outcome.branches_to_target < best_early_branches
                        || (outcome.branches_to_target == best_early_branches
                            && outcome.earliest_reachable < best_early_reachable)
                        || (outcome.branches_to_target == best_early_branches
                            && outcome.earliest_reachable == best_early_reachable
                            && outcome.distance < best_early_distance)
                        || (outcome.branches_to_target == best_early_branches
                            && outcome.earliest_reachable == best_early_reachable
                            && outcome.distance == best_early_distance
                            && outcome.immediate_backward as f64 > best_early_immediate)
                        || (outcome.branches_to_target == best_early_branches
                            && outcome.earliest_reachable == best_early_reachable
                            && outcome.distance == best_early_distance
                            && outcome.immediate_backward as f64 == best_early_immediate
                            && index as i64 > best_early_index);
                    if better {
                        best_early_index = index as i64;
                        best_early_branches = outcome.branches_to_target;
                        best_early_reachable = outcome.earliest_reachable;
                        best_early_immediate = outcome.immediate_backward as f64;
                        best_early_distance = outcome.distance;
                        best_early_longest_reach = reach;
                    }
                }
            }
            if index >= min_last_branch_index
                && reach > longest_reach
                && !self.beats[index].neighbors.is_empty()
            {
                longest_reach = reach;
                longest = index as i64;
            }
        }

        if best_early_index >= 0 {
            return (best_early_index, best_early_longest_reach);
        }
        (longest, longest_reach)
    }

    fn filter_out_bad_branches(&mut self, last_index: i64) {
        if last_index < 0 {
            return;
        }
        let last_index = last_index as usize;
        for index in 0..last_index.min(self.len()) {
            let neighbors = self.beats[index].neighbors.clone();
            let kept: Vec<usize> = neighbors
                .into_iter()
                .filter(|edge_id| self.edge_dest(*edge_id) < last_index)
                .collect();
            self.beats[index].neighbors = kept;
        }
    }

    fn has_sequential_branch(
        &self,
        beat_index: usize,
        edge_id: usize,
        last_branch_point: i64,
    ) -> bool {
        if beat_index as i64 == last_branch_point {
            return false;
        }
        if beat_index == 0 {
            return false;
        }
        let distance = beat_index as i64 - self.edge_dest(edge_id) as i64;
        let previous = beat_index - 1;
        for previous_edge in &self.beats[previous].neighbors {
            let other = previous as i64 - self.edge_dest(*previous_edge) as i64;
            if distance == other {
                return true;
            }
        }
        false
    }

    fn filter_out_sequential_branches(&mut self, last_branch_point: i64) {
        for index in (1..self.len()).rev() {
            let neighbors = self.beats[index].neighbors.clone();
            let kept: Vec<usize> = neighbors
                .into_iter()
                .filter(|edge_id| !self.has_sequential_branch(index, *edge_id, last_branch_point))
                .collect();
            self.beats[index].neighbors = kept;
        }
    }

    fn compute_default_threshold(&mut self, config: &JukeboxConfig) -> f64 {
        let target_branch_count = self.len() as f64 / 6.0;
        let density_config = JukeboxConfig {
            just_backwards: false,
            just_long_branches: false,
            ..config.clone()
        };
        let mut threshold = 10.0;
        while threshold < config.max_branch_threshold {
            let count = self.collect_nearest_neighbors(threshold, &density_config);
            if count as f64 >= target_branch_count {
                return threshold;
            }
            threshold += 5.0;
        }
        config.max_branch_threshold
    }

    fn add_anchor_branch(
        &mut self,
        threshold: f64,
        config: &JukeboxConfig,
        context: &AnchorDecisionContext,
    ) -> Option<i64> {
        let preferred_late_start = (self.len() as f64 * 0.8).floor() as usize;
        let max_anchor_threshold = if self.longest_backward_branch() < 50.0 {
            65.0
        } else {
            55.0
        };
        let existing = self.find_existing_anchor_source(config.min_long_branch, context);
        if let Some(source) = existing {
            if source >= preferred_late_start {
                return Some(source as i64);
            }
        }
        let min_inserted_jump = if config.just_long_branches {
            1.max(config.min_long_branch as i64)
        } else {
            1
        };
        if let Some(source) = self.insert_best_backward_branch(
            threshold,
            max_anchor_threshold,
            preferred_late_start,
            context,
            min_inserted_jump,
        ) {
            return Some(source as i64);
        }
        if let Some(source) = existing {
            return Some(source as i64);
        }
        self.insert_best_backward_branch(
            threshold,
            max_anchor_threshold,
            (self.len() as f64 * 0.66).floor() as usize,
            context,
            min_inserted_jump,
        )
        .map(|source| source as i64)
    }

    fn apply_branch_filters(
        &mut self,
        config: &JukeboxConfig,
        preferred_last_branch_point: Option<i64>,
    ) -> (i64, f64) {
        self.calculate_reachability();
        let context = self.build_anchor_decision_context();
        let (selected_last_branch_point, selected_longest_reach);

        match preferred_last_branch_point {
            Some(preferred)
                if preferred >= 0
                    && (preferred as usize) < self.len()
                    && !self.beats[preferred as usize].neighbors.is_empty() =>
            {
                let outcome = self.select_best_backward_neighbor_outcome(preferred as usize, &context);
                let can_reach = outcome
                    .map(|outcome| outcome.branches_to_target.is_finite())
                    .unwrap_or(false);
                if can_reach {
                    let distance_to_end = self.len() as i64 - preferred;
                    let reach = self.beats[preferred as usize]
                        .reach
                        .map(|reach| {
                            ((reach as i64 - distance_to_end) * 100) as f64 / self.len() as f64
                        })
                        .unwrap_or(0.0);
                    selected_last_branch_point = preferred;
                    selected_longest_reach = reach;
                } else {
                    selected_last_branch_point = -1;
                    selected_longest_reach = 0.0;
                }
            }
            _ => {
                if self
                    .find_existing_anchor_source(config.min_long_branch, &context)
                    .is_none()
                {
                    selected_last_branch_point = -1;
                    selected_longest_reach = 0.0;
                } else {
                    let (index, longest_reach) =
                        self.find_best_last_beat(&context, config.min_long_branch);
                    selected_last_branch_point = index;
                    selected_longest_reach = longest_reach;
                }
            }
        }

        self.filter_out_bad_branches(selected_last_branch_point);
        if config.remove_sequential_branches {
            self.filter_out_sequential_branches(selected_last_branch_point);
        }
        (selected_last_branch_point, selected_longest_reach)
    }
}

/// Build the jump graph for a track at the configured threshold.
pub fn build_jump_graph(
    analysis: &mut TrackAnalysis,
    config: &JukeboxConfig,
) -> JukeboxGraphState {
    build_jump_graph_with_edges(analysis, Vec::new(), config)
}

/// Same as [`build_jump_graph`], but with the nearest-neighbour edges already
/// computed (the parity fixtures ship them, and `rebuild` reuses them).
pub fn build_jump_graph_with_edges(
    analysis: &mut TrackAnalysis,
    precomputed: Vec<Edge>,
    config: &JukeboxConfig,
) -> JukeboxGraphState {
    let mut builder = Builder::new(std::mem::take(&mut analysis.beats), &analysis.segments);
    builder.edges = precomputed;
    builder.precalculate_nearest_neighbors(config.max_branches, config.max_branch_threshold);

    let computed_threshold = builder.compute_default_threshold(config);
    let threshold = if config.current_threshold != 0.0 {
        config.current_threshold
    } else {
        computed_threshold
    };
    builder.collect_nearest_neighbors(threshold, config);
    let context = builder.build_anchor_decision_context();
    let preferred_last_branch_point = builder.add_anchor_branch(threshold, config, &context);
    let (last_branch_point, longest_reach) =
        builder.apply_branch_filters(config, preferred_last_branch_point);

    analysis.beats = std::mem::take(&mut builder.beats);
    JukeboxGraphState {
        computed_threshold,
        current_threshold: threshold,
        last_branch_point,
        total_beats: analysis.beats.len(),
        longest_reach,
        all_edges: builder.edges,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::types::Beat;

    fn beats(count: usize) -> Vec<Beat> {
        (0..count)
            .map(|index| Beat {
                start: index as f64,
                duration: 1.0,
                which: index,
                index_in_parent: Some(index % 4),
                ..Default::default()
            })
            .collect()
    }

    #[test]
    fn min_long_branch_uses_the_percent() {
        assert_eq!(calculate_min_long_branch(100, Some(20.0)), 20);
        assert_eq!(calculate_min_long_branch(10, Some(20.0)), 2);
        assert_eq!(calculate_min_long_branch(10, None), 2);
        assert_eq!(calculate_min_long_branch(10, Some(0.0)), 2);
    }

    #[test]
    fn distance_is_infinite_without_segments() {
        let list = beats(2);
        assert!(beat_pair_distance(&list[0], &list[1], &[]).is_infinite());
    }

    #[test]
    fn graph_on_beats_without_segments_has_no_edges() {
        let mut analysis = TrackAnalysis {
            beats: beats(8),
            ..Default::default()
        };
        let graph = build_jump_graph(&mut analysis, &JukeboxConfig::default());
        assert!(graph.all_edges.is_empty());
        assert_eq!(graph.last_branch_point, -1);
        assert_eq!(graph.total_beats, 8);
    }
}
