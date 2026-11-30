//! Persisted desktop settings (`%APPDATA%\forever-jukebox-desktop\config.json`
//! on Windows, the XDG config dir elsewhere).

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::engine::types::JukeboxConfig;
use crate::ui::theme::ThemeName;

pub const DEFAULT_SERVER_URL: &str = "https://foreverjukebox.com";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    pub server_url: String,
    pub volume: f32,
    pub theme: ThemeName,
    pub random_mode: String,
    pub seed: u64,
    pub jukebox: JukeboxConfig,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            server_url: DEFAULT_SERVER_URL.to_string(),
            volume: 0.8,
            theme: ThemeName::Dark,
            random_mode: "random".to_string(),
            seed: 1,
            jukebox: JukeboxConfig::default(),
        }
    }
}

impl Config {
    pub fn path() -> PathBuf {
        directories::ProjectDirs::from("", "", "forever-jukebox-desktop")
            .map(|dirs| dirs.config_dir().join("config.json"))
            .unwrap_or_else(|| PathBuf::from("forever-jukebox-desktop.json"))
    }

    /// Load the config, falling back to defaults for a missing or unreadable file.
    pub fn load() -> Self {
        let path = Self::path();
        match std::fs::read_to_string(&path) {
            Ok(text) => serde_json::from_str(&text).unwrap_or_else(|err| {
                eprintln!(
                    "config {} is invalid ({err}); using defaults",
                    path.display()
                );
                Self::default()
            }),
            Err(_) => Self::default(),
        }
    }

    pub fn save(&self) -> anyhow::Result<()> {
        let path = Self::path();
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let text = serde_json::to_string_pretty(self)?;
        std::fs::write(&path, text)?;
        Ok(())
    }
}
