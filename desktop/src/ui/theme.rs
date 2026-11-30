//! Colour tokens for the desktop UI.
//!
//! Mirrors `web/src/app/themeConfig.ts` (see also `web/src/app/THEME_BRIEF.md`)
//! so the desktop client reads as the same product. Keep the two files in sync:
//! every token here has an identical hex value there.

use egui::{Color32, Context, Visuals};

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemeName {
    #[default]
    Dark,
    Light,
}

impl ThemeName {
    pub fn label(self) -> &'static str {
        match self {
            ThemeName::Dark => "Dark",
            ThemeName::Light => "Light",
        }
    }

    pub fn toggled(self) -> Self {
        match self {
            ThemeName::Dark => ThemeName::Light,
            ThemeName::Light => ThemeName::Dark,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            ThemeName::Dark => "dark",
            ThemeName::Light => "light",
        }
    }

    pub fn from_str(value: &str) -> Self {
        match value {
            "light" => ThemeName::Light,
            _ => ThemeName::Dark,
        }
    }
}

/// The full token set from `themeConfig.ts`.
#[derive(Clone, Copy, Debug)]
pub struct Theme {
    pub name: ThemeName,

    // Core
    pub bg: Color32,
    pub text: Color32,
    pub muted: Color32,
    pub accent: Color32,
    pub title_accent: Color32,
    pub title_glow: Color32,
    pub scrim: Color32,
    pub shadow_elevated: Color32,
    pub shadow_soft: Color32,
    pub danger: Color32,
    pub danger_border: Color32,
    pub danger_surface: Color32,
    pub danger_text: Color32,

    // Surfaces
    pub surface_panel: Color32,
    pub surface_hero: Color32,
    pub surface_control: Color32,
    pub surface_control_hover: Color32,

    // Borders
    pub border_panel: Color32,
    pub border_hero: Color32,
    pub border_control: Color32,

    // Visualizer
    pub viz_bg_inner: Color32,
    pub viz_bg_outer: Color32,
    pub viz_shadow: Color32,
    pub viz_overlay: Color32,

    // Graph / beats
    pub edge_stroke: Color32,
    pub edge_selected: Color32,
    pub beat_fill: Color32,
    pub beat_highlight: Color32,
}

impl Default for Theme {
    fn default() -> Self {
        Self::dark()
    }
}

impl Theme {
    pub fn dark() -> Self {
        Self {
            name: ThemeName::Dark,
            bg: hex(0x0F1115),
            text: hex(0xE7E4DD),
            muted: hex(0x9AA3B2),
            accent: hex(0x4AC7FF),
            title_accent: hex(0xF1C47A),
            title_glow: rgba(241, 196, 122, 140),
            scrim: rgba(10, 12, 16, 191),
            shadow_elevated: rgba(0, 0, 0, 89),
            shadow_soft: rgba(0, 0, 0, 61),
            danger: hex(0xE35A5A),
            danger_border: hex(0x7F1D1D),
            danger_surface: hex(0x3B1212),
            danger_text: hex(0xFECACA),
            surface_panel: hex(0x141922),
            surface_hero: hex(0x1A1F27),
            surface_control: hex(0x1F2633),
            surface_control_hover: hex(0x202835),
            border_panel: hex(0x283142),
            border_hero: hex(0x2B3442),
            border_control: hex(0x3B465B),
            viz_bg_inner: hex(0x232B3D),
            viz_bg_outer: hex(0x0F1115),
            viz_shadow: rgba(74, 199, 255, 36),
            viz_overlay: rgba(10, 12, 16, 153),
            edge_stroke: rgba(74, 199, 255, 128),
            edge_selected: hex(0xB48CFF),
            beat_fill: hex(0xFFD46A),
            beat_highlight: hex(0xFFD46A),
        }
    }

