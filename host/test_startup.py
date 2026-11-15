"""Tests for the plain-language message shown when the window library cannot start (host/app.py: startup_failure_text).
The real case behind it: a packaged Windows app unpacked from a downloaded / e-mailed .zip (files marked 'from the internet') fails with
'RuntimeError: Failed to resolve Python.Runtime.Loader.Initialize from ...\\pythonnet\\runtime\\Python.Runtime.dll'.
Also: the icon file and the program's taskbar identity (class IconAndIdentity).
Run:  python host/test_startup.py"""
from __future__ import annotations

import struct
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import app  # noqa: E402


def blocked_error():
    """The exact shape of the error from the field: the RuntimeError from clr_loader, raised again while handling it."""
    try:
        try:
            raise RuntimeError(r"Failed to resolve Python.Runtime.Loader.Initialize from C:\APPs\mousePY\_internal\pythonnet\runtime\Python.Runtime.dll")
        except RuntimeError:
            raise RuntimeError(r"Failed to resolve Python.Runtime.Loader.Initialize from C:\APPs\mousePY\_internal\pythonnet\runtime\Python.Runtime.dll") from None
    except RuntimeError as e:
        return e


class StartupMessage(unittest.TestCase):
    def test_blocked_zip_gets_the_unblock_instructions(self):
        t = app.startup_failure_text(blocked_error(), app_dir=Path(r"C:\APPs\mousePY"), frozen=True, platform="win32")
        self.assertIn("Unblock-File", t)
        self.assertIn(r"Get-ChildItem -Recurse 'C:\APPs\mousePY' | Unblock-File", t)     # the command is ready to paste, with the real folder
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
        self.assertIn("mousePY could not open its window", shown[0])

    def test_a_failing_message_box_is_not_fatal(self):
        def boom(_text):
            raise OSError("no desktop")
        self.assertIn("could not open its window", app.show_startup_failure(blocked_error(), box=boom))

    def test_source_run_does_not_invent_a_path(self):
        t = app.startup_failure_text(blocked_error(), frozen=False, platform="win32")
        self.assertIn("<the mousePY folder>", t)


class IconAndIdentity(unittest.TestCase):
    """The program's icon and its name for the Windows taskbar: the parts that went wrong when the taskbar showed an old default icon."""
    root = Path(__file__).resolve().parent.parent

    def test_the_ico_holds_every_size_each_as_a_png_frame(self):
        b = (self.root / "assets" / "icon.ico").read_bytes()
        n = struct.unpack_from("<H", b, 4)[0]
        sizes = []
        for i in range(n):
            w, _h, _c, _r, _planes, bpp, _length, offset = struct.unpack_from("<BBBBHHII", b, 6 + 16 * i)
            sizes.append(w or 256)
            self.assertEqual(bpp, 32)
            self.assertEqual(b[offset:offset + 8], b"\x89PNG\r\n\x1a\n")
        self.assertEqual(sizes, [16, 24, 32, 48, 64, 128, 256])

    def test_the_program_names_itself_to_windows_only_on_windows(self):
        self.assertFalse(app.set_app_id(platform="darwin"))
        self.assertFalse(app.set_app_id(platform="linux"))
        if sys.platform == "win32":
            self.assertTrue(app.set_app_id())
        self.assertTrue(app.APP_ID.startswith("mousePY"))

    def test_the_installer_shortcuts_carry_the_same_name_and_use_the_ico_file(self):
        iss = (self.root / "packaging" / "installer.iss").read_text(encoding="utf-8")
        icons = [ln for ln in iss.splitlines() if ln.startswith('Name: "{autoprograms}') or ln.startswith('Name: "{autodesktop}')]
        self.assertEqual(len(icons), 2)
        for ln in icons:
            self.assertIn(f'AppUserModelID: "{app.APP_ID}"', ln)
            self.assertIn('IconFilename: "{app}\\mousePY.ico"', ln)
        self.assertIn('DestName: "mousePY.ico"', iss)
        self.assertIn("UninstallDisplayIcon={app}\\mousePY.ico", iss)
        self.assertIn("ChangesAssociations=yes", iss)

    def test_the_packaged_app_ships_the_ico_for_its_window(self):
        spec = (self.root / "packaging" / "mousepy.spec").read_text(encoding="utf-8")
        self.assertIn('"assets" / "icon.ico"', spec)
        self.assertTrue(app.ICON.name == "icon.ico" and app.ICON.is_file())
        self.assertEqual(app.window_icon(), str(app.ICON) if sys.platform == "win32" else None)


if __name__ == "__main__":
    unittest.main(verbosity=1)
