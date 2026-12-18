"""Shared API utilities."""

from __future__ import annotations

import gzip
import json
import logging
import unicodedata
from pathlib import Path
from typing import Any


LOGGER_NAME = "foreverjukebox.api"


def get_logger(name: str = LOGGER_NAME) -> logging.Logger:
    logger = logging.getLogger(name)
    if not logger.handlers:
        handler = logging.StreamHandler()
        formatter = logging.Formatter("[%(levelname)s] %(message)s")
        handler.setFormatter(formatter)
        logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    return logger


def abs_storage_path(storage_root: Path, path_str: str) -> Path:
    path = Path(path_str)
    if path.is_absolute():
        if path.exists():
            return path
        audio_candidate = storage_root / "audio" / path.name
        if audio_candidate.exists():
            return audio_candidate
        analysis_candidate = storage_root / "analysis" / path.name
        if analysis_candidate.exists():
            return analysis_candidate
        return path
    return (storage_root / path).resolve()


def analysis_path_for(storage_root: Path, job_id: str) -> Path:
    """Deterministic analysis result path: analysis/<id>.json.

    This is the plain-JSON path the engine writes to; completed results are
    stored gzipped alongside it. Use resolve_analysis_path to find the file
    that actually exists on disk.
    """
    return storage_root / "analysis" / f"{job_id}.json"


def resolve_analysis_path(storage_root: Path, job_id: str) -> Path:
    """On-disk analysis file for a job: .json.gz preferred, legacy .json fallback."""
    plain = analysis_path_for(storage_root, job_id)
    gz = plain.with_name(plain.name + ".gz")
    return gz if gz.exists() else plain


def read_analysis_json(path: Path) -> Any:
    if path.suffix == ".gz":
        with gzip.open(path, "rt", encoding="utf-8") as handle:
            return json.load(handle)
    return json.loads(path.read_text(encoding="utf-8"))


# yt-dlp writes transient files alongside the final audio while downloading:
# partial files (audio/<id>.<ext>.part, .ytdl) and DASH fragments
# (audio/<id>.f251.<ext>). All start with "<id>." so a naive glob can match
# them mid-download; the finished audio is always exactly "<id>.<ext>" with a
# single extension component.
_AUDIO_TEMP_SUFFIXES = {".part", ".ytdl", ".tmp", ".temp"}


def audio_path_for(storage_root: Path, job_id: str) -> Path | None:
    """Resolve the finished audio file for a job by globbing audio/<id>.*.

    The job id is a unique UUID, so at most one final audio file exists. The
    extension varies (yt-dlp's chosen container, or the upload's own suffix),
    so it cannot be derived without touching the filesystem. Transient
    download artifacts are skipped. Returns None when no finished audio file is
    present.
    """
    for candidate in sorted((storage_root / "audio").glob(f"{job_id}.*")):
        if is_finished_audio(candidate, job_id):
            return candidate
    return None


def is_finished_audio(path: Path, job_id: str) -> bool:
    """True for exactly "<id>.<ext>", rejecting fragments and transient download files."""
    return path.name == f"{job_id}{path.suffix}" and path.suffix.lower() not in _AUDIO_TEMP_SUFFIXES


TRACK_TEXT_MAX_LENGTH = 200
# Bidi overrides can flip how public lists render a title.
_BIDI_CONTROLS = {chr(code) for code in (*range(0x202A, 0x202F), *range(0x2066, 0x206A))}


def clean_track_text(value: object) -> object:
    """Drops control and bidi characters, keeps all other text, and truncates."""
    if not isinstance(value, str):
        return value
    cleaned = "".join(
        " " if ch in "\t\n\r" else ch
        for ch in value
        if ch in "\t\n\r" or (unicodedata.category(ch) != "Cc" and ch not in _BIDI_CONTROLS)
    )
    return cleaned[:TRACK_TEXT_MAX_LENGTH]
