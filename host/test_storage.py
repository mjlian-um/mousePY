"""Tests for storage.py  —  run:  python host/test_storage.py   (uses a temp folder; never touches your data)."""
import json
import os
import shutil
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ["MOUSEPY_HOME"] = tempfile.mkdtemp(prefix="mousepy_home_")
import storage as st  # noqa: E402


def dead_pid() -> int:
    pid = 70000
    while st.pid_alive(pid):
        pid += 1
    return pid


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp(prefix="mousepy_share_"))
        self.f = self.dir / "colony.mousepy.json"
        self.f.write_text('{"v":1}', encoding="utf-8")

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def lock(self, user, host, pid=None):
        return st.FileLock(self.f, user=user, host=host, pid=pid)


class AtomicWrite(Base):
    def test_writes_and_leaves_no_temp(self):
        st.atomic_write(self.f, b'{"v":2}')
        self.assertEqual(self.f.read_text(), '{"v":2}')
        self.assertEqual([p.name for p in self.dir.glob(".*tmp*")], [])

    def test_failed_replace_keeps_original_and_cleans_temp(self):
        with mock.patch("storage.os.replace", side_effect=OSError("network dropped")), mock.patch.object(st, "REPLACE_DELAY", 0.0):
            with self.assertRaises(OSError):
                st.atomic_write(self.f, b"HALF-WRITTEN")
        self.assertEqual(self.f.read_text(), '{"v":1}')
        self.assertEqual([p.name for p in self.dir.glob(".*tmp*")], [])

    def test_replace_is_retried_when_the_file_is_briefly_busy(self):
        real, calls = os.replace, []

        def flaky(src, dst):                      # e.g. antivirus holds the file for the first two attempts
            calls.append(1)
            if len(calls) <= 2:
                raise PermissionError(13, "Access is denied")
            return real(src, dst)

        with mock.patch("storage.os.replace", side_effect=flaky), mock.patch.object(st, "REPLACE_DELAY", 0.0):
            st.atomic_write(self.f, b'{"v":7}')
        self.assertEqual((self.f.read_text(), len(calls)), ('{"v":7}', 3))
        self.assertEqual([p.name for p in self.dir.glob(".*tmp*")], [])

    def test_missing_folder_fails_fast_without_retrying(self):
        calls = []
        with mock.patch.object(st, "REPLACE_DELAY", 5.0):
            t = time.time()
            with self.assertRaises(OSError):
                st.atomic_write(self.dir / "nope" / "x.json", b"{}")
            self.assertLess(time.time() - t, 2.0)

    def test_read_file_signature_matches_bytes_and_strips_bom(self):
        self.f.write_bytes(b"\xef\xbb\xbf" + '{"name":"é"}'.encode("utf-8"))
        r = st.read_file(self.f)
        self.assertEqual(r["text"], '{"name":"é"}')
        self.assertEqual(r["sig"]["sha256"], st.sha256_file(self.f))
        self.assertEqual(r["sig"]["size"], self.f.stat().st_size)

    def test_stale_temp_files_are_cleaned(self):
        t = self.dir / ".colony.mousepy.json.tmp-deadbeef"
        t.write_text("x")
        old = time.time() - 3 * 86400
        os.utime(t, (old, old))
        self.assertEqual(st.clean_stale_tmp(self.dir), 1)
        self.assertFalse(t.exists())


