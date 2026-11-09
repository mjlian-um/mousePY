"use strict";
/* Mouse picker: choose a mouse from the colony by  mouseline → ear tag  instead of typing an ID.
   Used for mating partners, fathers of litters and mother / father of a mouse.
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
  function lookup(col, uid) {
    if (!uid) return null;
    const all = candidates(col, { archived: true });
    return all.find(x => x.uid === uid && !x.archived) || all.find(x => x.uid === uid) || null;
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

  /* The widget. o: {sex:"M"|"F"|"", strain, multiple, value:[{uid,tag}], excludeUid, onchange(list)}  →  {el, get(), dirty()} */
  function widget(col, o = {}) {
    let chosen = (o.value || []).map(x => ({ uid: x.uid || "", tag: x.tag || "" })).filter(x => x.uid || x.tag), dirty = false, typing = false;
    const first = chosen[0] && lookup(col, chosen[0].uid);
    let strain = (first && first.strain) || o.strain || "", archived = !!(first && first.archived);
    const strains = col.strains.map(s => s.name).sort((a, b) => a.localeCompare(b));
    const sSel = h("select", { title: "Mouseline" }), mSel = h("select", { title: "Ear tag" });
    const arch = h("input", { type: "checkbox" }), other = h("input", { placeholder: "type the ear tag…", style: "width:150px" });
    const chips = h("div", { class: "pk-chips" }), el = h("div", { class: "pk" });
    const note = h("span", { class: "hint" });
    const fire = () => { dirty = true; draw(); if (o.onchange) o.onchange(get()); };
    const get = () => chosen.map(x => ({ ...x }));

    function drawStrains() {
      sSel.innerHTML = "";
      sSel.append(h("option", { value: "" }, "All mouselines"), ...strains.map(s => h("option", { value: s }, s)));
      sSel.value = strains.includes(strain) ? strain : "";
    }
    function drawMice() {
      const list = candidates(col, { sex: o.sex, strain, archived, excludeUid: o.excludeUid }).sort(byCage);
      mSel.innerHTML = "";
      mSel.append(h("option", { value: "" }, list.length ? (o.multiple ? "— add a mouse —" : "— choose a mouse —") : "(no matching mouse)"));
      const cur = !o.multiple && chosen[0];
      if (cur && cur.uid && !list.some(x => x.uid === cur.uid)) { const x = lookup(col, cur.uid); if (x) mSel.append(h("option", { value: cur.uid }, label(x) + (x.strain !== strain && strain ? ` [${x.strain}]` : ""))); }
      for (const x of list) mSel.append(h("option", { value: x.uid }, label(x) + (strain ? "" : `  [${x.strain}]`)));
      mSel.append(h("option", { value: "__other" }, "✎ Not in the colony — type the ear tag…"));
      mSel.value = typing ? "__other" : (!o.multiple && cur ? (cur.uid || "__other") : "");
      if (mSel.selectedIndex < 0) mSel.value = "";
      other.hidden = !(typing || (!o.multiple && cur && !cur.uid));
      if (!o.multiple && cur && !cur.uid && !typing) { mSel.value = "__other"; other.value = cur.tag; }
    }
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
    function draw() { drawStrains(); drawMice(); drawChips(); }

    sSel.onchange = () => { strain = sSel.value; draw(); };
    arch.onchange = () => { archived = arch.checked; draw(); };
    mSel.onchange = () => {
      const v = mSel.value;
      if (v === "__other") { typing = true; draw(); other.focus(); return; }
      typing = false;
      if (!v) { if (!o.multiple) { chosen = []; fire(); } else draw(); return; }
      const x = lookup(col, v); if (!x) return;
      const pick = { uid: x.uid, tag: x.tag };
      if (o.multiple) { if (!chosen.some(c => c.uid === pick.uid)) chosen.push(pick); } else chosen = [pick];
      fire();
    };
    const commitOther = () => {
      const t = other.value.trim(); if (!t) return;
      const pick = resolve(col, t, "", { sex: o.sex, strain });   // typed a tag that IS in the colony? link it
      if (o.multiple) { if (!chosen.some(c => c.tag === pick.tag && c.uid === pick.uid)) chosen.push(pick); other.value = ""; typing = false; } else { chosen = [pick]; typing = false; }
      fire();
    };
    other.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); commitOther(); } });
    other.addEventListener("change", commitOther);

    arch.checked = archived;
    el.append(h("div", { class: "pk-row" }, sSel, mSel, other, h("label", { class: "pk-arch", title: "Also list mice that were sacrificed (for parents that are no longer alive)" }, arch, " incl. sacrificed")), chips, note);
    draw();
    return { el, get, dirty: () => dirty, setNote: t => { note.textContent = t || ""; } };
  }

  MH.pick = { candidates, lookup, resolve, label, widget };
})(window.MH = window.MH || {});
