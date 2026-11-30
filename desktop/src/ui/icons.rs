//! Painter-drawn icons.
//!
//! The default egui font has no reliable glyph coverage for media symbols, so
//! every icon here is drawn from primitives.

use egui::{Color32, Pos2, Rect, Response, Sense, Shape, Stroke, Ui, Vec2};

fn icon_rect(ui: &mut Ui, size: f32) -> (Rect, Response) {
    let (rect, response) = ui.allocate_exact_size(Vec2::splat(size), Sense::click());
    (rect, response)
}

fn centered(rect: Rect) -> Pos2 {
    rect.center()
}

pub fn play(ui: &mut Ui, color: Color32, size: f32) -> Response {
    let (rect, response) = icon_rect(ui, size);
    let c = centered(rect);
    let r = size * 0.30;
    let points = vec![
        Pos2::new(c.x - r * 0.6, c.y - r),
        Pos2::new(c.x - r * 0.6, c.y + r),
        Pos2::new(c.x + r * 0.95, c.y),
    ];
    ui.painter().add(Shape::convex_polygon(
        points,
        color,
        Stroke::new(0.0_f32, Color32::TRANSPARENT),
    ));
    response
}

pub fn pause(ui: &mut Ui, color: Color32, size: f32) -> Response {
    let (rect, response) = icon_rect(ui, size);
    let c = centered(rect);
    let bar = size * 0.12;
    let h = size * 0.30;
    for dx in [-size * 0.11, size * 0.11] {
        ui.painter().rect_filled(
            Rect::from_center_size(Pos2::new(c.x + dx, c.y), Vec2::new(bar, h * 2.0)),
            1.5,
            color,
        );
    }
    response
}

pub fn speaker(ui: &mut Ui, color: Color32, size: f32) -> Response {
    let (rect, response) = icon_rect(ui, size);
    let c = centered(rect);
    let s = size * 0.22;
    let body = Rect::from_min_max(
        Pos2::new(c.x - s * 1.6, c.y - s * 0.55),
        Pos2::new(c.x - s * 0.6, c.y + s * 0.55),
    );
    ui.painter().rect_filled(body, 1.0, color);
    let cone = vec![
        Pos2::new(c.x - s * 0.65, c.y - s * 0.5),
        Pos2::new(c.x + s * 0.35, c.y - s * 1.25),
        Pos2::new(c.x + s * 0.35, c.y + s * 1.25),
        Pos2::new(c.x - s * 0.65, c.y + s * 0.5),
    ];
    ui.painter().add(Shape::convex_polygon(
        cone,
        color,
        Stroke::new(0.0_f32, Color32::TRANSPARENT),
    ));
    for (i, r) in [s * 0.95, s * 1.5].into_iter().enumerate() {
        let a = 0.7 - 0.25 * i as f32;
        ui.painter().add(Shape::line(
            (0..9)
                .map(|step| {
                    let t = -0.6 + 1.2 * (step as f32 / 8.0);
                    Pos2::new(
                        c.x + s * 0.45 + (r - s * 0.45) * (1.0 - t * t).max(0.0),
                        c.y + t * r,
                    )
                })
                .collect(),
            Stroke::new(1.4_f32, color.gamma_multiply(a)),
        ));
    }
    response
}

pub fn fullscreen(ui: &mut Ui, color: Color32, size: f32) -> Response {
    let (rect, response) = icon_rect(ui, size);
    let c = centered(rect);
    let r = size * 0.28;
    let l = size * 0.12;
    let stroke = Stroke::new(1.5_f32, color);
    let corners = [
        (Pos2::new(c.x - r, c.y - r), 1.0, 1.0),
        (Pos2::new(c.x + r, c.y - r), -1.0, 1.0),
        (Pos2::new(c.x - r, c.y + r), 1.0, -1.0),
        (Pos2::new(c.x + r, c.y + r), -1.0, -1.0),
    ];
    for (corner, sx, sy) in corners {
        ui.painter().add(Shape::line(
            vec![
                Pos2::new(corner.x, corner.y + sy * l),
                corner,
                Pos2::new(corner.x + sx * l, corner.y),
            ],
            stroke,
        ));
    }
    response
}

pub fn gear(ui: &mut Ui, color: Color32, size: f32) -> Response {
    let (rect, response) = icon_rect(ui, size);
    let c = centered(rect);
    let outer = size * 0.30;
    let inner = size * 0.13;
    for i in 0..8 {
        let angle = i as f32 * std::f32::consts::TAU / 8.0;
        let dir = Vec2::angled(angle);
        ui.painter().line_segment(
            [c + dir * (outer * 0.86), c + dir * outer],
            Stroke::new(2.0_f32, color),
        );
    }
    ui.painter()
        .circle_stroke(c, outer * 0.72, Stroke::new(1.8_f32, color));
    ui.painter().circle_filled(c, inner, color);
    response
}

pub fn star(ui: &mut Ui, color: Color32, size: f32) -> Response {
    let (rect, response) = icon_rect(ui, size);
    let c = centered(rect);
    let outer = size * 0.32;
    let inner = outer * 0.45;
    let mut points = Vec::with_capacity(10);
    for i in 0..10 {
        let r = if i % 2 == 0 { outer } else { inner };
        let angle = -std::f32::consts::FRAC_PI_2 + i as f32 * std::f32::consts::PI / 5.0;
        points.push(c + Vec2::angled(angle) * r);
    }
    ui.painter().add(Shape::convex_polygon(
        points,
        color,
        Stroke::new(0.0_f32, Color32::TRANSPARENT),
    ));
    response
}

pub fn search(ui: &mut Ui, color: Color32, size: f32) -> Response {
    let (rect, response) = icon_rect(ui, size);
    let c = centered(rect) - Vec2::splat(size * 0.06);
    let r = size * 0.22;
    ui.painter().circle_stroke(c, r, Stroke::new(1.6_f32, color));
    ui.painter().line_segment(
        [c + Vec2::splat(r * 0.72), c + Vec2::splat(r * 1.5)],
        Stroke::new(1.8_f32, color),
    );
    response
}
