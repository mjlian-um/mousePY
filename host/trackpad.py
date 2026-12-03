"""Trackpad as a scale (macOS only).

The idea and the numbers come from the TrackWeight project (github.com/KrishKrosh/TrackWeight, MIT licence): the Force Touch trackpad reports a
"pressure" for the touch it senses, and that number is already in grams. It is only reported while something conductive (a finger) touches the
pad, which is why you rest a finger on the pad and then put the load on it.

TrackWeight is a Swift app on top of the OpenMultitouchSupport library; this file does the same thing from Python with ctypes, straight on
Apple's private MultitouchSupport.framework (the same C functions and the same MTTouch record that library wraps):

    MTDeviceCreateList / MTDeviceCreateDefault   find the trackpad(s)
    MTRegisterContactFrameCallback + MTDeviceStart   call us for every frame of touches
    touches[0].pressure                          the reading, in grams

Everything that needs a real Mac lives in MacTrackpad.  Trackpad (the base class) is the small interface the rest of mousePY uses, and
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

# Family ids the library knows as trackpads (see OpenMTDeviceInfo in OpenMultitouchSupport): built-in 98-104 and 109-111, Magic Trackpad 128-130.
# 112/113 are Magic Mice - their "touches" are not on a flat surface you can put something on.
# 110 is the Apple Silicon built-in Force Touch trackpad (seen on an M4 MacBook Air); 111 is kept for the next of that line. Unknown families
# still fall through to the size heuristic below, so a new id is detected even before it is listed here.
# 105 is NOT in either list: it is the Touch Bar on the Touch Bar MacBooks, but the built-in trackpad of the 2021 MacBook Pro (MacBookPro18,1,
# M1 Pro) reports 105 as well (surface 15780 x 9780). So 105 is decided by its shape: a long thin strip is a Touch Bar, anything else a trackpad.
TRACKPAD_FAMILIES = {98, 99, 100, 101, 102, 103, 104, 109, 110, 111, 128, 129, 130}
NOT_TRACKPAD_FAMILIES = {112, 113}
STRIP_RATIO = 8   # a surface more than this many times wider than it is high is a Touch Bar, not a trackpad (trackpads are about 1.6)


def is_trackpad(family: int, width: int = 0, height: int = 0) -> bool:
    """Is this multitouch device something you can put a load on?  (Unknown families and 105: use the shape of the sensor surface.)"""
    if family in TRACKPAD_FAMILIES:
        return True
    if family in NOT_TRACKPAD_FAMILIES:
        return False
    if height <= 0 or width > STRIP_RATIO * height:   # no size known, or Touch Bar shape (the units differ between devices, the ratio does not)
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
    """What mousePY needs: info(), start(), stop(), read().  `read()` never blocks and never raises."""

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
        self._runloop, self._mode = False, None   # can we pump a CoreFoundation run loop? (the frame callback needs one - see _device_thread)
        self._thread = None      # the thread that owns the device and pumps the run loop
        self._pumping = False
        self._started_evt = None
        self.frame_hook = None   # optional fn(touches, n, timestamp), called on the device thread for every frame (diagnostics only)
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
            # The contact-frame callback is delivered through a CoreFoundation run-loop source; _device_thread pumps a run loop so it fires.
            # CFRunLoopRunInMode(mode, seconds, returnAfterSourceHandled) waits up to `seconds` for a frame; the mode is kCFRunLoopDefaultMode.
            try:
                cf.CFRunLoopRunInMode.restype = c_int
                cf.CFRunLoopRunInMode.argtypes = [vp, ctypes.c_double, c_bool]
                cf.CFStringCreateWithCString.restype = vp
                cf.CFStringCreateWithCString.argtypes = [vp, ctypes.c_char_p, ctypes.c_uint32]
                self._mode = cf.CFStringCreateWithCString(None, b"kCFRunLoopDefaultMode", 0x08000100)   # kCFStringEncodingUTF8
                self._runloop = bool(self._mode)
            except Exception:   # stand-ins in the tests have no run-loop functions: the frames are injected by hand instead
                self._runloop, self._mode = False, None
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
                    if self.frame_hook is not None:       # host/probe_trackpad.py: sees every contact of every frame
                        self.frame_hook(touches, n, timestamp)
                except Exception as e:  # never let an exception cross back into C
                    self.error = f"{type(e).__name__}: {e}"

            self._cb = FRAME_CALLBACK(on_frame)
            with self._lock:
                self._frames, self._last = 0, {"n": 0, "pressure": 0.0, "at": 0.0}
            self.error = ""
            # Register + MTDeviceStart + the run loop must all live on one thread: the private library delivers every frame through a
            # CoreFoundation run-loop source on the thread that started the device, so without a running run loop on that thread the callback
            # never fires - the device looks dead (found, MTDeviceStart == 0, but zero frames). _device_thread owns the device and pumps that loop.
            self._pumping = True
            self._started_evt = threading.Event()
            self.running = True
            self._thread = threading.Thread(target=self._device_thread, name="mousepy-trackpad", daemon=True)
            self._thread.start()
            self._started_evt.wait(timeout=2.0)   # so this returns only once MTDeviceStart has run (and self.error reflects it)
            return {"ok": True, "available": True, "device": self._device_name, "simulated": False}
        except Exception as e:
            self._teardown()
            return {"ok": False, "message": f"{type(e).__name__}: {e}"}

    def _device_thread(self):
        """Owns the device: registers the callback, starts the device, then pumps a run loop so frames are delivered; unregisters and stops on exit."""
        mt = self._mt
        try:
            mt.MTRegisterContactFrameCallback(self._dev, self._cb)
            status = mt.MTDeviceStart(self._dev, 0)
            if status != 0:
                self.error = f"MTDeviceStart returned {status}"
        except Exception as e:  # noqa: BLE001  - report it to the page instead of dying inside the thread
            self.error = f"{type(e).__name__}: {e}"
            if self._started_evt:
                self._started_evt.set()
            return
        if self._started_evt:
            self._started_evt.set()
        try:
            while self._pumping:
                if self._runloop and self._mode:
                    self._cf.CFRunLoopRunInMode(self._mode, 0.2, False)   # delivers pending frames, or returns after 0.2 s so _pumping is re-checked
                else:
                    time.sleep(0.05)                                      # tests / no run loop: frames are injected by a direct call to the callback
        finally:
            for step in (lambda: mt.MTUnregisterContactFrameCallback(self._dev, self._cb), lambda: mt.MTDeviceStop(self._dev)):
                try:
                    step()
                except Exception:
                    pass

    def _teardown(self):
        self._pumping = False
        t, self._thread = self._thread, None
        if t is not None and t.is_alive():
            t.join(timeout=2.0)                 # wait for the device thread to unregister the callback and stop the device
        dev, self._dev = self._dev, None
        if dev is not None:
            self._release(dev)                  # release here, after the device thread is gone, so no frame can arrive into a freed device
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
    """The real trackpad on a Mac; a hand-driven fake when asked for (--fake-trackpad or MOUSEPY_FAKE_TRACKPAD=1)."""
    if fake:
        return FakeTrackpad()
    return MacTrackpad()
