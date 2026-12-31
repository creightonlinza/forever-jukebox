# Forever Jukebox

![Forever Jukebox logo](./fj-logo.png)

The Forever Jukebox is a self-hosted, end-to-end system that analyzes audio,
serves the results via a lightweight API, and powers a refreshed Infinite
Jukebox-style web UI with branching playback and multiple visualizations. It
also includes an installable offline PWA.
It replaces reliance on the deprecated Spotify Audio Analysis engine by
generating similar beat/segment/section data locally.

Also on Android: [Google Play](https://play.google.com/store/apps/details?id=com.foreverjukebox.app.play)
(offline only) or [full APK](https://github.com/creightonlinza/forever-jukebox-android/releases/latest)
(adds Server mode).

## Features

- Three play modes: Jukebox (endless branching playback), Autocanonizer (the song
  as a canon against itself) and Wub Machine (dubstep remix).
- Seven visualizations: Arc, Classic, Galaxy, Grid, Infinite, Wave and Spiral.
- Tuning controls for branch similarity, branch probability and branch filters.
- Audio modes: Nightcore, Daycore, Vaporwave, 8D Audio, 8-Bit, LoFi, Underwater,
  Cathedral, More Cowbell, Swing and Instrumental (desktop browsers with WebGPU only).
- Web UI: search, top tracks, share links and optional favorites sync between devices.
- Offline PWA: in-browser analysis of local files, with MP3 and WAV export.

## Docker (production)

Build and run the container with Docker Compose (serves web UI + offline PWA + API).

Set environment variables:

Required:

- `SPOTIFY_CLIENT_ID`: required for `/api/search/spotify`.
- `SPOTIFY_CLIENT_SECRET`: required for `/api/search/spotify`.

Optional:

- `ADMIN_KEY`: optional; required only for admin-only actions (play-count updates, and deletes outside the 30-minute grace window or without the job's `X-Delete-Token`). Send it via `X-Admin-Key` request header.
- `NTFY_TOPIC_KEY`: optional; sends one ntfy message when YouTube blocks downloads (403 / bot-check / rate-limit errors) and one when a download succeeds again. `GET /api/status/youtube` shows the current state. Also sends one message a day while the installed `yt-dlp` build fails YouTube JS challenges, and one for each stable `yt-dlp` release newer than the installed build.
- `WORKER_COUNT`: optional; defaults to `1` and controls worker concurrency. A single
  instance on a local/container volume supports modest concurrency such as `6`; do not
  point multiple running app instances at the same `jobs.db`.
- `MAX_TRACK_LENGTH`: optional; when set to a positive number (minutes), rejects jobs over that duration.
- `ENGINE_TIMEOUT_MINUTES`: optional; the worker stops an analysis that runs longer than this (default 15). The job fails with no retry.
- `MAX_UPLOAD_MB`: optional; defaults to `20` and caps the size of uploaded files, in whole megabytes (fractions round down; values below `1` use the default).
- `MAX_FAVORITES`: optional; defaults to `150` and controls the maximum favorites sync payload size.
- `ALLOW_USER_UPLOAD`: optional; defaults to `false`. Set `true` to enable `/api/upload`.
- `ALLOW_USER_URL`: optional; defaults to `false`. Set `true` to allow user-supplied URL jobs (YouTube, SoundCloud, Bandcamp).
- `ALLOW_FAVORITES_SYNC`: optional; defaults to `false`. Set `true` to enable favorites sync endpoints.
- `HOSTED_BY_NAME`: optional; shows an instance host credit in the web footer.
- `HOSTED_BY_URL`: optional; links the host credit when `HOSTED_BY_NAME` is set.
- `FEEDBACK_FORM`: optional; shows the **Report a bug** button in Settings, which posts to your own Google Form. Format: `<form id>,<feedback entry>,<app version entry>,<device entry>,<host entry>`, with the numeric part of each field's `entry.<number>` name. Unset or malformed hides the button.
- `CLIENT_IP_HEADER`: optional; the header your reverse proxy sets to the real client IP (for example `Fly-Client-IP` or `X-Real-IP`). Per-IP request limits (HTTP 429) use it. Unset uses uvicorn's client address, which the Docker image takes from `X-Forwarded-For`; any client can set that header, so set this variable behind a proxy.
- `PORT`: optional; defaults to `8000`.
- `STORAGE_BACKEND`: optional; defaults to `local` (audio and analysis under `api/storage/`). Set `s3` to keep them in an S3-compatible bucket (such as Tigris on Fly.io) instead; see [`DEPLOYMENT.md`](./DEPLOYMENT.md#optional-s3-compatible-object-storage).

Example `.env`:

```bash
SPOTIFY_CLIENT_ID=...
SPOTIFY_CLIENT_SECRET=...
ADMIN_KEY=
NTFY_TOPIC_KEY=
WORKER_COUNT=1
MAX_TRACK_LENGTH=12
MAX_UPLOAD_MB=
MAX_FAVORITES=
ALLOW_USER_UPLOAD=false
ALLOW_USER_URL=false
ALLOW_FAVORITES_SYNC=false
HOSTED_BY_NAME=
HOSTED_BY_URL=
FEEDBACK_FORM=
PORT=8000
```

You can put these values in a `.env` file (same directory as `docker-compose.yml`) and Compose will load them automatically.

Run:

```bash
docker compose up --build
```

Notes:

- Dependency updates (`yt-dlp`, `madmom-beats-lite`, `deno`) happen at image build/deploy time. Container startup does not perform network updates.
- To force-refresh externally sourced dependencies, run `docker compose build --no-cache` and then `docker compose up`.

Open:

- Web UI: `http://localhost:8000/`
- Offline PWA: `http://localhost:8000/offline/`

API routes are under `/api/*`. The Compose file uses a named Docker volume
(`storage`) to persist `/app/api/storage`.

## Local Development

Prereqs: Python 3.11, npm (Node.js), ffmpeg.

For Spotify search, copy `.env.example` to `.env` and set `SPOTIFY_CLIENT_ID` and
`SPOTIFY_CLIENT_SECRET`.

All-in-one local dev:

```bash
./dev.sh
```

Local dev startup installs missing dependencies by default and does not check for latest versions each run. To force dependency updates locally, temporarily enable the update toggles in `dev.sh` and rerun it.

Then open the web UI at `http://localhost:5173` (the offline PWA also runs, at `http://localhost:5174`).

Tests: each component documents its own (see Standalone Setup below). The
web UI has unit tests (`cd web && npm test`) and a full-app Playwright e2e
suite (`cd web && npm run test:e2e`) — see [`web/e2e/README.md`](./web/e2e/README.md).

## Structure

- `engine/` — the Forever Jukebox audio analysis engine.
- `api/` — REST API + worker that calls the engine.
- `web/` — Web UI.
- `pwa/` — Offline/local analysis PWA that can also export jukebox audio.
- `packages/shared/` — Shared jukebox engine/audio/visualization code used by
  both `web/` and `pwa/` (npm workspace package `@forever-jukebox/shared`).
- `engine/schema.json` — JSON schema reference for analysis output.

## Standalone Setup

- [`engine/README.md`](./engine/README.md)
- [`api/README.md`](./api/README.md)
- [`web/README.md`](./web/README.md)
- [`pwa/README.md`](./pwa/README.md)

## License

The Forever Jukebox source code is under the [MIT License](./LICENSE). Dependencies and
bundled models keep their own licenses, including:

- Essentia: AGPL-3.0
- FFmpeg (`@ffmpeg/core`) and Rubber Band (`rubberband-wasm`): GPL
- madmom models: CC BY-NC-SA 4.0 (non-commercial); see
  [`THIRD_PARTY.md`](./pwa/public/madmom/LICENSES/THIRD_PARTY.md)

## Credits

- The Infinite Jukebox (Paul Lamere): original concept.
- The Echo Nest / Spotify Audio Analysis: foundational analysis schema and ideas.
- EternalJukebox: keeping the dream alive.
- madmom-beats-lite: parity-safe beat/downbeat extraction package.
- Essentia: audio features and DSP toolkits.
- yt-dlp: YouTube search metadata and audio.

## Star History

<a href="https://www.star-history.com/?repos=creightonlinza%2Fforever-jukebox&type=date&legend=bottom-right">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=creightonlinza/forever-jukebox&type=date&theme=dark&legend=bottom-right" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=creightonlinza/forever-jukebox&type=date&legend=bottom-right" />
   <img alt="Star History Chart" width="600" src="https://api.star-history.com/chart?repos=creightonlinza/forever-jukebox&type=date&legend=bottom-right" />
 </picture>
</a>
