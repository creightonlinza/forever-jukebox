from __future__ import annotations

import os
import unittest
from unittest.mock import MagicMock, patch

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from api import rate_limit as rate_limit_module
from api.rate_limit import rate_limit, reset_rate_limits
from api.routes import search as search_routes


def _client() -> TestClient:
    app = FastAPI()

    @app.get("/limited", dependencies=[Depends(rate_limit("test", 3))])
    def limited() -> dict:
        return {"ok": True}

    return TestClient(app)


class RateLimitTest(unittest.TestCase):
    def setUp(self) -> None:
        reset_rate_limits()
        self.addCleanup(reset_rate_limits)

    def test_requests_over_the_limit_get_429(self) -> None:
        client = _client()
        statuses = [client.get("/limited").status_code for _ in range(4)]
        self.assertEqual(statuses, [200, 200, 200, 429])

    def test_a_new_minute_resets_the_count(self) -> None:
        client = _client()
        with patch.object(rate_limit_module.time, "monotonic", return_value=1000.0):
            for _ in range(3):
                client.get("/limited")
            self.assertEqual(client.get("/limited").status_code, 429)
        with patch.object(rate_limit_module.time, "monotonic", return_value=1061.0):
            self.assertEqual(client.get("/limited").status_code, 200)

    def test_clients_are_counted_apart_by_the_configured_header(self) -> None:
        client = _client()
        with patch.dict(os.environ, {"CLIENT_IP_HEADER": "Fly-Client-IP"}):
            for _ in range(3):
                client.get("/limited", headers={"Fly-Client-IP": "1.1.1.1"})
            blocked = client.get("/limited", headers={"Fly-Client-IP": "1.1.1.1"})
            other = client.get("/limited", headers={"Fly-Client-IP": "2.2.2.2"})
        self.assertEqual(blocked.status_code, 429)
        self.assertEqual(other.status_code, 200)

    def test_client_header_is_ignored_unless_configured(self) -> None:
        client = _client()
        with patch.dict(os.environ, {}, clear=True):
            for index in range(3):
                client.get("/limited", headers={"Fly-Client-IP": f"9.9.9.{index}"})
            spoofed = client.get("/limited", headers={"Fly-Client-IP": "9.9.9.99"})
        self.assertEqual(spoofed.status_code, 429)


class ClientKeyTest(unittest.TestCase):
    def test_ipv6_clients_are_grouped_by_64(self) -> None:
        self.assertEqual(
            rate_limit_module._client_key("2001:db8:1:2::1"),
            rate_limit_module._client_key("2001:db8:1:2:ffff::9"),
        )
        self.assertNotEqual(
            rate_limit_module._client_key("2001:db8:1:2::1"),
            rate_limit_module._client_key("2001:db8:1:3::1"),
        )
        self.assertEqual(rate_limit_module._client_key("1.2.3.4"), "1.2.3.4")
        self.assertEqual(rate_limit_module._client_key("not-an-ip"), "not-an-ip")

    def test_tracked_keys_stay_bounded(self) -> None:
        reset_rate_limits()
        self.addCleanup(reset_rate_limits)
        with patch.object(rate_limit_module, "MAX_TRACKED_KEYS", 5):
            for index in range(20):
                rate_limit_module._allow((f"ip{index}", "test"), 3, 1000.0 + index * 2)
            self.assertLessEqual(len(rate_limit_module._windows), 6)
            self.assertIn(("ip19", "test"), rate_limit_module._windows)
            self.assertNotIn(("ip0", "test"), rate_limit_module._windows)


class SearchCacheTest(unittest.TestCase):
    def setUp(self) -> None:
        search_routes.clear_search_cache()
        self.addCleanup(search_routes.clear_search_cache)
        reset_rate_limits()
        self.addCleanup(reset_rate_limits)

    def test_repeat_search_skips_the_upstream_request(self) -> None:
        upstream = MagicMock(return_value=[{"id": "1"}])
        first = search_routes._cached_search(("spotify", "song"), upstream)
        second = search_routes._cached_search(("spotify", "song"), upstream)
        self.assertEqual(upstream.call_count, 1)
        self.assertEqual(first, second)

    def test_empty_results_are_not_cached(self) -> None:
        upstream = MagicMock(return_value=[])
        search_routes._cached_search(("spotify", "song"), upstream)
        search_routes._cached_search(("spotify", "song"), upstream)
        self.assertEqual(upstream.call_count, 2)

    def test_entries_expire_after_the_ttl(self) -> None:
        upstream = MagicMock(return_value=[{"id": "1"}])
        with patch.object(search_routes.time, "monotonic", return_value=100.0):
            search_routes._cached_search(("spotify", "song"), upstream)
        with patch.object(
            search_routes.time, "monotonic", return_value=100.0 + search_routes.SEARCH_CACHE_TTL_S + 1
        ):
            search_routes._cached_search(("spotify", "song"), upstream)
        self.assertEqual(upstream.call_count, 2)

    def test_cache_drops_the_oldest_entry_when_full(self) -> None:
        upstream = MagicMock(return_value=[{"id": "1"}])
        with patch.object(search_routes, "SEARCH_CACHE_MAX_ENTRIES", 2):
            for query in ("a", "b", "c"):
                search_routes._cached_search(("spotify", query), upstream)
            search_routes._cached_search(("spotify", "a"), upstream)
        self.assertEqual(upstream.call_count, 4)

    def test_failed_upstream_search_is_not_cached(self) -> None:
        upstream = MagicMock(side_effect=[RuntimeError("down"), [{"id": "1"}]])
        with self.assertRaises(RuntimeError):
            search_routes._cached_search(("spotify", "song"), upstream)
        self.assertEqual(search_routes._cached_search(("spotify", "song"), upstream), [{"id": "1"}])

    def test_spotify_route_uses_the_cache(self) -> None:
        upstream = MagicMock(
            return_value=[{"id": "1", "name": "Song", "artist": "A", "duration": 1, "image": None}]
        )
        with patch.object(search_routes, "search_spotify_tracks", upstream):
            client = TestClient(_search_app())
            client.get("/api/search/spotify", params={"q": "Song"})
            client.get("/api/search/spotify", params={"q": "song"})
        self.assertEqual(upstream.call_count, 1)


def _search_app() -> FastAPI:
    app = FastAPI()
    app.include_router(search_routes.router)
    return app


if __name__ == "__main__":
    unittest.main()
