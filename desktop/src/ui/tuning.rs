//! Tuning panel: the branching knobs from the web app's tuning modal.

use egui::{RichText, Ui};

use crate::engine::types::{JukeboxConfig, JukeboxState};
use crate::ui::theme::Theme;

/// Returns true when the config changed and the graph must be rebuilt.
pub fn draw(
    ui: &mut Ui,
    theme: &Theme,
    config: &mut JukeboxConfig,
    state: &JukeboxState,
    branch_count: usize,
) -> bool {
    let mut changed = false;
    ui.heading(RichText::new("Tuning").color(theme.text).size(16.0));
    ui.add_space(4.0);
    ui.label(
        RichText::new(format!(
            "threshold {} · {} branches · longest reach {} beats",
            state.current_threshold.round() as i64,
            branch_count,
            state.last_branch_point
        ))
        .color(theme.muted)
        .size(12.0),
    );
    ui.add_space(8.0);

    changed |= ui
        .add(
            egui::Slider::new(&mut config.current_threshold, 0.0..=80.0)
                .text("Branch threshold")
                .step_by(1.0),
        )
        .changed();
    changed |= ui
        .add(
            egui::Slider::new(&mut config.max_branches, 1..=8)
                .text("Max branches"),
        )
        .changed();
    changed |= ui
        .add(
            egui::Slider::new(&mut config.min_random_branch_chance, 0.0..=1.0)
                .text("Min random chance")
                .fixed_decimals(2),
        )
        .changed();
    changed |= ui
        .add(
            egui::Slider::new(&mut config.max_random_branch_chance, 0.0..=1.0)
                .text("Max random chance")
                .fixed_decimals(2),
        )
        .changed();

    ui.add_space(6.0);
    changed |= ui
        .checkbox(&mut config.just_backwards, "Just backwards")
        .changed();
    changed |= ui
        .checkbox(&mut config.just_long_branches, "Just long branches")
        .changed();
    changed |= ui
        .checkbox(
            &mut config.remove_sequential_branches,
            "Remove sequential branches",
        )
        .changed();
    changed
}
