//! Search screen: YouTube search that creates an analysis job on the server.

use egui::{Align, Layout, RichText, Ui};

use crate::api::models::YoutubeItem;
use crate::ui::icons;
use crate::ui::theme::Theme;

pub enum SearchAction {
    None,
    Submit,
    Pick(usize),
}

pub struct SearchView<'a> {
    pub query: &'a mut String,
    pub results: &'a [YoutubeItem],
    pub loading: bool,
    pub error: Option<&'a str>,
    pub enabled: bool,
}

pub fn draw(ui: &mut Ui, theme: &Theme, view: SearchView<'_>) -> SearchAction {
    let mut action = SearchAction::None;
    ui.horizontal(|ui| {
        let edit = egui::TextEdit::singleline(view.query)
            .hint_text("Search YouTube for a track")
            .desired_width(ui.available_width() - 120.0)
            .text_color(theme.text);
        let response = ui.add(edit);
        let submitted =
            response.lost_focus() && ui.input(|input| input.key_pressed(egui::Key::Enter));
        if icons::search(ui, theme.muted, 22.0).clicked() || submitted {
            action = SearchAction::Submit;
        }
        if ui
            .add(
                egui::Button::new(RichText::new("Analyze").color(theme.text))
                    .fill(theme.surface_control)
                    .stroke(egui::Stroke::new(1.0_f32, theme.border_control))
                    .corner_radius(egui::CornerRadius::same(10)),
            )
            .clicked()
        {
            action = SearchAction::Submit;
        }
    });

    if !view.enabled {
        ui.add_space(8.0);
        ui.label(
            RichText::new("This server does not allow user-supplied URLs.")
                .color(theme.muted),
        );
    }
    if let Some(error) = view.error {
        ui.add_space(8.0);
        ui.label(RichText::new(error).color(theme.danger));
    }
    if view.loading {
        ui.add_space(10.0);
        ui.horizontal(|ui| {
            ui.spinner();
            ui.label(RichText::new("Searching…").color(theme.muted));
        });
    }

    ui.add_space(10.0);
    egui::ScrollArea::vertical()
        .auto_shrink([false, false])
        .show(ui, |ui| {
            for (index, item) in view.results.iter().enumerate() {
                let (rect, response) = ui.allocate_exact_size(
                    egui::vec2(ui.available_width(), 46.0),
                    egui::Sense::click(),
                );
                let fill = if response.hovered() {
                    theme.surface_control
                } else {
                    theme.surface_panel
                };
                ui.painter().rect(
                    rect,
                    egui::CornerRadius::same(10),
                    fill,
                    egui::Stroke::new(1.0_f32, theme.border_panel),
                    egui::StrokeKind::Inside,
                );
                let mut child = ui.new_child(
                    egui::UiBuilder::new()
                        .max_rect(rect.shrink2(egui::vec2(12.0, 6.0)))
                        .layout(Layout::left_to_right(Align::Center)),
                );
                child.label(RichText::new(&item.title).color(theme.text).size(14.0));
                child.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if let Some(duration) = item.duration {
                        ui.label(
                            RichText::new(format_duration(duration))
                                .color(theme.muted)
                                .size(12.0),
                        );
                    }
                });
                if response.clicked() {
                    action = SearchAction::Pick(index);
                }
            }
        });
    action
}

pub fn format_duration(seconds: f64) -> String {
    let total = seconds.max(0.0).round() as u64;
    format!("{}:{:02}", total / 60, total % 60)
}
