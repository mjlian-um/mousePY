"use strict";
/* Trackpad scale — the weighing logic (no DOM, so tests.html can run it) and the link to host/trackpad.py.

   How the trackpad can weigh at all (idea: github.com/KrishKrosh/TrackWeight): a Force Touch trackpad only reports pressure — in grams — while
   something conductive touches it. So: rest one finger lightly on the pad, keep it there, and put the load on the pad next to / on it.
   The reading is  finger + load ; we remember the finger-only reading (the "zero") and show the difference.

   createWeigher() turns the stream of readings into steps, like TrackWeight's screens:
     nofinger  -> no touch yet                        "Rest one finger on the trackpad"
     taring    -> finger on, reading settling         "Hold still…"           (finger-only reading becomes the zero)
     ready     -> zeroed, nothing on the pad          "Put the mouse (in its cup) on the pad"
     weighing  -> a load is on, reading settling      progress bar: stable for `holdMs` within ±`tolG`
     done      -> stable: result = mean of the stable window
     removal   -> result was taken; waiting for the load to be lifted before the next one

   Losing the touch for a moment does NOT void the zero: a load dropped into a bowl with a rubber stylus beside it jolts the stylus off the pad
   for a fraction of a second. Before, one "no touch" reading threw the zero away, and the next touch zeroed again WITH the load on the pad
   (so the load read 0). Now a gap shorter than `dropMs` is ignored and everything goes on as before; only a longer gap voids the zero.     */
