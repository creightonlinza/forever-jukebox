"""One-time pass that transcodes stored audio browsers can't decode."""

from __future__ import annotations

from pathlib import Path

from .db import get_job, get_notify_state, list_complete_job_ids, update_notify_state
from .routes.jobs_runtime import (
    is_browser_playable,
    probe_audio_format,
    replace_with_transcode,
    transcode_to_aac,
)
from .storage import Store, StorageError
from .utils import get_logger

# Holds the last checked job id while the pass runs, then DONE.
STATE_KEY = "audio_repair"
DONE = "done"
# Browsers decode the audio these normally hold, so they are not probed.
PLAYABLE_SUFFIXES = {".webm", ".mp3"}
SAVE_EVERY = 100
logger = get_logger()


def make_stored_audio_playable(store: Store, job_id: str, path: Path) -> Path:
    """Transcode and re-store the job's audio if browsers can't decode it; returns the file to use."""
    if is_browser_playable(*probe_audio_format(path)):
        return path
    try:
        tmp_path = transcode_to_aac(path)
    except RuntimeError as exc:
        logger.warning("Could not repair audio for job %s: %s", job_id, exc)
        return path
    try:
        # Stored before the swap, so an interrupted upload leaves the original to retry from.
        store.save_audio(job_id, tmp_path)
    except Exception as exc:
        raise StorageError(f"Audio upload failed: {exc}") from exc
    return replace_with_transcode(path, tmp_path)


def _repair_job(db_path: Path, store: Store, job_id: str) -> None:
    # Without its analysis a finished job can be requeued; the worker repairs the audio then.
    if not store.has_analysis(job_id):
        return
    try:
        with store.local_audio(job_id) as path:
            if path is not None:
                make_stored_audio_playable(store, job_id, path)
    except Exception:
        # Deleting a track also removes the files being worked on.
        if get_job(db_path, job_id) is not None:
            raise
    if get_job(db_path, job_id) is None:
        store.delete_audio(job_id)


def repair_stored_audio(db_path: Path, store: Store) -> None:
    """Check each finished job once, resuming after the last saved one. Storage errors raise."""
    last_id = get_notify_state(db_path, STATE_KEY) or ""
    if last_id == DONE:
        return
    job_ids = list_complete_job_ids(db_path, last_id)
    for count, (job_id, suffix) in enumerate(store.audio_suffixes(job_ids), 1):
        if suffix is not None and suffix.lower() not in PLAYABLE_SUFFIXES:
            _repair_job(db_path, store, job_id)
        if count % SAVE_EVERY == 0:
            update_notify_state(db_path, STATE_KEY, lambda _, job_id=job_id: job_id)
    update_notify_state(db_path, STATE_KEY, lambda _: DONE)
    logger.info("Stored audio check finished")
