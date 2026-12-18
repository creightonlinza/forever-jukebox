from __future__ import annotations

import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from api.main import app
from api.security_headers import CSP_REPORT_ONLY_HEADER, content_policy, inline_script_hashes


class SecurityHeadersTest(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)

    def _assert_base_headers(self, response) -> None:
        self.assertEqual(response.headers["strict-transport-security"], "max-age=31536000")
        self.assertEqual(response.headers["x-content-type-options"], "nosniff")
        self.assertEqual(response.headers["content-security-policy"], "frame-ancestors 'none'")

    def test_api_responses_carry_the_headers(self) -> None:
        response = self.client.get("/api/does-not-exist")
        self._assert_base_headers(response)
        self.assertNotIn(CSP_REPORT_ONLY_HEADER.lower(), response.headers)

    def test_rejected_bodies_carry_the_headers(self) -> None:
        response = self.client.post(
            "/api/favorites/sync",
            content=b"x" * (2 * 1024 * 1024),
            headers={"Content-Type": "application/json"},
        )
        self.assertEqual(response.status_code, 413)
        self._assert_base_headers(response)

    def test_inline_scripts_are_hashed(self) -> None:
        html = (
            "<head><script>a()</script><script src='/x.js'></script>"
            '<script nomodule crossorigin id="e" data-src="/y.js">b()</script></head>'
        )
        self.assertEqual(
            inline_script_hashes(html),
            [
                "'sha256-qVpDBgj7bpq5hMAcGp3AOc79J3Y1Z4HvySTwKrWDoy4='",
                "'sha256-cf242PFc/kb7xD0Qzhsmd9vvRkc+cWFmbi+k+YvtdKc='",
            ],
        )

    def test_policy_allows_the_storage_host(self) -> None:
        with patch.dict(os.environ, {"AWS_ENDPOINT_URL_S3": "https://fly.storage.example"}):
            policy = content_policy()
        self.assertIn(
            "media-src 'self' blob: https://fly.storage.example https://*.fly.storage.example",
            policy,
        )
        with patch.dict(os.environ, {"AWS_ENDPOINT_URL_S3": "http://minio:9000"}):
            self.assertIn(
                "media-src 'self' blob: http://minio:9000 http://*.minio:9000", content_policy()
            )
        with patch.dict(os.environ, {}, clear=True):
            self.assertIn("media-src 'self' blob:;", content_policy())

    def test_policy_hashes_reach_the_script_source(self) -> None:
        policy = content_policy(["'sha256-abc'"])
        self.assertIn(
            "script-src 'self' 'wasm-unsafe-eval' https://*.googletagmanager.com 'sha256-abc';",
            policy,
        )
        self.assertIn("https://docs.google.com", policy)
        self.assertIn("object-src 'none'", policy)

    def test_hsts_can_be_turned_off(self) -> None:
        with patch.dict(os.environ, {"DISABLE_HSTS": "true"}):
            response = self.client.get("/api/does-not-exist")
        self.assertNotIn("strict-transport-security", response.headers)
        self.assertEqual(response.headers["x-content-type-options"], "nosniff")


if __name__ == "__main__":
    unittest.main()
