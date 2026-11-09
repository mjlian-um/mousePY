"""Trackpad as a scale (macOS only).

The idea and the numbers come from the TrackWeight project (github.com/KrishKrosh/TrackWeight, MIT licence): the Force Touch trackpad reports a
"pressure" for the touch it senses, and that number is already in grams. It is only reported while something conductive (a finger) touches the
pad, which is why you rest a finger on the pad and then put the load on it.

TrackWeight is a Swift app on top of the OpenMultitouchSupport library; this file does the same thing from Python with ctypes, straight on
Apple's private MultitouchSupport.framework (the same C functions and the same MTTouch record that library wraps):

    MTDeviceCreateList / MTDeviceCreateDefault   find the trackpad(s)
    MTRegisterContactFrameCallback + MTDeviceStart   call us for every frame of touches
    touches[0].pressure                          the reading, in grams

Everything that needs a real Mac lives in MacTrackpad.  Trackpad (the base class) is the small interface the rest of MouseHub uses, and
FakeTrackpad implements it for tests and for debugging on a computer without a trackpad (python host/app.py --fake-trackpad).
"""
from __future__ import annotations

import ctypes
import ctypes.util
import sys
import threading
import time

FRAMEWORK = "/System/Library/PrivateFrameworks/MultitouchSupport.framework/MultitouchSupport"
COREFOUNDATION = "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation"


# ---------------------------------------------------------------- the MTTouch record (OpenMTInternal.h of the OpenMultitouchSupport fork)
class MTPoint(ctypes.Structure):
    _fields_ = [("x", ctypes.c_float), ("y", ctypes.c_float)]


class MTVector(ctypes.Structure):
    _fields_ = [("position", MTPoint), ("velocity", MTPoint)]


class MTTouch(ctypes.Structure):
    """One finger / contact in one frame. 96 bytes (checked by the unit tests); `pressure` is the reading TrackWeight uses."""
    _fields_ = [
        ("frame", ctypes.c_int32),
        ("timestamp", ctypes.c_double),
        ("identifier", ctypes.c_int32),
        ("state", ctypes.c_int32),
        ("fingerId", ctypes.c_int32),
        ("handId", ctypes.c_int32),
        ("normalizedPosition", MTVector),
        ("total", ctypes.c_float),        # total of capacitance
        ("pressure", ctypes.c_float),     # <- grams
        ("angle", ctypes.c_float),
        ("majorAxis", ctypes.c_float),
        ("minorAxis", ctypes.c_float),
        ("absolutePosition", MTVector),
        ("field14", ctypes.c_int32),
        ("field15", ctypes.c_int32),
        ("density", ctypes.c_float),
    ]


# void callback(MTDeviceRef device, MTTouch touches[], int numTouches, double timestamp, int frame)
FRAME_CALLBACK = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.POINTER(MTTouch), ctypes.c_int, ctypes.c_double, ctypes.c_int)

# Family ids the library knows as trackpads (see OpenMTDeviceInfo in OpenMultitouchSupport): built-in 98-104 and 109, Magic Trackpad 128-130.
# 105 is the Touch Bar and 112/113 are Magic Mice - their "touches" are not on a flat surface you can put something on.
TRACKPAD_FAMILIES = {98, 99, 100, 101, 102, 103, 104, 109, 128, 129, 130}
NOT_TRACKPAD_FAMILIES = {105, 112, 113}


def is_trackpad(family: int, width: int = 0, height: int = 0) -> bool:
    """Is this multitouch device something you can put a load on?  (Unknown families: use the size heuristic of the library.)"""
    if family in TRACKPAD_FAMILIES:
        return True
    if family in NOT_TRACKPAD_FAMILIES:
        return False
    if width > 1000 and height < 100:   # Touch Bar shape
        return False
    return width > height and width > 50 and height > 20


def rank_device(d: dict) -> tuple:
    """Sort key, best first: a trackpad, that supports force, that is built in."""
    return (not d.get("trackpad"), not d.get("force"), not d.get("builtin"), d.get("index", 0))


def pick_device(devices: list[dict]):
    """devices: [{index, trackpad, force, builtin, ...}] -> the best one, or None when there is no trackpad at all."""
    ok = [d for d in devices if d.get("trackpad")]
    return min(ok, key=rank_device) if ok else None


