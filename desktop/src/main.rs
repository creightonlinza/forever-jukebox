// Hide the console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use forever_jukebox_desktop::app::DesktopApp;
use forever_jukebox_desktop::config::Config;

fn main() -> eframe::Result<()> {
    let mut config = Config::load();
    let startup = Startup::parse(std::env::args().skip(1));
    if let Some(server) = startup.server {
        config.server_url = server;
    }

    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1280.0, 800.0])
            .with_min_inner_size([900.0, 600.0])
            .with_title(forever_jukebox_desktop::APP_NAME)
            .with_icon(window_icon()),
        ..Default::default()
    };
    eframe::run_native(
        forever_jukebox_desktop::APP_NAME,
        options,
        Box::new(move |cc| Ok(Box::new(DesktopApp::new(cc, config, startup.track)))),
    )
}

/// Command-line overrides: `--server <url>` and `--track <job_id>`.
#[derive(Debug, Default)]
struct Startup {
    server: Option<String>,
    track: Option<String>,
}

impl Startup {
    fn parse(args: impl Iterator<Item = String>) -> Self {
        let mut startup = Startup::default();
        let mut args = args.peekable();
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "--server" => startup.server = args.next(),
                "--track" => startup.track = args.next(),
                "-h" | "--help" => {
                    println!(
                        "{name} {version}\n\nUSAGE:\n    forever-jukebox [--server <url>] [--track <job_id>]\n\nOPTIONS:\n    --server <url>       Forever Jukebox server to connect to\n    --track <job_id>     Open this track on startup\n",
                        name = forever_jukebox_desktop::APP_NAME,
                        version = env!("CARGO_PKG_VERSION"),
                    );
                    std::process::exit(0);
                }
                _ => {}
            }
        }
        startup
    }
}

fn window_icon() -> egui::IconData {
    const LOGO: &[u8] = include_bytes!("../../fj-logo.png");
    match image::load_from_memory(LOGO) {
        Ok(img) => {
            let img = img.into_rgba8();
            let (width, height) = img.dimensions();
            egui::IconData {
                rgba: img.into_raw(),
                width,
                height,
            }
        }
        Err(_) => egui::IconData {
            rgba: vec![0; 4],
            width: 1,
            height: 1,
        },
    }
}
