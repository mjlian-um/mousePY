"""mousePY storage layer: everything that touches files on a (possibly shared / network) drive.

No GUI imports, so it is unit-testable (see test_storage.py).  Design rules, all aimed at a team sharing one file on an SMB drive
(Windows: a mapped letter such as Z:\\ ; macOS: /Volumes/<share> after the smb:// link has mounted it):

* One writer at a time.  A lock file "<file>.lock" (created with O_EXCL, which is atomic on SMB) names who has the file open.
  The holder refreshes it every HEARTBEAT_SECS; if it has not been refreshed for STALE_SECS the lock is "stale" (crash, sleep,
  network drop) and may be taken over.  OS byte-range locks are NOT used: they are unreliable across SMB clients.
* Saves are atomic: write a temp file in the same folder, fsync, then os.replace().  A dropped connection never leaves a half-written file.
* Before overwriting, the previous version is copied to <folder>/backups/ (rate-limited, newest BACKUP_KEEP kept).
* Before overwriting, the file's signature (mtime + size + sha256) is compared with what we last read/wrote; if somebody else changed it
  anyway, the save is refused with a "conflict" so nothing is silently lost.
* Unsaved work is mirrored to a local "working copy" folder so a crash or a dropped drive loses nothing.
"""
from __future__ import annotations

import ctypes
import getpass
import glob
import hashlib
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path, PureWindowsPath

HEARTBEAT_SECS = 30
STALE_SECS = 180
BACKUP_MIN_INTERVAL = 600
BACKUP_KEEP = 40
LOCK_SUFFIX = ".lock"


# ---------------------------------------------------------------- app folder + per-machine config
def app_dir() -> Path:
    """Per-machine folder for config + local working copies (NOT on the shared drive). MOUSEPY_HOME overrides (tests).
    (Before the app was renamed it was called MouseHub; nothing is moved over from that folder.)"""
    env = os.environ.get("MOUSEPY_HOME")
    if env:
        d = Path(env)
    elif sys.platform == "win32":
        d = Path(os.environ.get("APPDATA", str(Path.home()))) / "mousePY"
    elif sys.platform == "darwin":
        d = Path.home() / "Library" / "Application Support" / "mousePY"
    else:
        d = Path(os.environ.get("XDG_CONFIG_HOME", str(Path.home() / ".config"))) / "mousePY"
    d.mkdir(parents=True, exist_ok=True)
    return d


# scale_*: the trackpad scale. hold_s = how long the reading must stay within tol_g before it is recorded by itself; factor multiplies the
# trackpad's grams (1.0 = trust it; set it after checking a known weight on a real scale).
CONFIG_DEFAULTS = {"user_name": "", "smb_url": "", "last_file": "", "last_dir": "", "backup_keep": BACKUP_KEEP, "theme": "light", "show_upcoming": True,
                   "scale_hold_s": 3.0, "scale_tol_g": 2.0, "scale_factor": 1.0}


class Config:
    """Small JSON file of per-machine settings (your name, the Mac's smb:// address, last file...)."""

    def __init__(self, path: Path | None = None):
        self.path = Path(path) if path else app_dir() / "config.json"
        self.data = dict(CONFIG_DEFAULTS)
        try:
            self.data.update(json.loads(self.path.read_text(encoding="utf-8")))
        except (OSError, ValueError):
            pass

    def update(self, patch: dict) -> dict:
        for k, v in patch.items():
            if k in CONFIG_DEFAULTS:
                self.data[k] = v
        atomic_write(self.path, json.dumps(self.data, indent=1).encode("utf-8"))
        return self.data

    @property
    def user(self) -> str:
        return (self.data.get("user_name") or "").strip() or getpass.getuser()


# ---------------------------------------------------------------- hashing, signatures, atomic write
def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def quick_sig(p: Path) -> dict:
    st = os.stat(p)
    return {"mtime_ns": st.st_mtime_ns, "size": st.st_size}


