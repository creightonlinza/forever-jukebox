"""Browser security headers on every response, and a report-only content policy for pages."""

from __future__ import annotations

import base64
import hashlib
import os
import re
from urllib.parse import urlsplit

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .env import env_flag

CSP_REPORT_ONLY_HEADER = "Content-Security-Policy-Report-Only"
HSTS_HEADER = "Strict-Transport-Security"
SECURITY_HEADERS = {
    HSTS_HEADER: "max-age=31536000",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "frame-ancestors 'none'",
}
# Inline scripts are those without a src attribute; data-src does not count.
INLINE_SCRIPT_RE = re.compile(r"<script(?![^>]*\ssrc=)[^>]*>(.*?)</script>", re.DOTALL)
GOOGLE_TAG_MANAGER = "https://*.googletagmanager.com"
GOOGLE_ANALYTICS = (
    f"{GOOGLE_TAG_MANAGER} https://*.google-analytics.com https://*.analytics.google.com"
)
FEEDBACK_FORM_HOST = "https://docs.google.com"
INSTRUMENTAL_MODEL_HOSTS = "https://huggingface.co https://*.huggingface.co https://*.hf.co"


def inline_script_hashes(html: str) -> list[str]:
    return [
        "'sha256-" + base64.b64encode(hashlib.sha256(body.encode()).digest()).decode() + "'"
        for body in INLINE_SCRIPT_RE.findall(html)
    ]


def _storage_hosts() -> str:
    """Bucket storage serves audio by redirect, from the endpoint host or a bucket subdomain."""
    parts = urlsplit(os.environ.get("AWS_ENDPOINT_URL_S3", ""))
    if not parts.hostname:
        return ""
    port = f":{parts.port}" if parts.port else ""
    scheme = parts.scheme or "https"
    return f" {scheme}://{parts.hostname}{port} {scheme}://*.{parts.hostname}{port}"


def content_policy(script_hashes: list[str] | None = None) -> str:
    hashes = "".join(f" {value}" for value in script_hashes or [])
    storage = _storage_hosts()
    return "; ".join(
        [
            "default-src 'self'",
            f"script-src 'self' 'wasm-unsafe-eval' {GOOGLE_TAG_MANAGER}{hashes}",
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
            "font-src 'self' https://fonts.gstatic.com",
            f"img-src 'self' data: blob: https://i.ytimg.com https://i.scdn.co {GOOGLE_ANALYTICS}",
            f"connect-src 'self' {GOOGLE_ANALYTICS} {FEEDBACK_FORM_HOST} "
            f"{INSTRUMENTAL_MODEL_HOSTS}{storage}",
            f"media-src 'self' blob:{storage}",
            "worker-src 'self' blob:",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "frame-ancestors 'none'",
        ]
    )


class SecurityHeadersMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        send_hsts = not env_flag("DISABLE_HSTS")

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                for name, value in SECURITY_HEADERS.items():
                    if name != HSTS_HEADER or send_hsts:
                        headers.setdefault(name, value)
                if headers.get("content-type", "").startswith("text/html"):
                    headers.setdefault(CSP_REPORT_ONLY_HEADER, content_policy())
            await send(message)

        await self.app(scope, receive, send_with_headers)
