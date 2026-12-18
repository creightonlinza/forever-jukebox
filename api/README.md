# Forever Jukebox Analysis API

REST API wrapper for the analysis generator. This codebase is intentionally separate from the analysis engine in `engine/`.

## Setup

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Linting (ruff):

```bash
pip install -r requirements-dev.txt
ruff check api worker
```

Tests (pytest):

```bash
pip install -r requirements-dev.txt
pytest
```

## Configure the generator

Set environment variables:

Required:

- `ENGINE_REPO` (example: `../engine`)

Optional:

- `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`
- `ADMIN_KEY`
- `NTFY_TOPIC_KEY`
- `WORKER_COUNT`
- `MAX_TRACK_LENGTH`
- `MAX_FAVORITES`
- `ALLOW_USER_UPLOAD`
- `ALLOW_USER_URL`
- `ALLOW_FAVORITES_SYNC`
- `HOSTED_BY_NAME`
- `HOSTED_BY_URL`
- `FEEDBACK_FORM`
- `CLIENT_IP_HEADER`

For defaults and behavior details, see the canonical Docker env reference in the root README: [`../README.md#docker-production`](../README.md#docker-production).

Example shell exports:

```bash
export ENGINE_REPO=../engine
# Optional:
# export SPOTIFY_CLIENT_ID=...
# export SPOTIFY_CLIENT_SECRET=...
# export ADMIN_KEY=
# export NTFY_TOPIC_KEY=
export WORKER_COUNT=1
# export MAX_TRACK_LENGTH=12
# export MAX_FAVORITES=150
# export ALLOW_USER_UPLOAD=true
# export ALLOW_USER_URL=true
# export ALLOW_FAVORITES_SYNC=true
# export HOSTED_BY_NAME="Example Host"
# export HOSTED_BY_URL="https://example.com"
# export FEEDBACK_FORM="<form id>,<feedback entry>,<app version entry>,<device entry>,<host entry>"
```

## yt-dlp EJS runtime

yt-dlp requires a JS runtime to solve YouTube challenges. We use Deno and
configure EJS scripts in code. In Docker deploys, dependency refresh
(`yt-dlp`, `madmom-beats-lite`, `deno`) happens at image build/deploy time,
not on regular container startup.

## Run the API

```bash
uvicorn api.main:app --host 0.0.0.0 --port 8000
```

## Run the worker

```bash
python worker/worker.py
```

## Usage

Poll for analysis:

```bash
curl /api/analysis/<id>
```

Responses:

- `202` for `downloading`, `queued`, or `processing` (includes `progress`)
- `200` with `complete` + `result` JSON
- `200` with `failed` + `error` (failed jobs are retained with logs for inspection/repair; retryable download failures restart with the same job ID on the next source request)

Retry a failed job:

```bash
curl -X POST /api/jobs/<id>/retry
```

The backend restarts retryable source failures in place and otherwise returns
the job's current state unchanged.

Search Spotify:

```bash
curl "/api/search/spotify?q=daft%20punk"
```

Search YouTube (closest matches by duration):

```bash
curl "/api/search/youtube?q=daft%20punk&target_duration=210"
```

Create analysis from YouTube ID:

```bash
curl -X POST "/api/analysis/youtube" -H "Content-Type: application/json" -d '{"youtube_id":"dQw4w9WgXcQ"}'
```

Create analysis from URL (requires `ALLOW_USER_URL=true` for user-supplied jobs; supported domains: YouTube, SoundCloud, Bandcamp):

```bash
curl -X POST "/api/analysis/url" -H "Content-Type: application/json" -d '{"url":"https://soundcloud.com/artist/track"}'
```

Upload audio (requires `ALLOW_USER_UPLOAD=true`, max 20MB, m4a/webm/mp3/wav/flac/ogg/aac; also limited by optional `MAX_TRACK_LENGTH`):

```bash
curl -X POST "/api/upload" -F "file=@/path/to/audio.m4a"
```

Get app configuration flags:

```bash
curl "/api/app-config"
```

Response fields include `allow_user_upload`, `allow_user_url`, `max_upload_size` (bytes, only when uploads enabled), `allowed_upload_exts` (only when uploads enabled), optional `max_track_length` (minutes), `max_favorites`, optional `hosted_by_name` / `hosted_by_url` footer credit fields, and optional `feedback_form`.

Fetch audio for a job:

```bash
curl "/api/audio/<id>"
```


Lookup by source ID:

```bash
curl "/api/jobs/by-source/soundcloud/12345"
```

Increment play count:

```bash
curl -X POST "/api/plays/<id>"
```

Set play count (admin):

```bash
curl -X PATCH "/api/plays/<id>" \
  -H "Content-Type: application/json" \
  -H "X-Admin-Key: $ADMIN_KEY" \
  -d '{"play_count":123}'
```

Fetch top songs (defaults to 10):

```bash
curl "/api/top?limit=10"
```

Fetch trending songs (defaults: limit 25, past 5 days, excluding all-time top 25, minimum play count 3):

```bash
curl "/api/trending"
```

Fetch trending songs with explicit limit:

```bash
curl "/api/trending?limit=25"
```

Fetch recently played songs (defaults to 10):

```bash
curl "/api/recent?limit=10"
```

Report a bad track (`reason` is `wrong_track`, `bad_audio`, or `other`; only the first report per track is kept; returns 403 when `ADMIN_KEY` is not set):

```bash
curl -X POST "/api/reports/<id>" -H "Content-Type: application/json" -d '{"reason":"bad_audio"}'
```

List reported tracks (admin):

```bash
curl "/api/reports" -H "X-Admin-Key: $ADMIN_KEY"
```

Dismiss a track report (admin):

```bash
curl -X DELETE "/api/reports/<id>" -H "X-Admin-Key: $ADMIN_KEY"
```

Create a favorites sync code:

```bash
curl -X POST "/api/favorites/sync" -H "Content-Type: application/json" -d '{"favorites":[{"uniqueSongId":"youtube:dQw4w9WgXcQ","title":"Never Gonna Give You Up","artist":"Rick Astley","duration":213,"sourceType":"youtube"}]}'
```

Favorites sync payloads may include up to the configured `max_favorites` app-config value, which defaults to 150.

Update favorites for an existing sync code:

```bash
curl -X PUT "/api/favorites/sync/bison-laser-sunset" -H "Content-Type: application/json" -d '{"favorites":[{"uniqueSongId":"youtube:dQw4w9WgXcQ","title":"Never Gonna Give You Up","artist":"Rick Astley","duration":213,"sourceType":"youtube"}]}'
```

Fetch favorites by sync code:

```bash
curl "/api/favorites/sync/bison-laser-sunset"
```

Delete a job and its stored files:

```bash
curl -X DELETE "/api/jobs/<id>" -H "X-Admin-Key: $ADMIN_KEY"
```

Within 30 minutes of creation/completion, the `delete_token` from the response that created the job replaces the admin header:

```bash
curl -X DELETE "/api/jobs/<id>" -H "X-Delete-Token: <delete_token>"
```

Preview manual storage cleanup for cold tracks (admin):

```bash
curl -X POST "/api/admin/storage-cleanup" \
  -H "Content-Type: application/json" \
  -H "X-Admin-Key: $ADMIN_KEY" \
  -d '{}'
```

The cleanup policy is server-side: completed jobs whose source has not been
played in over 365 days (`updated_at` is bumped on each play). Pass `days` as
`180`, `365` or `730` to tighten the window when storage is tight or
loosen it to hold tracks longer; anything else is rejected. Tracks that were
never opened (`play_count` 0) qualify after 7 days instead, since loading an
analysis counts as a play. Every provider is eligible, uploads included.

Set `zero_plays_only` to `true` to clear only never-opened tracks and spare
everything anyone has listened to. The 7-day grace is then the whole gate, so
`days` does not apply and every window behaves alike; the response echoes the
flag back.

Cleanup is destructive and matches the admin delete: the audio, analysis and log
files go, and so do the job and source rows. `/listen/<job_id>` links to a
cleaned-up track stop resolving, and a later request for the same track creates a
new job with a freshly picked source.

Each run then prunes favorite entries whose job no longer exists, since favorites
key on job id and such an entry can never resolve again. The sweep covers the
whole favorites store, so it also clears entries left behind by earlier admin
deletes; favorites on failed or in-flight jobs are kept. If the jobs table reads
back empty, pruning stands down rather than emptying every sync list.

Dry-run is the default, and lists every match in `candidates` (oldest first)
alongside the `candidate_bytes` total and the `orphaned_favorites` count it would
prune. To execute the cleanup, set `dry_run` to `false` and include the explicit
confirmation:

```bash
curl -X POST "/api/admin/storage-cleanup" \
  -H "Content-Type: application/json" \
  -H "X-Admin-Key: $ADMIN_KEY" \
  -d '{"dry_run":false,"confirm":"delete"}'
```

Preview a tighter window before committing to it:

```bash
curl -X POST "/api/admin/storage-cleanup" \
  -H "Content-Type: application/json" \
  -H "X-Admin-Key: $ADMIN_KEY" \
  -d '{"days":180}'
```

Clear only the never-opened tracks:

```bash
curl -X POST "/api/admin/storage-cleanup" \
  -H "Content-Type: application/json" \
  -H "X-Admin-Key: $ADMIN_KEY" \
  -d '{"zero_plays_only":true}'
```

## Storage

Jobs and analysis outputs are stored under `storage/` in this repo:

- `storage/audio/`
- `storage/analysis/`
- `storage/logs/` - failure logs (engine output or download errors)
- `storage/jobs.db`
- `storage/favorites.db`

SQLite queueing is intended for one API/worker instance using a local or container
volume. Modest worker concurrency such as `WORKER_COUNT=6` is supported, but do not
share one `jobs.db` across multiple running app containers or NFS-style filesystems.
Do not delete SQLite sidecar files such as `jobs.db-journal`, `jobs.db-wal`, or
`jobs.db-shm` while the app is running.
