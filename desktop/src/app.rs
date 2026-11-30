//! eframe application: window chrome, routing between screens, worker
//! plumbing, and the per-frame tick that drives the engine.

use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Arc;

use crate::api::models::{AppConfig, TopSongItem, YoutubeItem};
use crate::api::{AnalysisOutcome, ApiClient};
use crate::audio::{self, DecodedTrack, PlayerHandle};
use crate::config::Config;
use crate::engine::beat_colors::{self, Rgb};
use crate::engine::types::{TrackAnalysis, TrackMeta};
use crate::engine::JukeboxEngine;
use crate::ui::theme::Theme;
use crate::ui::viz::VizLayout;
use crate::ui::{header, player, search, settings, tracks, tuning};

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Screen {
    #[default]
    Tracks,
    Search,
    Listen,
}

pub struct DesktopApp {
    config: Config,
    theme: Theme,
    screen: Screen,

    client: Arc<ApiClient>,
    app_config: Option<AppConfig>,
    conn_error: Option<String>,

    top_tracks: Vec<tracks::TrackRow>,
    tracks_loading: bool,
    tracks_error: Option<String>,
    selected_track: Option<usize>,

    search_query: String,
    search_results: Vec<YoutubeItem>,
    search_loading: bool,
    search_error: Option<String>,

    status: String,
    status_is_error: bool,
    meta: Option<TrackMeta>,
    engine: Option<JukeboxEngine>,
    beat_colors: Vec<Rgb>,
    layout: VizLayout,
    tuning_open: bool,
    settings_open: bool,
    volume: f32,

    tx: Sender<WorkerMsg>,
    rx: Receiver<WorkerMsg>,
}

/// Results posted from worker threads back to the UI.
enum WorkerMsg {
    AppConfig(Result<AppConfig, String>),
    Tracks(Result<Vec<TopSongItem>, String>),
    Search(Result<Vec<YoutubeItem>, String>),
    Progress(String),
    TrackReady {
        meta: TrackMeta,
        analysis: TrackAnalysis,
        audio: DecodedTrack,
    },
    Failed(String),
}

impl DesktopApp {
    pub fn new(
        cc: &eframe::CreationContext<'_>,
        config: Config,
        startup_track: Option<String>,
    ) -> Self {
        let theme = Theme::get(config.theme);
        crate::ui::fonts::install(&cc.egui_ctx);
        theme.apply(&cc.egui_ctx);
        let (tx, rx) = mpsc::channel();
        let client = Arc::new(
            ApiClient::new(&config.server_url)
                .unwrap_or_else(|_| ApiClient::new(crate::config::DEFAULT_SERVER_URL).unwrap()),
        );
        let mut app = Self {
            volume: config.volume,
            theme,
            screen: Screen::default(),
            client,
            app_config: None,
            conn_error: None,
            top_tracks: Vec::new(),
            tracks_loading: true,
            tracks_error: None,
            selected_track: None,
            search_query: String::new(),
            search_results: Vec::new(),
            search_loading: false,
            search_error: None,
            status: "Connecting…".to_string(),
            status_is_error: false,
            meta: None,
            engine: None,
            beat_colors: Vec::new(),
            layout: VizLayout::default(),
            tuning_open: false,
            settings_open: false,
            config,
            tx,
            rx,
        };
        app.refresh();
        if let Some(job_id) = startup_track {
            app.load_track(job_id);
        }
        app
    }

