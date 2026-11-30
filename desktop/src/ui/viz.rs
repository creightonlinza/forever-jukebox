//! Beat-graph canvas. Ports the positioners and edge drawing from
//! `packages/shared/src/viz/JukeboxViz.ts`.

use egui::{Color32, CornerRadius, Pos2, Rect, Shape, Stroke, Vec2};
use serde::{Deserialize, Serialize};

use crate::engine::beat_colors::Rgb;
use crate::engine::types::{Beat, Edge};
use crate::ui::theme::Theme;

/// Layouts offered in the visualizer dropdown, in menu order.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VizLayout {
    Arc,
    Galaxy,
    Grid,
    /// The web app's Listen screen opens on the infinity layout.
    #[default]
    Infinite,
    Wave,
}

impl VizLayout {
    pub const ALL: [VizLayout; 5] = [
        VizLayout::Arc,
        VizLayout::Galaxy,
        VizLayout::Grid,
        VizLayout::Infinite,
        VizLayout::Wave,
    ];

    pub fn label(self) -> &'static str {
        match self {
            VizLayout::Arc => "Jukebox",
            VizLayout::Galaxy => "Galaxy",
            VizLayout::Grid => "Grid",
            VizLayout::Infinite => "Infinite",
            VizLayout::Wave => "Wave",
        }
    }
}

/// Everything the canvas needs to draw one frame.
pub struct VizTrack<'a> {
    pub beats: &'a [Beat],
    pub edges: &'a [Edge],
    pub beat_colors: &'a [Rgb],
}

/// Draw the beat graph inside `rect`, with `current_beat` as the cursor.
pub fn draw(
    ui: &mut egui::Ui,
    rect: Rect,
    theme: &Theme,
    layout: VizLayout,
    track: VizTrack<'_>,
    current_beat: usize,
) {
    let painter = ui.painter_at(rect);
    let rounding = CornerRadius::same(14);

    // Base + a cheap radial gradient: concentric discs from --viz-bg inner to
    // outer, which is how the web app paints its `radial-gradient`.
    painter.rect_filled(rect, rounding, theme.viz_bg_outer);
    let center = rect.center();
    let max_radius = rect.width().max(rect.height()) * 0.62;
    let rings = 18;
    for step in (1..=rings).rev() {
        let t = step as f32 / rings as f32;
        let color = lerp_color(theme.viz_bg_inner, theme.viz_bg_outer, t);
        painter.circle_filled(center, max_radius * t, color);
    }
    painter.rect_stroke(
        rect,
        rounding,
        Stroke::new(1.0_f32, theme.border_panel),
        egui::StrokeKind::Inside,
    );

    let count = track.beats.len();
    if count == 0 {
        return;
    }
    let inner = rect.shrink2(Vec2::new(24.0, 18.0));
    let positions = positions(layout, count, inner);
    let current = current_beat.min(count - 1);

    // Edges: one batched pass, thin and translucent like `--edge-stroke`.
    let mut shapes: Vec<Shape> = Vec::with_capacity(track.edges.len());
    for edge in track.edges {
        if edge.deleted || edge.src >= count || edge.dest >= count {
            continue;
        }
        let touches_cursor = edge.src == current || edge.dest == current;
        let (color, width) = if touches_cursor {
            (theme.edge_selected, 1.8_f32)
        } else {
            (theme.edge_stroke, 1.0_f32)
        };
        shapes.push(Shape::line_segment(
            [positions[edge.src], positions[edge.dest]],
            Stroke::new(width, color),
        ));
    }
    painter.extend(shapes);

    // Beats: timbre colour, dimmed except around the cursor.
    for (index, position) in positions.iter().enumerate() {
        let base = track
            .beat_colors
            .get(index)
            .map(|rgb| Color32::from_rgb(rgb.0, rgb.1, rgb.2))
            .unwrap_or(theme.beat_fill);
        let near = index.abs_diff(current) <= 6;
        let color = if near {
            base
        } else {
            base.gamma_multiply(0.45)
        };
        let radius = if near { 2.0 } else { 1.4 };
        painter.circle_filled(*position, radius, color);
    }

    // Cursor: gold dot with a soft halo, matching the web app's position marker.
    let cursor = positions[current];
    painter.circle_filled(cursor, 11.0, theme.beat_highlight.gamma_multiply(0.16));
    painter.circle_filled(cursor, 6.0, theme.beat_highlight.gamma_multiply(0.35));
    painter.circle_filled(cursor, 3.4, theme.beat_highlight);
}

