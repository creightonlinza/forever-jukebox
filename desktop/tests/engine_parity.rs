//! Parity tests: run the Rust port against the language-neutral cases in
//! `test-fixtures/engine-parity/`, which the TypeScript engine also asserts on.

use std::path::PathBuf;

use forever_jukebox_desktop::engine::graph::build_jump_graph_with_edges;
use forever_jukebox_desktop::engine::types::{Beat, Edge, JukeboxConfig, TrackAnalysis};
use serde_json::Value;

fn fixture(name: &str) -> Value {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("test-fixtures")
        .join("engine-parity")
        .join(name);
    let text = std::fs::read_to_string(&path)
        .unwrap_or_else(|err| panic!("cannot read {}: {err}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|err| panic!("cannot parse {}: {err}", path.display()))
}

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

fn config_from(case: &Value) -> JukeboxConfig {
    let config = &case["config"];
    let mut resolved = JukeboxConfig::default();
    if let Some(value) = config.get("currentThreshold").and_then(Value::as_f64) {
        resolved.current_threshold = value;
    }
    if let Some(value) = config.get("minLongBranch").and_then(Value::as_u64) {
        resolved.min_long_branch = value as usize;
    }
    if let Some(value) = config.get("justBackwards").and_then(Value::as_bool) {
        resolved.just_backwards = value;
    }
    if let Some(value) = config.get("justLongBranches").and_then(Value::as_bool) {
        resolved.just_long_branches = value;
    }
    if let Some(value) = config.get("removeSequentialBranches").and_then(Value::as_bool) {
        resolved.remove_sequential_branches = value;
    }
    if let Some(value) = config.get("maxBranches").and_then(Value::as_u64) {
        resolved.max_branches = value as usize;
    }
    if let Some(value) = config.get("maxBranchThreshold").and_then(Value::as_f64) {
        resolved.max_branch_threshold = value;
    }
    resolved
}

/// Build the analysis a case describes: `beats` is either a count or a list of
/// `{start, duration}` objects, and `edges` is a list of `[src, dest, distance]`.
fn analysis_for(case: &Value) -> (TrackAnalysis, Vec<Edge>) {
    let mut analysis = TrackAnalysis::default();
    match &case["beats"] {
        Value::Number(count) => analysis.beats = beats(count.as_u64().unwrap_or(0) as usize),
        Value::Array(items) => {
            analysis.beats = items
                .iter()
                .enumerate()
                .map(|(index, item)| Beat {
                    start: item.get("start").and_then(Value::as_f64).unwrap_or(index as f64),
                    duration: item.get("duration").and_then(Value::as_f64).unwrap_or(1.0),
                    which: index,
                    index_in_parent: Some(index % 4),
                    ..Default::default()
                })
                .collect();
        }
        _ => panic!("unexpected `beats` field"),
    }

    let mut edges = Vec::new();
    if let Some(items) = case["edges"].as_array() {
        for item in items {
            let tuple = item.as_array().expect("edge tuple");
            let src = tuple[0].as_u64().expect("edge src") as usize;
            let dest = tuple[1].as_u64().expect("edge dest") as usize;
            let distance = tuple[2].as_f64().expect("edge distance");
            let id = edges.len();
            edges.push(Edge {
                id,
                src,
                dest,
                distance,
                deleted: false,
            });
            if let Some(beat) = analysis.beats.get_mut(src) {
                beat.all_neighbors.push(id);
            }
        }
    }
    (analysis, edges)
}

#[test]
fn builds_a_real_graph_when_a_sample_analysis_is_available() {
    let Some(path) = std::env::var_os("FJ_SAMPLE_ANALYSIS") else {
        return;
    };
    let text = std::fs::read_to_string(path).expect("read analysis");
    let value: Value = serde_json::from_str(&text).expect("parse analysis json");
    let payload = value.get("result").cloned().unwrap_or(value);
    let mut analysis =
        forever_jukebox_desktop::engine::analysis::normalize_analysis(&payload).expect("normalize");

    let beats = analysis.beats.len();
    assert!(beats > 100, "expected a real track, got {beats} beats");
    assert!(
        analysis.beats.iter().any(|beat| !beat.overlapping_segments.is_empty()),
        "beats should link to segments"
    );

    let graph = forever_jukebox_desktop::engine::graph::build_jump_graph(
        &mut analysis,
        &JukeboxConfig::default(),
    );
    assert!(!graph.all_edges.is_empty(), "graph should have edges");
    assert!(
        graph.last_branch_point >= 0,
        "a real track should have a branch point, got {}",
        graph.last_branch_point
    );
    assert!(
        analysis.beats.iter().any(|beat| !beat.neighbors.is_empty()),
        "beats should expose active branches"
    );
}

#[test]
fn graph_output_cases_match_the_typescript_engine() {
    let document = fixture("graph-output-cases.json");
    let cases = document["cases"].as_array().expect("cases");
    assert!(!cases.is_empty(), "no graph cases");

    let mut failures = Vec::new();
    for case in cases {
        let id = case["id"].as_str().unwrap_or("?").to_string();
        let config = config_from(case);
        let (mut analysis, edges) = analysis_for(case);
        let graph = build_jump_graph_with_edges(&mut analysis, edges, &config);
        let expected = &case["expected"]["graph"];

        let mut problems = Vec::new();
        if let Some(value) = expected.get("computedThreshold").and_then(Value::as_f64) {
            if (graph.computed_threshold - value).abs() > 1e-4 {
                problems.push(format!(
                    "computedThreshold {} != {value}",
                    graph.computed_threshold
                ));
            }
        }
        if let Some(value) = expected.get("currentThreshold").and_then(Value::as_f64) {
            if (graph.current_threshold - value).abs() > 1e-4 {
                problems.push(format!(
                    "currentThreshold {} != {value}",
                    graph.current_threshold
                ));
            }
        }
        if let Some(value) = expected.get("lastBranchPoint").and_then(Value::as_i64) {
            if graph.last_branch_point != value {
                problems.push(format!(
                    "lastBranchPoint {} != {value}",
                    graph.last_branch_point
                ));
            }
        }
        if let Some(value) = expected.get("totalBeats").and_then(Value::as_u64) {
            if graph.total_beats != value as usize {
                problems.push(format!("totalBeats {} != {value}", graph.total_beats));
            }
        }
        if let Some(value) = expected.get("longestReach").and_then(Value::as_f64) {
            if (graph.longest_reach - value).abs() > 1e-3 {
                problems.push(format!("longestReach {} != {value}", graph.longest_reach));
            }
        }
        if let Some(value) = expected.get("allEdgesCount").and_then(Value::as_u64) {
            if graph.all_edges.len() != value as usize {
                problems.push(format!(
                    "allEdgesCount {} != {value}",
                    graph.all_edges.len()
                ));
            }
        }
        if let Some(active) = case["expected"]["activeEdges"].as_array() {
            let actual: Vec<(usize, usize)> = analysis
                .beats
                .iter()
                .flat_map(|beat| beat.neighbors.iter().map(move |id| (beat.which, *id)))
                .map(|(src, id)| (src, graph.all_edges[id].dest))
                .collect();
            let mut actual = actual;
            let mut expected_pairs: Vec<(usize, usize)> = active
                .iter()
                .map(|item| {
                    let tuple = item.as_array().expect("active edge tuple");
                    (
                        tuple[0].as_u64().expect("src") as usize,
                        tuple[1].as_u64().expect("dest") as usize,
                    )
                })
                .collect();
            actual.sort();
            expected_pairs.sort();
            if actual != expected_pairs {
                problems.push(format!("activeEdges {actual:?} != {expected_pairs:?}"));
            }
        }
        if !problems.is_empty() {
            failures.push(format!("{id}: {}", problems.join("; ")));
        }
    }

    assert!(
        failures.is_empty(),
        "{} of {} graph cases failed:\n{}",
        failures.len(),
        cases.len(),
        failures.join("\n")
    );
}
