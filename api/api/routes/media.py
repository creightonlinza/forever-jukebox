"""Audio file routes."""

from __future__ import annotations

import threading

from fastapi import APIRouter, HTTPException

from ..db import get_job
from ..paths import DB_PATH, STORAGE_ROOT
from ..route_responses import NOT_FOUND
from ..storage import LocalStore, get_store
from ..utils import audio_path_for, get_logger
from .jobs_runtime import ensure_browser_playable_audio

router = APIRouter()
logger = get_logger()

# Cache job ids already verified as browser-playable during this process so
# repeated requests skip ffprobe.
_verified_playable_audio_jobs: set[str] = set()
_verified_audio_lock = threading.Lock()
_job_transcode_locks: dict[str, threading.Lock] = {}


def _lock_for_job(job_id: str) -> threading.Lock:
    """Return a per-job lock so transcoding one file does not block other jobs."""
    with _verified_audio_lock:
        lock = _job_transcode_locks.get(job_id)
        if lock is None:
            lock = threading.Lock()
            _job_transcode_locks[job_id] = lock
        return lock


def _ensure_local_audio_playable(job_id: str) -> None:
    """Self-heal legacy locally stored audio files encoded with non-browser codecs."""
    with _verified_audio_lock:
        if job_id in _verified_playable_audio_jobs:
            return
    path = audio_path_for(STORAGE_ROOT, job_id)
    if path is None or not path.exists():
        return
    with _lock_for_job(job_id):
        with _verified_audio_lock:
            if job_id in _verified_playable_audio_jobs:
                return
        try:
            ensure_browser_playable_audio(path)
        except Exception as exc:
            logger.warning("Failed to transcode legacy audio for job %s: %s", job_id, exc)
            return
        with _verified_audio_lock:
            _verified_playable_audio_jobs.add(job_id)
            _job_transcode_locks.pop(job_id, None)


@router.get("/api/audio/{job_id}", responses=NOT_FOUND)
def get_audio(job_id: str):
    job = get_job(DB_PATH, job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    store = get_store(STORAGE_ROOT)
    if isinstance(store, LocalStore):
        _ensure_local_audio_playable(job.id)
    response = store.audio_response(job.id)
    if response is None:
        raise HTTPException(status_code=404, detail="Audio missing")
    return response

