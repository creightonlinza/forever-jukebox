from __future__ import annotations

import asyncio
import threading
import time
import unittest

from api.routes import jobs_runtime
from api.routes.jobs_runtime import DOWNLOAD_CONCURRENCY, queue_download


class DownloadPoolTest(unittest.TestCase):
    def test_downloads_run_off_the_request_threads_with_a_cap(self) -> None:
        lock = threading.Lock()
        running = 0
        peak = 0
        names: list[str] = []
        done = threading.Event()
        total = DOWNLOAD_CONCURRENCY * 3
        finished = 0

        def download(_job_id: str) -> None:
            nonlocal running, peak, finished
            with lock:
                running += 1
                peak = max(peak, running)
                names.append(threading.current_thread().name)
            time.sleep(0.05)
            with lock:
                running -= 1
                finished += 1
                if finished == total:
                    done.set()

        async def submit_all() -> None:
            for index in range(total):
                await queue_download(download, f"job{index}")

        asyncio.run(submit_all())
        self.assertTrue(done.wait(5))
        self.assertLessEqual(peak, DOWNLOAD_CONCURRENCY)
        self.assertGreater(peak, 1)
        self.assertTrue(all(name.startswith("download") for name in names))

    def test_a_failed_download_is_logged(self) -> None:
        def download() -> None:
            raise RuntimeError("boom")

        with self.assertLogs(jobs_runtime.logger, level="ERROR") as logs:
            asyncio.run(queue_download(download))
            deadline = time.monotonic() + 5
            while not logs.output and time.monotonic() < deadline:
                time.sleep(0.01)
        self.assertIn("Download task failed", logs.output[0])


if __name__ == "__main__":
    unittest.main()