    fn refresh(&mut self) {
        self.tracks_loading = true;
        self.tracks_error = None;
        let client = self.client.clone();
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let _ = tx.send(WorkerMsg::AppConfig(
                client.app_config().map_err(|err| err.to_string()),
            ));
            let _ = tx.send(WorkerMsg::Tracks(
                client.top(25).map_err(|err| err.to_string()),
            ));
        });
    }

    fn reconnect(&mut self) {
        match ApiClient::new(&self.config.server_url) {
            Ok(client) => {
                self.client = Arc::new(client);
                self.conn_error = None;
                self.top_tracks.clear();
                self.selected_track = None;
                self.refresh();
            }
            Err(err) => self.conn_error = Some(err.to_string()),
        }
        let _ = self.config.save();
    }

    fn load_track(&mut self, job_id: String) {
        self.status = "Fetching analysis…".to_string();
        self.status_is_error = false;
        self.screen = Screen::Listen;
        let client = self.client.clone();
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let outcome = match poll_analysis(&client, &job_id, &tx) {
                Ok(Some(outcome)) => outcome,
                Ok(None) => {
                    let _ = tx.send(WorkerMsg::Failed("Analysis did not finish".into()));
                    return;
                }
                Err(err) => {
                    let _ = tx.send(WorkerMsg::Failed(err));
                    return;
                }
            };
            let (analysis, track) = match outcome {
                AnalysisOutcome::Complete { analysis, track } => (analysis, track),
                AnalysisOutcome::Failed { error, .. } => {
                    let _ = tx.send(WorkerMsg::Failed(error));
                    return;
                }
                AnalysisOutcome::InProgress { status, .. } => {
                    let _ = tx.send(WorkerMsg::Failed(format!("Analysis {status}")));
                    return;
                }
            };
            fetch_and_play(&client, &tx, &job_id, analysis, track);
        });
    }

    fn start_youtube_job(&mut self, item: &YoutubeItem) {
        self.status = format!("Queueing {}…", item.title);
        self.status_is_error = false;
        self.screen = Screen::Listen;
        let client = self.client.clone();
        let tx = self.tx.clone();
        let video_id = item.id.clone();
        let title = item.title.clone();
        std::thread::spawn(move || match client.start_youtube_job(&video_id, Some(&title)) {
            Ok(job_id) => {
                let _ = tx.send(WorkerMsg::Progress(format!("Analyzing {title}…")));
                match poll_analysis(&client, &job_id, &tx) {
                    Ok(Some(AnalysisOutcome::Complete { analysis, track })) => {
                        fetch_and_play(&client, &tx, &job_id, analysis, track);
                    }
                    Ok(Some(AnalysisOutcome::Failed { error, .. })) => {
                        let _ = tx.send(WorkerMsg::Failed(error));
                    }
                    Ok(_) => {
                        let _ = tx.send(WorkerMsg::Failed("Analysis did not finish".into()));
                    }
                    Err(err) => {
                        let _ = tx.send(WorkerMsg::Failed(err));
                    }
                }
            }
            Err(err) => {
                let _ = tx.send(WorkerMsg::Failed(format!("Could not start job: {err}")));
            }
        });
    }

    fn search(&mut self) {
        let query = self.search_query.trim().to_string();
        if query.is_empty() {
            return;
        }
        self.search_loading = true;
        self.search_error = None;
        let client = self.client.clone();
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let result = client
                .search_youtube(&query, None)
                .map_err(|err| err.to_string());
            let _ = tx.send(WorkerMsg::Search(result));
        });
    }

    fn handle_worker(&mut self) {
        while let Ok(message) = self.rx.try_recv() {
            match message {
                WorkerMsg::AppConfig(Ok(config)) => {
                    self.app_config = Some(config);
                    self.conn_error = None;
                }
                WorkerMsg::AppConfig(Err(err)) => self.conn_error = Some(err),
                WorkerMsg::Tracks(Ok(items)) => {
                    self.top_tracks = items.iter().map(tracks::TrackRow::from_item).collect();
                    self.tracks_loading = false;
                    self.tracks_error = None;
                    self.status = format!("{} tracks on server", self.top_tracks.len());
                    self.status_is_error = false;
                }
                WorkerMsg::Tracks(Err(err)) => {
                    self.tracks_loading = false;
                    self.tracks_error = Some(err);
                }
                WorkerMsg::Search(Ok(items)) => {
                    self.search_results = items;
                    self.search_loading = false;
                    self.search_error = None;
                }
                WorkerMsg::Search(Err(err)) => {
                    self.search_loading = false;
                    self.search_error = Some(err);
                }
                WorkerMsg::Progress(text) => {
                    self.status = text;
                    self.status_is_error = false;
                }
                WorkerMsg::Failed(err) => {
                    self.status = err;
                    self.status_is_error = true;
                }
                WorkerMsg::TrackReady {
                    meta,
                    analysis,
                    audio,
                } => self.on_track_ready(meta, analysis, audio),
            }
        }
    }

    fn on_track_ready(&mut self, mut meta: TrackMeta, analysis: TrackAnalysis, audio: DecodedTrack) {
        // The API item and the analysis both carry title/artist; use whichever
        // has them so the header never falls back to "Nothing playing".
        if let Some(track) = analysis.track.as_ref() {
            if meta.title.is_none() {
                meta.title = track.title.clone();
            }
            if meta.artist.is_none() {
                meta.artist = track.artist.clone();
            }
            if meta.duration.is_none() {
                meta.duration = track.duration;
            }
        }
        let duration = audio.duration_seconds();
        match PlayerHandle::new() {
            Ok(mut handle) => {
                handle.set_volume(self.volume);
                handle.load(audio);
                let mut engine = JukeboxEngine::new(Box::new(handle), self.config.jukebox.clone());
                engine.set_analysis(analysis);
                engine.start();
                self.beat_colors = engine
                    .analysis
                    .as_ref()
                    .map(beat_colors::compute_beat_colors)
                    .unwrap_or_default();
                self.engine = Some(engine);
                self.meta = Some(meta);
                self.status = format!("Playing · {}", player::format_clock(duration));
                self.status_is_error = false;
            }
            Err(err) => {
                self.status = format!("No audio output: {err}");
                self.status_is_error = true;
            }
        }
    }

    fn toggle_play(&mut self) {
        if let Some(engine) = self.engine.as_mut() {
            if engine.player.is_playing() {
                engine.player.pause();
            } else {
                engine.player.play();
            }
        }
    }

    fn rebuild_graph(&mut self) {
        if let Some(engine) = self.engine.as_mut() {
            engine.config = self.config.jukebox.clone();
            engine.rebuild();
        }
        let _ = self.config.save();
    }

    fn draw_header(&mut self, ctx: &egui::Context) {
        let server_label = self
            .client
            .base_url()
            .trim_start_matches("https://")
            .trim_start_matches("http://")
            .to_string();
        let mut go = None;
        let mut open_settings = false;
        egui::TopBottomPanel::top("header")
            .frame(
                egui::Frame::new()
                    .fill(self.theme.surface_hero)
                    .inner_margin(egui::Margin::symmetric(16, 8))
                    .stroke(egui::Stroke::new(1.0_f32, self.theme.border_hero)),
            )
            .show(ctx, |ui| {
                match header::draw(ui, &self.theme, self.screen, &server_label) {
                    header::HeaderAction::Go(screen) => go = Some(screen),
                    header::HeaderAction::OpenSettings => open_settings = true,
                    header::HeaderAction::None => {}
                }
            });
        if let Some(screen) = go {
            self.screen = screen;
        }
        if open_settings {
            self.settings_open = true;
        }
    }

    fn draw_tracks(&mut self, ui: &mut egui::Ui) {
        ui.add_space(10.0);
        ui.label(
            egui::RichText::new("Top Tracks")
                .color(self.theme.text)
                .size(22.0)
                .strong(),
        );
        ui.add_space(8.0);
        let selected = self.selected_track;
        if let Some(index) = tracks::draw(
            ui,
            &self.theme,
            &self.top_tracks,
            self.tracks_loading,
            self.tracks_error.as_deref(),
            selected,
        ) {
            self.selected_track = Some(index);
            if let Some(job_id) = self.top_tracks[index].job_id.clone() {
                self.load_track(job_id);
            }
        }
    }

    fn draw_search(&mut self, ui: &mut egui::Ui) {
        ui.add_space(10.0);
        ui.label(
            egui::RichText::new("Search")
                .color(self.theme.text)
                .size(22.0)
                .strong(),
        );
        ui.add_space(8.0);
        let enabled = self
            .app_config
            .as_ref()
            .map(|config| config.allow_user_url || config.allow_user_upload)
            .unwrap_or(false);
        let action = search::draw(
            ui,
            &self.theme,
            search::SearchView {
                query: &mut self.search_query,
                results: &self.search_results,
                loading: self.search_loading,
                error: self.search_error.as_deref(),
                enabled,
            },
        );
        match action {
            search::SearchAction::Submit => self.search(),
            search::SearchAction::Pick(index) => {
                if let Some(item) = self.search_results.get(index).cloned() {
                    self.start_youtube_job(&item);
                }
            }
            search::SearchAction::None => {}
        }
    }

    fn draw_listen(&mut self, ui: &mut egui::Ui) {
        ui.add_space(10.0);
        let (title, artist) = self
            .meta
            .as_ref()
            .map(|meta| {
                (
                    meta.title.clone().unwrap_or_else(|| "Nothing playing".into()),
                    meta.artist.clone().unwrap_or_default(),
                )
            })
            .unwrap_or_else(|| ("Nothing playing".to_string(), String::new()));

        let (current_beat, total_beats, listen_time, playing, branch_count) = match &self.engine {
            Some(engine) => (
                engine.state.current_beat_index,
                engine
                    .analysis
                    .as_ref()
                    .map(|analysis| analysis.beats.len())
                    .unwrap_or(0),
                engine.player.current_time(),
                engine.player.is_playing(),
                engine
                    .graph
                    .as_ref()
                    .map(|graph| graph.all_edges.iter().filter(|edge| !edge.deleted).count())
                    .unwrap_or(0),
            ),
            None => (0, 0, 0.0, false, 0),
        };

        let detail = self
            .selected_track
            .and_then(|index| self.top_tracks.get(index))
            .map(|row| row.detail.clone())
            .unwrap_or_default();

        let (beats, edges) = match &self.engine {
            Some(engine) => match (&engine.analysis, &engine.graph) {
                (Some(analysis), Some(graph)) => (
                    analysis.beats.clone(),
                    graph
                        .all_edges
                        .iter()
                        .filter(|edge| !edge.deleted)
                        .cloned()
                        .collect::<Vec<_>>(),
                ),
                _ => (Vec::new(), Vec::new()),
            },
            None => (Vec::new(), Vec::new()),
        };

        let mut view = player::PlayerView {
            title,
            artist,
            detail,
            status: self.status.clone(),
            is_error: self.status_is_error,
            layout: self.layout,
            viz: if beats.is_empty() {
                None
            } else {
                Some(player::VizData {
                    beats: &beats,
                    edges: &edges,
                    colors: &self.beat_colors,
                })
            },
            current_beat,
            listen_time,
            total_beats,
            playing,
            volume: self.volume,
            tuning_open: self.tuning_open,
        };
        let action = player::draw(ui, &self.theme, &mut view);
        match action {
            player::PlayerAction::TogglePlay => self.toggle_play(),
            player::PlayerAction::Fullscreen => {
                let is_fullscreen =
                    ui.ctx().input(|input| input.viewport().fullscreen.unwrap_or(false));
                ui.ctx()
                    .send_viewport_cmd(egui::ViewportCommand::Fullscreen(!is_fullscreen));
            }
            player::PlayerAction::Layout(layout) => self.layout = layout,
            player::PlayerAction::Volume(volume) => {
                self.volume = volume;
                self.config.volume = volume;
            }
            player::PlayerAction::ToggleTuning => self.tuning_open = !self.tuning_open,
            player::PlayerAction::None => {}
        }

        let _ = branch_count;
    }

    fn draw_tuning(&mut self, ctx: &egui::Context) {
        if !self.tuning_open {
            return;
        }
        let (state, branch_count) = match &self.engine {
            Some(engine) => (
                engine.state.clone(),
                engine
                    .graph
                    .as_ref()
                    .map(|graph| graph.all_edges.iter().filter(|edge| !edge.deleted).count())
                    .unwrap_or(0),
            ),
            None => (Default::default(), 0),
        };
        let mut changed = false;
        egui::SidePanel::right("tuning")
            .resizable(false)
            .exact_width(300.0)
            .frame(
                egui::Frame::new()
                    .fill(self.theme.surface_panel)
                    .inner_margin(egui::Margin::same(14)),
            )
            .show(ctx, |ui| {
                changed = tuning::draw(
                    ui,
                    &self.theme,
                    &mut self.config.jukebox,
                    &state,
                    branch_count,
                );
            });
        if changed {
            self.rebuild_graph();
        }
    }

    fn handle_keys(&mut self, ctx: &egui::Context) {
        if ctx.wants_keyboard_input() {
            return;
        }
        let (space, fullscreen, escape) = ctx.input(|input| {
            (
                input.key_pressed(egui::Key::Space),
                input.key_pressed(egui::Key::F),
                input.key_pressed(egui::Key::Escape),
            )
        });
        if space {
            self.toggle_play();
        }
        if fullscreen {
            let is_fullscreen = ctx.input(|input| input.viewport().fullscreen.unwrap_or(false));
            ctx.send_viewport_cmd(egui::ViewportCommand::Fullscreen(!is_fullscreen));
        }
        if escape {
            self.settings_open = false;
            self.tuning_open = false;
        }
    }
}

