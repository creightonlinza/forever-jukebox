"""Config endpoint."""

from __future__ import annotations

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from ..admin_auth import admin_key_configured
from ..env import env_flag, env_positive_float, env_string
from ..favorites_config import max_favorites
from ..models import AppConfigResponse
from .jobs_runtime import ALLOWED_UPLOAD_EXTS, max_upload_bytes, youtube_block_status

router = APIRouter()


@router.get("/api/app-config")
def get_app_config() -> JSONResponse:
    allow_user_upload = env_flag("ALLOW_USER_UPLOAD")
    allow_user_url = env_flag("ALLOW_USER_URL")
    max_upload_size = max_upload_bytes() if allow_user_upload else None
    allowed_upload_exts = sorted(ALLOWED_UPLOAD_EXTS) if allow_user_upload else None
    payload = AppConfigResponse(
        allow_user_upload=allow_user_upload,
        allow_user_url=allow_user_url,
        allow_favorites_sync=env_flag("ALLOW_FAVORITES_SYNC"),
        allow_track_reports=admin_key_configured(),
        max_upload_size=max_upload_size,
        allowed_upload_exts=allowed_upload_exts,
        max_track_length=env_positive_float("MAX_TRACK_LENGTH"),
        max_favorites=max_favorites(),
        hosted_by_name=env_string("HOSTED_BY_NAME"),
        hosted_by_url=env_string("HOSTED_BY_URL"),
        feedback_form=env_string("FEEDBACK_FORM"),
    )
    return JSONResponse(payload.model_dump(), status_code=200)


@router.get("/api/status/youtube")
def get_youtube_status() -> dict:
    return youtube_block_status()
