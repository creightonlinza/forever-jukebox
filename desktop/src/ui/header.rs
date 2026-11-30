//! Top bar: logo, navigation, settings.

use egui::{Align, Layout, Response, RichText, Ui};

use crate::app::Screen;
use crate::ui::icons;
use crate::ui::theme::Theme;

pub enum HeaderAction {
    None,
    Go(Screen),
    OpenSettings,
}

pub fn draw(ui: &mut Ui, theme: &Theme, screen: Screen, server_label: &str) -> HeaderAction {
    let mut action = HeaderAction::None;
    ui.horizontal(|ui| {
        ui.add_space(4.0);
        logo(ui, theme);
        ui.add_space(10.0);
        ui.label(RichText::new(server_label).color(theme.muted).small());
        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
            if icons::gear(ui, theme.muted, 26.0)
                .on_hover_text("Settings")
                .clicked()
            {
                action = HeaderAction::OpenSettings;
            }
            ui.add_space(6.0);
            for (label, target) in [
                ("Listen", Screen::Listen),
                ("Search", Screen::Search),
                ("Top Tracks", Screen::Tracks),
            ] {
                let active = target == screen;
                if nav_button(ui, theme, label, active).clicked() {
                    action = HeaderAction::Go(target);
                }
            }
        });
    });
    action
}

fn nav_button(ui: &mut Ui, theme: &Theme, label: &str, active: bool) -> Response {
    let text = RichText::new(label).color(if active { theme.text } else { theme.muted });
    let button = egui::Button::new(text)
        .fill(if active { theme.surface_control_hover } else { theme.surface_control })
        .stroke(egui::Stroke::new(
            1.0,
            if active { theme.accent } else { theme.border_control },
        ))
        .corner_radius(egui::CornerRadius::same(10))
        .min_size(egui::vec2(0.0, 30.0));
    ui.add(button)
}

/// The stencil-style wordmark: gold letterspaced caps inside a glowing frame.
fn logo(ui: &mut Ui, theme: &Theme) {
    let text = "FOREVER  JUKEBOX";
    let font = egui::FontId::monospace(17.0);
    let galley = ui.painter().layout_no_wrap(
        text.to_string(),
        font,
        theme.title_accent,
    );
    let pad = egui::vec2(14.0, 7.0);
    let size = galley.size() + pad * 2.0;
    let (rect, _) = ui.allocate_exact_size(size, egui::Sense::hover());
    // Outer glow: a few progressively fainter rounded rects.
    for (i, alpha) in [0.18f32, 0.10, 0.05].into_iter().enumerate() {
        let grow = 3.0 * (i as f32 + 1.0);
        ui.painter().rect_stroke(
            rect.expand(grow),
            egui::CornerRadius::same(10 + grow as u8),
            egui::Stroke::new(2.0_f32, theme.title_accent.gamma_multiply(alpha)),
            egui::StrokeKind::Outside,
        );
    }
    ui.painter().rect_stroke(
        rect,
        egui::CornerRadius::same(9),
        egui::Stroke::new(1.0_f32, theme.title_accent.gamma_multiply(0.75)),
        egui::StrokeKind::Inside,
    );
    ui.painter().galley(
        rect.center() - galley.size() / 2.0,
        galley,
        theme.title_accent,
    );
}
