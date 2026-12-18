from __future__ import annotations

import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from api.routes.jobs_runtime import (
    ERROR_ENGINE,
    ERROR_NO_BEATS_DETECTED,
    is_retryable_download_error,
    normalize_job_error,
)
from worker import worker as worker_module
from worker.worker import JobFailure


def _run_fake_engine(script: str, timeout_s: float = 5.0) -> JobFailure | None:
    """Runs _run_engine with a Python one-liner standing in for the engine."""
    with tempfile.TemporaryDirectory() as tmp:
        fake = Path(tmp) / "fake_engine.py"
        fake.write_text(script)
        real_popen = worker_module.subprocess.Popen

        def popen(cmd, **kwargs):
            kwargs.pop("cwd", None)
            return real_popen([sys.executable, str(fake)], **kwargs)

        with (
            patch.object(worker_module, "ENGINE_TIMEOUT_S", timeout_s),
            patch.object(worker_module.subprocess, "Popen", side_effect=popen),
            patch.object(worker_module, "set_job_progress"),
        ):
            try:
                worker_module._run_engine(
                    "job", Path(tmp) / "in", Path(tmp) / "out", {}, None, None
                )
            except JobFailure as exc:
                return exc
    return None


class EngineRunTest(unittest.TestCase):
    def test_hung_engine_is_killed_and_fails_as_final(self) -> None:
        started = time.monotonic()
        failure = _run_fake_engine(
            "import time\nprint('PROGRESS:10', flush=True)\ntime.sleep(60)\n", 0.5
        )
        self.assertLess(time.monotonic() - started, 10)
        self.assertIsNotNone(failure)
        self.assertIn("took longer than", str(failure))
        self.assertEqual(normalize_job_error(str(failure)), ERROR_ENGINE)
        self.assertFalse(is_retryable_download_error(str(failure)))

    def test_engine_python_error_stays_retryable(self) -> None:
        failure = _run_fake_engine(
            "import sys\nprint('ERROR: Analysis failed: boom')\nsys.exit(1)\n"
        )
        self.assertEqual(str(failure), "ERROR: Analysis failed: boom")
        self.assertTrue(is_retryable_download_error(str(failure)))

    def test_killed_engine_is_final(self) -> None:
        failure = _run_fake_engine("import os, signal\nos.kill(os.getpid(), signal.SIGKILL)\n")
        self.assertEqual(str(failure), "Engine exited with status -9")
        self.assertEqual(normalize_job_error(str(failure)), ERROR_ENGINE)
        self.assertFalse(is_retryable_download_error(str(failure)))

    def test_no_beats_keeps_its_own_message(self) -> None:
        failure = _run_fake_engine(
            "import sys\nprint('ERROR: Analysis failed: No beats or downbeats were detected in this audio.')\nsys.exit(1)\n"
        )
        self.assertEqual(normalize_job_error(str(failure)), ERROR_NO_BEATS_DETECTED)

    def test_successful_engine_raises_nothing(self) -> None:
        self.assertIsNone(_run_fake_engine("print('PROGRESS:50')\nprint('done')\n"))

    def test_dash_prefixed_metadata_reaches_engine_parser(self) -> None:
        script = (
            "import argparse, sys\n"
            "p = argparse.ArgumentParser()\n"
            "p.add_argument('input'); p.add_argument('-o')\n"
            "p.add_argument('--title'); p.add_argument('--artist')\n"
            "a = p.parse_args(sys.argv[1:])\n"
            "assert (a.title, a.artist) == ('-Intro', '-Prey'), a\n"
        )
        with tempfile.TemporaryDirectory() as tmp:
            fake = Path(tmp) / "fake_engine.py"
            fake.write_text(script)
            real_popen = worker_module.subprocess.Popen

            def popen(cmd, **kwargs):
                kwargs.pop("cwd", None)
                return real_popen([sys.executable, str(fake), *cmd[3:]], **kwargs)

            with (
                patch.object(worker_module.subprocess, "Popen", side_effect=popen),
                patch.object(worker_module, "set_job_progress"),
            ):
                worker_module._run_engine(
                    "job", Path(tmp) / "in", Path(tmp) / "out", {}, "-Intro", "-Prey"
                )


if __name__ == "__main__":
    unittest.main()
