from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi import BackgroundTasks, FastAPI, HTTPException
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient

from api.db import create_job, get_recent_tracks, get_top_tracks, increment_job_plays, init_db
from api.models import AnalysisYoutubeRequest
from api.rate_limit import reset_rate_limits
from api.routes import jobs as jobs_routes


class JobInputLimitsTest(unittest.TestCase):
    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.db_path = Path(temp_dir.name) / "jobs.db"
        init_db(self.db_path)
        for target in (
            patch.object(jobs_routes, "DB_PATH", self.db_path),
            patch.dict(os.environ, {"MAX_TRACK_LENGTH": "10"}, clear=True),
            patch.object(jobs_routes, "download_source_audio", MagicMock()),
        ):
            target.start()
            self.addCleanup(target.stop)

    def _submit(self, youtube_id: str, **fields):
        return jobs_routes.create_analysis_youtube(
            BackgroundTasks(), AnalysisYoutubeRequest(youtube_id=youtube_id, **fields)
        )

    def test_youtube_id_must_be_a_plain_video_id(self) -> None:
        for youtube_id in ("abcdefghijk&x=1", "abcdefghij", "abcdefghijk#t", "../etc/passw"):
            with self.subTest(youtube_id=youtube_id), self.assertRaises(HTTPException) as ctx:
                self._submit(youtube_id)
            self.assertEqual(ctx.exception.status_code, 400)

    def test_known_video_skips_the_youtube_metadata_request(self) -> None:
        resolve = MagicMock(return_value=MagicMock(duration_s=60.0))
        with patch.object(jobs_routes, "resolve_source_info", resolve):
            first = self._submit("abcdefghijk")
            second = self._submit("abcdefghijk")

        self.assertEqual(resolve.call_count, 1)
        self.assertEqual(first.status_code, 202)
        self.assertEqual(second.status_code, 202)

    def test_title_and_artist_are_truncated_and_cleaned(self) -> None:
        long_title = AnalysisYoutubeRequest(youtube_id="abcdefghijk", title="a" * 201)
        self.assertEqual(long_title.title, "a" * 200)
        payload = AnalysisYoutubeRequest(
            youtube_id="abcdefghijk", title="So\x00ng‮\nB", artist="Art\x1bist"
        )
        self.assertEqual((payload.title, payload.artist), ("Song B", "Artist"))
        kept = "B C　D مرحبا \U0001f468‍\U0001f469"
        self.assertEqual(AnalysisYoutubeRequest(youtube_id="abcdefghijk", title=kept).title, kept)

    def test_public_lists_show_only_completed_jobs(self) -> None:
        for job_id, status in (("failed-job", "failed"), ("done-job", "complete")):
            create_job(
                self.db_path,
                job_id,
                status=status,
                track_title=f"Title {job_id}",
                track_artist="Artist",
                source_id=f"{job_id[:4]}abcdefg",
                source_provider="youtube",
            )
            increment_job_plays(self.db_path, job_id)

        top_ids = [item["id"] for item in get_top_tracks(self.db_path, limit=10)]
        recent_ids = [item["id"] for item in get_recent_tracks(self.db_path, limit=10)]

        self.assertEqual(top_ids, ["done-job"])
        self.assertEqual(recent_ids, ["done-job"])


class JobRouteLimitTest(unittest.TestCase):
    def setUp(self) -> None:
        reset_rate_limits()
        self.addCleanup(reset_rate_limits)

    def test_youtube_and_url_jobs_share_one_limit(self) -> None:
        app = FastAPI()
        app.include_router(jobs_routes.router)
        client = TestClient(app)
        ok = JSONResponse({"id": "x"}, status_code=202)
        with (
            patch.dict(os.environ, {"ALLOW_USER_URL": "true"}, clear=True),
            patch.object(jobs_routes, "_create_source_job", return_value=ok),
            patch.object(jobs_routes, "_find_existing_source_job", return_value=None),
            patch.object(
                jobs_routes,
                "resolve_source_info",
                return_value=MagicMock(provider="youtube", source_id="abcdefghijk", source_url="u"),
            ),
        ):
            statuses = [
                client.post("/api/analysis/youtube", json={"youtube_id": "abcdefghijk"}).status_code
                for _ in range(9)
            ]
            statuses.append(
                client.post(
                    "/api/analysis/url", json={"url": "https://youtu.be/abcdefghijk"}
                ).status_code
            )
            statuses.append(
                client.post("/api/analysis/youtube", json={"youtube_id": "abcdefghijk"}).status_code
            )
        self.assertEqual(statuses, [202] * 10 + [429])

    def test_upload_counts_against_the_same_job_limit(self) -> None:
        app = FastAPI()
        app.include_router(jobs_routes.router)
        client = TestClient(app)
        with patch.dict(os.environ, {}, clear=True):
            statuses = [
                client.post(
                    "/api/upload", files={"file": ("a.mp3", b"x", "audio/mpeg")}
                ).status_code
                for _ in range(11)
            ]
        self.assertEqual(statuses, [403] * 10 + [429])


if __name__ == "__main__":
    unittest.main()
