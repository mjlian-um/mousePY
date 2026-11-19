"""mousePY desktop host.

A native window (pywebview: WebView2 on Windows, WKWebView on macOS) showing the same HTML interface, plus a Python bridge for everything a
browser cannot do safely: open / save in place on a network drive, one-writer lock, backups, change detection, local recovery copy, and
re-connecting the Mac's smb:// share.   Run:  python host/app.py   [--file PATH]      Self-test:  python host/app.py --selftest
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import storage  # noqa: E402
import trackpad  # noqa: E402

HERE = Path(__file__).resolve().parent
FROZEN = bool(getattr(sys, "frozen", False))                                # True in the packaged app (packaging/build.py), False when run from source
ROOT = Path(getattr(sys, "_MEIPASS", HERE.parent)) if FROZEN else HERE.parent   # the folder that holds index.html, styles.css and src/
INDEX = ROOT / "index.html"
ICON = ROOT / "assets" / "icon.ico"                                              # the window's icon (all sizes in one file; the packaged app ships it too)
APP_ID = "mousePY.App"                                                           # Windows' name for this program in the taskbar; the installer's shortcuts carry the same one (packaging/installer.iss)
VERSION = "0.11"
OWN_FORMAT = re.compile(r'"format"\s*:\s*"(?:mousepy|mousehub)"')                 # the "format" a data file of this program carries ("mousehub" = written before the rename)
# pywebview only accepts  "Words and spaces (*.ext;*.ext)"  here — any other character in the description (a "/", a "-"...) makes the dialog raise
# and nothing opens. host/test_storage.py checks these strings against pywebview's own parser.
TYPES = ("mousePY and MouseJ files (*.json;*.msj;*.xml)", "All files (*.*)")


class Session:
    """What we know about the one data file that is open: our lock, and the signature of what we last read/wrote."""

    def __init__(self, path: str, lock, sig, backed_up: bool = False):
        self.path, self.lock, self.sig, self.backed_up, self.lost = path, lock, sig, backed_up, False


class Api:
    """Methods callable from the page as  await window.pywebview.api.<name>(...).  Everything private starts with '_'."""

    def __init__(self, fake_trackpad: bool = False, trackpad_obj=None):
        self._cfg = storage.Config()
        self._sessions: dict[str, Session] = {}
        self._window = None
        self._fake_tp = bool(fake_trackpad) or os.environ.get("MOUSEPY_FAKE_TRACKPAD", "") not in ("", "0")
        self._tp_obj = trackpad_obj       # created on first use: nothing touches Apple's private multitouch library until a weighing is started
        self._test: dict | None = None  # selftest: answers for the native dialogs (used by selftest.FakeGui, nothing else)
        self._dirty = False             # does the page have unsaved changes? (reported by the page; read by the closing handler)
        self._stop = threading.Event()
        threading.Thread(target=self._beat, daemon=True).start()

    # ---------------------------------------------------------------- internals
    def _beat(self):
        while not self._stop.wait(storage.HEARTBEAT_SECS):
            for s in list(self._sessions.values()):
                if s.lock is not None and s.lock.held and not s.lock.heartbeat():
                    s.lost = True

    def _release_all(self):
        for s in list(self._sessions.values()):
            if s.lock is not None:
                s.lock.release()
        self._sessions.clear()

    def _remember(self, p: Path):
        self._cfg.update({"last_file": str(p), "last_dir": str(p.parent)})

    def _dialog(self, kind: str, **kw):
        """Show the native file dialog; returns the chosen path or None. (The self-test swaps only the lowest layer — the window's gui —
        so the arguments still go through pywebview's real validation, which is where a bad file filter used to fail silently.)"""
        import webview
        mode = {"open": webview.FileDialog.OPEN, "save": webview.FileDialog.SAVE}[kind]
        res = self._window.create_file_dialog(mode, **kw)
        if not res:
            return None
        return str(res[0] if isinstance(res, (tuple, list)) else res)

    def _pick(self, kind: str, **kw):
        """For the page: {ok, path} (path None = cancelled) or {ok: False, message} — never an exception the page would swallow."""
        try:
            return {"ok": True, "path": self._dialog(kind, **kw)}
        except Exception as e:
            return self._fail(e, error="dialog")

    def _fail(self, e: Exception, **extra):
        return {"ok": False, "error": "io", "message": f"{type(e).__name__}: {e}", **extra}

    # ---------------------------------------------------------------- info / settings
    def info(self):
        return {"native": True, "platform": sys.platform, "user": self._cfg.user, "version": VERSION, "config": self._cfg.data, "pid": os.getpid(),
                "scale_possible": sys.platform == "darwin" or self._fake_tp or self._tp_obj is not None}   # show the "weigh on the trackpad" buttons?

    # ---------------------------------------------------------------- trackpad scale (macOS; see host/trackpad.py)
    def _tp(self):
        if self._tp_obj is None:
            self._tp_obj = trackpad.make_trackpad(fake=self._fake_tp)
        return self._tp_obj

    def scale_info(self):
        try:
            return {"ok": True, **self._tp().info(), "tolerance_g": self._cfg.data.get("scale_tol_g"), "hold_s": self._cfg.data.get("scale_hold_s"),
                    "factor": self._cfg.data.get("scale_factor")}
        except Exception as e:
            return {"ok": False, "available": False, "reason": f"{type(e).__name__}: {e}"}

    def scale_start(self):
        try:
            return self._tp().start()
        except Exception as e:
            return self._fail(e, message=f"{type(e).__name__}: {e}")

    def scale_stop(self):
        try:
            self._tp().stop()
        except Exception:
            pass
        return {"ok": True}

    def scale_read(self):
        """Polled by the weighing window ~20x a second: {touching, grams, touches, frames, age}."""
        try:
            return self._tp().read()
        except Exception as e:
            return self._fail(e)

    def scale_sim(self, touching, grams=0.0):
        """Only for the simulated trackpad (--fake-trackpad): lets the page act as the finger / the load."""
        tp = self._tp()
        if not getattr(tp, "simulated", False):
            return {"ok": False, "message": "Not a simulated trackpad."}
        tp.sim(bool(touching), float(grams or 0))
        return {"ok": True}

    def set_dirty(self, flag):
        self._dirty = bool(flag)
        return True

    def set_config(self, patch):
        self._cfg.update(patch or {})
        return self.info()

    def ensure_available(self, path):
        return storage.ensure_available(path, self._cfg.data.get("smb_url", ""))

    # ---------------------------------------------------------------- dialogs
    def pick_open(self):
        d = self._cfg.data.get("last_dir") or ""
        kw = {"allow_multiple": False, "file_types": TYPES}
        if d and Path(d).exists():
            kw["directory"] = d
        return self._pick("open", **kw)

    def pick_save(self, suggested_name):
        d = self._cfg.data.get("last_dir") or ""
        kw = {"save_filename": suggested_name or "mousepy.json", "file_types": TYPES}
        if d and Path(d).exists():
            kw["directory"] = d
        r = self._pick("save", **kw)
        if r.get("ok") and r.get("path") and not Path(r["path"]).suffix:
            r["path"] += ".json"   # a name typed without an extension still becomes a mousePY file that the Open dialog can see
        return r

    def save_text(self, name, text):
        """Export (CSV / .ics / ...) through a native Save dialog instead of the browser's Downloads folder."""
        try:
            dl = Path.home() / "Downloads"
            kw = {"save_filename": name}
            if dl.exists():
                kw["directory"] = str(dl)
            path = self._dialog("save", **kw)
            if not path:
                return {"ok": False, "cancelled": True}
            Path(path).write_bytes(text.encode("utf-8"))
            return {"ok": True, "path": path}
        except Exception as e:
            return self._fail(e)

    # ---------------------------------------------------------------- open / save
    def open_path(self, path, take_over=False):
        """Read a file. mousePY .json files are opened under the one-writer lock (read-only if someone else holds it)."""
        try:
            self._release_all()
            av = storage.ensure_available(path, self._cfg.data.get("smb_url", ""))
            if not av["ok"]:
                return {"ok": False, "error": "unavailable", "message": av["message"]}
            p = Path(path)
            if not p.exists():
                return {"ok": False, "error": "missing", "message": f"{p} does not exist."}
            r = storage.read_file(p)
            text = r["text"]
            kind = "mousepy" if OWN_FORMAT.search(text[:4000]) else ("json" if text.lstrip().startswith("{") else "msj")   # (files from before the rename say "mousehub": same thing)
            out = {"ok": True, "path": str(p), "name": p.name, "kind": kind, "text": text, "sig": r["sig"], "user": self._cfg.user, "read_only": False}
            self._remember(p)
            if kind == "mousepy":
                storage.clean_stale_tmp(p.parent)
                lock = storage.FileLock(p, self._cfg.user)
                a = lock.acquire(take_over=take_over)
                self._sessions[str(p)] = Session(str(p), lock if a["ok"] else None, r["sig"])
                out["read_only"] = not a["ok"]
                if a["ok"]:
                    out["reclaimed"] = a.get("reclaimed", False)
                else:
                    out["holder"] = a["holder"]
            return out
        except Exception as e:
            return self._fail(e)

    def save(self, path, text, force=False):
        s = self._sessions.get(str(path))
        if not s or s.lock is None or not s.lock.held:
            return {"ok": False, "error": "read_only"}
        try:
            r = storage.save_file(path, text, s.sig, s.lock, self._cfg.user, keep=int(self._cfg.data.get("backup_keep") or storage.BACKUP_KEEP),
                                  force=bool(force), force_backup=(not s.backed_up) or bool(force))   # overwriting someone's change: always keep their version
            if r["ok"]:
                s.sig, s.backed_up = r["sig"], True
                storage.autosave_clear(str(path))
            elif r.get("error") == "lock_lost":
                s.lost = True
            return r
        except Exception as e:  # drive dropped, disk full...: keep the work safe locally
            try:
                storage.autosave_write(str(path), text, s.sig, self._cfg.user)
            except Exception:
                pass
            return self._fail(e, kept_locally=True)

    def save_as(self, path, text):
        """Save to a (new or chosen) file and take the lock on it."""
        try:
            self._release_all()
            av = storage.ensure_available(path, self._cfg.data.get("smb_url", ""))
            if not av["ok"]:
                return {"ok": False, "error": "unavailable", "message": av["message"]}
            p = Path(path)
            lock = storage.FileLock(p, self._cfg.user)
            a = lock.acquire()
            if not a["ok"]:
                return {"ok": False, "error": "locked", "holder": a["holder"]}
            r = storage.save_file(p, text, None, lock, self._cfg.user, keep=int(self._cfg.data.get("backup_keep") or storage.BACKUP_KEEP), force=True, force_backup=True)
            if not r["ok"]:
                lock.release()
                return r
            self._sessions[str(p)] = Session(str(p), lock, r["sig"], backed_up=True)
            self._remember(p)
            storage.autosave_clear("")
            return {**r, "path": str(p), "name": p.name}
        except Exception as e:
            return self._fail(e)

    def lock_status(self):
        return {p: {"held": bool(s.lock and s.lock.held), "lost": s.lost} for p, s in self._sessions.items()}

    def close_file(self):
        self._release_all()
        return {"ok": True}

    # ---------------------------------------------------------------- local working copy (recovery)
    def autosave(self, path, text):
        try:
            s = self._sessions.get(str(path))
            storage.autosave_write(str(path or ""), text, s.sig if s else None, self._cfg.user)
            return {"ok": True}
        except Exception as e:
            return self._fail(e)

    def recoveries(self):
        return storage.autosave_list()

    def recovery(self, key):
        return storage.autosave_read(key) or {}

    def discard_recovery(self, key):
        storage.autosave_clear(key, is_key=True)
        return {"ok": True}

    def clear_autosave(self, path):
        storage.autosave_clear(str(path or ""))
        return {"ok": True}

    def shutdown(self):
        self._stop.set()
        self.scale_stop()
        self._release_all()


def make_window(api: Api, hidden: bool = False):
    import webview
    window = webview.create_window(f"mousePY {VERSION}", url=str(INDEX), js_api=api, width=1440, height=900, min_size=(960, 620), hidden=hidden)
    api._window = window

    def on_closing():
        # NOTE: never call window.evaluate_js here — the closing handler can run on the UI thread, and waiting for the page from there deadlocks.
        # The page reports its unsaved-changes state to api.set_dirty() as it changes instead.
        if api._dirty:
            return bool(window.create_confirmation_dialog("Unsaved changes", "You have changes that are not saved to the data file yet. Quit anyway?\n(A local recovery copy is kept and offered next time.)"))
        return True

    window.events.closing += on_closing
    window.events.closed += api.shutdown
    return window


def startup_failure_text(exc: BaseException, app_dir: Path = Path(sys.executable).parent, frozen: bool = FROZEN, platform: str = sys.platform) -> str:
    """Plain-language message for 'the window library could not start' (instead of a raw Python traceback in a dialog).
    Commonest real cause on Windows: the packaged app came out of a .zip that was downloaded / e-mailed / sent by chat, so Windows marked every
    file in it 'from the internet' (Zone.Identifier) and the .NET runtime then refuses to load pythonnet's Python.Runtime.dll
    ('Failed to resolve Python.Runtime.Loader.Initialize'). Reproduced by marking the files of a good build the same way; unblocking fixes it."""
    last = (str(exc).strip().splitlines() or [type(exc).__name__])[0]
    detail = f"\n\nTechnical detail: {type(exc).__name__}: {last[:300]}"
    if platform != "win32":
        return f"mousePY could not open its window.{detail}"
    chain, e = [], exc
    while e is not None and len(chain) < 6:
        chain.append(str(e)); e = e.__cause__ or e.__context__
    blocked = any(("Python.Runtime" in s or "clr_loader" in s or "pythonnet" in s) for s in chain)
    if blocked:
        where = str(app_dir) if frozen else "<the mousePY folder>"      # the folder that holds mousePY.exe (and _internal\)
        return ("mousePY could not open its window, probably because Windows has blocked its program files. That happens when the .zip was "
                "downloaded or sent by e-mail / chat, and it is easy to fix (once):\n\n"
                "1) Close this message.\n"
                "2) Open PowerShell (Start menu → type PowerShell) and run:\n\n"
                f"Get-ChildItem -Recurse '{where}' | Unblock-File\n\n"
                "3) Start mousePY again.\n\n"
                "(Or delete the unpacked folder, right-click the .zip → Properties → tick Unblock → OK, and unpack it again. The setup.exe installer "
                "does not have this problem.)" + detail)
    return ("mousePY could not open its window.\n\nIt needs Microsoft's WebView2 runtime (Windows 11 and an up-to-date Windows 10 already have it; "
            "otherwise install it from microsoft.com/edge/webview2). If that is not the reason, send this text to whoever looks after mousePY." + detail)


def _message_box(text: str) -> None:
    import ctypes
    ctypes.windll.user32.MessageBoxW(0, text, "mousePY", 0x10)   # MB_ICONERROR


def show_startup_failure(exc: BaseException, box=None) -> str:
    """Tell the user in a message box (the packaged app has no console) and also print it; then the caller exits. `box` = stand-in for tests."""
    text = startup_failure_text(exc)
    try:      # the packaged app has no console (stderr may be missing or cp1252), so printing must never be what fails
        print(text.encode("ascii", "replace").decode("ascii"), file=sys.stderr)
    except Exception:  # noqa: BLE001
        pass
    if box is None and sys.platform == "win32":
        box = _message_box
    if box is not None:
        try:
            box(text)
        except Exception:  # noqa: BLE001
            pass
    return text


def set_app_id(app_id: str = APP_ID, platform: str = sys.platform) -> bool:
    """Tell Windows which program this is (before any window exists). Without it Windows works the identity out from the .exe's path, and the taskbar then
    keeps whatever icon it once stored for that path (a stale icon survived reinstalling). With it, the taskbar button, the pinned icon and the Start-menu /
    desktop shortcuts (which carry the same id) belong together, and the icon comes from the window and the shortcut. Never an error; False when not applicable."""
    if platform != "win32":
        return False
    try:
        import ctypes
        return ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(ctypes.c_wchar_p(app_id)) == 0     # S_OK
    except Exception:  # noqa: BLE001
        return False


def window_icon() -> str | None:
    """The .ico for the window (title bar + taskbar, every size in the one file), Windows only and only if it is there."""
    return str(ICON) if sys.platform == "win32" and ICON.is_file() else None


def main():
    ap = argparse.ArgumentParser(description="mousePY desktop app")
    ap.add_argument("--selftest", action="store_true", help="drive the real window + Python storage end to end, then exit")
    ap.add_argument("--debug", action="store_true", help="enable the browser dev tools")
    ap.add_argument("--fake-trackpad", action="store_true", help="debugging on a computer without a Force Touch trackpad: the weighing window gets a simulated one")
    args = ap.parse_args()
    set_app_id()
    import webview
    if args.selftest:  # never touch the real per-machine settings / recovery copies
        os.environ["MOUSEPY_HOME"] = tempfile.mkdtemp(prefix="mousepy_selftest_home_")
        # the test window is hidden: Chromium throttles timers of hidden pages (budget-based, so a busy page or a busy computer makes every
        # setTimeout wait for seconds) and the test flows, which sleep between clicks, then run into their time limits ("JS flow did not finish").
        os.environ.setdefault("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --disable-features=IntensiveWakeUpThrottling")
    api = Api(fake_trackpad=args.fake_trackpad or args.selftest)   # the self-test always drives a simulated trackpad
    if args.selftest:
        import selftest
        window = make_window(api, hidden=True)
        webview.start(selftest.run, (window, api), debug=False, icon=window_icon())
        sys.exit(selftest.EXIT_CODE)
    make_window(api)
    try:
        webview.start(debug=args.debug, icon=window_icon())
    except Exception as e:  # noqa: BLE001  - the GUI library itself could not start: say why in plain words, not as a traceback
        try:
            import traceback
            traceback.print_exc()
        except Exception:  # noqa: BLE001
            pass
        show_startup_failure(e)
        sys.exit(2)


if __name__ == "__main__":
    main()
