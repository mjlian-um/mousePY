"use strict";
/* Mouse picker: choose a mouse from the colony instead of typing an ID, in STEPS through a small drill-down panel (drill):
     step 1  the animals of the SAME mouseline as the cage / dam (the usual case), and "Other mouselines"
     step 2  the other mouselines (with how many there are in each)
     step 3  the animals of the mouseline you picked
   The same panel chooses a cage (cageDrill, for Move) and a mouse (widget: mating partners, fathers of litters, mother / father of a mouse, the male on a Breeding card).
   A pick is {uid, tag}: the uid is what lets the colony remember the family tree (it survives re-tagging, moving and sacrifice);
   a mouse that is not in the colony at all (bought in, never entered) can still be typed — it is stored with its tag only. */
(function (MH) {
  const D = MH.dates, { h } = MH.dom;
  const byCage = (a, b) => a.cageShort.localeCompare(b.cageShort, undefined, { numeric: true }) || String(a.tag).localeCompare(String(b.tag), undefined, { numeric: true });

  /* everything that can be picked: living mice in cages + (optionally) sacrificed ones; sex "M" / "F" restricts, "" = any */
  function candidates(col, o = {}) {
    const out = [];
    for (const c of col.cages) for (const m of c.mice) out.push({ uid: m.uid, tag: m.tag || "", sex: m.sex, dob: m.dob, genotype: m.genotype || "", strain: c.strain, cage: c.id, cageShort: c.short || c.id, archived: false });
    if (o.archived) for (const e of col.archive || []) out.push({ uid: e.uid, tag: e.tag || "", sex: e.sex, dob: e.dob, genotype: e.genotype || "", strain: e.strain || "", cage: e.cage || "", cageShort: e.cage || "", archived: true, sacDate: e.sacDate });
    return out.filter(x => (!o.sex || x.sex === o.sex) && (!o.strain || x.strain === o.strain) && x.uid !== o.excludeUid);
  }
  /* find one mouse by uid (living first, then sacrificed) */
  function lookup(col, uid) {   // scans the cages, then the sacrificed list, without building the whole candidate list (the Breeding page asks this for every card)
    if (!uid) return null;
    for (const c of col.cages) for (const m of c.mice) if (m.uid === uid) return { uid: m.uid, tag: m.tag || "", sex: m.sex, dob: m.dob, genotype: m.genotype || "", strain: c.strain, cage: c.id, cageShort: c.short || c.id, archived: false };
    for (const e of col.archive || []) if (e.uid === uid) return { uid: e.uid, tag: e.tag || "", sex: e.sex, dob: e.dob, genotype: e.genotype || "", strain: e.strain || "", cage: e.cage || "", cageShort: e.cage || "", archived: true, sacDate: e.sacDate };
    return null;
  }
  /* turn a stored (tag, uid) into a pick: the uid wins (so a re-tagged parent shows its current tag); a lone tag is linked only if exactly one mouse has it */
  function resolve(col, tag, uid, o = {}) {
    const hit = lookup(col, uid);
    if (hit) return { uid: hit.uid, tag: hit.tag || tag || "" };
    if (!tag) return null;
    const same = candidates(col, { archived: true, sex: o.sex }).filter(x => x.tag === tag);
    const pref = same.filter(x => !o.strain || x.strain === o.strain), one = pref.length ? pref : same;
    return one.length === 1 ? { uid: one[0].uid, tag } : { uid: "", tag };
  }
  const label = x => `${x.archived ? "† " : ""}${x.tag || "(no ID)"} — cage ${x.cageShort}${x.archived ? " (sacrificed" + (x.sacDate ? " " + x.sacDate : "") + ")" : ""} · ${(x.dob && D.ageMW(x.dob, x.archived ? x.sacDate : undefined)) || "?"}${x.genotype ? " · " + x.genotype : ""}`;

  /* ---------- the step-wise chooser ----------
     o: { home (the mouseline shown first; "" = start with the list of mouselines), groups() → [{name, n}], items(name) → [{value, label, section?}], value,
          text(value) → what the button shows, placeholder, none ("— none —": an entry that clears), empty(name) → message, extra: [{label, onclick}], onpick(value, item) }
     → { el, get(), set(value), close() }.  The panel opens under the button and stays open while you step through the layers, so there is no flat list of everything. */
  function drill(o) {
    let value = o.value || "", layer = o.home ? 1 : 2, grp = "", isOpen = false;
    const el = h("div", { class: "dr" }), btn = h("button", { type: "button", class: "dr-btn" }), panel = h("div", { class: "dr-panel" }), crumb = h("div", { class: "dr-crumb" }), list = h("div", { class: "dr-list" });
    panel.hidden = true; panel.append(crumb, list); el.append(btn, panel);
    const item = (text, cls, onclick, sub) => h("button", { type: "button", class: "dr-item " + (cls || ""), onclick: ev => { ev.preventDefault(); ev.stopPropagation(); onclick(); } }, h("span", null, text), sub != null && sub !== "" ? h("span", { class: "dr-sub" }, sub) : null);
    const drawBtn = () => { const t = value ? o.text(value) : ""; btn.textContent = ""; btn.append(h("span", { class: "dr-txt" + (t ? "" : " muted") }, t || o.placeholder || "— choose —"), h("span", { class: "dr-car" }, "▾")); };
    const pick = (v, it) => { value = v; close(); drawBtn(); if (o.onpick) o.onpick(v, it); };
    function drawItems(name) {
      const its = o.items(name); let sec = null;
      for (const it of its) {
        if (it.section && it.section !== sec) { list.append(h("div", { class: "dr-sec" }, it.section)); sec = it.section; }
        list.append(item(it.label, it.value === value ? "on" : "", () => pick(it.value, it)));
      }
      if (!its.length) list.append(h("div", { class: "dr-empty" }, o.empty ? o.empty(name) : "(nothing here)"));
    }
    function draw() {
      list.innerHTML = ""; crumb.innerHTML = "";
      const others = o.groups().filter(g => g.name !== o.home);
      if (layer === 1) {
        crumb.append(h("span", { class: "dr-step" }, "1"), h("b", null, o.home), " · same mouseline");
        if (o.none) list.append(item(o.none, "none", () => pick("")));
        drawItems(o.home);
        if (others.length) list.append(item("Other mouselines ▸", "next", () => { layer = 2; draw(); }, others.length));
        (o.extra || []).forEach(x => list.append(item(x.label, "extra", () => { close(); x.onclick(); })));
      } else if (layer === 2) {
        crumb.append(h("span", { class: "dr-step" }, "2"), "Other mouselines — choose one");
        if (o.home) list.append(item("◂ " + o.home, "back", () => { layer = 1; draw(); }));
        others.forEach(g => list.append(item(g.name, g.n ? "" : "zero", () => { grp = g.name; layer = 3; draw(); }, g.n)));
        if (!others.length) list.append(h("div", { class: "dr-empty" }, "(no other mouseline)"));
      } else {
        crumb.append(h("span", { class: "dr-step" }, "3"), h("b", null, grp));
        list.append(item("◂ Other mouselines", "back", () => { layer = 2; draw(); }));
        drawItems(grp);
      }
    }
    const off = () => { document.removeEventListener("mousedown", onDoc, true); window.removeEventListener("keydown", onKey, true); };
    const onDoc = ev => { if (!el.isConnected) { off(); return; } if (!el.contains(ev.target)) close(); };
    const onKey = ev => { if (ev.key === "Escape" && isOpen) { ev.stopPropagation(); ev.preventDefault(); close(); } };
    function open() { if (isOpen) return; isOpen = true; layer = o.home ? 1 : 2; draw(); panel.hidden = false; btn.classList.add("open"); document.addEventListener("mousedown", onDoc, true); window.addEventListener("keydown", onKey, true); }
    function close() { isOpen = false; panel.hidden = true; btn.classList.remove("open"); off(); }
    btn.onclick = ev => { ev.preventDefault(); if (isOpen) close(); else open(); };
    drawBtn();
    return { el, get: () => value, set: v => { value = v || ""; drawBtn(); }, close, open };
  }

  /* ---------- a cage, chosen the same way (Move): same mouseline first, then the other mouselines, then their cages ---------- */
  function cageDrill(col, o = {}) {
    const skip = new Set(o.exclude || []), strains = col.strains.map(s => s.name).sort((a, b) => a.localeCompare(b));
    const cagesOf = name => col.cages.filter(c => c.strain === name && !skip.has(c.id)).sort((a, b) => String(a.short).localeCompare(String(b.short), undefined, { numeric: true }));
    const what = c => `${c.id} — ${c.mice.length} ${c.mice.length === 1 ? "mouse" : "mice"}${c.litters.length ? " + litter" : ""}`;
    let chosen = o.value || "", dirty = false;
    const dr = drill({ home: strains.includes(o.strain) ? o.strain : "", value: chosen, placeholder: "— choose a cage —", none: "— none —",
      groups: () => strains.map(name => ({ name, n: cagesOf(name).length })),
      items: name => cagesOf(name).map(c => ({ value: c.id, label: what(c) })),
      empty: name => `(no other cage in ${name})`,
      text: id => { const c = col.cages.find(x => x.id === id); return c ? what(c) + (o.strain && c.strain !== o.strain ? `  [${c.strain}]` : "") : id; },
      onpick: v => { chosen = v; dirty = true; if (o.onchange) o.onchange(v); } });
    return { el: dr.el, get: () => (chosen ? [chosen] : []), dirty: () => dirty, close: dr.close };
  }

  /* The widget. o: {sex:"M"|"F"|"", strain (the mouseline shown first), cage (a cage id: its own animals come first), multiple, value:[{uid,tag}], excludeUid, onchange(list), placeholder}  →  {el, get(), dirty()} */
  function widget(col, o = {}) {
    let chosen = (o.value || []).map(x => ({ uid: x.uid || "", tag: x.tag || "" })).filter(x => x.uid || x.tag), dirty = false, typing = false;
    const first = chosen[0] && lookup(col, chosen[0].uid), home = o.strain || (first && first.strain) || "";
    let archived = !!(first && first.archived);
    const strains = col.strains.map(s => s.name).sort((a, b) => a.localeCompare(b));
    const arch = h("input", { type: "checkbox" }), other = h("input", { placeholder: "type the ear tag…", style: "width:150px" });
    const chips = h("div", { class: "pk-chips" }), el = h("div", { class: "pk" }), note = h("span", { class: "hint" });
    const get = () => chosen.map(x => ({ ...x }));
    const mice = name => candidates(col, { sex: o.sex, strain: name, archived, excludeUid: o.excludeUid }).sort(byCage);
    const word = o.sex === "M" ? "male" : o.sex === "F" ? "female" : "mouse";
    const cur = () => (!o.multiple && chosen[0]) || null;
    let dr = null;
    function drawChips() {
      chips.innerHTML = "";
      if (!o.multiple) return;
      chosen.forEach((x, i) => {
        const hit = lookup(col, x.uid);
        chips.append(h("span", { class: "pk-chip" + (x.uid ? "" : " unlinked"), title: x.uid ? `cage ${hit ? hit.cageShort : "?"}${hit && hit.archived ? " · sacrificed" : ""}` : "Not linked to a mouse in the colony (only the ear tag is stored)" },
          (o.sex === "F" ? "♀ " : o.sex === "M" ? "♂ " : "") + (x.tag || "(no ID)"), x.uid ? "" : " ⚠",
          h("button", { class: "x", title: "Remove", onclick: ev => { ev.preventDefault(); chosen.splice(i, 1); fire(); } }, "✕")));
      });
      if (!chosen.length) chips.append(h("span", { class: "muted small" }, "none chosen"));
    }
    function draw() {
      if (!o.multiple) dr.set(cur() ? (cur().uid || "__tag") : "");
      other.hidden = !(typing || (cur() && !cur().uid));
      if (cur() && !cur().uid && !typing) other.value = cur().tag;
      drawChips();
    }
    function fire() { dirty = true; draw(); if (o.onchange) o.onchange(get()); }
    dr = drill({ home, value: cur() ? (cur().uid || "__tag") : "", placeholder: o.placeholder || (o.multiple ? `+ add a ${word} …` : `— choose a ${word} —`), none: o.multiple ? "" : "— none —",
      groups: () => strains.map(name => ({ name, n: mice(name).length })),
      items: name => {
        const inCage = x => !!o.cage && name === home && x.cage === o.cage, list = mice(name).sort((a, b) => inCage(b) - inCage(a)), some = list.some(inCage);
        return list.map(x => ({ value: x.uid, label: label(x), section: some ? (inCage(x) ? "In this cage" : "Same mouseline, other cages") : "" }));
      },
      empty: name => `(no ${word} in ${name}${archived ? "" : " that is alive"})`,
      text: v => { if (v === "__tag") return `✎ ${cur() ? cur().tag : ""} — not in the colony`; const x = lookup(col, v); return x ? label(x) + (home && x.strain !== home ? `  [${x.strain}]` : "") : v; },
      extra: [{ label: "✎ Not in the colony — type the ear tag…", onclick: () => { typing = true; draw(); other.focus(); } }],
      onpick: v => {
        typing = false;
        if (!v) { if (!o.multiple) { chosen = []; fire(); } return; }
        const x = lookup(col, v); if (!x) return;
        const pick = { uid: x.uid, tag: x.tag };
        if (o.multiple) { if (!chosen.some(c => c.uid === pick.uid)) chosen.push(pick); dr.set(""); } else chosen = [pick];
        fire();
      } });
    arch.onchange = () => { archived = arch.checked; };   // the panel is drawn from the current setting each time it opens
    const commitOther = () => {
      const t = other.value.trim(); if (!t) return;
      const pick = resolve(col, t, "", { sex: o.sex, strain: home });   // typed a tag that IS in the colony? link it
      if (o.multiple) { if (!chosen.some(c => c.tag === pick.tag && c.uid === pick.uid)) chosen.push(pick); other.value = ""; typing = false; } else { chosen = [pick]; typing = false; }
      fire();
    };
    other.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); commitOther(); } });
    other.addEventListener("change", commitOther);
    arch.checked = archived;
    el.append(h("div", { class: "pk-row" }, dr.el, other, h("label", { class: "pk-arch", title: "Also list mice that were sacrificed (for parents that are no longer alive)" }, arch, " incl. sacrificed")), chips, note);
    draw();
    return { el, get, dirty: () => dirty, setNote: t => { note.textContent = t || ""; }, set(list) { chosen = (list || []).map(x => ({ uid: x.uid || "", tag: x.tag || "" })).filter(x => x.uid || x.tag); typing = false; draw(); } };
  }

  /* ---------- the father of a new litter ----------
     The father to suggest is the first male of the dam's latest mating record — one rule for the cage page's "New pups" and for the Breeding card's "add litter to cage".
     When that record lies more than FATHER_WARN_DAYS from the pups' DOB (either side), a ⚠ says so (it may not be the mating that made these pups); the tick box
     "father is correct" turns that warning off. Picking another male (or none) also ends it: the choice is then yours. */
  const FATHER_WARN_DAYS = 20;
  function sireOf(col, dam, strain) {   // dam: the female's mouse object (or the cage's dam entry); → { rec: her latest mating record | null, male: {uid, tag} | null }
    const ms = (dam && dam.matings) || [], rec = ms[ms.length - 1] || null;
    return { rec, male: rec ? resolve(col, (rec.partners || [])[0] || "", (rec.partnerUids || [])[0] || "", { sex: "M", strain }) : null };
  }
  const isoShape = s => /^\d{4}-\d{2}-\d{2}$/.test(s || "");
  function sireWarning(rec, dob) {   // "" = nothing to warn about
    if (!rec || !isoShape(rec.date) || !isoShape(dob)) return "";
    const n = D.daysBetween(rec.date, dob);
    return Math.abs(n) > FATHER_WARN_DAYS ? `Her latest mating record is ${D.fmtMD(rec.date)}, ${Math.abs(n)} days ${n > 0 ? "before" : "after"} the DOB — check that he is the father.` : "";
  }
  /* o: {dam, strain, cage, dob} → {el, get(), dirty(), setDob(iso), warning(), suggested} — a form's custom field; the father list is the normal step-wise male picker, pre-set to the suggestion */
  function fatherPick(col, o = {}) {
    const sire = sireOf(col, o.dam, o.strain);
    let dob = o.dob || "", ok = false;
    const w = widget(col, { sex: "M", strain: o.strain, cage: o.cage, value: sire.male ? [sire.male] : [], onchange: () => draw() });
    const txt = h("span", { class: "fw-txt" }), chk = h("input", { type: "checkbox" });
    const line = h("div", { class: "father-warn" }, txt, h("label", { class: "fw-ok" }, chk, " father is correct (turns this warning off)"));
    const same = () => { const g = w.get()[0], s = sire.male; return !!(s && g) && (s.uid ? g.uid === s.uid : !g.uid && g.tag === s.tag); };   // still the suggested male?
    const text = () => (same() ? sireWarning(sire.rec, dob) : "");
    function draw() { const t = text(); line.hidden = !t; line.classList.toggle("ok", ok); txt.textContent = ok ? "✓ Father confirmed." : "⚠ " + t; }
    chk.onchange = () => { ok = chk.checked; draw(); };
    draw();
    return { el: h("div", { class: "pk-father" }, w.el, line), get: w.get, dirty: w.dirty, setDob(iso) { dob = iso || ""; draw(); }, warning: () => (ok ? "" : text()), suggested: sire };
  }

  MH.pick = { candidates, lookup, resolve, label, widget, drill, cageDrill, sireOf, sireWarning, fatherPick, FATHER_WARN_DAYS };
})(window.MH = window.MH || {});
