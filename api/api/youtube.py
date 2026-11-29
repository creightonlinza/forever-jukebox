"""YouTube search helpers."""

from __future__ import annotations

from typing import Any

from .track_scoring import rank_candidates
from .ytdlp_config import apply_ejs_config


def format_search_title(entry: dict[str, Any]) -> str:
    track = entry.get("track")
    artist = entry.get("artist") or entry.get("uploader")
    if track and artist:
        return f"{track} - {artist}"
    return entry.get("title") or "Unknown title"


def _public_fields(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{"id": item["id"], "title": item["title"], "duration": item["duration"]} for item in items]


def search_youtube_ytdlp(
    query: str,
    max_results: int,
    target_duration: float | None,
) -> list[dict[str, Any]]:
    try:
        from yt_dlp import YoutubeDL
    except Exception as exc:  # pragma: no cover - import guard
        raise RuntimeError("yt-dlp is not available") from exc

    ydl_opts = {
        "quiet": True,
        "skip_download": True,
        "extract_flat": True,
        "nocheckcertificate": True,
    }
    apply_ejs_config(ydl_opts)
    with YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(f"ytsearch{max_results}:{query}", download=False)

    entries = []
    if isinstance(info, dict):
        entries = info.get("entries") or []

    items = []
    for entry in entries:
        if not entry:
            continue
        entry_id = entry.get("id")
        if not entry_id:
            continue
        entry_duration = entry.get("duration")
        if entry_duration is None:
            continue
        items.append(
            {
                "id": entry_id,
                "title": format_search_title(entry),
                "duration": entry_duration,
                "channel": entry.get("channel") or entry.get("uploader") or "",
                "view_count": entry.get("view_count"),
            }
        )

    return _public_fields(rank_candidates(items, query, target_duration))
