//! Blocking HTTP client for a Forever Jukebox server.
//!
//! Every call is synchronous; the UI drives them from worker threads and
//! receives results over a channel (see `app`). Keeping the client blocking
//! avoids an async runtime in the desktop binary.

pub mod models;

use anyhow::{Context, Result};

use crate::engine::types::TrackAnalysis;
pub use models::*;

/// Parsed `/api/analysis/{job_id}` outcome.
#[derive(Clone, Debug)]
pub enum AnalysisOutcome {
    Complete {
        analysis: TrackAnalysis,
        track: Option<crate::engine::types::TrackMeta>,
    },
    InProgress {
        status: String,
        progress: Option<f64>,
        message: Option<String>,
    },
    Failed {
        error: String,
        error_code: Option<String>,
    },
}

pub struct ApiClient {
    base: String,
    http: reqwest::blocking::Client,
}

impl ApiClient {
    pub fn new(base_url: &str) -> Result<Self> {
        let base = base_url.trim_end_matches('/').to_string();
        let http = reqwest::blocking::Client::builder()
            .user_agent(concat!(
                "forever-jukebox-desktop/",
                env!("CARGO_PKG_VERSION")
            ))
            .timeout(std::time::Duration::from_secs(120))
            .build()
            .context("build http client")?;
        Ok(Self { base, http })
    }

    pub fn base_url(&self) -> &str {
        &self.base
    }

    fn url(&self, path: &str) -> String {
        format!("{}{}", self.base, path)
    }

    pub fn app_config(&self) -> Result<AppConfig> {
        let url = self.url("/api/app-config");
        Ok(self.http.get(url).send()?.error_for_status()?.json()?)
    }

    pub fn top(&self, limit: usize) -> Result<Vec<TopSongItem>> {
        let url = self.url(&format!("/api/top?limit={limit}"));
        let body: TopSongsResponse = self.http.get(url).send()?.error_for_status()?.json()?;
        Ok(body.items)
    }

    pub fn recent(&self, limit: usize) -> Result<Vec<TopSongItem>> {
        let url = self.url(&format!("/api/recent?limit={limit}"));
        let body: TopSongsResponse = self.http.get(url).send()?.error_for_status()?.json()?;
        Ok(body.items)
    }

    pub fn trending(&self, limit: usize) -> Result<Vec<TopSongItem>> {
        let url = self.url(&format!("/api/trending?limit={limit}"));
        let body: TopSongsResponse = self.http.get(url).send()?.error_for_status()?.json()?;
        Ok(body.items)
    }

    pub fn analysis(&self, job_id: &str) -> Result<AnalysisOutcome> {
        let url = self.url(&format!("/api/analysis/{job_id}"));
        let job: JobResponse = self.http.get(url).send()?.error_for_status()?.json()?;
        if job.is_complete() {
            let raw = job.result.clone().unwrap_or_default();
            let analysis = crate::engine::analysis::normalize_analysis(&raw)
                .map_err(|err| anyhow::anyhow!("analysis parse: {err}"))?;
            Ok(AnalysisOutcome::Complete {
                analysis,
                track: job.track.clone(),
            })
        } else if job.is_failed() {
            Ok(AnalysisOutcome::Failed {
                error: job.error.unwrap_or_else(|| "analysis failed".into()),
                error_code: job.error_code,
            })
        } else {
            Ok(AnalysisOutcome::InProgress {
                status: job.status,
                progress: job.progress,
                message: job.message,
            })
        }
    }

    pub fn audio(&self, job_id: &str) -> Result<Vec<u8>> {
        let url = self.url(&format!("/api/audio/{job_id}"));
        let bytes = self.http.get(url).send()?.error_for_status()?.bytes()?;
        Ok(bytes.to_vec())
    }

    pub fn search_youtube(&self, query: &str, target_duration: Option<f64>) -> Result<Vec<YoutubeItem>> {
        let mut url = self.url(&format!("/api/search/youtube?q={}", urlencode(query)));
        if let Some(duration) = target_duration {
            url.push_str(&format!("&target_duration={duration}"));
        }
        let body: YoutubeSearchResponse = self.http.get(url).send()?.error_for_status()?.json()?;
        Ok(body.items)
    }

    pub fn start_youtube_job(&self, video_id: &str, title: Option<&str>) -> Result<String> {
        let url = self.url("/api/analysis/youtube");
        let body = YoutubeJobRequest { video_id, title };
        let job: JobResponse = self
            .http
            .post(url)
            .json(&body)
            .send()?
            .error_for_status()?
            .json()?;
        job.id
            .ok_or_else(|| anyhow::anyhow!("server did not return a job id"))
    }

    pub fn record_play(&self, job_id: &str) -> Result<()> {
        let url = self.url(&format!("/api/plays/{job_id}"));
        self.http.post(url).send()?.error_for_status()?;
        Ok(())
    }
}

fn urlencode(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char)
            }
            b' ' => out.push('+'),
            other => out.push_str(&format!("%{other:02X}")),
        }
    }
    out
}
