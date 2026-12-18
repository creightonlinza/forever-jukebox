"""Shared admin authentication helpers."""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets
from functools import lru_cache
from pathlib import Path

from fastapi import HTTPException

from .db import update_notify_state


ADMIN_KEY_HEADER = "X-Admin-Key"
DELETE_TOKEN_HEADER = "X-Delete-Token"
DELETE_TOKEN_SECRET_KEY = "delete_token_secret"


def admin_key_configured() -> bool:
    return bool(os.environ.get("ADMIN_KEY"))


def admin_key_matches(provided_key: str | None) -> bool:
    expected_key = os.environ.get("ADMIN_KEY")
    return bool(expected_key and provided_key == expected_key)


def require_admin_key(provided_key: str | None) -> None:
    expected_key = os.environ.get("ADMIN_KEY")
    if not expected_key:
        raise HTTPException(status_code=403, detail="ADMIN_KEY is not configured")
    if not provided_key or provided_key != expected_key:
        raise HTTPException(status_code=403, detail="Invalid admin key")


@lru_cache(maxsize=4)
def _delete_token_secret(db_path: Path) -> bytes:
    # Created once per database, so tokens survive restarts.
    _, value = update_notify_state(
        db_path, DELETE_TOKEN_SECRET_KEY, lambda current: current or secrets.token_hex(32)
    )
    return value.encode()


def delete_token_for(db_path: Path, job_id: str) -> str:
    return hmac.new(_delete_token_secret(db_path), job_id.encode(), hashlib.sha256).hexdigest()


def delete_token_matches(db_path: Path, job_id: str, provided_token: str | None) -> bool:
    if not provided_token or not provided_token.isascii():
        return False
    return hmac.compare_digest(delete_token_for(db_path, job_id), provided_token)
