from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from api.routes import jobs_runtime as jobs_runtime_module
from api.routes.jobs_runtime import (
    BROWSER_PLAYABLE_AUDIO_FORMAT,
    SOURCE_EXTRACTORS,
    SourceRejected,
    _download_with_403_retry,
    download_source_audio,
    ensure_browser_playable_audio,
    normalize_user_source_url,
    resolve_source_info,
)


def make_fake_ydl_cls(outcomes: list[object]) -> tuple[type, list[dict]]:
    """Build a YoutubeDL stand-in that pops one outcome per extract_info call.

    An Exception outcome is raised; anything else is returned. Records each
    call's opts and URL for assertions.
    """
    calls: list[dict] = []

    class FakeYoutubeDL:
        def __init__(self, opts: dict) -> None:
            self.opts = opts

        def __enter__(self) -> "FakeYoutubeDL":
            return self

        def __exit__(self, *exc_info: object) -> None:
            return None

        def extract_info(self, url: str, download: bool = False) -> object:
            calls.append({"opts": self.opts, "url": url, "download": download})
            outcome = outcomes.pop(0)
            if isinstance(outcome, Exception):
                raise outcome
            return outcome

    return FakeYoutubeDL, calls


class Download403RetryTests(unittest.TestCase):
    def setUp(self) -> None:
        patcher = patch.object(jobs_runtime_module, "HTTP_403_RETRY_DELAY_S", 0)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_success_on_first_attempt_does_not_retry(self) -> None:
        info = {"id": "abc"}
        ydl_cls, calls = make_fake_ydl_cls([info])

        result = _download_with_403_retry(
            ydl_cls, {"format": "bestaudio"}, "https://example.test/v", "job1", "youtube"
        )

        self.assertIs(result, info)
        self.assertEqual(len(calls), 1)

    def test_http_403_retries_once_and_succeeds(self) -> None:
        info = {"id": "abc"}
        ydl_cls, calls = make_fake_ydl_cls(
            [RuntimeError("ERROR: unable to download video data: HTTP Error 403: Forbidden"), info]
        )
        on_retry_calls: list[int] = []

        def on_retry() -> None:
            # Records how many download attempts had run when the hook fired,
            # proving it runs between attempt 1 and attempt 2.
            on_retry_calls.append(len(calls))

        result = _download_with_403_retry(
            ydl_cls,
            {"format": "bestaudio"},
            "https://example.test/v",
            "job1",
            "youtube",
            on_retry=on_retry,
        )

        self.assertIs(result, info)
        self.assertEqual(len(calls), 2)
        self.assertEqual(on_retry_calls, [1])
        self.assertTrue(all(call["download"] for call in calls))
        self.assertTrue(all(call["url"] == "https://example.test/v" for call in calls))

    def test_http_403_on_both_attempts_raises(self) -> None:
        first = RuntimeError("HTTP Error 403: Forbidden")
        second = RuntimeError("HTTP Error 403: Forbidden")
        ydl_cls, calls = make_fake_ydl_cls([first, second])

        with self.assertRaises(RuntimeError) as ctx:
            _download_with_403_retry(
                ydl_cls, {}, "https://example.test/v", "job1", "youtube"
            )

        self.assertIs(ctx.exception, second)
        self.assertEqual(len(calls), 2)

    def test_non_403_error_does_not_retry(self) -> None:
        error = RuntimeError("ERROR: Video unavailable")
        ydl_cls, calls = make_fake_ydl_cls([error])
        on_retry_calls: list[int] = []

        with self.assertRaises(RuntimeError) as ctx:
            _download_with_403_retry(
                ydl_cls,
                {},
                "https://example.test/v",
                "job1",
                "youtube",
                on_retry=lambda: on_retry_calls.append(len(calls)),
            )

        self.assertIs(ctx.exception, error)
        self.assertEqual(len(calls), 1)
        self.assertEqual(on_retry_calls, [])