def read_file(path) -> dict:
    """Read a text file and return {text, sig}. The signature belongs to exactly the bytes returned (retries if the file changes mid-read)."""
    p = Path(path)
    last_err = None
    for _ in range(4):
        try:
            before = os.stat(p)
            data = p.read_bytes()
            after = os.stat(p)
            if before.st_mtime_ns == after.st_mtime_ns and len(data) == after.st_size:
                return {"text": data.decode("utf-8-sig"), "sig": {"mtime_ns": after.st_mtime_ns, "size": len(data), "sha256": sha256_bytes(data)}}
        except OSError as e:  # transient SMB hiccup
            last_err = e
        time.sleep(0.25)
    raise last_err or OSError(f"{p} kept changing while it was being read")


REPLACE_RETRIES = 6      # Windows refuses to replace a file that anything (antivirus, backup, preview pane, a slow reader) has open:
REPLACE_DELAY = 0.25     # retry with growing pauses (0.25, 0.5, ... s) before giving up


def atomic_write(path, data: bytes) -> None:
    p = Path(path)
    tmp = p.with_name(f".{p.name}.tmp-{uuid.uuid4().hex[:8]}")
    try:
        with open(tmp, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        for attempt in range(REPLACE_RETRIES + 1):
            try:
                os.replace(tmp, p)
                break
            except FileNotFoundError:
                raise
            except OSError:
                if attempt == REPLACE_RETRIES:
                    raise
                time.sleep(REPLACE_DELAY * (attempt + 1))
    except BaseException:
        try:
            tmp.unlink()
        except OSError:
            pass
        raise


def clean_stale_tmp(folder, older_than=86400) -> int:
    """Remove temp files left behind by a crash mid-save."""
    n = 0
    for f in Path(folder).glob(".*.tmp-*"):
        try:
            if time.time() - f.stat().st_mtime > older_than:
                f.unlink()
                n += 1
        except OSError:
            pass
    return n


# ---------------------------------------------------------------- lock file
def pid_alive(pid: int) -> bool:
    if not pid or pid <= 0:
        return False
    if sys.platform == "win32":
        h = ctypes.windll.kernel32.OpenProcess(0x1000, False, int(pid))  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        code = ctypes.c_ulong()
        ok = ctypes.windll.kernel32.GetExitCodeProcess(h, ctypes.byref(code))
        ctypes.windll.kernel32.CloseHandle(h)
        return bool(ok) and code.value == 259  # STILL_ACTIVE
    try:
        os.kill(int(pid), 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


class FileLock:
    """Advisory lock for one data file, stored next to it as '<file>.lock'."""

    def __init__(self, target, user: str, host: str | None = None, pid: int | None = None, clock=time.time):
        self.path = Path(str(target) + LOCK_SUFFIX)
        self.user = user
        self.host = host or socket.gethostname()
        self.pid = pid if pid is not None else os.getpid()
        self.token = uuid.uuid4().hex
        self.held = False
        self._clock = clock

    def _payload(self) -> bytes:
        return json.dumps({"token": self.token, "user": self.user, "host": self.host, "pid": self.pid, "app": "mousePY",
                           "since": datetime.now(timezone.utc).isoformat(timespec="seconds")}).encode("utf-8")

    def read_holder(self) -> dict | None:
        for _ in range(3):
            try:
                raw = self.path.read_bytes()
            except FileNotFoundError:
                return None
            try:
                return json.loads(raw.decode("utf-8"))
            except ValueError:
                time.sleep(0.2)  # another client is mid-write
        return {"token": "?", "user": "unknown", "host": "?", "pid": 0, "since": ""}

    def describe(self, holder: dict) -> dict:
        try:
            age = max(0.0, self._clock() - os.path.getmtime(self.path))
        except OSError:
            age = 0.0
        return {"user": holder.get("user", "?"), "host": holder.get("host", "?"), "pid": holder.get("pid", 0), "since": holder.get("since", ""),
                "age": round(age), "stale": age > STALE_SECS, "mine": holder.get("user") == self.user and holder.get("host") == self.host}

    def acquire(self, take_over: bool = False) -> dict:
        """-> {"ok": True, "reclaimed": bool} or {"ok": False, "holder": {...}}.  take_over is honoured only for a STALE lock."""
        try:
            fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        except FileExistsError:
            holder = self.read_holder()
            if holder is None:  # vanished between the two calls: one more try
                return self.acquire(take_over)
            info = self.describe(holder)
            if holder.get("token") == self.token:
                self.held = True
                return {"ok": True, "reclaimed": False}
            crashed_me = info["mine"] and not pid_alive(holder.get("pid", 0))  # my own previous session died without releasing
            if crashed_me or (take_over and info["stale"]):
                atomic_write(self.path, self._payload())
                time.sleep(0.4)  # let a competing take-over finish, then see who really won
                now = self.read_holder() or {}
                self.held = now.get("token") == self.token
                return {"ok": True, "reclaimed": True} if self.held else {"ok": False, "holder": self.describe(now) if now else info}
            return {"ok": False, "holder": info}
        else:
            with os.fdopen(fd, "wb") as f:
                f.write(self._payload())
                f.flush()
                os.fsync(f.fileno())
            self.held = True
            return {"ok": True, "reclaimed": False}

    def heartbeat(self) -> bool:
        """Refresh the lock. False = we no longer own it (someone took over while we were away)."""
        if not self.held:
            return False
        holder = self.read_holder()
        if holder is None:  # file vanished (cleanup, share hiccup): try to re-create it
            try:
                fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                with os.fdopen(fd, "wb") as f:
                    f.write(self._payload())
                return True
            except OSError:
                self.held = False
                return False
        if holder.get("token") != self.token:
            self.held = False
            return False
        try:
            os.utime(self.path, None)
        except OSError:
            return True  # transient; the next beat will tell
        return True

    def still_mine(self) -> bool:
        h = self.read_holder()
        return bool(h) and h.get("token") == self.token

    def release(self) -> None:
        if self.held and self.still_mine():
            try:
                self.path.unlink()
            except OSError:
                pass
        self.held = False


# ---------------------------------------------------------------- backups + saving
def _safe(s: str) -> str:
    return re.sub(r"[^\w.-]+", "_", s)[:24] or "user"


def backup_existing(path, user: str, keep: int = BACKUP_KEEP, min_interval: float = BACKUP_MIN_INTERVAL, force: bool = False, now: float | None = None):
    """Copy the current file into <folder>/backups/ (at most one per min_interval unless force). Returns the new backup path or None."""
    p = Path(path)
    if not p.exists():
        return None
    bdir = p.parent / "backups"
    bdir.mkdir(exist_ok=True)
    pattern = f"{glob.escape(p.stem)}_*.json"
    existing = sorted(bdir.glob(pattern))
    now = time.time() if now is None else now
    if existing and not force and now - existing[-1].stat().st_mtime < min_interval:
        return None
    dst = bdir / f"{p.stem}_{datetime.fromtimestamp(now).strftime('%Y%m%d-%H%M%S')}_{_safe(user)}.json"
    shutil.copy2(p, dst)
    for old in sorted(bdir.glob(pattern))[:-max(1, keep)]:
        try:
            old.unlink()
        except OSError:
            pass
    return dst


def save_file(path, text: str, base_sig: dict | None, lock: FileLock | None, user: str = "", keep: int = BACKUP_KEEP,
              force: bool = False, force_backup: bool = False) -> dict:
    """Safely overwrite `path` with `text`.
    -> {"ok": True, "sig": {...}, "backup": str|None}
       {"ok": False, "error": "lock_lost"}                     we no longer own the lock
       {"ok": False, "error": "conflict", "current": {...}}    the file changed on disk since we read/wrote it (and force is False)"""
    p = Path(path)
    data = text.encode("utf-8")
    if lock is not None and not lock.still_mine():
        lock.held = False
        return {"ok": False, "error": "lock_lost"}
    if p.exists() and not force and base_sig:
        cur = quick_sig(p)
        if (cur["mtime_ns"], cur["size"]) != (base_sig.get("mtime_ns"), base_sig.get("size")):
            h = sha256_file(p)
            if h != base_sig.get("sha256"):
                return {"ok": False, "error": "conflict", "current": {**cur, "sha256": h}}
    backup = None
    if p.exists():
        try:
            b = backup_existing(p, user, keep=keep, force=force_backup)
            backup = str(b) if b else None
        except OSError:
            backup = None  # a failed backup must not block saving
    atomic_write(p, data)
    digest = sha256_bytes(data)
    if sha256_file(p) != digest:
        raise OSError("Verification failed: the saved file does not match what was written. The previous version is in the backups folder.")
    st = os.stat(p)
    return {"ok": True, "sig": {"mtime_ns": st.st_mtime_ns, "size": st.st_size, "sha256": digest}, "backup": backup}


# ---------------------------------------------------------------- local working copy (crash / network-drop recovery)
def _wkey(path: str) -> str:
    return hashlib.sha1((path or "(unsaved)").encode("utf-8")).hexdigest()[:12]


def working_dir() -> Path:
    d = app_dir() / "working"
    d.mkdir(parents=True, exist_ok=True)
    return d


def autosave_write(path: str, text: str, base_sig: dict | None, user: str) -> str:
    key = _wkey(path)
    rec = {"path": path or "", "savedAt": datetime.now().isoformat(timespec="seconds"), "user": user, "base_sig": base_sig, "text": text}
    atomic_write(working_dir() / f"{key}.json", json.dumps(rec).encode("utf-8"))
    return key


def autosave_list() -> list:
    out = []
    for f in sorted(working_dir().glob("*.json"), key=lambda x: x.stat().st_mtime, reverse=True):
        try:
            r = json.loads(f.read_text(encoding="utf-8"))
            out.append({"key": f.stem, "path": r.get("path", ""), "savedAt": r.get("savedAt", ""), "user": r.get("user", ""), "base_sig": r.get("base_sig"), "size": len(r.get("text", ""))})
        except (OSError, ValueError):
            continue
    return out


def autosave_read(key: str) -> dict | None:
    try:
        return json.loads((working_dir() / f"{key}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def autosave_clear(path_or_key: str, is_key: bool = False) -> None:
    key = path_or_key if is_key else _wkey(path_or_key)
    try:
        (working_dir() / f"{key}.json").unlink()
    except OSError:
        pass


# ---------------------------------------------------------------- reaching the shared drive
def ensure_available(path, smb_url: str = "", wait: float = 25.0, poll: float = 1.0, plat: str | None = None, opener=None) -> dict:
    """Make sure the folder of `path` is reachable.  macOS: if it is missing and an smb:// address is configured, ask the OS to mount it
    ('open smb://...') and wait for the folder to appear.  Windows: explain how to reconnect the drive letter."""
    plat = plat or sys.platform
    # "win32" means Windows path rules (drive letter, backslashes) even when the code runs on another system (that is how test_storage.py tries the Windows message on a Mac / Linux, where Path would read Q:\Lab\x.json as one odd file name in the current folder)
    p = PureWindowsPath(str(path)) if plat == "win32" else Path(path)
    if Path(str(p.parent)).exists():
        return {"ok": True}
    if plat == "darwin" and smb_url:
        (opener or (lambda u: subprocess.run(["open", u], check=False)))(smb_url)
        end = time.time() + wait
        while time.time() < end:
            if p.parent.exists():
                return {"ok": True, "mounted": True}
            time.sleep(poll)
        return {"ok": False, "message": f"Asked macOS to connect to {smb_url}, but the folder {p.parent} did not appear. Finish the connection (password prompt?) and try again."}
    if plat == "darwin":
        return {"ok": False, "message": f"{p.parent} is not available. Connect to the server first (Finder → Go → Connect to Server, or click your smb:// link), or enter the smb:// address in Settings so mousePY can do it for you."}
    drive = p.drive or ""
    return {"ok": False, "message": f"{p.parent} is not available." + (f" If {drive} is a network drive, reconnect it in File Explorer (open {drive} once), then retry." if drive else " Check that the network drive is connected, then retry.")}
