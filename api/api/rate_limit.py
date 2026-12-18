"""Per-client request limits kept in process memory (one API process serves all traffic)."""

from __future__ import annotations

import ipaddress
import os
import threading
import time
from collections.abc import Callable

from fastapi import HTTPException, Request

WINDOW_S = 60.0
MAX_TRACKED_KEYS = 10_000
SWEEP_INTERVAL_S = 1.0
RATE_LIMIT_DETAIL = "Too many requests. Please wait a minute and try again."

_lock = threading.Lock()
_windows: dict[tuple[str, str], tuple[float, int]] = {}
_last_sweep = 0.0


def client_ip(request: Request) -> str:
    # CLIENT_IP_HEADER names a header the proxy sets; without it, uvicorn's client address is used.
    header = os.environ.get("CLIENT_IP_HEADER", "").strip()
    if header:
        value = request.headers.get(header, "").strip()
        if value:
            return value
    return request.client.host if request.client else "unknown"


def _client_key(ip: str) -> str:
    # One IPv6 subscriber holds a whole /64, so it counts as one client.
    try:
        address = ipaddress.ip_address(ip)
    except ValueError:
        return ip
    if address.version == 6:
        return str(ipaddress.ip_network(f"{address}/64", strict=False))
    return ip


def _allow(key: tuple[str, str], per_minute: int, now: float) -> bool:
    with _lock:
        start, count = _windows.get(key, (now, 0))
        if now - start >= WINDOW_S:
            start, count = now, 0
        _windows[key] = (start, count + 1)
        if len(_windows) > MAX_TRACKED_KEYS:
            _sweep(now)
        return count < per_minute


def _sweep(now: float) -> None:
    global _last_sweep
    if now - _last_sweep < SWEEP_INTERVAL_S:
        return
    _last_sweep = now
    for stale in [k for k, (start, _) in _windows.items() if now - start >= WINDOW_S]:
        del _windows[stale]
    # Under a flood of distinct clients, drop the oldest windows so memory stays bounded.
    excess = len(_windows) - MAX_TRACKED_KEYS
    if excess > 0:
        oldest = sorted(_windows, key=lambda k: _windows[k][0])[:excess]
        for key in oldest:
            del _windows[key]


def rate_limit(action: str, per_minute: int) -> Callable[[Request], None]:
    """FastAPI dependency: at most per_minute requests per client IP for this action."""

    def dependency(request: Request) -> None:
        key = (_client_key(client_ip(request)), action)
        if not _allow(key, per_minute, time.monotonic()):
            raise HTTPException(status_code=429, detail=RATE_LIMIT_DETAIL)

    return dependency


def reset_rate_limits() -> None:
    global _last_sweep
    with _lock:
        _windows.clear()
        _last_sweep = 0.0