class Locking(Base):
    def test_second_user_is_refused_and_told_who_holds_it(self):
        a, b = self.lock("anna", "PC-A"), self.lock("ben", "PC-B")
        self.assertTrue(a.acquire()["ok"])
        r = b.acquire()
        self.assertFalse(r["ok"])
        self.assertEqual((r["holder"]["user"], r["holder"]["host"], r["holder"]["stale"]), ("anna", "PC-A", False))
        a.release()
        self.assertFalse(a.path.exists())
        self.assertTrue(b.acquire()["ok"])

    def test_lock_file_is_readable_json(self):
        a = self.lock("anna", "PC-A")
        a.acquire()
        d = json.loads(a.path.read_text())
        self.assertEqual((d["user"], d["host"], d["app"]), ("anna", "PC-A", "mousePY"))
        self.assertTrue(d["since"])

    def test_stale_lock_can_be_taken_over_and_the_old_owner_finds_out(self):
        a, b = self.lock("anna", "PC-A"), self.lock("ben", "PC-B")
        a.acquire()
        old = time.time() - st.STALE_SECS - 60
        os.utime(a.path, (old, old))                       # anna's computer went to sleep 4 minutes ago
        r = b.acquire()
        self.assertFalse(r["ok"])
        self.assertTrue(r["holder"]["stale"])
        self.assertTrue(b.acquire(take_over=True)["ok"])
        self.assertFalse(a.heartbeat(), "old owner must learn it lost the lock")
        a.release()                                        # must NOT delete ben's lock
        self.assertTrue(b.path.exists() and b.still_mine())
        res = st.save_file(self.f, '{"v":9}', None, a, user="anna")
        self.assertEqual(res, {"ok": False, "error": "lock_lost"})
        self.assertEqual(self.f.read_text(), '{"v":1}')

    def test_live_lock_cannot_be_taken_over_even_when_asked(self):
        a, b = self.lock("anna", "PC-A"), self.lock("ben", "PC-B")
        a.acquire()
        self.assertFalse(b.acquire(take_over=True)["ok"])
        self.assertTrue(a.still_mine())

    def test_heartbeat_refreshes_the_lock(self):
        a = self.lock("anna", "PC-A")
        a.acquire()
        old = time.time() - 120
        os.utime(a.path, (old, old))
        self.assertTrue(a.heartbeat())
        self.assertLess(time.time() - a.path.stat().st_mtime, 5)

    def test_my_own_crashed_session_is_reclaimed_silently(self):
        crashed = self.lock("anna", "PC-A", pid=dead_pid())
        crashed.acquire()
        mine = self.lock("anna", "PC-A")
        r = mine.acquire()
        self.assertTrue(r["ok"] and r["reclaimed"])
        self.assertTrue(mine.still_mine())

    def test_another_live_instance_on_my_own_computer_is_refused(self):
        first, second = self.lock("anna", "PC-A"), self.lock("anna", "PC-A")   # same pid = alive
        first.acquire()
        r = second.acquire()
        self.assertFalse(r["ok"])
        self.assertTrue(r["holder"]["mine"])

    def test_exactly_one_of_many_simultaneous_claimants_wins(self):
        locks = [self.lock(f"user{i}", f"PC-{i}") for i in range(20)]
        results, gate = [None] * len(locks), threading.Barrier(len(locks))

        def go(i):
            gate.wait()
            results[i] = locks[i].acquire()["ok"]

        ts = [threading.Thread(target=go, args=(i,)) for i in range(len(locks))]
        [t.start() for t in ts]
        [t.join() for t in ts]
        self.assertEqual(sum(results), 1)
        winner = results.index(True)
        self.assertTrue(locks[winner].still_mine())

    def test_vanished_lock_file_is_recreated_by_heartbeat(self):
        a = self.lock("anna", "PC-A")
        a.acquire()
        a.path.unlink()
        self.assertTrue(a.heartbeat())
        self.assertTrue(a.still_mine())