fn lerp_color(a: Color32, b: Color32, t: f32) -> Color32 {
    let t = t.clamp(0.0, 1.0);
    let mix = |x: u8, y: u8| (x as f32 + (y as f32 - x as f32) * t).round() as u8;
    Color32::from_rgb(
        mix(a.r(), b.r()),
        mix(a.g(), b.g()),
        mix(a.b(), b.b()),
    )
}

/// Node positions for one layout, in screen space.
pub fn positions(layout: VizLayout, count: usize, rect: Rect) -> Vec<Pos2> {
    if count == 0 {
        return Vec::new();
    }
    let width = rect.width();
    let height = rect.height();
    let cx = rect.center().x;
    let cy = rect.center().y;
    let n = count as f32;

    match layout {
        // `createClassicPositioner`: a ring, one beat per step.
        VizLayout::Arc => {
            let radius = width.min(height) * 0.44;
            (0..count)
                .map(|i| {
                    let angle = (i as f32 / n) * std::f32::consts::TAU - std::f32::consts::FRAC_PI_2;
                    Pos2::new(cx + angle.cos() * radius, cy + angle.sin() * radius)
                })
                .collect()
        }
        // `createGalaxyPositioner`: golden-angle spiral with per-beat wobble.
        VizLayout::Galaxy => {
            let golden_angle = std::f32::consts::PI * (3.0 - 5.0_f32.sqrt());
            let min_radius = width.min(height) * 0.08;
            let max_radius = width.min(height) * 0.49;
            (0..count)
                .map(|i| {
                    let t = i as f32 / n;
                    let angle = i as f32 * golden_angle;
                    let radius = min_radius + (max_radius - min_radius) * t.sqrt();
                    let wobble = 0.06 * (i as f32 * 12.9898).sin() + 0.04 * (i as f32 * 4.1414).cos();
                    let r = radius * (1.0 + wobble);
                    Pos2::new(cx + angle.cos() * r, cy + angle.sin() * r)
                })
                .collect()
        }
        // `createGridPositioner`: bars as rows, beats as columns.
        VizLayout::Grid => {
            let columns = 4usize.min(count).max(1);
            let rows = count.div_ceil(columns);
            let cell_w = width / columns as f32;
            let cell_h = height / rows as f32;
            (0..count)
                .map(|i| {
                    let column = i % columns;
                    let row = i / columns;
                    Pos2::new(
                        rect.left() + (column as f32 + 0.5) * cell_w,
                        rect.top() + (row as f32 + 0.5) * cell_h,
                    )
                })
                .collect()
        }
        // `createInfinitePositioner`: a lemniscate.
        VizLayout::Infinite => {
            let amp_y = height * 0.36;
            (0..count)
                .map(|i| {
                    let t = (i as f32 / n) * std::f32::consts::TAU;
                    Pos2::new(cx + t.sin() * width * 0.4, cy + (2.0 * t).sin() * amp_y)
                })
                .collect()
        }
        // `createWavePositioner`: left-to-right, three full turns.
        VizLayout::Wave => {
            let amp = (height * 0.42).min(height / 2.0 - 18.0).max(1.0);
            let padding = 28.0_f32.min(width / 4.0);
            let span = (width - padding * 2.0).max(1.0);
            (0..count)
                .map(|i| {
                    let t = i as f32 / n;
                    let y = cy + (t * std::f32::consts::TAU * 3.0).sin() * amp;
                    Pos2::new(rect.left() + padding + t * span, y)
                })
                .collect()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_layout_keeps_points_inside_the_rect() {
        let rect = Rect::from_min_size(Pos2::new(0.0, 0.0), Vec2::new(800.0, 500.0));
        for layout in VizLayout::ALL {
            let points = positions(layout, 120, rect.shrink(24.0));
            assert_eq!(points.len(), 120, "{layout:?}");
            for point in &points {
                assert!(
                    point.x.is_finite() && point.y.is_finite(),
                    "{layout:?} produced a non-finite point"
                );
                assert!(
                    rect.expand(24.0).contains(*point),
                    "{layout:?} point {point:?} escaped {rect:?}"
                );
            }
        }
    }

    #[test]
    fn empty_track_yields_no_points() {
        let rect = Rect::from_min_size(Pos2::new(0.0, 0.0), Vec2::new(10.0, 10.0));
        assert!(positions(VizLayout::Galaxy, 0, rect).is_empty());
    }
}
