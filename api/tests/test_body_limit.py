from __future__ import annotations

import asyncio
import os
import unittest
from unittest.mock import patch

from fastapi import FastAPI, File, Request, UploadFile
from fastapi.testclient import TestClient
from pydantic import BaseModel, ValidationError

from api.body_limit import DEFAULT_MAX_BODY_BYTES, BodySizeLimitMiddleware, max_body_bytes
from api.models import FavoriteTrack


class _Payload(BaseModel):
    text: str


def _client() -> tuple[TestClient, list[str]]:
    app = FastAPI()
    app.add_middleware(BodySizeLimitMiddleware)
    calls: list[str] = []

    @app.post("/echo")
    def echo(payload: _Payload) -> dict:
        calls.append("echo")
        return {"size": len(payload.text)}

    @app.post("/api/upload")
    async def upload(request: Request) -> dict:
        calls.append("upload")
        return {"size": len(await request.body())}

    @app.post("/multipart")
    async def multipart(file: UploadFile = File(...)) -> dict:
        calls.append("multipart")
        return {"size": len(await file.read())}

    return TestClient(app), calls


class BodySizeLimitTest(unittest.TestCase):
    def test_small_body_reaches_the_route(self) -> None:
        client, calls = _client()
        response = client.post("/echo", json={"text": "a" * 1000})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(calls, ["echo"])

    def test_declared_oversized_body_is_refused_before_the_route(self) -> None:
        client, calls = _client()
        response = client.post("/echo", json={"text": "a" * DEFAULT_MAX_BODY_BYTES})
        self.assertEqual(response.status_code, 413)
        self.assertEqual(calls, [])

    def test_chunked_oversized_body_is_refused(self) -> None:
        client, calls = _client()
        chunk = b'{"text": "' + b"a" * (DEFAULT_MAX_BODY_BYTES // 4)

        def body():
            yield chunk
            for _ in range(4):
                yield b"a" * (DEFAULT_MAX_BODY_BYTES // 4)
            yield b'"}'

        response = client.post(
            "/echo", content=body(), headers={"Content-Type": "application/json"}
        )
        self.assertEqual(response.status_code, 413)
        self.assertEqual(calls, [])

    def test_invalid_content_length_is_refused(self) -> None:
        sent: list[dict] = []

        async def receive() -> dict:
            return {"type": "http.request", "body": b'{"text":"a"}', "more_body": False}

        async def send(message: dict) -> None:
            sent.append(message)

        async def app(scope, receive, send) -> None:
            raise AssertionError("the app must not run")

        scope = {
            "type": "http",
            "method": "POST",
            "path": "/echo",
            "root_path": "",
            "headers": [(b"content-length", b"abc")],
        }
        asyncio.run(BodySizeLimitMiddleware(app)(scope, receive, send))
        self.assertEqual(sent[0]["status"], 413)

    def test_chunked_oversized_multipart_upload_is_refused(self) -> None:
        client, calls = _client()
        boundary = "qa"
        head = (
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.mp3"\r\n'
            "Content-Type: audio/mpeg\r\n\r\n"
        ).encode()

        def body():
            yield head
            for _ in range(5):
                yield b"x" * (DEFAULT_MAX_BODY_BYTES // 4)
            yield f"\r\n--{boundary}--\r\n".encode()

        response = client.post(
            "/multipart",
            content=body(),
            headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        )
        self.assertEqual(response.status_code, 413)
        self.assertEqual(calls, [])

    def test_upload_path_is_matched_under_a_root_path(self) -> None:
        sent: list[dict] = []

        async def receive() -> dict:
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message: dict) -> None:
            sent.append(message)

        async def app(scope, receive, send) -> None:
            raise AssertionError("the app must not run")

        scope = {
            "type": "http",
            "method": "POST",
            "path": "/jukebox/api/upload",
            "root_path": "/jukebox",
            "headers": [],
        }
        with patch.dict(os.environ, {}, clear=True):
            asyncio.run(BodySizeLimitMiddleware(app)(scope, receive, send))
        self.assertEqual(sent[0]["status"], 403)

    def test_the_api_app_applies_the_limit(self) -> None:
        from api.main import app

        client = TestClient(app)
        with patch.dict(os.environ, {"ALLOW_FAVORITES_SYNC": "true"}, clear=True):
            response = client.post(
                "/api/favorites/sync",
                content=b"x" * (DEFAULT_MAX_BODY_BYTES + 1),
                headers={"Content-Type": "application/json"},
            )
        self.assertEqual(response.status_code, 413)

    def test_disabled_upload_is_refused_before_the_body_is_read(self) -> None:
        client, calls = _client()
        with patch.dict(os.environ, {}, clear=True):
            response = client.post("/api/upload", content=b"x" * 1000)
        self.assertEqual(response.status_code, 403)
        self.assertEqual(calls, [])

    def test_upload_limit_follows_the_upload_cap(self) -> None:
        client, calls = _client()
        with patch.dict(
            os.environ, {"ALLOW_USER_UPLOAD": "true", "MAX_UPLOAD_MB": "1"}, clear=True
        ):
            self.assertEqual(max_body_bytes("/api/upload"), 2 * 1024 * 1024)
            ok = client.post("/api/upload", content=b"x" * (DEFAULT_MAX_BODY_BYTES + 10))
            too_large = client.post("/api/upload", content=b"x" * (3 * 1024 * 1024))
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(too_large.status_code, 413)
        self.assertEqual(calls, ["upload"])


class FavoriteTrackLimitsTest(unittest.TestCase):
    def test_text_fields_are_cleaned_and_truncated(self) -> None:
        track = FavoriteTrack(uniqueSongId="abc", title="t\u202e" + "x" * 300, artist="A\x00B")
        self.assertEqual(len(track.title), 200)
        self.assertTrue(track.title.startswith("tx"))
        self.assertEqual(track.artist, "AB")

    def test_oversized_id_is_rejected(self) -> None:
        with self.assertRaises(ValidationError):
            FavoriteTrack(uniqueSongId="a" * 201, title="t", artist="a")


if __name__ == "__main__":
    unittest.main()
