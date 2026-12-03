"""Look at the Mac trackpad scale without opening mousePY (nothing is saved anywhere).

    macOS:    .venv/bin/python host/check_trackpad.py                 live readout for 60 seconds (Ctrl+C stops it)
              .venv/bin/python host/check_trackpad.py --known 20      also works out the correction factor from a weight you know (grams)

What to do while it runs (the same three steps as the weighing window):
  1. rest ONE finger lightly on the pad and leave it there - the script zeroes on it ("zeroed at ... g")
  2. put the load on the pad (a small cup first, then the weight / the mouse) - keep the finger where it is
  3. read the "net" number; with --known it prints "steady at ... g -> correction factor ..." once the number is steady for 3 seconds
Lift the load off and put the next one on to repeat. Send the whole output to whoever maintains mousePY if anything looks wrong.

    --fake    no Mac needed: a simulated finger (12 g) and a simulated 25 g load, to see what the output looks like
"""
from __future__ import annotations

import argparse
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import trackpad  # noqa: E402

TARE_S, HOLD_S, TOL_G, MIN_LOAD_G, DROP_S = 1.5, 3.0, 2.0, 3.0, 1.5   # the same numbers the weighing window uses (src/scale.js)
SIM_FINGER_AT, SIM_LOAD = 1.0, (4.0, 9.0)                   # --fake only: finger (12 g) on from 1 s, a 25 g load from 4 s to 9 s


def _simulate(tp, seconds: float):
    t0 = time.monotonic()
    while tp.running and time.monotonic() - t0 < seconds:
        t = time.monotonic() - t0
        tp.sim(t >= SIM_FINGER_AT, (12.0 + (25.0 if SIM_LOAD[0] <= t < SIM_LOAD[1] else 0.0)) if t >= SIM_FINGER_AT else 0.0)
        time.sleep(0.02)


def run(args, out=print) -> int:
    tp = trackpad.make_trackpad(fake=args.fake)
    info = tp.info()
    if not info.get("available"):
        out(f"No trackpad scale here: {info.get('reason') or 'unknown reason'}")
        return 1
    out(f"Trackpad found: {info.get('device')}" +("" if info.get("force", True) else "  - WARNING: it does not report force, readings will not be grams"))
    st = tp.start()
    if not st.get("ok"):
        out(f"Could not start the trackpad: {st.get('message')}")
        return 1
    if args.fake:
        threading.Thread(target=_simulate, args=(tp, args.seconds), daemon=True).start()
    out("1) Rest ONE finger lightly on the pad and keep it there.  (Ctrl+C to stop)")

    start = time.monotonic()
    touching_since, tare, baseline = None, [], None
    win, last_print, frames_seen, max_raw, said_blocked = [], 0.0, 0, 0.0, False
    lost_at = None              # a touch lost for less than DROP_S (a jolt) keeps the zero, as in the weighing window
    try:
        while time.monotonic() - start < args.seconds:
            time.sleep(0.05)
            now, r = time.monotonic(), tp.read()
            frames_seen, raw = r["frames"], float(r["grams"])
            max_raw = max(max_raw, raw)
            if not r["touching"] and baseline is not None and (lost_at is None or now - lost_at < DROP_S):
                lost_at = lost_at or now                # short gap: keep the zero and wait
            elif not r["touching"]:
                if baseline is not None:
                    out(f"   touch gone for more than {DROP_S:g} s - the zero is void; rest a finger on the pad again")
                touching_since, tare, baseline, win, lost_at = None, [], None, [], None
            else:
                if lost_at is not None:
                    out(f"   touch lost for {(now - lost_at) * 1000:.0f} ms - zero kept")
                    lost_at = None
                if touching_since is None:
                    touching_since = now
                if baseline is None:
                    tare.append(raw)
                    if now - touching_since >= TARE_S:
                        baseline = sum(tare) / len(tare)
                        out(f"2) zeroed at {baseline:.1f} g - now put the load on the pad (keep the finger there)")
                else:
                    net = max(0.0, raw - baseline)
                    if net >= MIN_LOAD_G:
                        win.append((now, net))
                        while max(g for _, g in win) - min(g for _, g in win) > TOL_G and len(win) > 1:
                            win.pop(0)
                        if now - win[0][0] >= HOLD_S:
                            steady = sum(g for _, g in win) / len(win)
                            msg = f"   steady at {steady:.1f} g"
                            if args.known:
                                msg += f"  ->  correction factor = {args.known:g} / {steady:.1f} = {args.known / steady:.3f}   (⚙ Settings > Trackpad scale > correction factor)"
                            out(msg + "   - lift it off for the next one")
                            win = []
                            while True:                 # wait until it is lifted, so one load gives one report
                                time.sleep(0.05)
                                r2 = tp.read()
                                if (not r2["touching"]) or float(r2["grams"]) - baseline < MIN_LOAD_G / 2:
                                    break
                                if time.monotonic() - start >= args.seconds:
                                    break
                    else:
                        win = []
            if now - last_print >= 0.5:
                last_print = now
                net_txt = "-" if baseline is None else f"{max(0.0, raw - baseline):6.1f} g"
                out(f"   touches {r['touches']} · raw {raw:6.1f} g · net {net_txt}")
            if frames_seen == 0 and now - start > 5 and not said_blocked:
                said_blocked = True
                out("   No data from the trackpad yet. Touch it with a finger. If nothing changes, macOS may be blocking it - System Settings > Privacy & Security > "
                    "Input Monitoring: allow the app that started this (Terminal) and run it again.")
    except KeyboardInterrupt:
        out("stopped")
    finally:
        tp.stop()
    out(f"Done: {frames_seen} frames received, biggest raw reading {max_raw:.1f} g" + ("" if frames_seen else "  - the trackpad sent nothing"))
    return 0 if frames_seen else 1


def main(argv=None, out=print) -> int:
    ap = argparse.ArgumentParser(description="Live readout of the Mac trackpad scale (nothing is saved).")
    ap.add_argument("--known", type=float, default=0.0, metavar="GRAMS", help="weight of the thing you put on the pad: prints the correction factor")
    ap.add_argument("--seconds", type=float, default=60.0, help="how long to watch (default 60)")
    ap.add_argument("--fake", action="store_true", help="simulated trackpad (for trying the output on a computer that is not a Mac)")
    return run(ap.parse_args(argv), out)


if __name__ == "__main__":
    sys.exit(main())
