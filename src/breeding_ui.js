"use strict";
/* Breeding tab — ported from breeding-tracker.html: strain sections of dam cards (regular + timed matings), plug → E-stage table,
   stage selector (no plug/preg · plug+ · preg · kids+) + follow colours, 7-day weight log, 4-week calendar with .ics export, male-usage table, print worksheet. */
(function (MH) {
  const D = MH.dates, T = MH.tracker, B = MH.breeding, I = MH.ics, { h, download, overlay, confirmBox, form } = MH.dom;
  const fmtMD = D.fmtMD, addDays = D.addDays, fmtWDMD = D.fmtWDMD;
  const A = () => MH.app, S = () => MH.app.S, col = () => MH.app.S.colony, br = () => T.ensureBreeding(col());
  const calSel = new Set(), calFilter = new Set(); let calIndex = {};
  const touch = () => A().markDirty(), rerender = () => A().rerenderBreeding();
  const defYear = () => (S().weekOf || D.todayISO()).slice(0, 4);   // the year a typed M/D date gets: this year (or the year of a week picked by hand), not the year of the automatic next Monday
  const smeta = n => (br().strains[n] = br().strains[n] || { purpose: "", notes: "", collapsed: false });
  const bold = t => h("b", null, t), muted = t => h("span", { class: "muted" }, t);

  /* M/D date box: type "6/21" (year fills in) or "6/21/27" */
  function smartDate(value, onSet) {
    const yr = defYear(), inp = h("input", { type: "text", placeholder: "M/D", title: "Type M/D (year fills in) or M/D/YY", style: "width:86px" });
    let last = value || ""; inp.value = D.displayLoose(value, yr);
    const commit = () => {
      const v = inp.value.trim(), iso = D.parseLoose(v, yr);
      if (iso === null) { inp.style.borderColor = "var(--red)"; return; }
      inp.style.borderColor = ""; if (iso === last) return; last = iso; onSet(iso);
    };
    inp.onchange = commit; inp.onblur = commit;
    inp.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); commit(); } });
    return inp;
  }

  /* ---------- card colours: yellow = follow, purple = preg, green = kids, blue = timed ---------- */
  function cardColorSpec(m, gone) {
    if (gone) return null;
    const Y = { bg: "#fef9c3", cn: "#fde68a", bd: "#facc15" }, P = { bg: "#ede9fe", cn: "#c4b5fd", bd: "#a78bfa" }, G = { bg: "#dcfce7", cn: "#86efac", bd: "#4ade80" }, Bl = { bg: "#dbeafe", bd: "#93c5fd" };
    if (m.timed) return { bg: Bl.bg, corner: m.follow ? Y.cn : m.preg ? P.cn : m.kids ? G.cn : null, border: Bl.bd };
    const order = [["follow", Y], ["preg", P], ["kids", G]].filter(([k]) => m[k]);
    if (!order.length) return null;
    if (order.length === 1) return { bg: order[0][1].bg, corner: null, border: order[0][1].bd };
    return { bg: order[order.length - 1][1].bg, corner: order[0][1].cn, border: order[order.length - 1][1].bd };
  }
  function applyCardColor(card, m, gone) {
    const c = cardColorSpec(m, gone);
    if (!c) { card.style.background = ""; card.style.borderColor = ""; card.classList.remove("tinted"); return; }
    card.style.background = c.corner ? `linear-gradient(225deg,${c.corner} 0 74px,${c.bg} 74px)` : c.bg; card.style.borderColor = c.border; card.classList.add("tinted");
  }

  function summaryEl(e) {
    const m = e.rec, o = T.compute(m), sp = h("span");
    if (m.timed) {
      const plugged = m.matings.filter(x => x.plug && !x.notPreg), np = m.matings.filter(x => x.notPreg).length;
      if (plugged.length) {
        sp.append("⏱ ");
        plugged.forEach((x, i) => { if (i) sp.append(" ; "); sp.append("E12.5 ", bold(fmtMD(addDays(x.plug, 12))), " · P0 ", bold(fmtMD(addDays(x.plug, 19))), x.confirmed ? "✓" : ""); });
        if (np) sp.append(" ", muted(`(${np}✗)`)); return sp;
      }
      if (m.matings.some(x => x.in && !x.out && !x.notPreg)) return muted("⏱ ♂ in cage, awaiting plug");
      const active = m.matings.filter(x => !x.notPreg);
      if (active.length) return muted(`⏱ ${active.length} mating(s), no plug`);
      if (m.matings.length) return muted("⏱ not pregnant ✗");
      return muted("⏱ timed — no mating yet");
    }
    if (o.pupsDob) { const c = T.pupCounts(m); sp.append("🍼 DOB ", bold(fmtMD(o.pupsDob))); if (c) sp.append(" · ", bold(c)); sp.append(" · wean ", bold(fmtMD(o.wean))); return sp; }
    let any = false;
    if (o.plug) { any = true; sp.append(`plug${o.plugUnsure ? "?" : ""} `, bold(fmtMD(o.plug)), " · E12.5 ", bold(fmtMD(o.e125)), " · DOB ", bold(fmtMD(o.targetDob))); }
    if (o.est) { if (any) sp.append(h("br")); any = true; sp.append(`${o.plug ? "alt " : ""}est DOB `, bold(`${fmtMD(o.est.from)}–${fmtMD(o.est.to)}`), " ", muted(`(${o.est.label})`)); }
    if (any) return sp;
    if (e.info && e.info.dam.msjPreg) return h("span", { class: "badge preg" }, "preg+");
    return muted("no plug / pups yet");
  }

  /* ---------- weight log: only today is editable; shows the last 7 days (today + the 6 days before) ---------- */
  const WEIGHT_DAYS = 7;
  /* ⚖ button (Mac trackpad): weigh this dam; the reading fills today's box AND, when the dam is a mouse in the colony, is also recorded in her own
     Weight records with date + time (the same record the cage ⚖ makes). One undo (“Undo last” in the weighing window) takes both back. */
  function weighDam(e, onChange) {
    const m = e.rec, O = MH.ops, uid = (e.info && e.info.dam && e.info.dam.uid) || "", live = () => (uid ? O.locate(col(), uid) : null);
    const label = `${e.tag ? "#" + e.tag : "dam"} ♀ · cage ${e.short}`, was = live();
    MH.weigh.weigh({
      title: `Weigh on trackpad — ${label}`,
      items: [{ key: uid || e.key, label, sub: was ? MH.forms.lastWeight(was.mouse) : "" }],
      commit: (it, en) => {
        const toMouse = !!live();
        if (toMouse) O.addWeights(col(), [{ uid, ...en }]);          // first: if the colony refuses, the log is left alone
        const had = Object.prototype.hasOwnProperty.call(m.weightLog, en.date), old = m.weightLog[en.date];
        m.weightLog[en.date] = en.weight;
        const refresh = msg => { touch(); try { onChange(); } catch (err) { console.error(err); } A().setStatus(msg); };   // the weight is stored even if redrawing fails
        refresh(`${label}: ${en.weight} g recorded for ${fmtMD(en.date)} ${en.time}${toMouse ? "" : " (weight log only — this dam is not a mouse in the colony)"}`);
        return () => {
          if (toMouse) O.history.undo(col());
          if (had) m.weightLog[en.date] = old; else delete m.weightLog[en.date];
          refresh(`Undid the weight of ${label}`);
        };
      },
    });
  }

  function weightLogEl(m, onChange, e) {
    const log = m.weightLog, today = D.todayISO(), wrap = h("div", { class: "wtrack" }), row = h("div", { class: "row wt-row" });
    wrap.append(h("div", { class: "wtrack-lbl" }, "Weight (g)"));
    const days = []; for (let i = WEIGHT_DAYS - 1; i >= 0; i--) days.push(addDays(today, -i));
    days.forEach(d => {
      const isToday = d === today, lab = h("label", { class: "fld wt-cell" + (isToday ? " wt-today" : "") }, fmtMD(d));
      /* nospin: no ▲▼ arrows on the box (and the page-wide wheel guard in app.js stops scrolling from changing it), so passing it while scrolling cannot alter a weight */
      if (isToday) { const inp = h("input", { type: "number", class: "nospin", step: "0.1", min: "0", placeholder: "g" }); inp.value = log[d] ?? ""; inp.onchange = () => { const v = (inp.value || "").trim(); if (v === "") delete log[d]; else log[d] = v; onChange(); }; lab.append(inp); }
      else lab.append(h("div", { class: "wt-val" }, (log[d] != null && log[d] !== "") ? String(log[d]) : "·"));
      row.append(lab);
    });
    if (e && MH.scale && MH.scale.possible()) row.append(h("button", { class: "mini wt-scale", title: "Weigh her on the Mac trackpad — fills today's box and her Weight records", onclick: () => weighDam(e, onChange) }, "⚖"));
    wrap.append(row);
    if (!days.some(d => log[d] != null && log[d] !== "")) {
      const keys = Object.keys(log).filter(k => log[k] != null && log[k] !== "").sort();
      if (keys.length) { const last = keys[keys.length - 1]; wrap.append(h("div", { class: "hd-sum" }, `last recorded: ${log[last]} g (${fmtMD(last)})`)); }
    }
    return wrap;
  }

  /* ---------- stage selector (above the weights): no plug/preg · plug+ · preg · kids+ ----------
     plug+ / preg / kids+ are separate flags and can be on together; "no plug/preg" shows when all three are off and switches them all off. */
  function stageEl(m, recolor) {
    const wrap = h("div", { class: "stage" }), row = h("div", { class: "stage-row" }), btns = [];
    wrap.append(h("div", { class: "stage-lbl" }, "Stage"));
    const paint = () => btns.forEach(([k, b]) => b.classList.toggle("on", T.stageOn(m, k)));
    T.STAGES.forEach(([k, label, title]) => {
      const b = h("button", { class: "stg " + k, type: "button", title }, label);
      b.onclick = ev => { ev.stopPropagation(); T.setStage(m, k); touch(); paint(); recolor(); };
      btns.push([k, b]); row.append(b);
    });
    paint(); wrap.append(row); return wrap;
  }

  /* ---------- timed matings ---------- */
  function matingSummary(mt) {
    const male = mt.male ? `♂${mt.male}${mt.maleGeno ? ` (${mt.maleGeno})` : ""} ` : "", sp = h("span");
    if (mt.notPreg) { sp.append(male, h("span", { class: "np-txt" }, "✗ not pregnant")); if (mt.plug) sp.append(" ", muted(`(plug ${fmtMD(mt.plug)})`)); return sp; }
    if (mt.plug) { sp.append(`${male}plug ${fmtMD(mt.plug)} → E12.5 ${fmtMD(addDays(mt.plug, 12))} · P0 ${fmtMD(addDays(mt.plug, 19))}${mt.confirmed ? " ✓" : ""}`); return sp; }
    if (mt.in || mt.out) { sp.append(`${male}male in `, bold(mt.in ? fmtMD(mt.in) : "?"), "–", bold(mt.out ? fmtMD(mt.out) : "?"), " → possible E12.5 ", bold(mt.in ? fmtMD(addDays(mt.in, 12)) : "?"), "–", bold(mt.out ? fmtMD(addDays(mt.out, 12)) : "?")); return sp; }
    sp.append(male, muted("no dates yet")); return sp;
  }
  /* ---------- the male of a mating, and the link between a card and the cage page ----------
     The male is a mouse of the colony, picked from the step-wise list (his own cage and the dam's mouseline first, "Other mouselines" for another one).  A card's "male put in" and
     "plug" are the same two records the cage page keeps for the dam (a mating without plug = the male was put in, a mating with "Plug seen" = the plug day), so as soon as a card
     has a date AND a male they are written to the cage page — one undo step (Ctrl+Z), reported in the status line.  The line under each date says how the two stand. */
  const pickOf = (uid, tag, e) => (uid || tag ? MH.pick.resolve(col(), tag || "", uid || "", { sex: "M", strain: e.strain }) : null);
  const maleWidget = (e, value, onchange, placeholder) => MH.pick.widget(col(), { sex: "M", strain: e.strain, cage: e.cageId, value: value && (value.uid || value.tag) ? [value] : [], placeholder: placeholder || "— choose the male —", onchange: v => onchange(v[0] || null) });
  const sameMale = (a, b) => !!a && !!b && (a.uid && b.uid ? a.uid === b.uid : !!a.tag && a.tag === b.tag);
  const slotOf = (e, id) => T.matingSlots(e.rec).find(s => s.id === id);
  const partnerOf = r => ({ uid: ((r && r.partnerUids) || [])[0] || "", tag: ((r && r.partners) || [])[0] || "" });
  const slotWord = s => (s.kind === "plug" ? "plug" : "male put in");
  /* the card and the cage now agree on this slot: remember it, so a record the cage page gets later is recognised as new */
  const remember = (e, s) => { if (e.rec.timed) return; if (s.kind === "intro") { e.rec.src.intro = s.date; e.rec.maleRecorded = true; } else e.rec.src.plug = s.date; };
  /* write the card's slots `ids` into the cage page; was = {slotId: the date the slot had before this edit} (a corrected date MOVES the cage's record instead of adding a second one).
     Returns true when it changed the cage (the page is then redrawn by A().after). */
  function pushSlots(e, ids, was) {
    const dam = e.info && e.info.dam; if (!dam || !dam.uid || e.gone) return false;
    const done = [];
    for (const s of T.matingSlots(e.rec)) {
      if (!ids.includes(s.id) || !s.date || !s.male) continue;
      if (T.matingPlan(s, dam).state === "ok") { remember(e, s); continue; }
      try { MH.ops.recordMating(col(), dam.uid, { kind: s.kind, date: s.date, was: (was && was[s.id]) || "", male: s.male }); } catch (err) { alert(err.message); return false; }
      remember(e, s); done.push(`${slotWord(s)} ${fmtMD(s.date)} · #${s.male.tag || "?"}`);
    }
    if (!done.length) return false;
    A().after(`Cage ${e.short}: mating recorded — ${done.join("; ")}`, { keepSel: true }); return true;
  }
  /* the card has looked at the cage's records as they are now: a date you cleared on purpose is not filled in again from an older record of the cage */
  function seen(e, s) {
    if (e.rec.timed) return;
    const ms = (e.info && e.info.dam && e.info.dam.matings) || [];
    if (s.kind === "intro") { const l = ms.filter(r => !r.hasPlug); e.rec.src.intro = l.length ? l[l.length - 1].date : ""; }
    else { const p = ms.find(r => r.hasPlug); e.rec.src.plug = p ? p.date : ""; }
  }
  /* the date of a slot was cleared on the card: offer to take the cage's record of that day away as well (the card never deletes cage data on its own) */
  function askRemove(e, s, wasDate) {
    const dam = e.info && e.info.dam; if (!dam || !dam.uid || !wasDate || e.gone) return;
    const r = (dam.matings || []).find(x => !!x.hasPlug === (s.kind === "plug") && x.date === wasDate); if (!r) return;
    confirmBox("Remove from the cage too?", `You cleared the date on the card. The cage's mating records still have the ${slotWord(s)} on ${fmtMD(wasDate)}${(r.partners || []).length ? " (#" + r.partners.join(", #") + ")" : ""}. Remove that record from the cage page as well? Ctrl+Z undoes it.`, "Remove from cage", () => {
      try { MH.ops.recordMating(col(), dam.uid, { kind: s.kind, date: wasDate, remove: true }); } catch (err) { alert(err.message); return; }
      seen(e, s); touch();
      A().after(`Cage ${e.short}: mating record of ${fmtMD(wasDate)} removed`, { keepSel: true });
    }, true);
  }
  /* the date box of a slot: typing a date writes it to the cage (when a male is chosen); clearing it asks about the cage's record */
  function slotDate(e, id, extra) {
    const s = slotOf(e, id);
    return smartDate(s.date, iso => {
      const was = s.date; s.store[s.key] = iso; if (extra) extra(iso);
      touch();
      if (!iso && was) { seen(e, s); rerender(); askRemove(e, s, was); return; }
      if (!pushSlots(e, [id], { [id]: was })) rerender();
    });
  }
  /* "use cage data": copy the cage's record into the card (the cage is not changed) */
  function useCage(e, s, r) {
    const m = e.rec, p = partnerOf(r);
    if (m.timed) {
      const mt = s.store; mt[s.key] = r.date; if (s.kind === "plug") m.plugSeen = true;
      if (p.uid || p.tag) { mt.maleUid = p.uid; mt.male = p.tag; const x = p.uid ? MH.pick.lookup(col(), p.uid) : null; mt.maleGeno = x ? x.genotype || "" : ""; }
    } else if (s.kind === "intro") { m.maleIntroDate = r.date; m.maleUid = p.uid; m.maleTag = p.tag; m.maleRecorded = true; m.src.intro = r.date; }
    else {
      m.plugDate = r.date; m.src.plug = r.date; m.plugSeen = true;
      const intro = pickOf(m.maleUid, m.maleTag, e), same = intro && sameMale(intro, p);
      m.plugMaleUid = same ? "" : p.uid; m.plugMaleTag = same ? "" : p.tag;
    }
    touch(); rerender();
  }
  /* the one-line status under a date: ✓ in sync · ⚠ not in the cage yet [Add to cage] · ⚠ other male in the cage [Update cage] · "choose the male" · the cage's own record [use cage data] */
  function matingLine(e, s) {
    const dam = e.info && e.info.dam; if (!dam || !dam.uid || e.gone || !s) return null;
    const plan = T.matingPlan(s, dam), what = s.date ? `${slotWord(s)} ${fmtMD(s.date)}` : slotWord(s);
    const who = r => ((r.partners || []).length ? " · " + r.partners.map(t => "#" + t).join(", ") : "");
    const use = r => h("button", { class: "mini", title: "Copy this record of the cage page into the card (the cage is not changed)", onclick: () => useCage(e, s, r) }, "use cage data");
    const add = label => h("button", { class: "mini add-cage", title: "Write this mating into the cage page's mating records (one undo step)", onclick: () => { if (!pushSlots(e, [s.id], {})) rerender(); } }, label);
    const line = h("div", { class: "mate-line" });
    switch (plan.state) {
      case "ok": line.append(h("span", { class: "ok" }, `✓ ${what} is in the cage's mating records`)); break;
      case "missing": line.classList.add("warn"); line.append(`⚠ ${what} is not in the cage's mating records yet.`, add("Add to cage")); if (plan.other) line.append(` The cage has ${fmtMD(plan.other.date)}${who(plan.other)}`, use(plan.other)); break;
      case "needmale": line.append(`Choose the male — then ${what} can be written to the cage's mating records.`); if (plan.other) line.append(` The cage has ${fmtMD(plan.other.date)}${who(plan.other)}`, use(plan.other)); break;
      case "partner": line.classList.add("warn"); line.append(`⚠ In the cage, ${what}${who(plan.rec) || " has no male"} — not the male chosen here.`, add("Update cage"), use(plan.rec)); break;
      default:   // no date on the card: show the cage's own record of the male put in, so an older one can be brought in
        if (plan.last && s.kind === "intro" && !e.rec.timed) { line.append(`In the cage: ${slotWord(s)} ${fmtMD(plan.last.date)}${who(plan.last)} `, use(plan.last)); break; }
        return null;
    }
    return line;
  }
  function timedMatingEl(e, mt, i) {
    const m = e.rec, box = h("div", { class: "mating" + (mt.confirmed ? " conf" : "") + (mt.collapsed ? " collapsed" : "") + (mt.notPreg ? " notpreg" : "") });
    const hd = h("div", { class: "mating-hd" },
      h("button", { class: "mat-collapse", title: mt.collapsed ? "Expand to edit" : "Collapse & lock (summary)", onclick: () => { mt.collapsed = !mt.collapsed; touch(); rerender(); } }, mt.collapsed ? "▸" : "▾"),
      h("span", { class: "mating-num" }, `Mating ${i + 1}`), h("span", { class: "spacer" }),
      h("button", { class: "mat-rm", title: "Remove this mating chance", onclick: () => { m.matings.splice(i, 1); touch(); rerender(); } }, "✕ remove"));
    box.append(hd);
    if (mt.collapsed) { box.append(h("div", { class: "mating-sum" }, matingSummary(mt))); return box; }
    const inId = `t${i}in`, plugId = `t${i}plug`;
    /* the male is picked from the colony (his ear tag and genotype come from the mouse); in / plug are written to the cage page's mating records once a male is chosen */
    const male = h("label", { class: "fld pkf" }, "male", maleWidget(e, pickOf(mt.maleUid, mt.male, e), v => {
      mt.maleUid = v ? v.uid : ""; mt.male = v ? v.tag : ""; const x = v && v.uid ? MH.pick.lookup(col(), v.uid) : null; mt.maleGeno = x ? x.genotype || "" : "";
      touch(); if (!pushSlots(e, [inId, plugId])) rerender();
    }).el);
    const out = h("label", { class: "fld" }, "out (M/D)", smartDate(mt.out, iso => { mt.out = iso; touch(); rerender(); }));
    box.append(h("div", { class: "row" }, male, h("label", { class: "fld" }, "in (M/D)", slotDate(e, inId)), out,
      h("label", { class: "fld" }, "plug E0.5 (M/D)", slotDate(e, plugId, iso => { if (iso) m.plugSeen = true; }))));   // a plug date → stage plug+
    [inId, plugId].forEach(id => { const ln = matingLine(e, slotOf(e, id)); if (ln) box.append(ln); });
    if (mt.plug) {
      const hr = h("tr"), dr = h("tr");
      B.ESTAGES.forEach(([lab, off, cls]) => {
        const d = addDays(mt.plug, off), isE125 = off === 12, faded = !mt.confirmed && !isE125;
        const th = h("td", { class: `est-h ${cls}${faded ? " tent" : ""}${isE125 ? " clk" : ""}`, title: isE125 ? "Click to confirm / unconfirm the pregnancy" : "" }, `${lab}${isE125 && mt.confirmed ? " ✓" : ""}`);
        if (isE125) th.onclick = () => { mt.confirmed = !mt.confirmed; if (mt.confirmed) mt.notPreg = false; touch(); rerender(); };
        hr.append(th); dr.append(h("td", { class: "est-d" + (faded ? " tent" : "") }, fmtWDMD(d)));
      });
      box.append(h("table", { class: "estage-tbl" }, hr, dr), h("div", { class: "hint" }, "Click the E12.5 cell to confirm — E14.5 / E16.5 / E19.5 stay faded until then."));
    } else box.append(h("div", { class: "hint" }, "enter plug date → E12.5 / E14.5 / E16.5 / E19.5 harvest dates."));
    box.append(h("div", { class: "mating-actions" }, h("button", { class: "mini np-btn" + (mt.notPreg ? " on" : ""), title: "Mark this mating as not pregnant — removes its E-stage dates from the calendar (still editable)",
      onclick: () => { mt.notPreg = !mt.notPreg; if (mt.notPreg) mt.confirmed = false; touch(); rerender(); } }, mt.notPreg ? "↩ was not preg — restore" : "✗ not pregnant")));
    const note = h("input", { placeholder: "plug note (E12.5 weight, preg check…)", style: "width:100%;margin-top:6px;font-size:12px" }); note.value = mt.note || ""; note.oninput = () => { mt.note = note.value; touch(); };
    box.append(note); return box;
  }
  function buildTimedBody(body, e) {
    const m = e.rec, setup = e.info ? e.info.dam.setup : "", sec = h("div", { class: "sec" }, h("h4", null, "Timed matings — male, in / out & plug (add multiple)"));
    if (setup) sec.append(h("div", { class: "hint" }, `Mating record in the cage: ${fmtMD(setup)} — default “male in” for a new mating.`));
    m.matings.forEach((mt, i) => sec.append(timedMatingEl(e, mt, i)));
    sec.append(h("button", { class: "mini", onclick: () => {
      const r0 = e.info && e.info.dam.matings && e.info.dam.matings[0], p = partnerOf(r0), x = p.uid ? MH.pick.lookup(col(), p.uid) : null;   // the first mating of the cage page: its date and male are the default
      m.matings.push({ male: p.tag, maleUid: p.uid, maleGeno: x ? x.genotype || "" : "", in: setup || "", out: "", plug: "", confirmed: false, note: "" }); touch(); rerender(); } }, "+ Add mating chance"));
    body.append(sec);
  }

  /* ---------- Update cage: send this record's pup DOB / number to the cage's litter ----------
     Normally the cage is the source and this record is only a copy; this is the one way back. It always asks first, goes through the same
     checked, undoable operations as the cage page (editLitter / deleteLitter → Ctrl+Z), and does nothing if the file is read-only. */
  function updateCage(e, up) {
    const O = MH.ops, w = up.was, wasTxt = w ? `DOB ${w.dob ? fmtMD(w.dob) : "—"}, ${w.count || "—"} pups` : "";
    const go = f => {   // f = the father picked for a NEW litter ({uid, tag} or nothing)
      try {
        if (up.add) O.addPups(col(), e.cageId, { dob: up.add.dob, count: up.add.count, allowNoCount: true, motherUid: up.mother.uid, fatherTag: f ? f.tag : "", fatherUid: f ? f.uid : "" });
        else if (up.remove) O.deleteLitter(col(), e.cageId, up.uid); else O.editLitter(col(), e.cageId, up.uid, up.edit);
      } catch (err) { alert(err.message); return; }
      if (up.add) e.rec.src.pups = up.add.dob;                       // the record and the cage agree: weaning this litter on the cage page clears the card later
      else if (up.edit && up.edit.dob) e.rec.src.pups = up.edit.dob;   // the record and the cage agree again; clearing the record later stays cleared
      A().after(up.add ? `Added the litter to cage ${e.short}` : up.remove ? `Deleted the litter from cage ${e.short}` : `Updated the litter in cage ${e.short}`, { keepSel: true });
    };
    if (up.add) {
      /* asks first, and lets you choose the father: pre-set to the first male of her latest mating record (the cage's own "New pups" does the same), with a ⚠ when that mating is more than 20 days from the DOB */
      const a = up.add, n = a.count !== "" ? `${a.count} pup${Number(a.count) === 1 ? "" : "s"}` : "number of pups not entered (the cage will show ×?; set it later with Edit litter)";
      const fp = MH.pick.fatherPick(col(), { dam: e.info && e.info.dam, strain: e.strain, cage: e.cageId, dob: a.dob });
      form("Add litter to cage", [{ key: "father", label: "Father", type: "custom", widget: fp,
        hint: fp.suggested.rec ? "Taken from her latest mating — change it if wrong. Leave empty if unknown." : "She has no mating record in the cage — pick the father, or leave empty if unknown." }],
      v => go(v.father[0] || null),
      { okLabel: "Add litter", intro: `Cage ${e.short} has no litter yet. Add one for ${up.mother.tag ? "#" + up.mother.tag : "this dam"}: DOB ${fmtMD(a.dob)}, ${n}. The pups then show on the cage page with their wean date. Ctrl+Z undoes it.` });
    } else if (up.remove) confirmBox("Remove litter from cage", `This record has no pup DOB. Delete the litter in cage ${e.short} (${wasTxt}) from the cage? The pups disappear from the cage page (to keep a record, use Sac on the cage page instead). Ctrl+Z undoes it.`, "Delete litter", go, true);
    else confirmBox("Update cage", `Change the litter in cage ${e.short} from ${wasTxt} to DOB ${fmtMD(up.edit.dob || w.dob)}, ${up.edit.count != null ? up.edit.count : (w.count || "—")} pups? This edits the cage itself. Ctrl+Z undoes it.`, "Update cage", go);
  }

  /* ---------- regular (non-timed) sections ---------- */
  function clearSection(m, k) { if (k === "male") { m.maleIntroDate = ""; m.maleRecorded = false; } else if (k === "plug") m.plugDate = ""; else if (k === "preg") m.pregStatus = ""; else if (k === "pups") { m.pupsDob = ""; m.pupsBorn = ""; m.pupsCurrent = ""; } }
  function sectionEl(e, def) {
    const m = e.rec, o = T.compute(m), sec = h("div", { class: "sec" }, h("h4", null, def.label)), row = h("div", { class: "row" }), lines = [];
    sec.append(h("button", { class: "rm", title: "Remove section", onclick: () => { clearSection(m, def.k); m.sections = m.sections.filter(k => k !== def.k); touch(); rerender(); } }, "✕ remove"));
    if (def.k === "male") {
      /* the male put in (picked from the colony) and the day; both go to the cage page's mating records as soon as they are there — see the line below */
      const introMale = pickOf(m.maleUid, m.maleTag, e);
      row.append(h("label", { class: "fld pkf" }, "male", maleWidget(e, introMale, v => {
        m.maleUid = v ? v.uid : ""; m.maleTag = v ? v.tag : "";
        if (v && sameMale(v, pickOf(m.plugMaleUid, m.plugMaleTag, e))) { m.plugMaleUid = ""; m.plugMaleTag = ""; }   // the plug's male is the same one again: it just follows this one
        touch(); if (!pushSlots(e, ["intro", "plug"])) rerender();
      }).el), h("label", { class: "fld" }, "set-up date (M/D)", slotDate(e, "intro")));
      const cb = h("input", { type: "checkbox" }); cb.checked = !!m.maleRecorded; cb.onchange = () => { m.maleRecorded = cb.checked; touch(); };
      row.append(h("label", { class: "kv", title: "Ticked by itself when the cage page has this mating" }, cb, " recorded"), h("div", { class: "hd-sum" }, "currently in cage: ", bold(T.cageMale(col(), e) ? "yes" : "no")));
      lines.push(matingLine(e, slotOf(e, "intro")));
    } else if (def.k === "plug") {
      const introMale = pickOf(m.maleUid, m.maleTag, e), own = pickOf(m.plugMaleUid, m.plugMaleTag, e);
      /* the plug's male is the one put in (passed over), unless you pick another one here */
      row.append(h("label", { class: "fld pkf", title: "Passed over from “Male introduced”; pick another male here if the plug came from someone else" }, own || !introMale ? "male" : "male (the one put in)",
        maleWidget(e, own || introMale, v => {
          const same = v && sameMale(v, introMale);
          m.plugMaleUid = v && !same ? v.uid : ""; m.plugMaleTag = v && !same ? v.tag : "";
          touch(); if (!pushSlots(e, ["plug"])) rerender();
        }).el), h("label", { class: "fld" }, "plug E0.5 (M/D)", slotDate(e, "plug", iso => { if (iso) m.plugSeen = true; })));   // a plug date means a plug was seen → stage plug+
      lines.push(matingLine(e, slotOf(e, "plug")));
      const cb = h("input", { type: "checkbox" }); cb.checked = !!m.plugUnsure; cb.onchange = () => { m.plugUnsure = cb.checked; touch(); rerender(); };
      row.append(h("label", { class: "kv" }, cb, " unsure (may not be earliest)"));
      if (o.plug) row.append(h("div", { class: "hd-sum" }, "→ E12.5 ", bold(fmtMD(o.e125)), " · target DOB ", bold(fmtMD(o.targetDob))));
      if (m.plugUnsure) { row.append(h("div", { class: "hint" }, "Unsure → add “Pregnancy status” below for a 2nd DOB estimate.")); if (o.est) row.append(h("div", { class: "hd-sum" }, "alt est DOB ", bold(`${fmtMD(o.est.from)}–${fmtMD(o.est.to)}`), " ", muted(`(${o.est.label})`))); }
    } else if (def.k === "preg") {
      [["none", "not preg"], ["wk1_2", "1.5–2 wk"], ["wk2_3", "2–3 wk"]].forEach(([k, lab]) => row.append(h("span", { class: "pill" + (m.pregStatus === k ? " on" : ""), onclick: () => { m.pregStatus = m.pregStatus === k ? "" : k; touch(); rerender(); } }, lab)));
      if (o.est) row.append(h("div", { class: "hd-sum" }, "est delivery ", bold(`${fmtMD(o.est.from)}–${fmtMD(o.est.to)}`)));
    } else if (def.k === "pups") {
      const num = (label, key) => { const i = h("input", { type: "number", min: "0", style: "width:54px" }); i.value = m[key] ?? ""; i.onchange = () => { m[key] = i.value; touch(); rerender(); }; return h("label", { class: "fld" }, label, i); };
      row.append(h("label", { class: "fld" }, "DOB (M/D)", smartDate(m.pupsDob, iso => { m.pupsDob = iso; touch(); rerender(); })), num("# born", "pupsBorn"), num("# now", "pupsCurrent"));
      if (o.wean) row.append(h("div", { class: "hd-sum" }, "→ wean P21 ", bold(fmtMD(o.wean))));
    }
    sec.append(row, ...lines.filter(Boolean)); return sec;
  }

  /* The cage and the card disagree about the pups.  Shown right under the card's header (so it is there when the card is folded and when the Pups section was removed),
     with one button for each way to settle it:  card ← cage ("use cage data" / "clear pups here")  and  card → cage ("Update cage" / "add litter to cage" / "remove litter from cage", which always ask first). */
  function syncWarn(e, mm) {
    const m = e.rec, up = T.pupsToCage(m, e.info);
    const warn = h("div", { class: "warn sync-warn" }, mm.noLitter ? ["⚠ The cage has no litter with this DOB — the pups on this card are not in the cage. "]
      : ["⚠ In the cage: DOB ", bold(mm.mDob ? fmtMD(mm.mDob) : "—"), ", ", bold(mm.mCount || "—"), " pups — differs from this card. "],
      h("button", { class: "mini", title: mm.noLitter ? "Remove these pups from this card, to match the cage (the cage is not changed)" : "Copy the cage's litter into this card (the cage is not changed)",
        onclick: () => { m.pupsDob = mm.mDob; m.pupsBorn = mm.mCount; m.pupsCurrent = mm.mCount; touch(); rerender(); } }, mm.noLitter ? "clear pups here" : "use cage data"));
    if (up) warn.append(h("button", { class: "mini upd-cage", title: up.add ? "Create this litter in the cage (asks first); the number of pups is optional" : up.remove ? "Delete the cage's litter, because this card has no pup DOB (asks first)" : "Change the cage's litter to match this card (asks first)", onclick: () => updateCage(e, up) },
      up.add ? "add litter to cage" : up.remove ? "remove litter from cage" : "Update cage"));
    return warn;
  }

  /* ---------- the dam card ---------- */
  function badge(label, on, onLabel, title, cls, onclick) {
    const b = h("span", { class: `badge ${cls}${on ? " on" : ""}`, title }, on ? onLabel : label); b.onclick = ev => { ev.stopPropagation(); onclick(b); }; return b;
  }
  function cardEl(e) {
    const m = e.rec, card = h("div", { class: "card" + (e.gone ? " gone" : "") + (m.hidden ? " hiddenrec" : "") + (m.folded ? " folded" : "") + (m.plugFollow ? " plug-follow" : "") });
    applyCardColor(card, m, e.gone);
    const hd = h("div", { class: "card-hd" }, h("span", { class: "caret" }, "▼"), h("div", { class: "cageno" }, e.short, h("small", null, e.cageId)));
    const mid = h("div", { class: "hd-mid" }, h("div", { class: "tag" }, `#${e.tag || "—"}`, e.dob ? h("small", null, `${D.ageMW(e.dob)} old`) : null));
    if (e.genotype) mid.append(h("div", { class: "geno" }, e.genotype));
    mid.append(h("div", { class: "hd-sum" }, summaryEl(e))); hd.append(mid);
    const right = h("div", { class: "hd-right" });
    const recolor = () => applyCardColor(card, m, e.gone);
    if (e.gone) right.append(h("span", { class: "badge gone" }, "🚫 gone"));
    else {
      const male = T.cageMale(col(), e);
      right.append(h("span", { class: "badge " + (male ? "male-in" : "male-out"), title: `Cage data: ${e.info && e.info.maleInCage ? "male present" : "no male"} — click to override`,
        onclick: ev => { ev.stopPropagation(); const cg = (br().cages[e.cageId] = br().cages[e.cageId] || { notes: "", maleOverride: null }); cg.maleOverride = !male; touch(); rerender(); } }, male ? "male in" : "no male"));
      if (m.timed) right.append(h("span", { class: "badge timed-badge" }, "⏱ timed"));
      /* corner = the two general follow-up buttons; the stage (plug+ / preg / kids+) lives in the selector above the weights */
      right.append(badge("☆ follow", m.follow, "★ follow", "Light up this cage for follow-up next time", "follow-badge", b => { m.follow = !m.follow; touch(); b.classList.toggle("on", m.follow); b.textContent = m.follow ? "★ follow" : "☆ follow"; recolor(); }),
        badge("⏳ plug f/u", m.plugFollow, "⏳ plug f/u", "Follow up the plug next time — blue+yellow look like timed, but keeps this a regular breeding cage", "plugfollow-badge", b => { m.plugFollow = !m.plugFollow; touch(); card.classList.toggle("plug-follow", m.plugFollow); b.classList.toggle("on", m.plugFollow); recolor(); }));
      if (e.info && e.info.dam.msjPreg) right.append(h("span", { class: "badge preg", title: "marked pregnant in the cage" }, "preg (cage)"));
      const mmb = T.pupsMismatch(m, e.info);
      if (mmb) {   // regular cards: the ⚠ strip under the header has the buttons; clicking the badge also opens the card and its Pups section (even after it was removed)
        const wb = h("span", { class: "badge warn-badge", title: m.timed ? "the cage's litter differs from your record" : mmb.noLitter ? "this card has pups the cage does not have — see the ⚠ line below (add litter to cage / clear pups here)" : "the cage's litter differs from this card — see the ⚠ line below (use cage data / Update cage)" }, "⚠ pups");
        if (!m.timed) wb.onclick = ev => { ev.stopPropagation(); if (!m.sections.includes("pups")) m.sections.push("pups"); m.folded = false; touch(); rerender(); };
        right.append(wb);
      }
    }
    if (m.hidden) right.append(h("button", { class: "mini", onclick: ev => { ev.stopPropagation(); m.hidden = false; touch(); rerender(); } }, "↩ show"));
    right.append(h("button", { class: "mini del", title: e.info && !e.manual ? "Hide from the Breeding tab (cage data is not changed)" : "Remove this record", onclick: ev => {
      ev.stopPropagation(); if (!confirm(e.info && !e.manual ? `Hide cage ${e.short} #${e.tag} from the Breeding tab? (The cage and mice are not changed; use “Show hidden” to bring it back.)` : `Remove the record for cage ${e.short} #${e.tag}?`)) return; T.removeEntry(col(), e); touch(); rerender(); } }, "✕"));
    hd.append(right); hd.onclick = () => { m.folded = !m.folded; card.classList.toggle("folded"); touch(); }; card.append(hd);
    const mmw = !e.gone && !m.timed ? T.pupsMismatch(m, e.info) : null;
    if (mmw) card.append(syncWarn(e, mmw));   // regular cards only (a timed record has no pups of its own)

    const body = h("div", { class: "card-body" });
    if (e.gone) body.append(h("div", { class: "gone-bar" }, h("span", null, "🚫 This dam is no longer in a breeding cage (sacrificed, deleted or moved). Confirm to close out — removes the record only."),
      h("button", { class: "mini", onclick: () => { T.removeEntry(col(), e); touch(); rerender(); } }, "✓ Confirm gone — remove"), h("button", { class: "mini", onclick: () => { m.manual = true; touch(); rerender(); } }, "↩ keep tracking")));
    if (m.timed) buildTimedBody(body, e);
    else {
      T.SECTIONS.forEach(def => { if (m.sections.includes(def.k)) body.append(sectionEl(e, def)); });
      const remaining = T.SECTIONS.filter(d => !m.sections.includes(d.k));
      if (remaining.length) { const sel = h("select", null, h("option", { value: "" }, "＋ Add tracking…"), remaining.map(d => h("option", { value: d.k }, d.label))); sel.onchange = () => { if (sel.value) { m.sections.push(sel.value); touch(); rerender(); } }; body.append(h("div", { class: "addrow" }, sel)); }
    }
    body.append(h("div", { class: "addrow" }, h("button", { class: "mini", onclick: () => {
      const nv = !m.timed; m.timed = nv;
      if (nv) T.ensureRec(m); else { const first = m.matings.find(x => x.plug); if (first && !m.plugDate) { m.plugDate = first.plug; if (!m.sections.includes("plug")) m.sections.push("plug"); } }
      touch(); rerender(); } }, m.timed ? "↩ Make regular breeding" : "⏱ Make timed-preg (embryonic)")));
    body.append(h("div", { class: "card-actions sec", style: "margin-top:6px" }, h("button", { class: "mini", onclick: () => exportICSForEntry(e) }, "📅 Generate ICS"),
      !e.gone && e.info ? h("button", { class: "mini", onclick: () => A().goToCage(e.cageId) }, "Open cage") : null));
    card.append(body);
    if (!e.gone) card.append(stageEl(m, recolor), weightLogEl(m, () => { touch(); rerender(); }, e));
    const notes = h("div", { class: "card-notes" }), ta = h("textarea", { placeholder: "Notes for this cage/mom…" }); ta.value = m.notes || ""; ta.oninput = () => { m.notes = ta.value; touch(); }; notes.append(ta); card.append(notes);
    return card;
  }

  /* ---------- strains + toolbar ---------- */
  function purposeLabel(p) { return p === "maintenance" ? "Strain maintenance" : p === "cross" ? "Cross for experiment" : ""; }
  function strainEl(name, entries) {
    const sm = br().strains[name] || {}, nm = entries.length, ng = entries.filter(e => e.gone).length, cages = new Set(entries.map(e => e.cageId)).size;
    const wrap = h("div", { class: "strain" + (sm.purpose === "maintenance" ? " p-maint" : sm.purpose === "cross" ? " p-cross" : "") + (sm.collapsed ? " collapsed" : "") + (ng > 0 && ng === nm ? " strain-gone" : "") });
    const hd = h("div", { class: "strain-hd bt" }, h("span", { class: "caret" }, "▼"), h("h2", null, name), h("span", { class: "count" }, `${cages} cage · ${nm} mom`));
    if (ng > 0) hd.append(h("button", { class: "mini gone-clear", title: "These dams are no longer in a breeding cage. Click to remove their records (other cages stay).", onclick: ev => { ev.stopPropagation();
      if (confirm(`Remove ${ng} record(s) in "${name}" whose dam is no longer in a breeding cage?`)) { entries.filter(e => e.gone).forEach(e => T.removeEntry(col(), e)); touch(); rerender(); } } }, `🚫 ${ng} gone${ng === nm ? " — whole strain" : ""} · clear`));
    hd.append(h("span", { class: "spacer" }));
    const sel = h("select", { class: "purpose-sel" }, h("option", { value: "" }, "— purpose —"), h("option", { value: "maintenance" }, "🧬 Maintenance"), h("option", { value: "cross" }, "🔬 Cross for exp."));
    sel.value = sm.purpose || ""; sel.onclick = ev => ev.stopPropagation(); sel.onchange = () => { smeta(name).purpose = sel.value; touch(); rerender(); };
    hd.append(sel, h("button", { class: "mini", title: "Export ICS for the whole strain", onclick: ev => { ev.stopPropagation(); exportICSForStrain(name, entries); } }, "📅"),
      h("button", { class: "mini", title: "Track a dam that is not in the cage data yet", onclick: ev => { ev.stopPropagation(); addManual(name); } }, "+ Cage"));
    hd.onclick = () => { smeta(name).collapsed = !sm.collapsed; touch(); rerender(); }; wrap.append(hd);
    const body = h("div", { class: "strain-body" }), ta = h("textarea", { placeholder: "Notes for whole strain…" }); ta.value = sm.notes || ""; ta.oninput = () => { smeta(name).notes = ta.value; touch(); };
    body.append(h("div", { class: "strain-notes" }, h("label", { class: "fld" }, "Strain notes", ta)));
    entries.slice().sort((a, b) => T.cmpET(a.tag, b.tag)).forEach(e => body.append(cardEl(e)));
    if (!entries.length) body.append(h("div", { class: "strain-empty" }, "No breeding cage — strain kept for notes. Use ＋ Cage to track a dam, or set up a B/E cage in the Cages tab."));
    wrap.append(body); return wrap;
  }
  function addManual(strain) {
    const short = prompt("Cage number (short, e.g. 994):"); if (!short) return; const tag = prompt("Mom ear tag (e.g. 730):") || ""; const geno = prompt("Genotype (optional):") || "";
    try { T.addManualDam(col(), strain, short.trim(), tag.trim(), geno.trim()); touch(); rerender(); } catch (err) { alert(err.message); }
  }
  /* the mouseline picked in the left column (shared with the Cages / Rack / Archive pages): only that mouseline's cards are shown, and the View buttons act on what is shown */
  function setAllFolded(entries, folded) {
    entries.forEach(e => { e.rec.folded = folded; });
    const only = S().strain, names = only ? [only] : [...new Set([...Object.keys(br().strains), ...T.strainNames(col(), entries)])];
    names.forEach(n => { smeta(n).collapsed = folded; }); touch(); rerender();
  }
  function showSummaries(entries) { entries.forEach(e => { e.rec.folded = true; }); T.strainNames(col(), entries).forEach(n => { smeta(n).collapsed = false; }); touch(); rerender(); }
  function showFollowUp(entries) {
    const n = entries.filter(e => e.rec.follow).length; if (!n) { alert("No cages are marked ★ follow yet. Click a cage's ☆ follow badge first."); return; }
    T.strainNames(col(), entries).forEach(name => { smeta(name).collapsed = !entries.some(e => e.strain === name && e.rec.follow); });
    entries.forEach(e => { e.rec.folded = !e.rec.follow; }); touch(); rerender(); A().setStatus(`Follow-up view: ${n} cage(s) marked ★.`);
  }
  function toolbar(entries, hiddenCount) {
    const wk = h("input", { type: "date", title: "Automatically the next Monday. Pick another date to print another week (until the program is closed); clear the box to go back." }); wk.value = A().weekOf();
    wk.onchange = () => { A().setWeekOf(wk.value); if (!wk.value) rerender(); };
    const sh = h("label", { class: "kv" }, (() => { const c = h("input", { type: "checkbox" }); c.checked = !!S().showHidden; c.onchange = () => { S().showHidden = c.checked; rerender(); }; return c; })(), ` show hidden (${hiddenCount})`);
    return h("div", { class: "bar top bt-bar" }, h("div", { class: "grp grp-view" }, h("span", { class: "grp-label" }, "View"),
      h("button", { class: "mini", onclick: () => setAllFolded(entries, true) }, "Collapse all"), h("button", { class: "mini", title: "Show all cages but fold the editing part", onclick: () => showSummaries(entries) }, "Summaries"),
      h("button", { class: "mini", title: "Show only cages marked ★ follow", onclick: () => showFollowUp(entries) }, "★ Follow-ups"), h("button", { class: "mini", onclick: () => setAllFolded(entries, false) }, "Expand all")),
      h("label", { class: "fld", style: "flex-direction:row;align-items:center;gap:4px" }, "Week of", wk), hiddenCount || S().showHidden ? sh : null,
      h("button", { class: "mini", onclick: printWorksheet }, "🖨 Print"));
  }
  const searchPass = () => { const q = (S().q || "").toLowerCase(); return e => !q || [e.strain, e.cageId, e.short, e.tag, e.genotype, e.rec.notes].join(" ").toLowerCase().includes(q); };
  /* the left column: every mouseline with the number of breeding moms it shows (counts follow the search box and "show hidden") */
  function lines() {
    const all = T.roster(col(), { showHidden: true }), pass = searchPass(), count = {};
    all.forEach(e => { if ((S().showHidden || !e.rec.hidden) && pass(e)) count[e.strain] = (count[e.strain] || 0) + 1; });
    const names = new Set([...T.strainNames(col(), all), ...col().strains.map(s => s.name)]);
    const rows = [...names].sort((a, b) => a.localeCompare(b)).map(name => ({ name, n: count[name] || 0 }));
    return { total: rows.reduce((a, r) => a + r.n, 0), rows, tip: n => (n ? `${n} breeding mom${n > 1 ? "s" : ""}` : "no breeding cage") };
  }
  function renderMain(main) {
    const only = S().strain, mine = e => !only || e.strain === only;
    const entries = T.roster(col(), { showHidden: S().showHidden }), all = T.roster(col(), { showHidden: true }), hiddenCount = all.filter(e => e.rec.hidden && mine(e)).length;
    main.append(toolbar(entries.filter(mine), hiddenCount));
    const q = (S().q || "").toLowerCase(), pass = searchPass();
    const names = only ? [only] : T.strainNames(col(), all).sort((a, b) => a.localeCompare(b)); let shown = 0;
    names.forEach(name => { const es = entries.filter(e => e.strain === name && pass(e)); if (q && !es.length) return; shown++; main.append(strainEl(name, es)); });
    if (!shown) main.append(h("div", { class: "empty" }, only || q ? `No breeding cages match ${[only ? `the mouseline “${only}”` : "", q ? `the search “${S().q}”` : ""].filter(Boolean).join(" and ")}.` : "No breeding cages yet. Cages with a B or E prefix appear here automatically."));
  }

  /* ---------- calendar (4 weeks, Mon–Sun) ---------- */
  function weekBars(ranges, wkStart, wkEnd) {
    const segs = [];
    ranges.forEach(r => { if (r.to < wkStart || r.from > wkEnd) return; const s = r.from < wkStart ? wkStart : r.from, e = r.to > wkEnd ? wkEnd : r.to;
      segs.push({ startCol: D.daysBetween(wkStart, s), endCol: D.daysBetween(wkStart, e), r, leftOpen: r.from < wkStart, rightOpen: r.to > wkEnd }); });
    segs.sort((a, b) => a.startCol - b.startCol || a.endCol - b.endCol);
    const lanes = []; segs.forEach(seg => { let lane = 0; while (lane < lanes.length && lanes[lane] >= seg.startCol) lane++; lanes[lane] = seg.endCol; seg.lane = lane; });
    return { segs, laneCount: Math.max(1, lanes.length) };
  }
  function toggleCalSel(id) { calSel.has(id) ? calSel.delete(id) : calSel.add(id); document.querySelectorAll(`[data-eid="${CSS.escape(id)}"]`).forEach(el => el.classList.toggle("sel", calSel.has(id))); updateCalTools(); }
  function updateCalTools() { const n = calSel.size, c = document.getElementById("calSelCount"), x = document.getElementById("btnExportSel"), cl = document.getElementById("btnClearSel");
    if (c) c.textContent = n ? `${n} event(s) selected` : "Click events to select"; if (x) x.disabled = !n; if (cl) cl.disabled = !n; }
  function drawCalendar(host, beyondEl, entries) {
    host.innerHTML = ""; calIndex = {};
    const start = D.mondayOfWeek(D.todayISO()), end = addDays(start, 27), pass = t => calFilter.size === 0 || calFilter.has(t);
    const byDay = {}, evs = T.collectEvents(entries).filter(e => pass(e.type)), ranges = pass("est") ? T.collectEstRanges(entries) : []; let beyond = 0;
    evs.forEach(e => { if (e.date >= start && e.date <= end) (byDay[e.date] = byDay[e.date] || []).push(e); else beyond++; });
    ranges.forEach(r => { if (r.to < start || r.from > end) beyond++; });
    host.append(h("div", { class: "cal-grid cal-hdr" }, ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => h("div", { class: "cal-h" }, d))));
    for (let w = 0; w < 4; w++) {
      const wkStart = addDays(start, w * 7), wkEnd = addDays(wkStart, 6), week = h("div", { class: "cal-week" }), { segs, laneCount } = weekBars(ranges, wkStart, wkEnd), reserve = segs.length ? laneCount * 17 + 4 : 0, grid = h("div", { class: "cal-grid" });
      for (let i = 0; i < 7; i++) {
        const iso = addDays(wkStart, i), cell = h("div", { class: "cal-cell" + (iso === D.todayISO() ? " cal-today" : "") + (i >= 5 ? " dim" : "") });
        if (reserve) cell.style.paddingBottom = reserve + "px";
        cell.append(h("div", { class: "cal-d" }, fmtMD(iso) + (iso === D.todayISO() ? " •" : "")));
        (byDay[iso] || []).sort((a, b) => a.type.localeCompare(b.type)).forEach(e => {
          const chip = h("div", { class: "cal-chip " + e.cls + (e.tent ? " tent" : ""), title: `${fmtMD(iso)} — ${e.text}`, "data-eid": e.id }, `${e.strain} `, bold(e.cageShort));
          if (calSel.has(e.id)) chip.classList.add("sel"); chip.onclick = () => toggleCalSel(e.id);
          calIndex[e.id] = { type: e.type, date: e.date, plug: e.plug, strain: e.strain, cageShort: e.cageShort, cageId: e.cageId, earTag: e.earTag }; cell.append(chip);
        });
        grid.append(cell);
      }
      week.append(grid);
      if (segs.length) {
        const bars = h("div", { class: "cal-bars", style: `grid-template-rows:repeat(${laneCount},14px)` });
        segs.forEach(seg => { const bar = h("div", { class: "cal-bar", title: `~DOB ${fmtMD(seg.r.from)}–${fmtMD(seg.r.to)} — ${seg.r.text}`, "data-eid": seg.r.id, style: `grid-column:${seg.startCol + 1} / ${seg.endCol + 2};grid-row:${seg.lane + 1}` }, `${seg.r.strain} `, bold(seg.r.cageShort));
          if (seg.leftOpen) bar.style.borderTopLeftRadius = bar.style.borderBottomLeftRadius = "0"; if (seg.rightOpen) bar.style.borderTopRightRadius = bar.style.borderBottomRightRadius = "0";
          if (calSel.has(seg.r.id)) bar.classList.add("sel"); bar.onclick = () => toggleCalSel(seg.r.id);
          calIndex[seg.r.id] = { type: "est", from: seg.r.from, to: seg.r.to, strain: seg.r.strain, cageShort: seg.r.cageShort, cageId: seg.r.cageId, earTag: seg.r.earTag }; bars.append(bar); });
        week.append(bars);
      }
      host.append(week);
    }
    beyondEl.textContent = beyond ? `+${beyond} event(s) beyond this 1-month window (see cards / ICS).` : "";
    [...calSel].forEach(id => { if (!calIndex[id]) calSel.delete(id); }); updateCalTools();
  }
  function renderRight(r) {
    const entries = T.roster(col()), host = h("div", { class: "cal" }), beyond = h("div", { class: "hint" });
    const flt = (cls, t, label, title) => { const sp = h("span", { class: cls + (calFilter.size && calFilter.has(t) ? " flt-on" : "") + (calFilter.size && !calFilter.has(t) ? " flt-off" : ""), "data-flt": t, title: title || "click to show only this on the calendar" }, label); sp.onclick = () => { calFilter.has(t) ? calFilter.delete(t) : calFilter.add(t); rerender(); }; return sp; };
    r.append(h("h2", { class: "sec" }, "1-Month Calendar"), host,
      h("div", { class: "legend" }, flt("c-e125", "e125", "E12.5 check"), flt("c-target", "target", "Target DOB"), flt("est-lite", "est", "Est. DOB range"), flt("c-wean", "wean", "Wean P21"),
        calFilter.size ? h("span", { class: "leg-reset", onclick: () => { calFilter.clear(); rerender(); } }, "✕ show all") : null),
      h("div", { class: "legend", style: "margin-top:-2px" }, h("span", { style: "padding:2px 0;color:var(--muted)" }, "⏱ timed:"), flt("c-es-a", "E12.5", "E12.5"), flt("c-es-b", "E14.5", "E14.5"), flt("c-es-c", "E16.5", "E16.5"), flt("c-es-d", "E19.5", "E19.5"), h("span", { class: "c-es-c tent", title: "hatched = target / unconfirmed" }, "▧ target")),
      beyond, h("div", { class: "cal-tools" }, h("span", { id: "calSelCount", class: "small muted" }, "Click events to select"),
        h("button", { id: "btnExportSel", class: "mini", disabled: true, onclick: exportSelected }, "Export selected .ics"), h("button", { id: "btnClearSel", class: "mini", disabled: true, onclick: () => { calSel.clear(); document.querySelectorAll(".cal-chip.sel,.cal-bar.sel").forEach(x => x.classList.remove("sel")); updateCalTools(); } }, "Clear")));
    drawCalendar(host, beyond, entries);
    const list = T.maleUsage(entries), box = h("div", { class: "male-usage" }, h("h2", null, "Timed studs — last use"));
    if (!list.length) box.append(h("div", { class: "hint" }, "No timed matings recorded yet."));
    else box.append(h("table", { class: "mu-tbl" }, h("tbody", null, list.map(g => h("tr", { title: "used in: " + [...g.users].join(", ") }, h("td", { class: "mu-male" }, `♂ ${g.tag}`, g.geno ? [" ", muted(`(${g.geno})`)] : null), h("td", { class: "mu-last" }, g.last ? fmtWDMD(g.last) : "—"), h("td", { class: "mu-cnt" }, `${g.count}×`))))));
    r.append(box);
  }

  /* ---------- .ics export dialogs ---------- */
  function chooseICS(label, types, filename, build) {
    if (!types.length) { alert("No dates to export yet (add a plug date, pups DOB, or preg status)."); return; }
    overlay("Export calendar (.ics)", (box, close) => {
      const boxes = []; box.append(h("p", { class: "small muted" }, label));
      types.forEach(t => { const cb = h("input", { type: "checkbox" }); cb.checked = true; box.append(h("label", { class: "rec-item" }, cb, h("span", null, T.TYPE_LABEL[t] || t))); boxes.push({ cb, t }); });
      box.append(h("div", { class: "form-btns" }, h("button", { onclick: close }, "Cancel"), h("button", { class: "primary", onclick: () => { const sel = new Set(boxes.filter(b => b.cb.checked).map(b => b.t)); close(); const evs = build(sel); if (!evs.length) { alert("Nothing selected."); return; } download(filename, I.wrap(evs), "text/calendar"); } }, "Export")));
    });
  }
  function exportICSForTimed(e) {
    const m = e.rec, plugged = m.matings.map((mt, i) => ({ mt, i })).filter(x => x.mt.plug && !x.mt.notPreg);
    if (!plugged.length) { alert("No pregnant plug dates yet — add a plug (and don't mark it not-pregnant)."); return; }
    overlay("Export timed stages (.ics)", (box, close) => {
      const boxes = []; box.append(h("p", { class: "small muted" }, `cage ${e.short} #${e.tag} — choose which mating(s) and stage(s):`));
      plugged.forEach(({ mt, i }) => { box.append(h("h4", { class: "sec" }, `Mating ${i + 1} — ♂${mt.male || "?"}${mt.maleGeno ? ` (${mt.maleGeno})` : ""}, plug ${fmtMD(mt.plug)}${mt.confirmed ? " ✓" : " (unconfirmed)"}`));
        B.ESTAGES.forEach(([lab, off]) => { const d = addDays(mt.plug, off), cb = h("input", { type: "checkbox" }); cb.checked = true; box.append(h("label", { class: "rec-item" }, cb, h("span", null, `${lab} — ${fmtWDMD(d)}`))); boxes.push({ cb, mt, lab, date: d }); }); });
      box.append(h("div", { class: "form-btns" }, h("button", { onclick: () => boxes.forEach(b => { b.cb.checked = true; }) }, "All"), h("button", { onclick: () => boxes.forEach(b => { b.cb.checked = false; }) }, "None"), h("span", { class: "spacer" }), h("button", { onclick: close }, "Cancel"),
        h("button", { class: "primary", onclick: () => { const sel = boxes.filter(b => b.cb.checked); close(); if (!sel.length) { alert("Nothing selected."); return; } download(`${e.strain}_c${e.short}_${e.tag}_timed.ics`, I.wrap(I.timedPickEvents(e, sel)), "text/calendar"); } }, "Export")));
    });
  }
  function exportICSForEntry(e) { if (e.rec.timed) exportICSForTimed(e); else chooseICS(`cage ${e.short} #${e.tag} — choose dates:`, I.momTypes(e), `${e.strain}_c${e.short}_${e.tag}.ics`, sel => I.eventsForEntry(e, sel)); }
  function exportICSForStrain(name, entries) {
    const live = entries.filter(e => !e.gone), set = new Set(); live.forEach(e => I.momTypes(e).forEach(t => set.add(t)));
    const order = ["e125", "target", "est", "wean", "E12.5", "E14.5", "E16.5", "E19.5"].filter(t => set.has(t));
    chooseICS(`${name} — choose dates for all cages:`, order, `${name}_breeding.ics`, sel => live.flatMap(e => I.eventsForEntry(e, sel)));
  }
  function exportSelected() {
    const items = [...calSel].map(id => calIndex[id]).filter(Boolean); if (!items.length) { alert("No events selected. Click events on the calendar first."); return; }
    download("breeding_selected.ics", I.wrap(items.map(I.itemEvent)), "text/calendar");
  }

  /* ---------- print worksheet ---------- */
  function printWorksheet() {
    const p = document.getElementById("print"); p.innerHTML = ""; const entries = T.roster(col()), wk = A().weekOf();
    p.append(h("h1", null, `Breeding Worksheet — Week of ${D.fmtMDY(wk)}`));
    T.strainNames(col(), entries).sort((a, b) => a.localeCompare(b)).forEach(name => {
      const es = entries.filter(e => e.strain === name), sm = br().strains[name] || {};
      if (!es.length && !(sm.notes && sm.notes.trim())) return;
      p.append(h("h2", null, name + (sm.purpose ? ` — ${purposeLabel(sm.purpose)}` : "")));
      if (sm.notes && sm.notes.trim()) { const box = h("div", { class: "snote-box" }); sm.notes.split(/\r?\n/).forEach(l => { const t = l.replace(/\s+$/, ""); if (t.trim()) box.append(h("div", { class: "snote" }, "- " + t.replace(/^[-•]\s*/, ""))); }); p.append(box); }
      es.slice().sort((a, b) => T.cmpET(a.tag, b.tag)).forEach(e => {
        const m = e.rec, st = T.plainStatus(m), male = e.gone ? "" : ` — ♂ ${T.cageMale(col(), e) ? "in" : "out"}`;
        p.append(h("div", { class: "wline" + (e.gone ? " gone" : "") }, bold(`cage ${e.short}`), ` #${e.tag || "—"}`, e.genotype ? [" ", h("i", null, e.genotype)] : null, e.dob ? ` — ${D.ageMW(e.dob)}` : "", male, e.gone ? " — 🚫 GONE" : "", `: ${st || "—"}`));
        if (m.notes && m.notes.trim()) m.notes.replace(/\s+$/, "").split(/\r?\n/).forEach(line => p.append(h("div", { class: "wnote" }, line)));
      });
    });
    window.print();
  }

  MH.breedingUI = { renderMain, renderRight, lines, purposeLabel };
})(window.MH = window.MH || {});