class SourceUrlSafetyTests(unittest.TestCase):
    def test_supported_urls_normalize(self) -> None:
        cases = {
            "dQw4w9WgXcQ": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ#t=5": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://youtu.be/dQw4w9WgXcQ?si=abc": "https://youtu.be/dQw4w9WgXcQ?si=abc",
            " https://soundcloud.com/artist/song ": "https://soundcloud.com/artist/song",
            "https://Artist.Bandcamp.com/track/song": "https://artist.bandcamp.com/track/song",
            "HTTPS://WWW.YouTube.com/watch?v=dQw4w9WgXcQ": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        }
        for raw, expected in cases.items():
            self.assertEqual(normalize_user_source_url(raw), expected, raw)

    def test_host_confusion_urls_are_rejected(self) -> None:
        for raw in (
            "https://evil.example\\@x.bandcamp.com/track/y",
            "https://x.bandcamp.com\\track/y",
            "https://evil.example@x.bandcamp.com/track/y",
            "https://user:pass@soundcloud.com/a/b",
            "https://:@soundcloud.com/a/b",
            "https://x.bandcamp.com:8080/track/y",
            "https://www.youtube.com:443/watch?v=dQw4w9WgXcQ",
            "https://x.bandcamp.com:abc/track/y",
            "https://evil.example x.bandcamp.com/track/y",
            "https://evil.example/x.bandcamp.com",
        ):
            self.assertIsNone(normalize_user_source_url(raw), raw)

    def test_extractor_list_excludes_generic(self) -> None:
        from yt_dlp import YoutubeDL

        with YoutubeDL({"quiet": True, "allowed_extractors": SOURCE_EXTRACTORS}) as ydl:
            names = {name.lower() for name in ydl._ies}
        self.assertNotIn("generic", names)
        self.assertTrue({"youtube", "soundcloud", "bandcamp"} <= names)

    def test_resolve_restricts_extractors(self) -> None:
        info = {"id": "1", "extractor_key": "Soundcloud", "webpage_url": "https://soundcloud.com/a/b"}
        ydl_cls, calls = make_fake_ydl_cls([info])
        with patch("yt_dlp.YoutubeDL", ydl_cls):
            result = resolve_source_info("https://soundcloud.com/a/b")
        self.assertEqual(result.provider, "soundcloud")
        self.assertEqual(calls[0]["opts"]["allowed_extractors"], SOURCE_EXTRACTORS)

    def test_resolve_rejects_canonical_host_of_another_provider(self) -> None:
        info = {"id": "1", "extractor_key": "Bandcamp", "webpage_url": "http://10.0.0.1/track/y"}
        ydl_cls, _calls = make_fake_ydl_cls([info])
        with patch("yt_dlp.YoutubeDL", ydl_cls):
            with self.assertRaisesRegex(SourceRejected, "Unsupported URL"):
                resolve_source_info("https://x.bandcamp.com/track/y")

    def test_download_restricts_extractors(self) -> None:
        with (
            patch.object(jobs_runtime_module, "get_store"),
            patch.object(jobs_runtime_module, "cleanup_failure"),
            patch.object(
                jobs_runtime_module, "_download_with_403_retry", side_effect=RuntimeError("stop")
            ) as download,
        ):
            download_source_audio("job1", "https://soundcloud.com/a/b", "soundcloud", "owner")
        self.assertEqual(download.call_args.args[1]["allowed_extractors"], SOURCE_EXTRACTORS)

    def test_slow_download_stops_at_the_time_limit(self) -> None:
        clock = [1000.0]

        def fake_download(_ydl_cls, ydl_opts, *_args, **_kwargs):
            hook = ydl_opts["progress_hooks"][0]
            hook({"status": "downloading", "downloaded_bytes": 1, "total_bytes": 10})
            clock[0] += jobs_runtime_module.DOWNLOAD_TIME_LIMIT_S + 1
            hook({"status": "downloading", "downloaded_bytes": 2, "total_bytes": 10})

        with (
            patch.object(jobs_runtime_module, "get_store"),
            patch.object(jobs_runtime_module, "set_job_progress", return_value=True),
            patch.object(jobs_runtime_module, "cleanup_failure") as cleanup,
            patch.object(jobs_runtime_module.time, "monotonic", side_effect=lambda: clock[0]),
            patch.object(
                jobs_runtime_module, "_download_with_403_retry", side_effect=fake_download
            ),
        ):
            download_source_audio("job1", "https://soundcloud.com/a/b", "soundcloud", "owner")
        error = cleanup.call_args.args[1]
        self.assertIn("took longer than", error)
        self.assertTrue(jobs_runtime_module.is_retryable_download_error(error))

    def test_download_refuses_a_stored_host_confusion_url(self) -> None:
        with (
            patch.object(jobs_runtime_module, "get_store"),
            patch.object(jobs_runtime_module, "cleanup_failure") as cleanup,
            patch.object(jobs_runtime_module, "_download_with_403_retry") as download,
        ):
            download_source_audio(
                "job1", "https://evil.example\\@x.bandcamp.com/track/y", "bandcamp", "owner"
            )
        download.assert_not_called()
        cleanup.assert_called_once_with(
            "job1", jobs_runtime_module.ERROR_UNSUPPORTED_SOURCE, "bandcamp", "owner"
        )
        self.assertFalse(
            jobs_runtime_module.is_retryable_download_error(
                jobs_runtime_module.ERROR_UNSUPPORTED_SOURCE
            )
        )