# ---------------------------------------------------------------- interface
class Trackpad:
    """What MouseHub needs: info(), start(), stop(), read().  `read()` never blocks and never raises."""

    simulated = False

    def __init__(self):
        self._lock = threading.Lock()
        self._frames = 0
        self._last = {"n": 0, "pressure": 0.0, "at": 0.0}
        self.running = False
        self.error = ""

    # called by the device thread (or by a test) for every frame
    def _on_frame(self, n: int, pressure: float):
        with self._lock:
            self._frames += 1
            self._last = {"n": int(n), "pressure": float(pressure) if n > 0 else 0.0, "at": time.monotonic()}

    def info(self) -> dict:
        raise NotImplementedError

    def start(self) -> dict:
        raise NotImplementedError

    def stop(self) -> None:
        self.running = False

    def read(self) -> dict:
        with self._lock:
            last, frames = dict(self._last), self._frames
        age = (time.monotonic() - last["at"]) if last["at"] else None
        return {"ok": True, "running": self.running, "touching": last["n"] > 0, "touches": last["n"], "grams": round(last["pressure"], 3),
                "frames": frames, "age": None if age is None else round(age, 3), "error": self.error}


# ---------------------------------------------------------------- the real thing
class MacTrackpad(Trackpad):
    def __init__(self, framework: str = FRAMEWORK, corefoundation: str = COREFOUNDATION, loader=ctypes.CDLL):
        super().__init__()
        self._paths, self._loader = (framework, corefoundation), loader
        self._mt = self._cf = None
        self._dev = None
        self._cb = None          # must stay referenced while registered, or ctypes frees the C callback and the app crashes
        self._device_name = ""
        self._why = ""
        self._load()

    # -- loading the private library
    def _load(self):
        if sys.platform != "darwin" and self._loader is ctypes.CDLL:
            self._why = "The trackpad scale only works on a Mac."
            return
        try:
            mt, cf = self._loader(self._paths[0]), self._loader(self._paths[1])
            vp, c_int, c_long, c_bool = ctypes.c_void_p, ctypes.c_int, ctypes.c_long, ctypes.c_bool
            for lib, name, res, args in (
                (mt, "MTDeviceCreateList", vp, []), (mt, "MTDeviceCreateDefault", vp, []), (mt, "MTDeviceIsAvailable", c_bool, []),
                (mt, "MTDeviceStart", c_int, [vp, c_int]), (mt, "MTDeviceStop", c_int, [vp]), (mt, "MTDeviceRelease", None, [vp]),
                (mt, "MTDeviceIsRunning", c_bool, [vp]), (mt, "MTDeviceIsBuiltIn", c_bool, [vp]), (mt, "MTDeviceSupportsForce", c_bool, [vp]),
                (mt, "MTDeviceGetFamilyID", c_int, [vp, ctypes.POINTER(c_int)]),
                (mt, "MTDeviceGetSensorSurfaceDimensions", c_int, [vp, ctypes.POINTER(c_int), ctypes.POINTER(c_int)]),
                (mt, "MTRegisterContactFrameCallback", None, [vp, FRAME_CALLBACK]), (mt, "MTUnregisterContactFrameCallback", None, [vp, FRAME_CALLBACK]),
                (cf, "CFArrayGetCount", c_long, [vp]), (cf, "CFArrayGetValueAtIndex", vp, [vp, c_long]), (cf, "CFRetain", vp, [vp]), (cf, "CFRelease", None, [vp]),
            ):
                try:
                    fn = getattr(lib, name)
                except AttributeError:
                    if name in ("MTDeviceIsBuiltIn", "MTDeviceSupportsForce", "MTDeviceCreateList"):   # optional on some macOS versions
                        continue
                    raise
                fn.restype, fn.argtypes = res, args
            self._mt, self._cf = mt, cf
        except Exception as e:  # not a Mac, the framework moved, a future macOS changed it...
            self._why = f"Could not load Apple's MultitouchSupport ({type(e).__name__}: {e})."

    # -- finding the trackpad
    def _optional(self, name, dev, default):
        fn = getattr(self._mt, name, None)
        try:
            return bool(fn(dev)) if fn else default
        except Exception:
            return default

    def _devices(self):
        """[(info dict, device ref)] for every multitouch device; the refs are retained and must be released with _release()."""
        mt, cf, out = self._mt, self._cf, []
        refs = []
        lst = mt.MTDeviceCreateList() if hasattr(mt, "MTDeviceCreateList") else None
        if lst:
            for i in range(cf.CFArrayGetCount(lst)):
                d = cf.CFArrayGetValueAtIndex(lst, i)
                cf.CFRetain(d)
                refs.append(d)
            cf.CFRelease(lst)
        if not refs and mt.MTDeviceIsAvailable():
            d = mt.MTDeviceCreateDefault()
            if d:
                refs.append(d)
        for i, d in enumerate(refs):
            fam, w, h = ctypes.c_int(0), ctypes.c_int(0), ctypes.c_int(0)
            mt.MTDeviceGetFamilyID(d, ctypes.byref(fam))
            mt.MTDeviceGetSensorSurfaceDimensions(d, ctypes.byref(w), ctypes.byref(h))
            out.append(({"index": i, "family": fam.value, "width": w.value, "height": h.value, "trackpad": is_trackpad(fam.value, w.value, h.value),
                         "builtin": self._optional("MTDeviceIsBuiltIn", d, True), "force": self._optional("MTDeviceSupportsForce", d, True)}, d))
        return out

    def _release(self, dev):
        try:
            self._mt.MTDeviceRelease(dev)
        except Exception:
            pass

    @staticmethod
    def _name(d: dict) -> str:
        return ("MacBook trackpad" if d.get("builtin") else "Magic Trackpad") + (f" (family {d['family']})" if d.get("family") else "")

    def info(self) -> dict:
        if not self._mt:
            return {"available": False, "reason": self._why, "simulated": False}
        try:
            devs = self._devices()
            best = pick_device([d for d, _ in devs])
            for _, ref in devs:
                self._release(ref)
        except Exception as e:
            return {"available": False, "reason": f"{type(e).__name__}: {e}", "simulated": False}
        if not best:
            return {"available": False, "reason": "No trackpad was found on this Mac.", "simulated": False}
        return {"available": True, "reason": "", "device": self._name(best), "force": best["force"], "simulated": False}

    # -- measuring
    def start(self) -> dict:
        if self.running:
            return {"ok": True, **self.info()}
        if not self._mt:
            return {"ok": False, "message": self._why}
        try:
            devs = self._devices()
            best = pick_device([d for d, _ in devs])
            if not best:
                for _, ref in devs:
                    self._release(ref)
                return {"ok": False, "message": "No trackpad was found on this Mac."}
            self._dev = None
            for d, ref in devs:
                if d is best:
                    self._dev = ref
                else:
                    self._release(ref)
            self._device_name = self._name(best)

            def on_frame(device, touches, n, timestamp, frame):
                try:
                    self._on_frame(n, touches[0].pressure if n > 0 else 0.0)
                except Exception as e:  # never let an exception cross back into C
                    self.error = f"{type(e).__name__}: {e}"

            self._cb = FRAME_CALLBACK(on_frame)
            with self._lock:
                self._frames, self._last = 0, {"n": 0, "pressure": 0.0, "at": 0.0}
            self.error = ""
            self._mt.MTRegisterContactFrameCallback(self._dev, self._cb)
            status = self._mt.MTDeviceStart(self._dev, 0)
            if status != 0:
                self.error = f"MTDeviceStart returned {status}"
            self.running = True
            return {"ok": True, "available": True, "device": self._device_name, "simulated": False}
        except Exception as e:
            self._teardown()
            return {"ok": False, "message": f"{type(e).__name__}: {e}"}

    def _teardown(self):
        dev, cb, self._dev = self._dev, self._cb, None
        if dev:
            for step in (lambda: self._mt.MTUnregisterContactFrameCallback(dev, cb), lambda: self._mt.MTDeviceStop(dev), lambda: self._release(dev)):
                try:
                    step()
                except Exception:
                    pass
        self._cb = None
        self.running = False

    def stop(self) -> None:
        self._teardown()


