//! Track lists (Top Tracks / Recent / Trending).

use egui::{Align, Layout, RichText, Ui};

use crate::ui::theme::Theme;

#[derive(Clone, Debug, Default)]
pub struct TrackRow {
    pub title: String,
    pub artist: String,
    pub detail: String,
    pub job_id: Option<String>,
}

impl TrackRow {
    pub fn from_item(item: &crate::api::models::TopSongItem) -> Self {
        Self {
            title: item.title.clone().unwrap_or_else(|| "Untitled".into()),
            artist: item.artist.clone().unwrap_or_default(),
            detail: item
                .play_count
                .map(|count| format!("{count} plays"))
                .unwrap_or_default(),
            job_id: item.id.clone(),
        }
    }
}

/// Draw the list; returns the index the user clicked.
pub fn draw(
    ui: &mut Ui,
    theme: &Theme,
    rows: &[TrackRow],
    loading: bool,
    error: Option<&str>,
    selected: Option<usize>,
) -> Option<usize> {
    let mut clicked = None;
    if let Some(error) = error {
        ui.label(RichText::new(error).color(theme.danger));
    }
    if loading {
        ui.horizontal(|ui| {
            ui.spinner();
            ui.label(RichText::new("Loading tracks…").color(theme.muted));
        });
    }
    if !loading && rows.is_empty() && error.is_none() {
        ui.label(RichText::new("No tracks on this server yet.").color(theme.muted));
    }
    egui::ScrollArea::vertical()
        .auto_shrink([false, false])
        .show(ui, |ui| {
            for (index, row) in rows.iter().enumerate() {
                let is_selected = selected == Some(index);
                let response = row_widget(ui, theme, row, is_selected);
                if response.clicked() {
                    clicked = Some(index);
                }
            }
        });
    clicked
}

fn row_widget(ui: &mut Ui, theme: &Theme, row: &TrackRow, selected: bool) -> egui::Response {
    let height = 52.0;
    let (rect, response) =
        ui.allocate_exact_size(egui::vec2(ui.available_width(), height), egui::Sense::click());
    let hovered = response.hovered();
    let fill = if selected {
        theme.surface_control_hover
    } else if hovered {
        theme.surface_control
    } else {
        theme.surface_panel
    };
    ui.painter().rect(
        rect,
        egui::CornerRadius::same(10),
        fill,
        egui::Stroke::new(
            1.0,
            if selected { theme.accent } else { theme.border_panel },
        ),
        egui::StrokeKind::Inside,
    );

    let mut child = ui.new_child(
        egui::UiBuilder::new()
            .max_rect(rect.shrink2(egui::vec2(14.0, 6.0)))
            .layout(Layout::left_to_right(Align::Center)),
    );
    child.vertical(|ui| {
        ui.spacing_mut().item_spacing.y = 2.0;
        ui.label(
            RichText::new(&row.title)
                .color(theme.text)
                .size(15.0)
                .strong(),
        );
        ui.label(RichText::new(&row.artist).color(theme.muted).size(12.0));
    });
    child.with_layout(Layout::right_to_left(Align::Center), |ui| {
        ui.label(RichText::new(&row.detail).color(theme.muted).size(12.0));
    });
    response
}
