"use strict";
/* The weighing window ("⚖ Weigh on trackpad"). Used in two places:
     - on a cage: weigh the mice of the cage one after the other; every reading is recorded straight into the mouse's Weight records (date + time).
     - in a mouse's Records window: weigh that one mouse; the reading is added as a new row of the grid.
   `commit(item, entry)` does the recording and returns an undo function; this window only measures and keeps the list. */
(function (MH) {
  const { h, overlay } = MH.dom;
  const D = MH.dates, SC = MH.scale;
  const api = () => (window.pywebview && window.pywebview.api) || null;

  /* opts: {title, items:[{key,label,sub}], commit(item, entry) -> undo(), onDone(recordedCount)} */
  function weigh(opts) {
    const items = opts.items.map(it => ({ ...it, rec: null })), stack = [];
    let cur = 0, session = null, weigher = null, simulated = false, opened = Date.now(), note = "";
    let final = null;   // the last recorded weight {grams, who}: stays in the big number until the next load goes on the pad
    const cfg = (MH.files && MH.files.state && MH.files.state.info && MH.files.state.info.config) || {};
    const num = (v, d) => (v == null || v === "" || isNaN(Number(v)) ? d : Number(v));

    overlay(opts.title, (box, close) => {
      const banner = h("div", { class: "wg-sim", style: "display:none" }, "SIMULATED trackpad — weights recorded now are not real (they are marked “simulated”)");
      const num_ = h("span", { class: "wg-num" }, "0.0"), unit = h("span", { class: "wg-unit" }, "g"), cap = h("div", { class: "wg-cap" }, " ");
      const step = h("div", { class: "wg-step" }, "Starting the trackpad…"), fill = h("i"), bar = h("div", { class: "wg-bar" }, fill);
      const dbg = h("div", { class: "muted small wg-dbg" }, " "), err = h("div", { class: "form-err" }), list = h("tbody");
      const sim = h("div", { class: "wg-simpanel", style: "display:none" });
      const btn = (label, fn, cls) => h("button", { class: cls || "", onclick: fn }, label);
      const bZero = btn("Zero", () => { if (!weigher || !weigher.zero()) err.textContent = "Rest a finger on the trackpad first."; else err.textContent = ""; }),
        bNow = btn("Record now", () => { const r = weigher && weigher.takeNow(); if (!r) err.textContent = "Nothing to record yet — put the mouse on the trackpad (finger resting on it) first."; else got(r); }),
        bSkip = btn("Skip mouse", () => { const n = next(cur + 1); if (n >= 0) cur = n; draw(); }),
        bUndo = btn("Undo last", () => undo()), bDone = btn("Done", () => { close(); if (opts.onDone) opts.onDone(stack.length); }, "primary");
      box.append(banner, h("div", { class: "wg-top" }, h("div", { class: "wg-read" }, h("div", null, num_, unit), cap), h("div", { class: "wg-side" }, step, bar, dbg)),
        h("table", { class: "tbl wg-list" }, h("thead", null, h("tr", null, ["", "Mouse", "Last weight", "This time"].map(x => h("th", null, x)))), list), sim, err,
        h("div", { class: "form-btns" }, bZero, bNow, items.length > 1 ? bSkip : null, bUndo, bDone));

      /* ---- the list ---- */
      const next = from => { for (let k = 0; k < items.length; k++) { const i = (from + k) % items.length; if (!items[i].rec) return i; } return -1; };
      function draw() {
        list.innerHTML = "";
        items.forEach((it, i) => list.append(h("tr", { class: (i === cur && !it.rec ? "cur " : "") + (it.rec ? "got" : ""), onclick: () => { if (!it.rec) { cur = i; draw(); } } },
          h("td", null, i === cur && !it.rec ? "▶" : it.rec ? "✓" : ""), h("td", null, it.label), h("td", null, it.sub || "—"), h("td", null, it.rec ? h("b", null, `${it.rec.weight} g`, h("span", { class: "muted small" }, `  ${it.rec.time}`)) : h("span", { class: "muted" }, "…")))));
        bUndo.disabled = !stack.length;
        bSkip.disabled = items.filter(x => !x.rec).length < 2;
        bDone.textContent = stack.length ? `Done (${stack.length} recorded)` : "Close";
      }
      draw();

      /* ---- a finished reading -> record it ---- */
      function got(r) {
        weigher.rearm();
        const i = next(cur); if (i < 0) { err.textContent = "Everything in the list is weighed already — use “Undo last” to weigh one again."; return; }
        const entry = { weight: r.grams.toFixed(1), date: D.todayISO(), time: D.nowHM(), source: simulated ? "simulated" : "trackpad" };
        try { const undo = opts.commit(items[i], entry); items[i].rec = entry; stack.push({ i, undo }); cur = i; err.textContent = ""; final = { grams: r.grams, who: items[i].label, i }; }
        catch (e) { err.textContent = e.message; return; }
        const left = next(i + 1);
        note = `✓ ${entry.weight} g recorded for ${items[i].label} at ${entry.time}${r.auto ? "" : " (taken without waiting for it to settle)"}.`;
        if (left >= 0) cur = left; else note += " That was the last one — press Done.";
        draw();
      }
      function undo() {
        const last = stack.pop(); if (!last) return;
        try { last.undo(); } catch (e) { err.textContent = e.message; return; }
        items[last.i].rec = null; cur = last.i; note = `Undid the weight of ${items[last.i].label}.`; if (final && final.i === last.i) final = null; draw();
      }

      /* ---- live readout ---- */
      function show(s, sample) {
        if (s.phase === "weighing" || s.phase === "taring") final = null;      // the next load is on (or a new zero): back to the live number
        num_.textContent = (final ? final.grams : s.shown).toFixed(1);
        num_.parentNode.parentNode.classList.toggle("final", !!final);
        cap.textContent = final ? `final weight · ${final.who}` : "live";
        fill.style.width = `${Math.round(s.progress * 100)}%`;
        bar.style.visibility = s.phase === "taring" || s.phase === "weighing" || s.phase === "done" ? "visible" : "hidden";
        const who = items[cur] && !items[cur].rec ? items[cur].label : "";
        const text = {
          nofinger: "① Rest one finger lightly on the trackpad and keep it there.",
          taring: "Hold still… zeroing the finger.",
          ready: `② Zeroed. ${who ? `Now put ${who} on the trackpad` : "Put the next mouse on the trackpad"} (a small cup is fine) — keep your finger on the pad.`,
          weighing: "③ Hold still… recording as soon as the number is steady.",
          done: "Recording…",
          removal: "Lift it off the trackpad.",
        }[s.phase];
        if (s.phase === "weighing" || s.phase === "taring") note = "";   // the confirmation of the last mouse stays until the next one is on the pad
        step.textContent = (note ? note + " " : "") + text + (s.lost ? " (touch lost for a moment — keeping the zero)" : "");
        step.className = "wg-step" + (note ? " ok" : "");
        if (sample) {
          const quiet = sample.frames === 0 && Date.now() - opened > 5000;
          dbg.textContent = quiet ? "No data from the trackpad yet. Touch it with a finger. If nothing changes, macOS may be blocking it — System Settings ▸ Privacy & Security ▸ Input Monitoring: allow the app that started mousePY."
            : `reading ${(sample.raw * (weigher.opts.factor || 1)).toFixed(1)} g · zero ${s.baseline == null ? "—" : s.baseline.toFixed(1)} g · touches ${sample.touches ?? 0} · frames ${sample.frames ?? 0}`;
        }
      }
      function onSample(sample) {
        if (!box.isConnected) { if (session) session.stop(); session = null; return; }   // closed by Escape or Done
        if (!weigher) return;
        const s = weigher.feed(sample);
        if (s.phase === "done" && s.result) { got(s.result); s.phase = weigher.phase(); s.progress = 0; }   // record it, then show the confirmation right away
        show(s, sample);
      }

      /* ---- simulated trackpad (debug only) ---- */
      function buildSim() {
        let fingerOn = false, loadOn = false;
        const finger = h("input", { type: "number", value: "12", step: "1", style: "width:60px" }), load = h("input", { type: "number", value: "25", step: "0.5", style: "width:70px" });
        const push = () => { const g = (fingerOn ? num(finger.value, 0) : 0) + (fingerOn && loadOn ? num(load.value, 0) : 0); api().scale_sim(fingerOn, g); };
        const bF = btn("Finger on", () => { fingerOn = !fingerOn; if (!fingerOn) loadOn = false; bF.textContent = fingerOn ? "Finger off" : "Finger on"; bL.textContent = loadOn ? "Take mouse off" : "Put mouse on"; push(); });
        const bL = btn("Put mouse on", () => { loadOn = !loadOn; bL.textContent = loadOn ? "Take mouse off" : "Put mouse on"; push(); });
        sim.append(h("b", null, "Simulator:"), " finger ", finger, " g ", bF, "  mouse ", load, " g ", bL);
        sim.style.display = "";
      }

      /* ---- start ---- */
      (async () => {
        const o = await SC.open(onSample, m => { err.textContent = m; });
        if (!box.isConnected) { if (o.stop) o.stop(); return; }
        if (!o.ok) { step.textContent = "The trackpad scale is not available."; step.className = "wg-step bad"; err.textContent = o.message; bZero.disabled = bNow.disabled = true; return; }
        session = o; simulated = !!(o.info && o.info.simulated);
        weigher = SC.createWeigher({ holdMs: num(cfg.scale_hold_s, 3) * 1000, tolG: num(cfg.scale_tol_g, 2), factor: num(cfg.scale_factor, 1) || 1 });
        step.textContent = "① Rest one finger lightly on the trackpad and keep it there.";
        if (simulated) { banner.style.display = ""; buildSim(); }
        else banner.textContent = "", banner.style.display = "none";
        dbg.textContent = `${(o.info && o.info.device) || "trackpad"} ready`;
      })();
    }, { wide: true, sticky: true });   // a click beside the window must not throw away a weighing in progress (Esc / Done close it)
    return { items };
  }

  MH.weigh = { weigh };
})(window.MH = window.MH || {});