fn fetch_and_play(
    client: &ApiClient,
    tx: &Sender<WorkerMsg>,
    job_id: &str,
    analysis: TrackAnalysis,
    track: Option<TrackMeta>,
) {
    let _ = tx.send(WorkerMsg::Progress("Downloading audio…".into()));
    let bytes = match client.audio(job_id) {
        Ok(bytes) => bytes,
        Err(err) => {
            let _ = tx.send(WorkerMsg::Failed(format!("Audio download failed: {err}")));
            return;
        }
    };
    let _ = tx.send(WorkerMsg::Progress("Decoding audio…".into()));
    match audio::decode_bytes(&bytes) {
        Ok(audio) => {
            let _ = tx.send(WorkerMsg::TrackReady {
                meta: track.unwrap_or_default(),
                analysis,
                audio,
            });
        }
        Err(err) => {
            let _ = tx.send(WorkerMsg::Failed(format!("Audio decode failed: {err}")));
        }
    }
}

fn poll_analysis(
    client: &ApiClient,
    job_id: &str,
    tx: &Sender<WorkerMsg>,
) -> Result<Option<AnalysisOutcome>, String> {
    for _ in 0..300 {
        match client.analysis(job_id) {
            Ok(AnalysisOutcome::InProgress {
                status, progress, ..
            }) => {
                let text = match progress {
                    Some(progress) => format!("{status} · {:.0}%", progress * 100.0),
                    None => status,
                };
                let _ = tx.send(WorkerMsg::Progress(text));
                std::thread::sleep(std::time::Duration::from_millis(1200));
            }
            Ok(other) => return Ok(Some(other)),
            Err(err) => return Err(err.to_string()),
        }
    }
    Ok(None)
}

