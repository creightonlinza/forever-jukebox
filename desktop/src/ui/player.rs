//! The listen screen: track card, visualization, transport bar.

use egui::{Align, Layout, RichText, Ui};

use crate::engine::beat_colors::Rgb;
use crate::engine::types::{Beat, Edge};
use crate::ui::icons;
use crate::ui::theme::Theme;
use crate::ui::viz::{self, VizLayout, VizTrack};

pub struct VizData<'a> {
    pub beats: &'a [Beat],
    pub edges: &'a [Edge],
    pub colors: &'a [Rgb],
}

pub struct PlayerView<'a> {
    pub title: String,
    pub artist: String,
    pub detail: String,
    pub status: String,
    pub is_error: bool,
    pub layout: VizLayout,
    pub viz: Option<VizData<'a>>,
    pub current_beat: usize,
    pub listen_time: f64,
    pub total_beats: usize,
    pub playing: bool,
    pub volume: f32,
    pub tuning_open: bool,
}

pub enum PlayerAction {
    None,
    TogglePlay,
    Fullscreen,
    Layout(VizLayout),
    Volume(f32),
    ToggleTuning,
}

pub fn draw(ui: &mut Ui, theme: &Theme, view: &mut PlayerView<'_>) -> PlayerAction {
    let mut action = PlayerAction::None;
    let card = egui::Frame::new()
        .fill(theme.surface_panel)
        .stroke(egui::Stroke::new(1.0_f32, theme.border_panel))
        .corner_radius(egui::CornerRadius::same(16))
        .inner_margin(egui::Margin::same(16));
    card.show(ui, |ui| {
        // Header: track identity, then layout picker and tuning.
        ui.horizontal(|ui| {
            ui.vertical(|ui| {
                ui.spacing_mut().item_spacing.y = 2.0;
                ui.label(RichText::new(&view.title).color(theme.text).size(20.0).strong());
                let subtitle = if view.artist.is_empty() {
                    view.status.clone()
                } else {
                    format!("{} · {}", view.artist, view.status)
                };
                ui.label(
                    RichText::new(subtitle)
                        .color(if view.is_error { theme.danger } else { theme.muted })
                        .size(12.0),
                );
            });
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if icons::gear(ui, if view.tuning_open { theme.accent } else { theme.muted }, 24.0)
                    .on_hover_text("Tuning")
                    .clicked()
                {
                    action = PlayerAction::ToggleTuning;
                }
                egui::ComboBox::from_id_salt("viz-layout")
                    .selected_text(RichText::new(view.layout.label()).color(theme.text))
                    .width(110.0)
                    .show_ui(ui, |ui| {
                        for layout in VizLayout::ALL {
                            if ui
                                .selectable_label(layout == view.layout, layout.label())
                                .clicked()
                            {
                                action = PlayerAction::Layout(layout);
                            }
                        }
                    });
                if !view.detail.is_empty() {
                    ui.label(RichText::new(&view.detail).color(theme.muted).size(12.0));
                }
            });
        });

        ui.add_space(12.0);

        // Visualization fills the space above the transport bar.
        let transport_height = 56.0;
        let viz_height = (ui.available_height() - transport_height - 12.0).max(160.0);
        let (rect, _response) =
            ui.allocate_exact_size(egui::vec2(ui.available_width(), viz_height), egui::Sense::hover());
        match &view.viz {
            Some(data) => {
                viz::draw(
                    ui,
                    rect,
                    theme,
                    view.layout,
                    VizTrack {
                        beats: data.beats,
                        edges: data.edges,
                        beat_colors: data.colors,
                    },
                    view.current_beat,
                );
            }
            None => {
                ui.painter().rect(
                    rect,
                    egui::CornerRadius::same(14),
                    theme.bg,
                    egui::Stroke::new(1.0_f32, theme.border_panel),
                    egui::StrokeKind::Inside,
                );
                ui.painter().text(
                    rect.center(),
                    egui::Align2::CENTER_CENTER,
                    &view.status,
                    egui::FontId::proportional(14.0),
                    theme.muted,
                );
            }
        }

        ui.add_space(12.0);

        // Transport bar.
        ui.horizontal(|ui| {
            let (rect, response) =
                ui.allocate_exact_size(egui::vec2(44.0, 40.0), egui::Sense::click());
            let hovered = response.hovered();
            ui.painter().rect(
                rect,
                egui::CornerRadius::same(12),
                if hovered { theme.surface_control_hover } else { theme.surface_control },
                egui::Stroke::new(1.0_f32, theme.border_control),
                egui::StrokeKind::Inside,
            );
            let mut child = ui.new_child(
                egui::UiBuilder::new()
                    .max_rect(rect)
                    .layout(Layout::centered_and_justified(egui::Direction::LeftToRight)),
            );
            if view.playing {
                icons::pause(&mut child, theme.text, 26.0);
            } else {
                icons::play(&mut child, theme.text, 26.0);
            }
            if response.clicked() {
                action = PlayerAction::TogglePlay;
            }

            ui.add_space(10.0);
            ui.label(
                RichText::new(format!("Listen Time: {}", format_clock(view.listen_time)))
                    .color(theme.text)
                    .size(13.0),
            );
            ui.label(RichText::new("·").color(theme.muted));
            ui.label(
                RichText::new(format!("Total Beats: {}", view.total_beats))
                    .color(theme.muted)
                    .size(13.0),
            );

            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if icons::fullscreen(ui, theme.muted, 24.0)
                    .on_hover_text("Fullscreen (F)")
                    .clicked()
                {
                    action = PlayerAction::Fullscreen;
                }
                ui.add_space(8.0);
                let mut volume = view.volume;
                let slider = ui.add_sized(
                    [110.0, 18.0],
                    egui::Slider::new(&mut volume, 0.0..=1.0).show_value(false),
                );
                if slider.changed() {
                    action = PlayerAction::Volume(volume);
                }
                icons::speaker(ui, theme.muted, 24.0);
            });
        });
    });
    action
}

pub fn format_clock(seconds: f64) -> String {
    let total = seconds.max(0.0) as u64;
    format!("{:02}:{:02}:{:02}", total / 3600, (total % 3600) / 60, total % 60)
}
