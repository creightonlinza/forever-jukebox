"""yt-dlp configuration helpers."""

from __future__ import annotations

import sys
from typing import Any, Dict


class _AlertLogger:
    """Prints yt-dlp warnings and errors to stderr and reports JS challenge solver failures."""

    def debug(self, message: str) -> None:
        # yt-dlp requires this method and sends info messages here too; both are dropped.
        pass

    def warning(self, message: str) -> None:
        print(f"WARNING: {message}", file=sys.stderr)
        if "solving failed" in message:
            # Imported here because jobs_runtime imports this module.
            from .routes.jobs_runtime import notify_ytdlp_solver_failure

            notify_ytdlp_solver_failure()

    def error(self, message: str) -> None:
        print(message, file=sys.stderr)


def apply_ejs_config(options: Dict[str, Any]) -> Dict[str, Any]:
    """Ensure yt-dlp has JS runtime, EJS component and logger configuration."""
    options.setdefault("js_runtimes", {"deno": {}})
    options.setdefault("remote_components", ["ejs:github"])
    options.setdefault("logger", _AlertLogger())
    return options


def apply_source_impersonation(options: Dict[str, Any], provider: str | None) -> Dict[str, Any]:
    """Impersonate Safari for Bandcamp, which challenges plain and newest-Chrome clients."""
    if provider == "bandcamp":
        from yt_dlp.networking.impersonate import ImpersonateTarget

        options.setdefault("impersonate", ImpersonateTarget.from_str("safari"))
    return options
