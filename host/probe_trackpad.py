"""Record EXACTLY what the trackpad reports, contact by contact, to understand a weighing that goes wrong (nothing is saved in mousePY).

    .venv/bin/python host/probe_trackpad.py                  record for 60 s (Ctrl+C stops earlier)
    .venv/bin/python host/probe_trackpad.py --seconds 30 --label bowl

mousePY itself only looks at ONE number per frame: the pressure of the first contact (touches[0]). This script writes down every contact the
pad sees in every frame - its id, state, pressure, size, position - so a setup that fails (e.g. a bowl with a rubber stylus) can be compared
with one that works (a finger). While it runs it prints:
  * a live line 4x a second: what mousePY would read ("app: ...") and every contact ("#id state pressure size");
  * an EVENT line whenever the number of contacts, their ids or their states change;
and at the end a summary. Every frame goes to trackpad_logs/<time>_<label>.csv (git-ignored) - send that file to whoever maintains mousePY.

Suggested recording: start it, rest the stylus (or the finger) and wait 3 s, put the load in, wait 5 s, take it out, wait 3 s, Ctrl+C.
"""
from __future__ import annotations

import argparse
import csv
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import trackpad  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
MAX_CONTACTS = 5
FIELDS = ("id", "state", "pressure", "total", "major", "minor", "density", "x", "y")


def contact(t) -> dict:
    """The parts of one MTTouch record worth looking at."""
    return {"id": t.identifier, "state": t.state, "pressure": round(t.pressure, 2), "total": round(t.total, 3),
            "major": round(t.majorAxis, 2), "minor": round(t.minorAxis, 2), "density": round(t.density, 3),
            "x": round(t.normalizedPosition.position.x, 3), "y": round(t.normalizedPosition.position.y, 3)}


def fmt(c: dict) -> str:
    return f"#{c['id']} st{c['state']} p={c['pressure']:6.1f} size={c['major']:.1f}x{c['minor']:.1f} at({c['x']:.2f},{c['y']:.2f})"


class Recorder:
    def __init__(self):
        self.lock = threading.Lock()
        self.t0 = time.monotonic()
        self.rows: list[list] = []
        self.latest: tuple[float, list[dict]] = (0.0, [])
        self.events: list[str] = []
        self._prev_sig = None
        self.max_n = 0

    def hook(self, touches, n, timestamp):          # device thread: keep it short, never raise
        t = time.monotonic() - self.t0
        cs = [contact(touches[i]) for i in range(min(n, MAX_CONTACTS))]
        sig = tuple((c["id"], c["state"]) for c in cs)
        with self.lock:
            self.rows.append([round(t, 4), n] + [c[f] for c in cs for f in FIELDS])
            self.latest = (t, cs)
            self.max_n = max(self.max_n, n)
            if sig != self._prev_sig:
                before = self._prev_sig
                self._prev_sig = sig
                app = f"app reads {cs[0]['pressure']:.1f} g" if cs else "app reads: NOT TOUCHING"
                self.events.append(f"{t:7.3f}s EVENT {len(before or ())} -> {n} contact(s)  " +
                                   ("  ".join(fmt(c) for c in cs) if cs else "(none)") + f"   [{app}]")

    def take_events(self) -> list[str]:
        with self.lock:
            ev, self.events = self.events, []
        return ev


def main(argv=None, out=print) -> int:
    ap = argparse.ArgumentParser(description="Record every trackpad contact, frame by frame.")
    ap.add_argument("--seconds", type=float, default=60.0)
    ap.add_argument("--label", default="", help="a word for the file name, e.g. bowl or finger")
    a = ap.parse_args(argv)

    tp = trackpad.MacTrackpad()
    info = tp.info()
    if not info.get("available"):
        out(f"No trackpad here: {info.get('reason')}")
        return 1
    rec = Recorder()
    tp.frame_hook = rec.hook
    st = tp.start()
    if not st.get("ok"):
        out(f"Could not start the trackpad: {st.get('message')}")
        return 1
    out(f"Recording {info.get('device')} for {a.seconds:g} s (Ctrl+C stops). Rest the stylus/finger, wait 3 s, put the load in, wait 5 s, take it out.")
    last_live = 0.0
    try:
        while time.monotonic() - rec.t0 < a.seconds:
            time.sleep(0.05)
            for e in rec.take_events():
                out(e)
            now = time.monotonic() - rec.t0
            if now - last_live >= 0.25:
                last_live = now
                with rec.lock:
                    t, cs = rec.latest
                if not cs:
                    out(f"{now:7.2f}s   app: not touching")
                else:
                    out(f"{now:7.2f}s   app: {cs[0]['pressure']:6.1f} g  |  " + "  ".join(fmt(c) for c in cs))
    except KeyboardInterrupt:
        pass
    finally:
        tp.frame_hook = None
        tp.stop()
    for e in rec.take_events():
        out(e)

    logs = ROOT / "trackpad_logs"
    logs.mkdir(exist_ok=True)
    path = logs / f"{datetime.now():%Y%m%d_%H%M%S}{'_' + a.label if a.label else ''}.csv"
    with rec.lock:
        rows, max_n = list(rec.rows), rec.max_n
    with path.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["t_s", "n"] + [f"c{i}_{fld}" for i in range(MAX_CONTACTS) for fld in FIELDS])
        w.writerows(rows)
    touching = [r for r in rows if r[1] > 0]
    ids = sorted({r[2 + k * len(FIELDS)] for r in touching for k in range(min(r[1], MAX_CONTACTS))})
    out(f"\nSummary: {len(rows)} frames, {len(touching)} with a contact, at most {max_n} contact(s) at once, contact ids seen: {ids}")
    if touching:
        ps = [r[2 + FIELDS.index('pressure')] for r in touching]
        out(f"         pressure of contact[0] (what mousePY reads): min {min(ps):.1f} g, max {max(ps):.1f} g")
    out(f"Saved every frame to {path}")
    return 0 if rows else 1


if __name__ == "__main__":
    sys.exit(main())
