//! Forever Jukebox desktop client.
//!
//! A native Rust GUI for a Forever Jukebox server: it talks to the same
//! `/api` endpoints the web UI uses, re-implements the jukebox branching
//! engine (`packages/shared/src/engine`) natively, and renders the beat graph
//! with egui.

pub mod api;
pub mod app;
pub mod audio;
pub mod config;
pub mod engine;
pub mod ui;

/// Product name shown in the window title and the header logo.
pub const APP_NAME: &str = "Forever Jukebox";
