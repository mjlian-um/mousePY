"""Tests for the plain-language message shown when the window library cannot start (host/app.py: startup_failure_text).
The real case behind it: a packaged Windows app unpacked from a downloaded / e-mailed .zip (files marked 'from the internet') fails with
'RuntimeError: Failed to resolve Python.Runtime.Loader.Initialize from ...\\pythonnet\\runtime\\Python.Runtime.dll'.
Run:  python host/test_startup.py"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import app  # noqa: E402


def blocked_error():
    """The exact shape of the error from the field: the RuntimeError from clr_loader, raised again while handling it."""
    try:
        try:
            raise RuntimeError(r"Failed to resolve Python.Runtime.Loader.Initialize from C:\APPs\MouseHub\_internal\pythonnet\runtime\Python.Runtime.dll")
        except RuntimeError:
            raise RuntimeError(r"Failed to resolve Python.Runtime.Loader.Initialize from C:\APPs\MouseHub\_internal\pythonnet\runtime\Python.Runtime.dll") from None
    except RuntimeError as e:
        return e


class StartupMessage(unittest.TestCase):
    def test_blocked_zip_gets_the_unblock_instructions(self):
        t = app.startup_failure_text(blocked_error(), app_dir=Path(r"C:\APPs\MouseHub"), frozen=True, platform="win32")
        self.assertIn("Unblock-File", t)
        self.assertIn(r"Get-ChildItem -Recurse 'C:\APPs\MouseHub' | Unblock-File", t)     # the command is ready to paste, with the real folder
        self.assertIn("Properties", t)                                                   # the right-click alternative
        self.assertIn("Python.Runtime", t)                                               # the technical line is kept for whoever helps

    def test_error_chain_is_followed(self):
        try:
            try:
                raise OSError("DLL load failed")
            except OSError as inner:
                raise ImportError("webview.platforms.winforms") from RuntimeError("clr_loader could not start")  # noqa: B904
        except ImportError as e:
            t = app.startup_failure_text(e, app_dir=Path("C:/x"), frozen=True, platform="win32")
        self.assertIn("Unblock-File", t)

    def test_other_windows_failures_point_at_webview2_not_unblock(self):
        t = app.startup_failure_text(RuntimeError("Edge WebView2 runtime not found"), platform="win32")
        self.assertNotIn("Unblock-File", t)
        self.assertIn("WebView2", t)

    def test_not_windows_has_no_windows_advice(self):
        t = app.startup_failure_text(blocked_error(), platform="darwin")
        self.assertNotIn("Unblock", t)
        self.assertIn("could not open its window", t)

    def test_showing_it_survives_a_console_that_cannot_print_it(self):
        """Found in the packaged exe: stderr was cp1252 and the text has an arrow -> the error box itself crashed. It must never be what fails."""
        import io
        shown = []
        old_err = sys.stderr
        sys.stderr = io.TextIOWrapper(io.BytesIO(), encoding="cp1252", errors="strict")
        try:
            app.show_startup_failure(blocked_error(), box=shown.append)
        finally:
            sys.stderr = old_err
        self.assertEqual(len(shown), 1)                      # the box was still shown
        self.assertIn("MouseHub could not open its window", shown[0])

    def test_a_failing_message_box_is_not_fatal(self):
        def boom(_text):
            raise OSError("no desktop")
        self.assertIn("could not open its window", app.show_startup_failure(blocked_error(), box=boom))

    def test_source_run_does_not_invent_a_path(self):
        t = app.startup_failure_text(blocked_error(), frozen=False, platform="win32")
        self.assertIn("<the MouseHub folder>", t)


if __name__ == "__main__":
    unittest.main(verbosity=1)