# ---------------------------------------------------------------- fake (tests / debugging without a trackpad)
class FakeTrackpad(Trackpad):
    """Behaves like the Mac trackpad but is driven by hand: sim(touching, grams).  Flagged simulated=True so the page can say so loudly."""

    simulated = True

    def __init__(self, available: bool = True, reason: str = ""):
        super().__init__()
        self._available, self._reason = available, reason

    def info(self) -> dict:
        if not self._available:
            return {"available": False, "reason": self._reason or "Fake trackpad switched off.", "simulated": True}
        return {"available": True, "reason": "", "device": "SIMULATED trackpad", "force": True, "simulated": True}

    def start(self) -> dict:
        if not self._available:
            return {"ok": False, "message": self._reason or "Fake trackpad switched off."}
        self.running = True
        with self._lock:
            self._frames, self._last = 0, {"n": 0, "pressure": 0.0, "at": 0.0}
        return {"ok": True, **self.info()}

    def sim(self, touching: bool, grams: float = 0.0):
        if self.running:
            self._on_frame(1 if touching else 0, grams)


def make_trackpad(fake: bool = False) -> Trackpad:
    """The real trackpad on a Mac; a hand-driven fake when asked for (--fake-trackpad or MOUSEHUB_FAKE_TRACKPAD=1)."""
    if fake:
        return FakeTrackpad()
    return MacTrackpad()