impl eframe::App for DesktopApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        self.handle_worker();
        self.handle_keys(ctx);
        if let Some(engine) = self.engine.as_mut() {
            engine.tick();
            if engine.player.is_playing() {
                ctx.request_repaint_after(std::time::Duration::from_millis(16));
            }
        }

        self.draw_header(ctx);
        self.draw_tuning(ctx);

        egui::CentralPanel::default()
            .frame(
                egui::Frame::new()
                    .fill(self.theme.bg)
                    .inner_margin(egui::Margin::symmetric(18, 8)),
            )
            .show(ctx, |ui| match self.screen {
                Screen::Tracks => self.draw_tracks(ui),
                Screen::Search => self.draw_search(ui),
                Screen::Listen => self.draw_listen(ui),
            });

        if self.settings_open {
            let mut open = true;
            let action = settings::draw(ctx, &self.theme, &mut self.config, &mut open);
            match action {
                settings::SettingsAction::Save => {
                    if self.theme.name != self.config.theme {
                        self.theme = Theme::get(self.config.theme);
                        self.theme.apply(ctx);
                    }
                    self.reconnect();
                    self.settings_open = false;
                }
                settings::SettingsAction::Close => self.settings_open = false,
                settings::SettingsAction::None => {}
            }
            if !open {
                self.settings_open = false;
            }
        }

        if let Some(error) = &self.conn_error {
            let text = format!("Server unreachable: {error}");
            egui::TopBottomPanel::bottom("conn-error")
                .frame(
                    egui::Frame::new()
                        .fill(self.theme.danger_surface)
                        .inner_margin(egui::Margin::symmetric(16, 6)),
                )
                .show(ctx, |ui| {
                    ui.label(
                        egui::RichText::new(text)
                            .color(self.theme.danger_text)
                            .size(12.0),
                    );
                });
        }
    }
}
