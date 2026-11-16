"""Tests for the trackpad scale's Python side (host/trackpad.py + the scale_* methods of host/app.py).
They run anywhere: Apple's library is replaced by stand-ins that behave like the real C functions (same names, same ctypes calls), so the
parts that are ours — the MTTouch record layout, choosing the right device, the frame callback, start/stop bookkeeping — are really exercised.
What they CANNOT show is that Apple's private library behaves the same on a given Mac; that has to be tried on a Mac.
Run:  python host/test_trackpad.py"""
from __future__ import annotations

import ctypes
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import trackpad as tp  # noqa: E402


class Stub:
    """Plain functions as attributes (like a ctypes library: the code under test sets .restype / .argtypes on them)."""

    def __init__(self, devices):
        self.devices, self.log, self.cb = devices, [], None
        impl = {
            "MTDeviceCreateList": lambda: 7, "MTDeviceCreateDefault": lambda: 100, "MTDeviceIsAvailable": lambda: True,
            "MTDeviceStart": lambda d, mode: 0, "MTDeviceStop": lambda d: 0, "MTDeviceRelease": lambda d: None, "MTDeviceIsRunning": lambda d: True,
            "MTDeviceIsBuiltIn": lambda d: self.devices[d - 100]["builtin"], "MTDeviceSupportsForce": lambda d: self.devices[d - 100]["force"],
            "MTDeviceGetFamilyID": lambda d, ref: self._set(ref, self.devices[d - 100]["family"]),
            "MTDeviceGetSensorSurfaceDimensions": lambda d, w, h: (self._set(w, self.devices[d - 100]["w"]), self._set(h, self.devices[d - 100]["h"]))[0],
            "MTRegisterContactFrameCallback": lambda d, cb: setattr(self, "cb", cb), "MTUnregisterContactFrameCallback": lambda d, cb: None,
            "CFArrayGetCount": lambda lst: len(self.devices), "CFArrayGetValueAtIndex": lambda lst, i: 100 + i, "CFRetain": lambda d: d, "CFRelease": lambda d: None,
        }
        for name, f in impl.items():
            setattr(self, name, self._logged(name, f))

    def _logged(self, name, f):
        def wrapper(*a):
            self.log.append((name, a[0] if a else None))
            return f(*a)
        return wrapper

    @staticmethod
    def _set(ref, value):
        ref._obj.value = value
        return 0

    def count(self, name):
        return sum(1 for n, _ in self.log if n == name)


TOUCH_BAR = {"family": 105, "w": 2170, "h": 60, "builtin": True, "force": True}
MACBOOK_PRO_2021 = {"family": 105, "w": 15780, "h": 9780, "builtin": True, "force": True}   # MacBookPro18,1: the trackpad says 105 too
MACBOOK = {"family": 109, "w": 160, "h": 100, "builtin": True, "force": True}
MAGIC_TRACKPAD = {"family": 130, "w": 160, "h": 115, "builtin": False, "force": True}
MAGIC_MOUSE = {"family": 112, "w": 50, "h": 110, "builtin": False, "force": False}


def mac(devices):
    stub = Stub(devices)
    return tp.MacTrackpad("MultitouchSupport", "CoreFoundation", loader=lambda path: stub), stub


class Layout(unittest.TestCase):
    def test_touch_record_matches_the_C_struct(self):
        self.assertEqual(ctypes.sizeof(tp.MTTouch), 96)
        off = lambda n: getattr(tp.MTTouch, n).offset
        self.assertEqual((off("timestamp"), off("identifier"), off("state"), off("normalizedPosition"), off("total"), off("pressure"), off("absolutePosition"), off("density")),
                         (8, 16, 20, 32, 48, 52, 68, 92))

    def test_an_array_of_touches_has_the_stride_the_library_uses(self):
        arr = (tp.MTTouch * 3)()
        arr[2].pressure = 41.5
        raw = ctypes.string_at(ctypes.addressof(arr), 3 * 96)
        import struct
        self.assertAlmostEqual(struct.unpack_from("<f", raw, 2 * 96 + 52)[0], 41.5, places=3)


