//! Settings modal: server URL, theme, about.

use egui::{RichText, Ui};

use crate::config::Config;
use crate::ui::theme::{Theme, ThemeName};

pub enum SettingsAction {
    None,
    Save,
    Close,
}

pub fn draw(
    ctx: &egui::Context,
    theme: &Theme,
    config: &mut Config,
    open: &mut bool,
) -> SettingsAction {
    let mut action = SettingsAction::None;
    let mut is_open = *open;
    egui::Window::new(RichText::new("Settings").color(theme.text))
        .open(&mut is_open)
        .collapsible(false)
        .resizable(false)
        .anchor(egui::Align2::CENTER_CENTER, egui::vec2(0.0, 0.0))
        .frame(
            egui::Frame::window(&ctx.style())
                .fill(theme.surface_panel)
                .stroke(egui::Stroke::new(1.0_f32, theme.border_panel)),
        )
        .show(ctx, |ui| {
            ui.set_width(420.0);
            ui.label(RichText::new("Server URL").color(theme.muted).size(12.0));
            ui.add(
                egui::TextEdit::singleline(&mut config.server_url)
                    .hint_text("https://foreverjukebox.com")
                    .desired_width(f32::INFINITY),
            );
            ui.label(
                RichText::new("The desktop client streams from a running Forever Jukebox server.")
                    .color(theme.muted)
                    .size(11.0),
            );
            ui.add_space(12.0);

            ui.horizontal(|ui| {
                ui.label(RichText::new("Theme").color(theme.muted).size(12.0));
                for name in [ThemeName::Dark, ThemeName::Light] {
                    if ui
                        .selectable_label(config.theme == name, name.label())
                        .clicked()
                    {
                        config.theme = name;
                    }
                }
            });

            ui.add_space(12.0);
            ui.separator();
            ui.add_space(8.0);
            ui.label(
                RichText::new(format!(
                    "Forever Jukebox desktop {}",
                    env!("CARGO_PKG_VERSION")
                ))
                .color(theme.text)
                .size(12.0),
            );
            ui.label(
                RichText::new("Analysis and audio come from the server; the branching engine and visualizer run locally.")
                    .color(theme.muted)
                    .size(11.0),
            );

            ui.add_space(14.0);
            ui.horizontal(|ui| {
                if ui
                    .add(
                        egui::Button::new(RichText::new("Connect").color(theme.bg))
                            .fill(theme.accent)
                            .corner_radius(egui::CornerRadius::same(10)),
                    )
                    .clicked()
                {
                    action = SettingsAction::Save;
                }
                if ui.button("Close").clicked() {
                    action = SettingsAction::Close;
                }
            });
        });
    if !is_open {
        action = SettingsAction::Close;
    }
    action
}

/// Small helper so the panel can render inside the tuning side panel.
pub fn tuning_section(ui: &mut Ui, theme: &Theme, title: &str) {
    ui.label(RichText::new(title).color(theme.muted).size(11.0));
}
