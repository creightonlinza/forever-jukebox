from __future__ import annotations

import unittest

from api.ytdlp_config import apply_source_impersonation


class SourceImpersonationTests(unittest.TestCase):
    def test_bandcamp_impersonates_safari(self) -> None:
        options = apply_source_impersonation({}, "bandcamp")
        self.assertEqual(options["impersonate"].client, "safari")

    def test_other_providers_do_not_impersonate(self) -> None:
        for provider in ("youtube", "soundcloud", None):
            self.assertNotIn("impersonate", apply_source_impersonation({}, provider))


if __name__ == "__main__":
    unittest.main()
