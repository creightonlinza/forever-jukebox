from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi import BackgroundTasks, HTTPException

from api.admin_auth import delete_token_for
from api.db import create_job, get_job, init_db
from api.models import AnalysisYoutubeRequest
from api.routes import jobs as jobs_routes


class DeleteTokenTest(unittest.TestCase):
    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.db_path = Path(temp_dir.name) / "jobs.db"
        init_db(self.db_path)
        for target in (
            patch.object(jobs_routes, "DB_PATH", self.db_path),
            patch.dict(os.environ, {"ADMIN_KEY": "secret"}, clear=True),
            patch.object(jobs_routes, "delete_job_artifacts", MagicMock()),
        ):
            target.start()
            self.addCleanup(target.stop)
        create_job(
            self.db_path,
            "job-1",
            status="downloading",
            track_title="Song",
            track_artist="Artist",
            source_id="abcdefghijk",
            source_provider="youtube",
        )

    def _delete(self, admin_key: str | None = None, token: str | None = None):
        return jobs_routes.delete_job_by_id("job-1", admin_key=admin_key, delete_token=token)

    def test_window_delete_requires_the_job_token(self) -> None:
        for token in (None, "", "wrong", "\u00e9", delete_token_for(self.db_path, "other-job")):
            with self.subTest(token=token), self.assertRaises(HTTPException) as ctx:
                self._delete(token=token)
            self.assertEqual(ctx.exception.status_code, 403)
        self.assertIsNotNone(get_job(self.db_path, "job-1"))

        response = self._delete(token=delete_token_for(self.db_path, "job-1"))

        self.assertEqual(response.status_code, 200)
        self.assertIsNone(get_job(self.db_path, "job-1"))

    def test_valid_token_outside_the_window_is_refused(self) -> None:
        with (
            patch.object(jobs_routes, "DELETE_WITHOUT_ADMIN_SECONDS", -1),
            self.assertRaises(HTTPException) as ctx,
        ):
            self._delete(token=delete_token_for(self.db_path, "job-1"))
        self.assertEqual(ctx.exception.status_code, 403)
        self.assertIsNotNone(get_job(self.db_path, "job-1"))

    def test_admin_delete_needs_no_token(self) -> None:
        response = self._delete(admin_key="secret")

        self.assertEqual(response.status_code, 200)

    def test_token_secret_is_stable_per_database(self) -> None:
        self.assertEqual(
            delete_token_for(self.db_path, "job-1"), delete_token_for(self.db_path, "job-1")
        )

    def test_new_job_returns_a_token_and_reused_job_does_not(self) -> None:
        with patch.object(jobs_routes, "download_source_audio", MagicMock()):
            created = jobs_routes.create_analysis_youtube(
                BackgroundTasks(), AnalysisYoutubeRequest(youtube_id="zyxwvutsrqp")
            )
            reused = jobs_routes.create_analysis_youtube(
                BackgroundTasks(), AnalysisYoutubeRequest(youtube_id="zyxwvutsrqp")
            )

        created_body = json.loads(created.body)
        reused_body = json.loads(reused.body)
        self.assertEqual(
            created_body["delete_token"], delete_token_for(self.db_path, created_body["id"])
        )
        self.assertEqual(reused_body["id"], created_body["id"])
        self.assertNotIn("delete_token", reused_body)


if __name__ == "__main__":
    unittest.main()