class Choosing(unittest.TestCase):
    def test_what_counts_as_a_trackpad(self):
        self.assertTrue(tp.is_trackpad(109)); self.assertTrue(tp.is_trackpad(130))
        self.assertFalse(tp.is_trackpad(105)); self.assertFalse(tp.is_trackpad(112))
        self.assertFalse(tp.is_trackpad(999, 2000, 40), "unknown device shaped like a Touch Bar")
        self.assertTrue(tp.is_trackpad(999, 160, 100), "unknown but trackpad-shaped")
        self.assertFalse(tp.is_trackpad(105, 2170, 60), "family 105 shaped like a Touch Bar")
        self.assertFalse(tp.is_trackpad(105, 27000, 1000), "a Touch Bar in the fine units the 2021 trackpad uses")
        self.assertTrue(tp.is_trackpad(105, 15780, 9780), "family 105 shaped like a trackpad: the 2021 MacBook Pro")

    def test_builtin_trackpad_beats_touch_bar_mouse_and_external(self):
        devs = [{"index": i, "trackpad": tp.is_trackpad(d["family"], d["w"], d["h"]), **d} for i, d in enumerate([TOUCH_BAR, MAGIC_MOUSE, MAGIC_TRACKPAD, MACBOOK])]
        self.assertEqual(tp.pick_device(devs)["family"], 109)
        self.assertEqual(tp.pick_device([d for d in devs if d["family"] != 109])["family"], 130)
        self.assertIsNone(tp.pick_device([d for d in devs if d["family"] in (105, 112)]))


class MacWithStandIns(unittest.TestCase):
    def test_info_names_the_trackpad_and_balances_retain_release(self):
        t, stub = mac([TOUCH_BAR, MACBOOK, MAGIC_MOUSE])
        i = t.info()
        self.assertTrue(i["available"]); self.assertIn("MacBook trackpad", i["device"]); self.assertFalse(i["simulated"])
        self.assertEqual(stub.count("CFRetain"), stub.count("MTDeviceRelease"))

    def test_2021_macbook_pro_trackpad_reporting_family_105_is_found(self):
        t, _ = mac([MACBOOK_PRO_2021])
        i = t.info()
        self.assertTrue(i["available"]); self.assertIn("MacBook trackpad", i["device"])

    def test_no_trackpad_is_explained(self):
        t, stub = mac([TOUCH_BAR, MAGIC_MOUSE])
        self.assertFalse(t.info()["available"]); self.assertIn("No trackpad", t.info()["reason"])
        r = t.start()
        self.assertFalse(r["ok"]); self.assertIn("No trackpad", r["message"]); self.assertFalse(t.running)

    def test_frames_become_readings_first_touch_pressure_in_grams(self):
        t, stub = mac([TOUCH_BAR, MACBOOK, MAGIC_MOUSE])
        self.assertEqual(t.read()["touching"], False)
        self.assertTrue(t.start()["ok"]); self.assertTrue(t.running)
        self.assertEqual(stub.count("MTRegisterContactFrameCallback"), 1); self.assertEqual(stub.count("MTDeviceStart"), 1)
        touches = (tp.MTTouch * 2)()
        touches[0].pressure, touches[1].pressure = 23.5, 5.0
        stub.cb(101, touches, 2, 1.0, 1)                       # the C library calls this from its own thread
        r = t.read()
        self.assertEqual((r["touching"], r["touches"], r["grams"], r["frames"]), (True, 2, 23.5, 1))
        self.assertIsNotNone(r["age"]); self.assertLess(r["age"], 2)
        stub.cb(101, touches, 0, 1.1, 2)                       # finger lifted: an empty frame
        r = t.read()
        self.assertEqual((r["touching"], r["touches"], r["grams"], r["frames"]), (False, 0, 0.0, 2))

    def test_stop_unregisters_stops_and_releases_everything(self):
        t, stub = mac([TOUCH_BAR, MACBOOK, MAGIC_MOUSE])
        t.start(); t.stop()
        self.assertFalse(t.running)
        self.assertEqual((stub.count("MTDeviceStop"), stub.count("MTUnregisterContactFrameCallback")), (1, 1))
        self.assertEqual(stub.count("CFRetain"), stub.count("MTDeviceRelease"), "every retained device was released again")
        t.stop()                                               # stopping twice is harmless
        self.assertTrue(t.start()["ok"])                       # and it can be started again (each weighing window starts it afresh)

    def test_a_missing_library_is_a_message_not_a_crash(self):
        def boom(path):
            raise OSError("image not found")
        t = tp.MacTrackpad("x", "y", loader=boom)
        i = t.info()
        self.assertFalse(i["available"]); self.assertIn("image not found", i["reason"])
        self.assertFalse(t.start()["ok"])

    @unittest.skipIf(sys.platform == "darwin", "this check is for other systems")
    def test_not_a_mac_says_so(self):
        t = tp.MacTrackpad()
        i = t.info()
        self.assertFalse(i["available"]); self.assertIn("only works on a Mac", i["reason"])


