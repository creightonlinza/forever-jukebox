//! Parse and normalize analysis JSON. Port of `engine/analysis.ts`.

use serde_json::{Map, Value};

use crate::engine::types::{Beat, Segment, TrackAnalysis, TrackMeta};

#[derive(Debug, Clone)]
pub struct AnalysisError(pub String);

impl std::fmt::Display for AnalysisError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for AnalysisError {}

fn err<T>(path: &str, what: &str) -> Result<T, AnalysisError> {
    Err(AnalysisError(format!("Expected {what} at {path}")))
}

fn object<'a>(value: &'a Value, path: &str) -> Result<&'a Map<String, Value>, AnalysisError> {
    value
        .as_object()
        .ok_or_else(|| AnalysisError(format!("Expected object at {path}")))
}

fn number(value: Option<&Value>, path: &str) -> Result<f64, AnalysisError> {
    match value {
        Some(Value::Number(num)) => num
            .as_f64()
            .filter(|value| !value.is_nan())
            .ok_or_else(|| AnalysisError(format!("Expected number at {path}"))),
        _ => err(path, "number"),
    }
}

fn number_or(value: Option<&Value>, fallback: f64) -> f64 {
    value
        .and_then(Value::as_f64)
        .filter(|value| !value.is_nan())
        .unwrap_or(fallback)
}

fn array<'a>(value: Option<&'a Value>, path: &str) -> Result<&'a Vec<Value>, AnalysisError> {
    match value {
        Some(Value::Array(items)) => Ok(items),
        _ => err(path, "array"),
    }
}

fn number_array(value: Option<&Value>, path: &str, min_len: usize) -> Result<Vec<f64>, AnalysisError> {
    let items = array(value, path)?;
    if items.len() < min_len {
        return Err(AnalysisError(format!(
            "Expected {min_len}+ numbers at {path}"
        )));
    }
    items
        .iter()
        .enumerate()
        .map(|(index, item)| number(Some(item), &format!("{path}[{index}]")))
        .collect()
}

fn parse_quantum_list(value: Option<&Value>, path: &str) -> Result<Vec<Beat>, AnalysisError> {
    let items = array(value, path)?;
    let mut quanta = Vec::with_capacity(items.len());
    for (index, item) in items.iter().enumerate() {
        let item_path = format!("{path}[{index}]");
        let obj = object(item, &item_path)?;
        quanta.push(Beat {
            start: number(obj.get("start"), &format!("{item_path}.start"))?,
            duration: number(obj.get("duration"), &format!("{item_path}.duration"))?,
            confidence: number_or(obj.get("confidence"), 0.0),
            which: index,
            ..Default::default()
        });
    }
    Ok(quanta)
}

fn parse_segments(value: Option<&Value>, path: &str) -> Result<Vec<Segment>, AnalysisError> {
    let items = array(value, path)?;
    let mut segments = Vec::with_capacity(items.len());
    for (index, item) in items.iter().enumerate() {
        let item_path = format!("{path}[{index}]");
        let obj = object(item, &item_path)?;
        segments.push(Segment {
            start: number(obj.get("start"), &format!("{item_path}.start"))?,
            duration: number(obj.get("duration"), &format!("{item_path}.duration"))?,
            confidence: number(obj.get("confidence"), &format!("{item_path}.confidence"))?,
            loudness_start: number(
                obj.get("loudness_start"),
                &format!("{item_path}.loudness_start"),
            )?,
            loudness_max: number(obj.get("loudness_max"), &format!("{item_path}.loudness_max"))?,
            loudness_max_time: number(
                obj.get("loudness_max_time"),
                &format!("{item_path}.loudness_max_time"),
            )?,
            pitches: number_array(obj.get("pitches"), &format!("{item_path}.pitches"), 12)?,
            timbre: number_array(obj.get("timbre"), &format!("{item_path}.timbre"), 12)?,
            which: index,
        });
    }
    Ok(segments)
}

fn parse_track_meta(value: Option<&Value>) -> Option<TrackMeta> {
    let obj = value?.as_object()?;
    let text = |key: &str| {
        obj.get(key)
            .filter(|value| !value.is_null())
            .map(|value| match value {
                Value::String(text) => text.clone(),
                other => other.to_string(),
            })
    };
    Some(TrackMeta {
        duration: obj.get("duration").and_then(Value::as_f64),
        tempo: obj.get("tempo").and_then(Value::as_f64),
        time_signature: obj.get("time_signature").and_then(Value::as_f64),
        title: text("title"),
        artist: text("artist"),
    })
}

