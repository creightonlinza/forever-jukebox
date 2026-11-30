//! Branch selection. Port of `engine/selection.ts` (the anchor-free subset:
//! random branching, weighted neighbour choice, and the default anchor pick).

use std::collections::HashMap;

use crate::engine::types::{Beat, JukeboxConfig, JukeboxGraphState, TrackAnalysis};

/// `selection.ts` scales the branch-chance ramp against this beat length.
const REFERENCE_BEAT_DURATION_SECONDS: f64 = 0.5;

/// Mutable branch state carried between beats.
#[derive(Clone, Debug, Default)]
pub struct BranchState {
    pub cur_random_branch_chance: f64,
    /// Destination chosen the last time a beat branched, to avoid repeats.
    pub last_dest_by_source: HashMap<usize, usize>,
}

impl BranchState {
    pub fn reset(&mut self, config: &JukeboxConfig) {
        self.cur_random_branch_chance = config.min_random_branch_chance;
        self.last_dest_by_source.clear();
    }
}

fn edge_dest(graph: &JukeboxGraphState, edge_id: usize) -> usize {
    graph.all_edges.get(edge_id).map(|edge| edge.dest).unwrap_or(0)
}

fn edge_distance(graph: &JukeboxGraphState, edge_id: usize) -> f64 {
    graph
        .all_edges
        .get(edge_id)
        .map(|edge| edge.distance)
        .unwrap_or(f64::INFINITY)
}