class BrowserPlayableAudioTests(unittest.TestCase):
    def test_download_uses_browser_playable_format_selector(self) -> None:
        with (
            patch.object(jobs_runtime_module, "get_store"),
            patch.object(jobs_runtime_module, "cleanup_failure"),
            patch.object(
                jobs_runtime_module, "_download_with_403_retry", side_effect=RuntimeError("stop")
            ) as download,
        ):
            download_source_audio(
                "job1", "https://www.youtube.com/watch?v=1SEgoi7kjw8", "youtube", "owner"
            )
        self.assertEqual(download.call_args.args[1]["format"], BROWSER_PLAYABLE_AUDIO_FORMAT)

    def test_format_selector_skips_surround_ac3_and_eac3(self) -> None:
        from yt_dlp import YoutubeDL

        with YoutubeDL({"quiet": True, "format": BROWSER_PLAYABLE_AUDIO_FORMAT}) as ydl:
            selector = ydl.build_format_selector(BROWSER_PLAYABLE_AUDIO_FORMAT)
            youtube_formats = [
                {
                    "format_id": "140",
                    "ext": "m4a",
                    "vcodec": "none",
                    "acodec": "mp4a.40.2",
                    "abr": 130,
                    "audio_channels": 2,
                },
                {
                    "format_id": "251",
                    "ext": "webm",
                    "vcodec": "none",
                    "acodec": "opus",
                    "abr": 151,
                    "audio_channels": 2,
                },
                {
                    "format_id": "380",
                    "ext": "m4a",
                    "vcodec": "none",
                    "acodec": "ac-3",
                    "abr": 384,
                    "audio_channels": 6,
                },
                {
                    "format_id": "328",
                    "ext": "m4a",
                    "vcodec": "none",
                    "acodec": "ec-3",
                    "abr": 384,
                    "audio_channels": 6,
                },
            ]
            selected = list(selector({"formats": youtube_formats}))
            self.assertEqual([item["format_id"] for item in selected], ["251"])

            unknown_codec_formats = [
                {
                    "format_id": "sc",
                    "ext": "mp3",
                    "vcodec": "none",
                    "acodec": None,
                    "abr": 128,
                }
            ]
            selected_unknown = list(selector({"formats": unknown_codec_formats}))
            self.assertEqual([item["format_id"] for item in selected_unknown], ["sc"])

    def test_ensure_browser_playable_audio_leaves_playable_or_unknown_unchanged(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            audio_path = Path(tmp) / "track.webm"
            audio_path.write_bytes(b"opus-bytes")

            with (
                patch.object(
                    jobs_runtime_module,
                    "probe_audio_format",
                    return_value=("matroska,webm", "opus"),
                ),
                patch.object(jobs_runtime_module.subprocess, "run") as run_mock,
            ):
                self.assertEqual(ensure_browser_playable_audio(audio_path), audio_path)
                run_mock.assert_not_called()

            with (
                patch.object(jobs_runtime_module, "probe_audio_format", return_value=(None, None)),
                patch.object(jobs_runtime_module.subprocess, "run") as run_mock,
            ):
                self.assertEqual(ensure_browser_playable_audio(audio_path), audio_path)
                run_mock.assert_not_called()

    def test_ensure_browser_playable_audio_transcodes_to_aac_m4a(self) -> None:
        def fake_ffmpeg(cmd: list[str], **_kwargs: object) -> None:
            Path(cmd[-1]).write_bytes(b"aac-bytes")

        cases = (
            ("track.m4a", ("mov,mp4,m4a,3gp,3g2,mj2", "eac3")),
            ("track.aiff", ("aiff", "pcm_s16be")),
            # Little-endian AIFF reports the same codec as WAV.
            ("track.aiff", ("aiff", "pcm_s16le")),
        )
        for name, probed in cases:
            with self.subTest(probed=probed), tempfile.TemporaryDirectory() as tmp:
                audio_path = Path(tmp) / name
                audio_path.write_bytes(b"source-bytes")

                with (
                    patch.object(jobs_runtime_module, "probe_audio_format", return_value=probed),
                    patch.object(
                        jobs_runtime_module.subprocess, "run", side_effect=fake_ffmpeg
                    ) as run_mock,
                ):
                    result = ensure_browser_playable_audio(audio_path)

                self.assertEqual(list(Path(tmp).iterdir()), [result])
                self.assertEqual(result.name, "track.m4a")
                self.assertEqual(result.read_bytes(), b"aac-bytes")
                ffmpeg_cmd = run_mock.call_args.args[0]
                self.assertEqual(ffmpeg_cmd[0], "ffmpeg")
                self.assertIn("aac", ffmpeg_cmd)
                self.assertIn("-ac", ffmpeg_cmd)


if __name__ == "__main__":
    unittest.main()
