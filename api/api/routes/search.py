"""Search routes for Spotify and YouTube."""

from __future__ import annotations

import sqlite3

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import JSONResponse

from ..db import get_job_by_track
from ..models import SearchResponse, SpotifyItem, SpotifySearchResponse
from ..route_responses import error_responses
from ..paths import DB_PATH
from ..settings import load_settings
from ..spotify import search_spotify_tracks
from ..youtube import search_youtube_ytdlp
from .jobs_runtime import is_terminal_job_failure, log_event, should_recycle_job

router = APIRouter()
settings = load_settings()
MAX_SEARCH_QUERY_CHARS = 100
ERROR_YOUTUBE_SEARCH = "YouTube is unavailable. Please try again."
ERROR_SPOTIFY_SEARCH = "Spotify is unavailable. Please try again."


def _search_failure(status_code: int, detail: str, exc: Exception) -> HTTPException:
    """The response carries fixed text; the upstream text goes to the log."""
    log_event("search_failed", status=status_code, error=str(exc))
    return HTTPException(status_code=status_code, detail=detail)


def _normalize_search_query(raw: str) -> str:
    cleaned = "".join(ch for ch in raw if ch.isprintable())
    cleaned = " ".join(cleaned.split()).strip()
    if not cleaned:
        raise HTTPException(status_code=400, detail="q is required")
    return cleaned[:MAX_SEARCH_QUERY_CHARS]


@router.get("/api/search/youtube", responses=error_responses(400, 500, 502))
def search_youtube(
    q: str = Query(..., min_length=1),
    target_duration: float | None = Query(None, ge=0),
) -> JSONResponse:
    query = _normalize_search_query(q)
    try:
        items = search_youtube_ytdlp(query, settings.youtube_search_limit, target_duration)
        payload = SearchResponse(items=items)
        return JSONResponse(payload.model_dump(), status_code=200)
    except RuntimeError as exc:
        raise _search_failure(500, ERROR_YOUTUBE_SEARCH, exc) from exc
    except Exception as exc:
        raise _search_failure(502, ERROR_YOUTUBE_SEARCH, exc) from exc


def _with_existing_job(item: dict) -> dict:
    """Marks a result whose title and artist already have a usable job (read-only)."""
    title, artist = item.get("name"), item.get("artist")
    if not title or not artist:
        return item
    try:
        job = get_job_by_track(DB_PATH, title, artist)
    except sqlite3.Error as exc:
        log_event("spotify_job_lookup_failed", error=str(exc))
        return item
    # A stalled download is restarted only by the select path, so it is not marked.
    if not job or is_terminal_job_failure(job) or should_recycle_job(job):
        return item
    return {**item, "job_id": job.id, "source_provider": job.source_provider}


@router.get("/api/search/spotify", responses=error_responses(400, 502))
def search_spotify(q: str = Query(..., min_length=1)) -> JSONResponse:
    query = _normalize_search_query(q)
    try:
        items = search_spotify_tracks(query, settings, settings.search_limit)
    except Exception as exc:
        raise _search_failure(502, ERROR_SPOTIFY_SEARCH, exc) from exc
    payload = SpotifySearchResponse(items=[SpotifyItem(**_with_existing_job(item)) for item in items])
    return JSONResponse(payload.model_dump(), status_code=200)