(function (MH) {
  const DEFAULTS = { holdMs: 3000, tolG: 2, tareMs: 1500, minLoadG: 3, factor: 1, smoothMs: 300, dropMs: 1500 };
  const mean = a => a.reduce((s, x) => s + x, 0) / (a.length || 1);
  const round1 = x => Math.round(x * 10) / 10;

  function createWeigher(opts) {
    const o = { ...DEFAULTS, ...(opts || {}) };
    let phase = "nofinger", baseline = null, win = [], recent = [], last = null, result = null, lostAt = null;

    /* keep the longest recent run of samples whose spread is within tolerance */
    function push(t, g) {
      win.push({ t, g });
      let lo = Infinity, hi = -Infinity;
      for (const s of win) { if (s.g < lo) lo = s.g; if (s.g > hi) hi = s.g; }
      while (hi - lo > o.tolG && win.length > 1) {
        win.shift(); lo = Infinity; hi = -Infinity;
        for (const s of win) { if (s.g < lo) lo = s.g; if (s.g > hi) hi = s.g; }
      }
    }
    const span = () => (win.length ? win[win.length - 1].t - win[0].t : 0);
    const reset = ph => { phase = ph; win = []; };
    /* the number on the screen / the zero: average of the last 0.3 s (by time, not by count, so it keeps up however often the readings arrive) */
    const smoothRaw = () => { if (!recent.length) return 0; const t1 = recent[recent.length - 1].t; return mean(recent.filter(x => x.t >= t1 - o.smoothMs).map(x => x.raw)); };

    function snap(touching, net) {
      const hold = phase === "taring" ? o.tareMs : o.holdMs;
      return { phase, touching, baseline, net: Math.max(0, net), shown: round1(Math.max(0, net)), result,
               progress: phase === "taring" || phase === "weighing" ? Math.min(1, span() / hold) : phase === "done" ? 1 : 0 };
    }

    return {
      opts: o,
      /* one reading: {t: ms, touching: bool, raw: grams as reported} */
      feed(s) {
        const touching = !!s.touching, raw = (Number(s.raw) || 0) * o.factor;
        if (!touching && baseline != null) {             // zeroed, and the touch is gone: a short gap (a jolt) is ignored, a long one voids the zero
          if (lostAt == null) lostAt = s.t;
          if (s.t - lostAt < o.dropMs) return { ...snap(true, smoothRaw() - baseline), lost: true };   // hold the last reading; phase, zero and window unchanged
        }
        lostAt = touching ? null : lostAt;
        last = touching ? { t: s.t, raw } : null;
        if (!touching) { baseline = null; recent = []; reset("nofinger"); result = null; lostAt = null; return snap(false, 0); }   // finger lifted for good: the zero is void
        recent.push({ t: s.t, raw }); while (recent.length > 1 && recent[0].t < s.t - 2000) recent.shift();
        if (phase === "nofinger") reset("taring");
        if (phase === "taring") {
          push(s.t, raw);
          if (span() >= o.tareMs) { baseline = mean(win.map(x => x.g)); reset("ready"); }
          return snap(true, 0);
        }
        const net = raw - baseline, smooth = smoothRaw() - baseline;
        if (phase === "ready") {
          if (net >= o.minLoadG) { reset("weighing"); push(s.t, net); }
          return snap(true, smooth);
        }
        if (phase === "weighing") {
          if (net < o.minLoadG / 2) { reset("ready"); return snap(true, smooth); }   // lifted off again
          push(s.t, net);
          if (span() >= o.holdMs) { result = { grams: round1(mean(win.map(x => x.g))), auto: true, spread: round1(Math.max(...win.map(x => x.g)) - Math.min(...win.map(x => x.g))) }; phase = "done"; }
          return snap(true, smooth);
        }
        if (phase === "done") { return snap(true, smooth); }          // the caller records `result`, then calls rearm()
        if (phase === "removal") {
          if (net < o.minLoadG / 2) { result = null; reset("ready"); }
          return snap(true, smooth);
        }
        return snap(true, smooth);
      },
      /* "Zero": the current reading (finger + cup...) becomes 0 */
      zero() {
        if (!last) return false;
        baseline = smoothRaw(); result = null; lostAt = null; reset("ready"); return true;
      },
      /* "Record now": take what is on the pad without waiting for it to settle (a restless mouse never does) */
      takeNow() {
        if (!last || baseline == null || phase === "taring" || phase === "nofinger") return null;
        if (last.raw - baseline < o.minLoadG / 2) return null;          // nothing on the pad right now (e.g. it was lifted a moment ago)
        const from = last.t - 1000, near = [];
        for (const s of win) if (s.t >= from) near.push(s.g);
        const g = near.length >= 2 ? mean(near) : smoothRaw() - baseline;
        if (g < o.minLoadG / 2) return null;
        result = { grams: round1(g), auto: false, spread: near.length ? round1(Math.max(...near) - Math.min(...near)) : 0 };
        phase = "done";
        return result;
      },
      /* the result has been used: wait until the load is lifted, then be ready for the next one */
      rearm() { result = null; reset("removal"); },
      phase: () => phase, baseline: () => baseline,
    };
  }

  /* ---------- link to the Python side ---------- */
  const api = () => (window.pywebview && window.pywebview.api) || null;
  const possible = () => !!(MH.files && MH.files.state && MH.files.state.info && MH.files.state.info.scale_possible);   // desktop app on a Mac (or --fake-trackpad)

  /* start the trackpad and call onSample({t, touching, raw, touches, frames, age}) ~20x a second. -> {ok, stop, info} or {ok:false, message} */
  async function open(onSample, onError) {
    const A = api(); if (!A) return { ok: false, message: "The trackpad scale needs the mousePY desktop app (this is a plain browser page)." };
    const info = await A.scale_info();
    if (!info.available) return { ok: false, message: info.reason || "No trackpad scale is available on this computer.", info };
    const st = await A.scale_start();
    if (!st.ok) return { ok: false, message: st.message || "The trackpad could not be started.", info };
    let busy = false, dead = false;
    const timer = setInterval(async () => {
      if (busy || dead) return; busy = true;
      try { const r = await A.scale_read(); if (!dead && r && r.ok !== false) onSample({ t: performance.now(), touching: !!r.touching, raw: r.grams, touches: r.touches, frames: r.frames, age: r.age }); else if (r && r.message && onError) onError(r.message); }
      catch (e) { if (onError) onError(String(e && e.message || e)); }
      busy = false;
    }, 50);
    return { ok: true, info: { ...info, ...st }, stop() { dead = true; clearInterval(timer); try { A.scale_stop(); } catch (e) { /* closing anyway */ } } };
  }

  MH.scale = { DEFAULTS, createWeigher, open, possible, round1 };
})(window.MH = window.MH || {});
