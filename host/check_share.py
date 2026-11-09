"""Checks that a (network) folder behaves well enough for MouseHub's shared-file scheme.

    Windows:  .venv\\Scripts\\python host\\check_share.py  Z:\\MouseHub
    macOS:    .venv/bin/python host/check_share.py  /Volumes/Lab/MouseHub

It creates a hidden temp sub-folder inside the folder you give, runs the checks, and deletes it again. It never touches your data files.
Run it on EVERY kind of computer that will use the share (Windows and Mac) and send me the output if anything says WARN or FAIL.
"""
from __future__ import annotations

import multiprocessing as mp
import threading
import os
import shutil
import sys
import time
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import storage  # noqa: E402


def _claim_at(args):
    target, who, start_at = args
    while time.time() < start_at:
        pass
    return storage.FileLock(target, user=who, host=f"HOST-{who}").acquire()["ok"]


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(2)
    root = Path(sys.argv[1])
    if not root.is_dir():
        print(f"FAIL  {root} is not reachable. (Mac: click your smb:// link first. Windows: open the drive once in File Explorer.)")
        sys.exit(1)
    work = root / f".mousehub_check_{uuid.uuid4().hex[:8]}"
    work.mkdir()
    results = []

    def rec(level, msg):
        results.append(level)
        print(f"{level:5} {msg}")

    try:
        print(f"Checking {root}  ({sys.platform}, Python {sys.version.split()[0]})\n")

        # 1. write / read speed with a realistic file (your .msj is ~1.4 MB)
        data = os.urandom(1_500_000)
        f = work / "speed.bin"
        t = time.time(); storage.atomic_write(f, data); w = time.time() - t
        t = time.time(); ok = f.read_bytes() == data; r = time.time() - t
        rec("PASS" if ok else "FAIL", f"1.5 MB atomic write {w:.2f}s, read {r:.2f}s, content identical: {ok}")
        if w > 5 or r > 5:
            rec("WARN", "very slow share: saves will feel sluggish")

        # 2. replacing an existing file in place (what every Save does)
        for i in range(3):
            storage.atomic_write(f, data[: 1000 + i])
        rec("PASS" if f.stat().st_size == 1002 and not list(work.glob(".*tmp*")) else "FAIL", "repeated atomic replace works, no temp files left behind")

        # 3. exclusive creation: exactly one of several simultaneous claimants may win (this is the whole lock)
        target = work / "colony.json"
        target.write_text("{}")
        start = time.time() + 1.5
        with mp.Pool(6) as pool:
            wins = pool.map(_claim_at, [(str(target), f"user{i}", start) for i in range(6)])
        rec("PASS" if sum(wins) == 1 else "FAIL", f"6 simultaneous lock claims -> {sum(wins)} winner(s) (must be exactly 1)")
        lk = storage.FileLock(target, user="x")
        holder = lk.read_holder() or {}
        rec("PASS" if holder.get("user", "").startswith("user") else "FAIL", f"lock file readable by another process (held by {holder.get('user')})")

        # 4. timestamps: lock staleness relies on modification times
        probe = work / "mtime.txt"
        probe.write_text("x")
        skew = os.path.getmtime(probe) - time.time()
        rec("PASS" if abs(skew) < 30 else "WARN", f"clock difference between this computer and the server: {skew:+.1f}s (stale-lock threshold is {storage.STALE_SECS}s)")
        want = int(time.time() - 600) * 10**9
        os.utime(probe, ns=(want, want))
        got = os.stat(probe).st_mtime_ns
        gran = abs(got - want) / 1e9
        rec("PASS" if gran < 2.5 else "WARN", f"timestamp round-trip error {gran:.2f}s (needs to be a couple of seconds at most)")

        # 5. replacing a file while another process still has it open for reading (a teammate's read-only session)
        busy = work / "busy.json"
        busy.write_text("old")

        def hold():                                      # something (antivirus, preview pane, a teammate's open) reads the file for ~1.2 s
            with open(busy, "rb"):
                time.sleep(1.2)

        th = threading.Thread(target=hold)
        th.start()
        time.sleep(0.2)
        try:
            t = time.time()
            storage.atomic_write(busy, b"new")
            rec("PASS", f"Save still succeeds when the file is briefly open elsewhere (waited {time.time() - t:.1f}s)")
        except OSError as e:
            rec("WARN", f"Save failed while another program had the file open ({e}). If this happens in real use, ask IT to exclude the data folder from live scanning.")
        th.join()

        # 6. lock heartbeat + take-over of a stale lock
        a, b = storage.FileLock(work / "t2.json", "ann", host="A"), storage.FileLock(work / "t2.json", "ben", host="B")
        a.acquire()
        old = time.time() - storage.STALE_SECS - 30
        os.utime(a.path, (old, old))
        stale = not b.acquire()["ok"] and b.acquire(take_over=True)["ok"] and not a.heartbeat()
        rec("PASS" if stale else "FAIL", "a stale lock can be taken over and the previous owner notices")

        # 7. names: spaces / accents in file names (lab files are often named by people)
        odd = work / "Mäuse Kolonie 2026-11.mousehub.json"
        try:
            storage.atomic_write(odd, "é".encode("utf-8"))
            rec("PASS" if odd.read_bytes() == "é".encode("utf-8") else "FAIL", "spaces and accents in file names")
        except OSError as e:
            rec("FAIL", f"file names with spaces/accents: {e}")
    finally:
        shutil.rmtree(work, ignore_errors=True)
        print("\ncleanup:", "done" if not work.exists() else f"could not remove {work} - delete it by hand")
    bad = results.count("FAIL")
    warn = results.count("WARN")
    print(f"\nSHARE CHECK: {results.count('PASS')} passed, {warn} warning(s), {bad} failed" + ("  -> safe to use." if not bad and not warn else "  -> send me this output."))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    mp.freeze_support()
    main()