class Fake(unittest.TestCase):
    def test_fake_is_flagged_and_driven_by_hand(self):
        f = tp.FakeTrackpad()
        self.assertTrue(f.info()["simulated"]); self.assertTrue(f.start()["ok"])
        f.sim(True, 37.5)
        self.assertEqual((f.read()["touching"], f.read()["grams"]), (True, 37.5))
        f.sim(False)
        self.assertEqual((f.read()["touching"], f.read()["grams"]), (False, 0.0))

    def test_make_trackpad(self):
        self.assertIsInstance(tp.make_trackpad(fake=True), tp.FakeTrackpad)
        self.assertIsInstance(tp.make_trackpad(), tp.MacTrackpad)


class ApiMethods(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.mkdtemp(prefix="mousepy_tp_test_")
        os.environ["MOUSEPY_HOME"] = self.home
        import app
        self.app = app

    def tearDown(self):
        os.environ.pop("MOUSEPY_HOME", None)
        shutil.rmtree(self.home, ignore_errors=True)

    def test_scale_methods_with_a_simulated_trackpad(self):
        api = self.app.Api(fake_trackpad=True)
        try:
            self.assertTrue(api.info()["scale_possible"])
            i = api.scale_info()
            self.assertTrue(i["ok"] and i["available"] and i["simulated"])
            self.assertEqual((i["hold_s"], i["tolerance_g"], i["factor"]), (3.0, 2.0, 1.0))
            self.assertTrue(api.scale_start()["ok"])
            api.scale_sim(True, 12.0)
            self.assertEqual((api.scale_read()["touching"], api.scale_read()["grams"]), (True, 12.0))
            api.scale_stop()
            self.assertFalse(api.scale_read()["running"])
        finally:
            api.shutdown()

    def test_real_trackpad_object_is_not_touched_until_a_weighing_starts(self):
        api = self.app.Api()
        try:
            self.assertIsNone(api._tp_obj, "nothing loads Apple's library at start-up")
            self.assertEqual(api.info()["scale_possible"], sys.platform == "darwin")
            self.assertFalse(api.scale_sim(True, 5)["ok"] if sys.platform != "darwin" else False)
        finally:
            api.shutdown()

    def test_scale_settings_are_stored_per_computer(self):
        api = self.app.Api(fake_trackpad=True)
        try:
            c = api.set_config({"scale_hold_s": 1.5, "scale_tol_g": 1.0, "scale_factor": 1.05})["config"]
            self.assertEqual((c["scale_hold_s"], c["scale_tol_g"], c["scale_factor"]), (1.5, 1.0, 1.05))
            self.assertEqual(api.scale_info()["factor"], 1.05)
        finally:
            api.shutdown()


class CheckScript(unittest.TestCase):
    """host/check_trackpad.py: the Terminal helper for the first run on a Mac (zero on the finger, show the net grams, suggest the correction factor)."""

    def go(self, argv, **patch):
        import check_trackpad as ck
        old = {k: getattr(ck, k) for k in patch}
        for k, v in patch.items():
            setattr(ck, k, v)
        lines = []
        try:
            code = ck.main(argv, out=lines.append)
        finally:
            for k, v in old.items():
                setattr(ck, k, v)
        return code, "\n".join(lines)

    @unittest.skipIf(sys.platform == "darwin", "this is the not-a-Mac path")
    def test_not_a_mac_says_so_and_fails(self):
        code, text = self.go([])
        self.assertEqual(code, 1); self.assertIn("only works on a Mac", text)

    def test_simulated_run_zeroes_on_the_finger_and_suggests_the_factor(self):
        code, text = self.go(["--fake", "--known", "25", "--seconds", "3"], TARE_S=0.3, HOLD_S=0.5, SIM_FINGER_AT=0.2, SIM_LOAD=(0.8, 2.2))
        self.assertEqual(code, 0, text)
        self.assertIn("zeroed at 12.0 g", text); self.assertIn("steady at 25.0 g", text)
        self.assertIn("correction factor = 25 / 25.0 = 1.000", text); self.assertIn("frames received", text)

    def test_a_trackpad_that_sends_nothing_is_reported(self):
        import check_trackpad as ck
        quiet = tp.FakeTrackpad()                       # started, but nobody calls sim(): zero frames
        orig = ck.trackpad.make_trackpad
        ck.trackpad.make_trackpad = lambda fake=False: quiet
        try:
            code, text = self.go(["--seconds", "0.5"])
        finally:
            ck.trackpad.make_trackpad = orig
        self.assertEqual(code, 1); self.assertIn("the trackpad sent nothing", text)


if __name__ == "__main__":
    unittest.main(verbosity=1)
