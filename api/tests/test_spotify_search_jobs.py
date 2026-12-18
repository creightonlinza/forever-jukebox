from __future__ import annotations

import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from api.db import create_job, init_db, set_job_status
from api.routes import search as search_routes


def spotify_item(name: str | None, artist: str | None) -> dict:
    return {"id": f"sp-{name}", "name": name, "artist": artist, "duration": 200, "image": None}


class SpotifySearchJobTest(unittest.TestCase):
    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(temp_dir.cleanup)
        self.db_path = Path(temp_dir.name) / "jobs.db"
        init_db(self.db_path)
        db_patch = patch.object(search_routes, "DB_PATH", self.db_path)
        db_patch.start()
        self.addCleanup(db_patch.stop)
        search_routes.clear_search_cache()
        self.addCleanup(search_routes.clear_search_cache)

    def _search(self, items: list[dict]) -> list[dict]:
        with patch.object(search_routes, "search_spotify_tracks", return_value=items):
            response = search_routes.search_spotify("query")
        return json.loads(response.body)["items"]

    def _job(self, job_id: str, title: str, artist: str, provider: str = "youtube") -> None:
        create_job(
            self.db_path,
            job_id,
            status="complete",
            track_title=title,
            track_artist=artist,
            source_id=f"src-{job_id}",
            source_provider=provider,
        )

    def test_marks_only_results_with_an_existing_job(self) -> None:
        self._job("job-1", "Song", "Artist", provider="soundcloud")

        items = self._search([spotify_item("Song", "Artist"), spotify_item("Other", "Artist")])

        self.assertEqual((items[0]["job_id"], items[0]["source_provider"]), ("job-1", "soundcloud"))
        self.assertEqual((items[1]["job_id"], items[1]["source_provider"]), (None, None))

    def test_match_is_exact_on_title_and_artist(self) -> None:
        self._job("job-1", "Song", "Artist")

        items = self._search([spotify_item("song", "Artist"), spotify_item("Song", None)])

        self.assertEqual([item["job_id"] for item in items], [None, None])

    def test_terminal_failure_is_not_marked_but_retryable_failure_is(self) -> None:
        self._job("job-1", "Dead", "Artist")
        set_job_status(self.db_path, "job-1", "failed", error="Engine exited with code 1")
        self._job("job-2", "Retry", "Artist")
        set_job_status(self.db_path, "job-2", "failed", error="Video unavailable")

        items = self._search([spotify_item("Dead", "Artist"), spotify_item("Retry", "Artist")])

        self.assertEqual([item["job_id"] for item in items], [None, "job-2"])

    def test_stalled_download_is_not_marked(self) -> None:
        self._job("job-1", "Stalled", "Artist")

        with patch.object(search_routes, "should_recycle_job", return_value=True):
            items = self._search([spotify_item("Stalled", "Artist")])

        self.assertIsNone(items[0]["job_id"])

    def test_lookup_failure_keeps_the_results(self) -> None:
        with patch.object(search_routes, "get_job_by_track", side_effect=sqlite3.OperationalError("locked")):
            with self.assertLogs(level="INFO"):
                items = self._search([spotify_item("Song", "Artist")])

        self.assertEqual((items[0]["name"], items[0]["job_id"]), ("Song", None))

    def test_track_lookup_uses_an_index(self) -> None:
        with sqlite3.connect(self.db_path) as conn:
            plan = conn.execute(
                "EXPLAIN QUERY PLAN SELECT j.id FROM jobs j JOIN sources s ON s.id = j.source_ref "
                "WHERE s.track_title = ? AND s.track_artist = ?",
                ("Song", "Artist"),
            ).fetchall()
        self.assertTrue(any("idx_sources_track" in str(row) for row in plan), plan)


if __name__ == "__main__":
    unittest.main()
