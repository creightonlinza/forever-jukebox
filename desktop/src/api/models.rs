//! Response models for the Forever Jukebox HTTP API.
//!
//! Field names match the JSON the API returns (`api/api/models.py`); most are
//! optional because older or partial deployments omit them.

use serde::{Deserialize, Serialize};

use crate::engine::types::TrackMeta;

#[derive(Clone, Debug, Default, Deserialize)]
pub struct TopSongItem {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub source_id: Option<String>,
    #[serde(default)]
    pub source_provider: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub play_count: Option<i64>,
}

impl TopSongItem {
    pub fn job_id(&self) -> Option<&str> {
        self.id.as_deref()
    }

    pub fn meta(&self) -> TrackMeta {
        TrackMeta {
            title: self.title.clone(),
            artist: self.artist.clone(),
            duration: None,
            tempo: None,
            time_signature: None,
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct TopSongsResponse {
    #[serde(default)]
    pub items: Vec<TopSongItem>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct AppConfig {
    #[serde(default)]
    pub allow_user_upload: bool,
    #[serde(default)]
    pub allow_user_url: bool,
    #[serde(default)]
    pub allow_favorites_sync: bool,
    #[serde(default)]
    pub allow_track_reports: bool,
    #[serde(default)]
    pub max_upload_size: Option<i64>,
    #[serde(default)]
    pub allowed_upload_exts: Option<Vec<String>>,
    #[serde(default)]
    pub max_track_length: Option<f64>,
    #[serde(default)]
    pub max_favorites: i64,
    #[serde(default)]
    pub hosted_by_name: Option<String>,
    #[serde(default)]
    pub hosted_by_url: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct YoutubeItem {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub duration: Option<f64>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct YoutubeSearchResponse {
    #[serde(default)]
    pub items: Vec<YoutubeItem>,
}

/// One row of `/api/analysis/{job_id}` or `/api/jobs/{job_id}`.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct JobResponse {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub source_id: Option<String>,
    #[serde(default)]
    pub source_provider: Option<String>,
    #[serde(default)]
    pub created_at: Option<String>,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub progress: Option<f64>,
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub error_code: Option<String>,
    #[serde(default)]
    pub result: Option<serde_json::Value>,
    #[serde(default)]
    pub track: Option<TrackMeta>,
}

impl JobResponse {
    pub fn is_complete(&self) -> bool {
        self.status == "complete" && self.result.is_some()
    }

    pub fn is_failed(&self) -> bool {
        self.status == "failed"
    }
}

/// `/api/plays/{job_id}` response.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct PlayCountResponse {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub play_count: Option<i64>,
}

/// Body for `POST /api/analysis/youtube`.
#[derive(Clone, Debug, Serialize)]
pub struct YoutubeJobRequest<'a> {
    pub video_id: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<&'a str>,
}