fn earliest_reachable_by_beat(analysis: &TrackAnalysis, graph: &JukeboxGraphState) -> Vec<usize> {
    let mut earliest: Vec<usize> = (0..analysis.beats.len()).collect();
    for _ in 0..analysis.beats.len() {
        let mut changed = false;
        for index in (0..analysis.beats.len()).rev() {
            let current = earliest[index];
            let mut best = current;
            if index + 1 < analysis.beats.len() {
                best = best.min(earliest[index + 1]);
            }
            for edge_id in &analysis.beats[index].neighbors {
                let dest = edge_dest(graph, *edge_id);
                if dest < earliest.len() {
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

fn resolve_early_target_beat(analysis: &TrackAnalysis, graph: &JukeboxGraphState) -> usize {
    let length = analysis.beats.len();
    let fallback = (length as f64 * 25.0 / 100.0).floor() as usize;
    let late_source_start = (length as f64 * 0.66).floor() as usize;
    let mut first_backward = f64::INFINITY;
    let mut first_late = f64::INFINITY;
    for (index, beat) in analysis.beats.iter().enumerate() {
        for edge_id in &beat.neighbors {
            let dest = edge_dest(graph, *edge_id) as f64;
            if dest < index as f64 && dest < first_backward {
                first_backward = dest;
            }
            if index >= late_source_start && dest < index as f64 && dest < first_late {
                first_late = dest;
            }
        }
    }
    if !first_backward.is_finite() && !first_late.is_finite() {
        return fallback;
    }
    fallback
        .max(if first_backward.is_finite() {
            first_backward as usize
        } else {
            0
        })
        .max(if first_late.is_finite() {
            first_late as usize
        } else {
            0
        })
}

fn branches_to_early_target(
    analysis: &TrackAnalysis,
    graph: &JukeboxGraphState,
    early_target: usize,
) -> Vec<f64> {
    let mut branches: Vec<f64> = (0..analysis.beats.len())
        .map(|index| {
            if index <= early_target {
                0.0
            } else {
                f64::INFINITY
            }
        })
        .collect();
    for _ in 0..analysis.beats.len() {
        let mut changed = false;
        for index in (0..analysis.beats.len()).rev() {
            let mut best = branches[index];
            if index + 1 < branches.len() {
                best = best.min(branches[index + 1]);
            }
            for edge_id in &analysis.beats[index].neighbors {
                let dest = edge_dest(graph, *edge_id);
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

/// Position in `beat.neighbors` of the branch that closes the loop best.
pub fn get_best_last_branch_neighbor_index(
    analysis: &TrackAnalysis,
    graph: &JukeboxGraphState,
    beat_index: usize,
) -> usize {
    let Some(beat) = analysis.beats.get(beat_index) else {
        return 0;
    };
    let early_target = resolve_early_target_beat(analysis, graph);
    let earliest = earliest_reachable_by_beat(analysis, graph);
    let branches = branches_to_early_target(analysis, graph, early_target);
    let has_backward_neighbor = beat
        .neighbors
        .iter()
        .any(|edge_id| edge_dest(graph, *edge_id) < beat.which);

    let mut best_position = 0usize;
    let mut best_branches = f64::INFINITY;
    let mut best_earliest = f64::INFINITY;
    let mut best_distance = f64::INFINITY;
    let mut best_immediate = f64::NEG_INFINITY;

    for (position, edge_id) in beat.neighbors.iter().enumerate() {
        let dest = edge_dest(graph, *edge_id);
        let immediate = beat.which as i64 - dest as i64;
        if has_backward_neighbor && immediate <= 0 {
            continue;
        }
        let target_branches = branches.get(dest).copied().unwrap_or(f64::INFINITY);
        let target_earliest = earliest.get(dest).copied().unwrap_or(dest) as f64;
        let distance = edge_distance(graph, *edge_id);
        let better = target_branches < best_branches
            || (target_branches == best_branches && target_earliest < best_earliest)
            || (target_branches == best_branches
                && target_earliest == best_earliest
                && distance < best_distance)
            || (target_branches == best_branches
                && target_earliest == best_earliest
                && distance == best_distance
                && immediate as f64 > best_immediate);
        if better {
            best_position = position;
            best_branches = target_branches;
            best_earliest = target_earliest;
            best_distance = distance;
            best_immediate = immediate as f64;
        }
    }
    best_position
}

/// Whether this beat should branch, ramping the chance with musical time.
pub fn should_random_branch(
    beat: &Beat,
    graph: &JukeboxGraphState,
    config: &JukeboxConfig,
    rng: &mut dyn FnMut() -> f64,
    state: &mut BranchState,
    suppress_default_anchor: bool,
) -> bool {
    if !suppress_default_anchor && beat.which as i64 == graph.last_branch_point {
        return true;
    }
    let beat_duration = if beat.duration.is_finite() && beat.duration > 0.0 {
        beat.duration
    } else {
        REFERENCE_BEAT_DURATION_SECONDS
    };
    let tempo_normalized_delta =
        config.random_branch_chance_delta * (beat_duration / REFERENCE_BEAT_DURATION_SECONDS);
    state.cur_random_branch_chance += tempo_normalized_delta;
    if state.cur_random_branch_chance > config.max_random_branch_chance {
        state.cur_random_branch_chance = config.max_random_branch_chance;
    }
    let should_branch = rng() < state.cur_random_branch_chance;
    if should_branch {
        state.cur_random_branch_chance = config.min_random_branch_chance;
    }
    should_branch
}

fn select_weighted_neighbor_index(
    analysis: &TrackAnalysis,
    graph: &JukeboxGraphState,
    beat_index: usize,
    rng: &mut dyn FnMut() -> f64,
    state: &BranchState,
) -> i64 {
    let beat = &analysis.beats[beat_index];
    if beat.neighbors.len() <= 1 {
        return if beat.neighbors.is_empty() { -1 } else { 0 };
    }
    let last_dest = state.last_dest_by_source.get(&beat.which).copied();
    let weights: Vec<f64> = beat
        .neighbors
        .iter()
        .map(|edge_id| {
            let dest = edge_dest(graph, *edge_id);
            let distance_weight = 1.0 / (1.0 + edge_distance(graph, *edge_id).max(0.0));
            let repeat_penalty = if last_dest == Some(dest) { 0.35 } else { 1.0 };
            let weight = distance_weight * repeat_penalty;
            if weight.is_finite() && weight > 0.0 {
                weight
            } else {
                0.0
            }
        })
        .collect();
    let total: f64 = weights.iter().sum();
    if total <= 0.0 {
        return 0;
    }
    let mut target = rng() * total;
    for (index, weight) in weights.iter().enumerate() {
        target -= weight;
        if target <= 0.0 {
            return index as i64;
        }
    }
    (weights.len() - 1) as i64
}

/// Pick the beat to play after `beat_index`, returning `(index, jumped)`.
pub fn select_next_beat_index(
    analysis: &TrackAnalysis,
    graph: &JukeboxGraphState,
    beat_index: usize,
    state: &mut BranchState,
    config: &JukeboxConfig,
    rng: &mut dyn FnMut() -> f64,
) -> (usize, bool) {
    let Some(beat) = analysis.beats.get(beat_index) else {
        return (beat_index, false);
    };
    if beat.neighbors.is_empty() {
        return (beat_index, false);
    }
    if !should_random_branch(beat, graph, config, rng, state, false) {
        return (beat_index, false);
    }

    let position = if beat.which as i64 == graph.last_branch_point {
        get_best_last_branch_neighbor_index(analysis, graph, beat_index)
    } else {
        let selected = select_weighted_neighbor_index(analysis, graph, beat_index, rng, state);
        if selected < 0 {
            return (beat_index, false);
        }
        selected as usize
    };

    let Some(edge_id) = beat.neighbors.get(position).copied() else {
        return (beat_index, false);
    };
    let dest = edge_dest(graph, edge_id);
    state.last_dest_by_source.insert(beat.which, dest);
    (dest, dest != beat.which)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::types::Edge;

    fn graph_with_edges(edges: Vec<Edge>) -> JukeboxGraphState {
        JukeboxGraphState {
            all_edges: edges,
            ..Default::default()
        }
    }

    fn analysis_with_neighbors(count: usize, neighbors: Vec<Vec<usize>>) -> TrackAnalysis {
        TrackAnalysis {
            beats: (0..count)
                .map(|index| Beat {
                    start: index as f64,
                    duration: 0.5,
                    which: index,
                    neighbors: neighbors.get(index).cloned().unwrap_or_default(),
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        }
    }

    #[test]
    fn a_beat_without_neighbors_stays_put() {
        let analysis = analysis_with_neighbors(2, vec![]);
        let graph = graph_with_edges(vec![]);
        let mut state = BranchState::default();
        let mut rng = || 0.0;
        assert_eq!(
            select_next_beat_index(&analysis, &graph, 0, &mut state, &JukeboxConfig::default(), &mut rng),
            (0, false)
        );
    }

    #[test]
    fn the_last_branch_point_always_branches_to_its_neighbor() {
        let edges = vec![Edge {
            id: 0,
            src: 4,
            dest: 1,
            distance: 3.0,
            deleted: false,
        }];
        let analysis = analysis_with_neighbors(8, vec![vec![], vec![], vec![], vec![], vec![0]]);
        let mut graph = graph_with_edges(edges);
        graph.last_branch_point = 4;
        let mut state = BranchState::default();
        let mut rng = || 0.99;
        let (next, jumped) =
            select_next_beat_index(&analysis, &graph, 4, &mut state, &JukeboxConfig::default(), &mut rng);
        assert_eq!(next, 1);
        assert!(jumped);
    }

    #[test]
    fn random_branch_chance_ramps_and_resets() {
        let analysis = analysis_with_neighbors(2, vec![]);
        let mut graph = graph_with_edges(vec![]);
        graph.last_branch_point = -1;
        let config = JukeboxConfig {
            min_random_branch_chance: 0.1,
            max_random_branch_chance: 0.2,
            random_branch_chance_delta: 0.05,
            ..Default::default()
        };
        let mut state = BranchState::default();
        let mut rng = || 1.0;
        let beat = analysis.beats[0].clone();
        for _ in 0..10 {
            assert!(!should_random_branch(&beat, &graph, &config, &mut rng, &mut state, false));
        }
        assert!(state.cur_random_branch_chance <= config.max_random_branch_chance);
    }
}
