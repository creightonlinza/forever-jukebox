# Forever Jukebox Desktop (Rust)

A native desktop client for a Forever Jukebox server, written in Rust with
[egui](https://github.com/emilk/egui). It reuses the API, the analysis schema
and the theme tokens from this repo, and re-implements the jukebox branching
engine and the beat-graph visualizer natively so playback and branching happen
inside the app instead of a browser tab.

```
desktop/
  src/
    main.rs            window setup
    app.rs             screens, worker threads, per-frame tick
    config.rs          persisted settings (server URL, volume, theme, tuning)
    api/               blocking client for /api/*
    engine/            Rust port of packages/shared/src/engine
    audio/             decode (symphonia + Opus) and sample-accurate beat splicing
    ui/                theme tokens, header, lists, player, visualizer, tuning
  tests/engine_parity.rs
```

## Build and run

Rust 1.80+ (edition 2021). No Node, Python or ffmpeg is required: the client
streams analysis and audio from a server and decodes audio in-process.

```bash
cd desktop
cargo run --release
```

On Linux you need ALSA and X11/Wayland development headers, for example:

```bash
sudo apt-get install libasound2-dev libxkbcommon-dev libgl1-mesa-dev \
  libx11-dev libxcursor-dev libxrandr-dev libxi-dev
```

On Windows, WebView2 is not needed; the only runtime dependency is a working
audio device. On macOS the app needs microphone-free playback permission only.

## Connecting to a server

The app starts pointed at `https://foreverjukebox.com`. Use the gear icon in the
header to enter any other Forever Jukebox server (including a local
`./dev.sh` instance at `http://localhost:8000`). The setting is stored in
`%APPDATA%\forever-jukebox-desktop\config.json`
(`~/.config/forever-jukebox-desktop/config.json` elsewhere).

Everything the client does goes through the existing API:

| Call | Endpoint |
| --- | --- |
| server capabilities | `GET /api/app-config` |
| track lists | `GET /api/top`, `/api/recent`, `/api/trending` |
| analysis | `GET /api/analysis/{job_id}` |
| audio | `GET /api/audio/{job_id}` |
| YouTube search | `GET /api/search/youtube` |
| new analysis job | `POST /api/analysis/youtube` |

No API changes are required.

## What runs locally

- **Branching engine** — a port of `packages/shared/src/engine` (`graph.ts`,
  `selection.ts`, `JukeboxEngine.ts`, `random.ts`, `beatColors.ts`,
  `analysis.ts`) using index-based beats and edges instead of the TypeScript
  object graph.
- **Audio** — tracks are downloaded once, decoded to memory with symphonia 0.6
  (including Opus in WebM, which is what YouTube downloads usually are), and
  played through rodio. Branches are sample-accurate splices in the decoded
  buffer with a short fade, not network seeks.
- **Visualizer** — the layouts from `packages/shared/src/viz/JukeboxViz.ts`
  (Jukebox/arc, Galaxy, Grid, Infinite, Wave) drawn with egui.

## Parity tests

`test-fixtures/engine-parity/*.json` are language-neutral cases generated from
the TypeScript engine. `desktop/tests/engine_parity.rs` runs the Rust port
against the same files:

```bash
cd desktop
cargo test
```

## Not in this version

User anchors and custom-anchor editing, edge delete/reset, favorites sync,
uploads, the classic tile layout, autocanonizer, the wub machine, extras audio
modes and offline in-app analysis. The app connects to a server; it does not
bundle the Python API.

## License

MIT, same as the rest of the repository.