    pub fn light() -> Self {
        Self {
            name: ThemeName::Light,
            bg: hex(0xF6F1FF),
            text: hex(0x261A38),
            muted: hex(0x635280),
            accent: hex(0x2E8BFF),
            title_accent: hex(0xB144FF),
            title_glow: rgba(177, 68, 255, 87),
            scrim: rgba(38, 26, 56, 107),
            shadow_elevated: rgba(38, 26, 56, 56),
            shadow_soft: rgba(38, 26, 56, 41),
            danger: hex(0xB3261E),
            danger_border: rgba(179, 38, 30, 92),
            danger_surface: hex(0xFCEEEE),
            danger_text: hex(0x7A1B16),
            surface_panel: hex(0xFCFAFF),
            surface_hero: hex(0xEFE5FF),
            surface_control: hex(0xE8DBFF),
            surface_control_hover: hex(0xDDCCFF),
            border_panel: rgba(73, 43, 113, 51),
            border_hero: rgba(91, 48, 150, 66),
            border_control: rgba(96, 56, 152, 87),
            viz_bg_inner: hex(0xD9C3FF),
            viz_bg_outer: hex(0xF6F1FF),
            viz_shadow: rgba(101, 52, 168, 61),
            viz_overlay: rgba(250, 246, 255, 189),
            edge_stroke: rgba(77, 48, 120, 112),
            edge_selected: hex(0x7F39FB),
            beat_fill: hex(0x7F39FB),
            beat_highlight: hex(0x7F39FB),
        }
    }

    pub fn get(name: ThemeName) -> Self {
        match name {
            ThemeName::Dark => Theme::dark(),
            ThemeName::Light => Theme::light(),
        }
    }

    /// Push this token set into egui's style so stock widgets match the theme.
    pub fn apply(&self, ctx: &Context) {
        let mut visuals = match self.name {
            ThemeName::Dark => Visuals::dark(),
            ThemeName::Light => Visuals::light(),
        };
        visuals.panel_fill = self.bg;
        visuals.window_fill = self.surface_panel;
        visuals.extreme_bg_color = self.bg;
        visuals.faint_bg_color = self.surface_control;
        visuals.window_stroke = egui::Stroke::new(1.0_f32, self.border_panel);
        visuals.override_text_color = Some(self.text);
        visuals.selection.bg_fill = self.accent.gamma_multiply(0.35);
        visuals.selection.stroke = egui::Stroke::new(1.0_f32, self.accent);
        visuals.widgets.noninteractive.bg_fill = self.surface_panel;
        visuals.widgets.noninteractive.bg_stroke = egui::Stroke::new(1.0_f32, self.border_panel);
        visuals.widgets.inactive.bg_fill = self.surface_control;
        visuals.widgets.inactive.bg_stroke = egui::Stroke::new(1.0_f32, self.border_control);
        visuals.widgets.hovered.bg_fill = self.surface_control_hover;
        visuals.widgets.hovered.bg_stroke = egui::Stroke::new(1.0_f32, self.accent);
        visuals.widgets.active.bg_fill = self.surface_control_hover;
        visuals.widgets.active.bg_stroke = egui::Stroke::new(1.0_f32, self.accent);
        visuals.window_corner_radius = egui::CornerRadius::same(12);
        ctx.set_visuals(visuals);

        let mut style = (*ctx.style()).clone();
        style.spacing.item_spacing = egui::vec2(8.0, 8.0);
        style.spacing.button_padding = egui::vec2(12.0, 6.0);
        style.text_styles.insert(
            egui::TextStyle::Body,
            egui::FontId::proportional(14.0),
        );
        style.text_styles.insert(
            egui::TextStyle::Button,
            egui::FontId::proportional(14.0),
        );
        style.text_styles.insert(
            egui::TextStyle::Heading,
            egui::FontId::proportional(20.0),
        );
        style.text_styles.insert(
            egui::TextStyle::Small,
            egui::FontId::proportional(11.0),
        );
        ctx.set_style(style);
    }
}

/// `#RRGGBB` literal from the token file.
pub const fn hex(rgb: u32) -> Color32 {
    Color32::from_rgb(
        ((rgb >> 16) & 0xFF) as u8,
        ((rgb >> 8) & 0xFF) as u8,
        (rgb & 0xFF) as u8,
    )
}

/// `rgba(r, g, b, a)` literal from the token file (a in 0..=255).
pub fn rgba(r: u8, g: u8, b: u8, a: u8) -> Color32 {
    Color32::from_rgba_unmultiplied(r, g, b, a)
}
