//! Font setup: egui ships Latin-only fonts, so track titles in Japanese,
//! Korean, Chinese, Cyrillic or Arabic would render as tofu. Borrow a system
//! font that covers them and register it as a fallback.

use egui::{FontData, FontDefinitions, FontFamily};

/// Candidate system fonts, most specific first. Missing files are skipped.
const CANDIDATES: &[&str] = &[
    // Windows
    "C:/Windows/Fonts/malgun.ttf",
    "C:/Windows/Fonts/meiryo.ttc",
    "C:/Windows/Fonts/msyh.ttc",
    "C:/Windows/Fonts/seguisym.ttf",
    // macOS
    "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    // Linux
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
];

/// Register every loadable candidate as a fallback for both families.
pub fn install(ctx: &egui::Context) {
    let mut fonts = FontDefinitions::default();
    let mut loaded = 0usize;
    for (index, path) in CANDIDATES.iter().enumerate() {
        let Ok(bytes) = std::fs::read(path) else {
            continue;
        };
        let name = format!("fallback-{index}");
        fonts
            .font_data
            .insert(name.clone(), std::sync::Arc::new(FontData::from_owned(bytes)));
        for family in [FontFamily::Proportional, FontFamily::Monospace] {
            fonts.families.entry(family).or_default().push(name.clone());
        }
        loaded += 1;
    }
    if loaded > 0 {
        ctx.set_fonts(fonts);
    }
}