/// Parse a `/api/analysis/{id}` `result` payload into a linked `TrackAnalysis`.
pub fn parse_analysis(value: &Value) -> Result<TrackAnalysis, AnalysisError> {
    let data = object(value, "analysis")?;
    // The API wraps the analysis under `analysis` for some responses and
    // returns it inline for others; mirror `resolveAnalysisRoot`.
    let root = match data.get("analysis") {
        Some(Value::Object(inner)) if inner.contains_key("beats") => inner,
        _ => data,
    };

    Ok(TrackAnalysis {
        sections: parse_quantum_list(root.get("sections"), "sections")?,
        bars: parse_quantum_list(root.get("bars"), "bars")?,
        beats: parse_quantum_list(root.get("beats"), "beats")?,
        tatums: parse_quantum_list(root.get("tatums"), "tatums")?,
        segments: parse_segments(root.get("segments"), "segments")?,
        track: parse_track_meta(data.get("track")),
    })
}

/// `connectQuanta`: assign each child to the parent whose window contains it.
fn connect_quanta(parents: &mut Vec<Beat>, children: &mut Vec<Beat>) {
    let mut last = 0usize;
    for parent_index in 0..parents.len() {
        let (parent_start, parent_duration) = {
            parents[parent_index].children.clear();
            let parent = &parents[parent_index];
            (parent.start, parent.duration)
        };
        for child_index in last..children.len() {
            let child_start = children[child_index].start;
            if child_start >= parent_start && child_start < parent_start + parent_duration {
                let position = parents[parent_index].children.len();
                children[child_index].parent = Some(parent_index);
                children[child_index].index_in_parent = Some(position);
                parents[parent_index].children.push(child_index);
                last = child_index;
            } else if child_start > parent_start {
                break;
            }
        }
    }
}

/// `connectFirstOverlappingSegment`: the first segment starting at/after each quantum.
fn connect_first_overlapping_segment(quanta: &mut [Beat], segments: &[Segment]) {
    let mut last = 0usize;
    for quantum in quanta.iter_mut() {
        for (index, segment) in segments.iter().enumerate().skip(last) {
            if segment.start >= quantum.start {
                quantum.oseg = Some(index);
                last = index;
                break;
            }
        }
    }
}

/// `connectAllOverlappingSegments`: every segment overlapping the quantum window.
fn connect_all_overlapping_segments(quanta: &mut [Beat], segments: &[Segment]) {
    let mut last = 0usize;
    for quantum in quanta.iter_mut() {
        quantum.overlapping_segments.clear();
        for (index, segment) in segments.iter().enumerate().skip(last) {
            if segment.start + segment.duration < quantum.start {
                continue;
            }
            if segment.start > quantum.start + quantum.duration {
                break;
            }
            last = index;
            quantum.overlapping_segments.push(index);
        }
    }
}

/// Parse and run the normalization pass (neighbors, parents, segments).
pub fn normalize_analysis(value: &Value) -> Result<TrackAnalysis, AnalysisError> {
    let mut analysis = parse_analysis(value)?;
    let segments = analysis.segments.clone();

    connect_quanta(&mut analysis.sections, &mut analysis.bars);
    connect_quanta(&mut analysis.bars, &mut analysis.beats);
    connect_quanta(&mut analysis.beats, &mut analysis.tatums);

    connect_first_overlapping_segment(&mut analysis.bars, &segments);
    connect_first_overlapping_segment(&mut analysis.beats, &segments);
    connect_first_overlapping_segment(&mut analysis.tatums, &segments);

    connect_all_overlapping_segments(&mut analysis.bars, &segments);
    connect_all_overlapping_segments(&mut analysis.beats, &segments);
    connect_all_overlapping_segments(&mut analysis.tatums, &segments);

    Ok(analysis)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_and_links_a_minimal_analysis() {
        let value = json!({
            "track": { "title": "T", "artist": "A", "duration": 8.0 },
            "sections": [{ "start": 0.0, "duration": 8.0 }],
            "bars": [{ "start": 0.0, "duration": 4.0 }, { "start": 4.0, "duration": 4.0 }],
            "beats": [
                { "start": 0.0, "duration": 0.5 },
                { "start": 0.5, "duration": 0.5 },
                { "start": 4.0, "duration": 0.5 }
            ],
            "tatums": [{ "start": 0.0, "duration": 0.25 }],
            "segments": [{
                "start": 0.0, "duration": 1.0, "confidence": 0.5,
                "loudness_start": -10.0, "loudness_max": -5.0, "loudness_max_time": 0.1,
                "pitches": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0], "timbre": [0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0, 11.0]
            }]
        });
        let analysis = normalize_analysis(&value).expect("parse");
        assert_eq!(analysis.beats.len(), 3);
        assert_eq!(analysis.beats[0].parent, Some(0));
        assert_eq!(analysis.beats[2].parent, Some(1));
        assert_eq!(analysis.bars[0].children, vec![0, 1]);
        assert_eq!(analysis.bars[1].children, vec![2]);
        assert_eq!(analysis.beats[0].oseg, Some(0));
        assert_eq!(analysis.beats[0].overlapping_segments, vec![0]);
        assert_eq!(analysis.track.expect("meta").title.as_deref(), Some("T"));
    }

    #[test]
    fn rejects_a_non_object_payload() {
        assert!(parse_analysis(&json!([])).is_err());
    }
}
