from __future__ import annotations

import unittest

from fastapi.testclient import TestClient

from api.main import app


class SecurityHeadersTest(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)

    def _assert_headers(self, response) -> None:
        self.assertEqual(response.headers["x-content-type-options"], "nosniff")
        self.assertEqual(response.headers["content-security-policy"], "frame-ancestors 'none'")
        self.assertNotIn("strict-transport-security", response.headers)

    def test_api_responses_carry_the_headers(self) -> None:
        self._assert_headers(self.client.get("/api/does-not-exist"))

    def test_rejected_bodies_carry_the_headers(self) -> None:
        response = self.client.post(
            "/api/favorites/sync",
            content=b"x" * (2 * 1024 * 1024),
            headers={"Content-Type": "application/json"},
        )
        self.assertEqual(response.status_code, 413)
        self._assert_headers(response)


if __name__ == "__main__":
    unittest.main()
