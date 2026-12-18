"""Request body size limits, applied before any route reads or spools the body."""

from __future__ import annotations

from fastapi import HTTPException
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .env import env_flag
from .routes.jobs_runtime import max_upload_bytes

DEFAULT_MAX_BODY_BYTES = 1024 * 1024
# Room for multipart boundaries and headers around the uploaded file.
UPLOAD_OVERHEAD_BYTES = 1024 * 1024
UPLOAD_PATH = "/api/upload"
UPLOADS_DISABLED_DETAIL = "User uploads are disabled"
BODY_TOO_LARGE_DETAIL = "Request body too large"


def max_body_bytes(path: str) -> int:
    if path == UPLOAD_PATH:
        return max_upload_bytes() + UPLOAD_OVERHEAD_BYTES
    return DEFAULT_MAX_BODY_BYTES


class BodySizeLimitMiddleware:
    """Rejects oversized bodies by Content-Length, and counts chunked bodies as they arrive."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path = scope["path"]
        root_path = scope.get("root_path", "")
        # Behind uvicorn --root-path, the route path follows the prefix.
        if root_path and path.startswith(root_path):
            path = path[len(root_path) :]
        if path == UPLOAD_PATH and scope["method"] == "POST" and not env_flag("ALLOW_USER_UPLOAD"):
            await JSONResponse({"detail": UPLOADS_DISABLED_DETAIL}, status_code=403)(scope, receive, send)
            return
        limit = max_body_bytes(path)
        declared = dict(scope["headers"]).get(b"content-length")
        if declared is not None:
            try:
                too_large = int(declared) > limit
            except ValueError:
                too_large = True
            if too_large:
                await JSONResponse({"detail": BODY_TOO_LARGE_DETAIL}, status_code=413)(
                    scope, receive, send
                )
                return

        received = 0

        async def limited_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    # FastAPI turns this into the response while it reads the body.
                    raise HTTPException(status_code=413, detail=BODY_TOO_LARGE_DETAIL)
            return message

        await self.app(scope, limited_receive, send)