class Saving(Base):
    def read_sig(self):
        return st.read_file(self.f)["sig"]

    def test_save_roundtrip_and_chained_saves(self):
        lock = self.lock("anna", "PC-A"); lock.acquire()
        r1 = st.save_file(self.f, '{"v":2}', self.read_sig(), lock, "anna")
        self.assertTrue(r1["ok"]); self.assertEqual(self.f.read_text(), '{"v":2}')
        r2 = st.save_file(self.f, '{"v":3}', r1["sig"], lock, "anna")      # next save uses the signature returned by the previous one
        self.assertTrue(r2["ok"]); self.assertEqual(self.f.read_text(), '{"v":3}')
        self.assertEqual(r2["sig"]["sha256"], st.sha256_file(self.f))

    def test_external_change_is_a_conflict_and_nothing_is_overwritten(self):
        lock = self.lock("anna", "PC-A"); lock.acquire()
        base = self.read_sig()
        self.f.write_text('{"v":"teammate edit that bypassed the lock"}', encoding="utf-8")
        r = st.save_file(self.f, '{"v":"mine"}', base, lock, "anna")
        self.assertFalse(r["ok"]); self.assertEqual(r["error"], "conflict")
        self.assertIn("teammate", self.f.read_text())
        forced = st.save_file(self.f, '{"v":"mine"}', base, lock, "anna", force=True, force_backup=True)
        self.assertTrue(forced["ok"]); self.assertEqual(self.f.read_text(), '{"v":"mine"}')
        self.assertTrue(forced["backup"], "the teammate's version must be kept in backups when overwritten")
        self.assertIn("teammate", Path(forced["backup"]).read_text())

    def test_touching_the_file_without_changing_it_is_not_a_conflict(self):
        lock = self.lock("anna", "PC-A"); lock.acquire()
        base = self.read_sig()
        later = time.time() + 5
        os.utime(self.f, (later, later))                    # e.g. a sync tool touched it
        self.assertTrue(st.save_file(self.f, '{"v":2}', base, lock, "anna")["ok"])

    def test_backups_are_rate_limited_forced_and_pruned(self):
        b = st.backup_existing
        t0 = 1_700_000_000
        self.assertTrue(b(self.f, "anna", keep=3, now=t0))
        self.assertIsNone(b(self.f, "anna", keep=3, now=t0 + 60), "within the interval: no new backup")
        names = lambda: sorted(p.name for p in (self.dir / "backups").glob("*.json"))
        for i in range(1, 6):
            self.assertTrue(b(self.f, "anna", keep=3, force=True, now=t0 + 1000 * i))
        self.assertEqual(len(names()), 3)
        self.assertIn("anna", names()[0])

    def test_failed_verification_raises_and_keeps_a_backup(self):
        lock = self.lock("anna", "PC-A"); lock.acquire()
        base = self.read_sig()
        real = st.sha256_file
        with mock.patch("storage.sha256_file", side_effect=lambda p, _r=real: "0" * 64 if "backups" not in str(p) and Path(p) == self.f and self.f.read_text() == '{"v":2}' else _r(p)):
            with self.assertRaises(OSError):
                st.save_file(self.f, '{"v":2}', base, lock, "anna", force_backup=True)
        self.assertEqual(len(list((self.dir / "backups").glob("*.json"))), 1)

    def test_local_working_copy_roundtrip(self):
        key = st.autosave_write(str(self.f), '{"unsaved":true}', {"sha256": "abc"}, "anna")
        lst = st.autosave_list()
        self.assertEqual([(x["key"], x["path"]) for x in lst if x["key"] == key], [(key, str(self.f))])
        self.assertEqual(st.autosave_read(key)["text"], '{"unsaved":true}')
        st.autosave_clear(str(self.f))
        self.assertIsNone(st.autosave_read(key))


class SharedDrive(Base):
    def test_existing_folder_is_fine(self):
        self.assertEqual(st.ensure_available(self.f), {"ok": True})

    def test_windows_message_names_the_drive_letter(self):
        r = st.ensure_available(r"Q:\Lab\mice\x.json", plat="win32")
        self.assertFalse(r["ok"]); self.assertIn("Q:", r["message"])

    def test_mac_without_address_explains_what_to_do(self):
        r = st.ensure_available("/Volumes/__nope__/x.json", plat="darwin")
        self.assertFalse(r["ok"]); self.assertIn("Connect to Server", r["message"])

    def test_mac_with_address_triggers_the_mount_and_waits_for_the_folder(self):
        target = self.dir / "Volumes_share"
        calls = []

        def fake_open(url):                                  # macOS 'open smb://...' mounts the share a moment later
            calls.append(url)
            threading.Timer(0.3, target.mkdir).start()

        r = st.ensure_available(target / "x.json", smb_url="smb://server/share", wait=5, poll=0.1, plat="darwin", opener=fake_open)
        self.assertEqual((r["ok"], calls), (True, ["smb://server/share"]))

    def test_mac_mount_that_never_appears_reports_failure(self):
        r = st.ensure_available("/Volumes/__nope__/x.json", smb_url="smb://s/x", wait=0.3, poll=0.1, plat="darwin", opener=lambda u: None)
        self.assertFalse(r["ok"]); self.assertIn("smb://s/x", r["message"])


class ConfigTests(unittest.TestCase):
    def test_persists_and_ignores_unknown_keys(self):
        p = Path(tempfile.mkdtemp()) / "config.json"
        c = st.Config(p)
        c.update({"user_name": "Anna", "smb_url": "smb://srv/lab", "bogus": 1})
        c2 = st.Config(p)
        self.assertEqual((c2.user, c2.data["smb_url"], "bogus" in c2.data), ("Anna", "smb://srv/lab", False))

    def test_user_falls_back_to_the_os_user(self):
        self.assertTrue(st.Config(Path(tempfile.mkdtemp()) / "c.json").user)

    def test_the_per_computer_folder_is_called_mousepy(self):
        """Settings + recovery copies live in a folder named after the program (not the old MouseHub name), on every system; MOUSEPY_HOME still overrides it."""
        tmp = Path(tempfile.mkdtemp())
        env = {k: v for k, v in os.environ.items() if k != "MOUSEPY_HOME"}
        env.update({"APPDATA": str(tmp), "XDG_CONFIG_HOME": str(tmp)})
        for plat in ("win32", "darwin", "linux"):
            with mock.patch.dict(os.environ, env, clear=True), mock.patch.object(sys, "platform", plat), mock.patch.object(Path, "home", return_value=tmp):
                d = st.app_dir()
            self.assertEqual(d.name, "mousePY", plat)
            self.assertTrue(str(d).startswith(str(tmp)), plat)          # nothing was created outside the temporary folder
        with mock.patch.dict(os.environ, {"MOUSEPY_HOME": str(tmp / "elsewhere")}):
            self.assertEqual(st.app_dir(), tmp / "elsewhere")


class NativeDialogFilters(unittest.TestCase):
    """The Open / Save buttons did nothing because the file-type description contained a '/': pywebview rejects it before any dialog appears."""

    def test_file_filters_are_accepted_by_pywebview(self):
        try:
            from webview.util import parse_file_type
        except ImportError:
            self.skipTest("pywebview not installed")
        import app
        for t in app.TYPES:
            desc, exts = parse_file_type(t)    # raises ValueError for an invalid filter
            self.assertTrue(desc and exts)
        self.assertIn("*.json", parse_file_type(app.TYPES[0])[1])
        self.assertIn("*.msj", parse_file_type(app.TYPES[0])[1])

    def test_save_dialog_adds_json_when_no_extension_typed(self):
        try:
            import app
        except ImportError:
            self.skipTest("pywebview not installed")
        api = app.Api()
        api._pick = lambda kind, **kw: {"ok": True, "path": str(Path(tempfile.gettempdir()) / "colony")}
        self.assertTrue(api.pick_save("x.json")["path"].endswith("colony.json"))
        api._pick = lambda kind, **kw: {"ok": True, "path": str(Path(tempfile.gettempdir()) / "colony.mousepy.json")}
        self.assertTrue(api.pick_save("x.json")["path"].endswith("colony.mousepy.json"))
        api._pick = lambda kind, **kw: {"ok": True, "path": None}
        self.assertIsNone(api.pick_save("x.json")["path"])
        api.shutdown()


if __name__ == "__main__":
    unittest.main(verbosity=1)
