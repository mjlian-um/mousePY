"use strict";
/* Mouse info panel — MouseJ's "mouse info" (ID, gender, mouseline, DOB, genotype, fur, cage, MOTHER and FATHER as links, notes) for the Archive tab.
   It shows a sacrificed mouse or a living one, so you can walk up the family tree: click the mother -> her card -> her own mother …, and see the offspring.
   profile() is plain data (tests.html runs it); render() draws it. */
(function (MH) {
  const { h } = MH.dom, D = MH.dates, O = MH.ops;
  const sexSym = s => (s === "F" ? "♀" : s === "M" ? "♂" : "?");
  const st = { uid: "", back: [], onChange: null };

  /* a mouse by uid, living (in a cage) or sacrificed -> {kind, m, cage} */
  function find(col, uid) {
    if (!uid) return null;
    const l = O.locate(col, uid); if (l) return { kind: "alive", m: l.mouse, cage: l.cage };
    const e = (col.archive || []).find(x => x.uid === uid); if (e) return { kind: "sacrificed", m: e, cage: O.cageById(col, e.cage) || null };
    return null;
  }
  /* the mother / father of `child`: by the family-tree uid; if that is missing, by ear tag — only when it is unambiguous (same sex, and one mouse, or one in the same mouseline) */
  function parent(col, child, which) {
    const hit = find(col, child[which + "Uid"]); if (hit) return { ...hit, via: "uid" };
    const tag = child[which + "Tag"], sex = which === "mother" ? "F" : "M"; if (!tag) return null;
    const all = [];
    col.cages.forEach(c => c.mice.forEach(m => all.push({ kind: "alive", m, cage: c })));
    (col.archive || []).forEach(e => all.push({ kind: "sacrificed", m: e, cage: O.cageById(col, e.cage) || null }));
    const hits = all.filter(x => x.m.uid !== child.uid && x.m.tag === tag && x.m.sex === sex), same = hits.filter(x => (x.m.strain || "") === (child.strain || ""));
    const one = hits.length === 1 ? hits[0] : same.length === 1 ? same[0] : null;
    return one ? { ...one, via: "tag" } : null;
  }
  /* children (living + sacrificed, by family-tree uid) and the litters not weaned yet */
  function offspring(col, uid) {
    const kids = [], litters = [];
    for (const c of col.cages) {
      for (const m of c.mice) if (m.motherUid === uid || m.fatherUid === uid) kids.push({ kind: "alive", m, cage: c });
      for (const l of c.litters) if (l.motherUid === uid || l.fatherUid === uid) litters.push({ l, cage: c });
    }
    for (const e of col.archive || []) if (e.uid !== uid && (e.motherUid === uid || e.fatherUid === uid)) kids.push({ kind: "sacrificed", m: e, cage: O.cageById(col, e.cage) || null });
    kids.sort((a, b) => (a.m.dob || "").localeCompare(b.m.dob || "") || (a.m.tag || "").localeCompare(b.m.tag || "", undefined, { numeric: true }));
    return { kids, litters };
  }
  function profile(col, uid) {
    const rec = find(col, uid); if (!rec) return null;
    const mother = parent(col, rec.m, "mother"), father = parent(col, rec.m, "father");
    return { rec, mother, father, motherTag: rec.m.motherTag || "", fatherTag: rec.m.fatherTag || "", ...offspring(col, uid) };
  }

  /* ---------- state ---------- */
  /* `st` is the Archive page's card; a window (the parent link in a cage) makes its own state with newState(), so the two never disturb each other */
  const newState = onChange => ({ uid: "", back: [], onChange: onChange || null });
  const current = () => st.uid;
  function show(uid, keepBack, S0 = st) {
    if (keepBack && S0.uid && S0.uid !== uid) S0.back.push(S0.uid); else if (!keepBack) S0.back = [];
    S0.uid = uid || ""; if (S0.onChange) S0.onChange();
  }
  function back(S0 = st) { const u = S0.back.pop(); if (u) { S0.uid = u; if (S0.onChange) S0.onChange(); } }
  function reset(S0 = st) { S0.uid = ""; S0.back = []; }

  /* ---------- drawing ---------- */
  const status = r => (r.kind === "sacrificed" ? `sacrificed ${r.m.sacDate || "?"}${r.m.cage ? ` (cage ${r.m.cage})` : ""}` : `alive in cage ${r.cage ? r.cage.id : "?"}`);
  const ageOf = r => { const a = r.kind === "sacrificed" ? D.ageMW(r.m.dob, r.m.sacDate) : D.ageMW(r.m.dob); return a ? (r.kind === "sacrificed" ? `${a} at sac` : a) : ""; };
  const link = (text, fn, title) => h("button", { class: "lnk", title, onclick: ev => { ev.stopPropagation(); fn(); } }, text);

  /* one parent line: the tag is a link to that parent's own card */
  function parentEl(label, p, tag, go) {
    const row = h("div", { class: "mi-par" }, h("span", { class: "mi-lbl" }, label));
    if (p) {
      row.append(link(`#${p.m.tag || "—"} ${sexSym(p.m.sex)}`, () => go(p.m.uid), "show this mouse's card"),
        h("span", { class: "mi-sub" }, [p.m.genotype, ageOf(p), status(p)].filter(Boolean).join(" · ") + (p.via === "tag" ? " · matched by ear tag" : "")));
    } else if (tag) row.append(h("span", null, `#${tag}`), h("span", { class: "mi-sub" }, "not in the data (deleted, or never entered)"));
    else row.append(h("span", { class: "muted" }, "—"));
    return row;
  }
  function recordsEl(title, list, fmt) {
    if (!list || !list.length) return null;
    const shown = list.slice(-8), more = list.length - shown.length;
    return h("div", { class: "mi-sec" }, h("h4", null, `${title} (${list.length})`), h("div", { class: "mi-recs" }, more > 0 ? h("div", { class: "muted small" }, `… ${more} earlier`) : null, shown.map(r => h("div", null, fmt(r)))));
  }

  /* the panel for the Archive tab (into `r`, the right-hand column). acts = {restore(uid), edit(uid), openCage(id)} */
  function render(r, col, acts, S0 = st) {
    const go = uid => show(uid, true, S0), p = S0.uid ? profile(col, S0.uid) : null;
    if (!p) { if (S0.uid) S0.uid = ""; r.append(h("h2", { class: "sec" }, "Mouse info"), h("div", { class: "muted small" }, "Click a row in the list to see more about that mouse — mother, father, offspring and records. Click a parent to follow the family tree.")); return; }
    const { rec } = p, m = rec.m, dead = rec.kind === "sacrificed";
    const box = h("div", { class: "minfo" }, h("h2", { class: "sec" }, "Mouse info"));
    if (S0.back.length) { const prev = find(col, S0.back[S0.back.length - 1]); box.append(h("button", { class: "mini", onclick: () => back(S0) }, `← back${prev ? " to #" + (prev.m.tag || "—") : ""}`)); }
    box.append(h("div", { class: "mi-head" }, h("span", { class: "mi-tag" }, `#${m.tag || "—"}`), h("span", { class: "mi-sex" }, sexSym(m.sex)), h("span", { class: "mi-st " + (dead ? "sac" : "alive") }, dead ? `Sacrificed ${m.sacDate || "?"}` : "Alive")));
    const kv = (k, v) => (v ? [h("dt", null, k), h("dd", null, v)] : []);
    box.append(h("dl", { class: "mi-kv" }, kv("Mouseline", m.strain), kv("Genotype", m.genotype), kv("Fur", m.fur), kv("DOB", m.dob ? `${m.dob}${ageOf(rec) ? "  ·  " + ageOf(rec) : ""}` : ""),
      kv(dead ? "Cage when sacrificed" : "Cage", dead ? (m.cage || "") : (rec.cage ? rec.cage.id : "")), kv("Reason for sac", dead ? m.reason : ""), m.isPregnant ? kv("Pregnant", "yes (when recorded)") : []));
    if (m.notes) box.append(h("div", { class: "note" }, m.notes));
    box.append(h("div", { class: "mi-sec" }, h("h4", null, "Parents"), parentEl("Mother", p.mother, p.motherTag, go), parentEl("Father", p.father, p.fatherTag, go)));
    if (p.kids.length || p.litters.length) {
      box.append(h("div", { class: "mi-sec" }, h("h4", null, `Offspring (${p.kids.length}${p.litters.length ? ` + ${p.litters.reduce((a, x) => a + (x.l.count || 0), 0)} pups not weaned` : ""})`),
        p.kids.slice(0, 30).map(k => h("div", { class: "mi-par" }, link(`#${k.m.tag || "—"} ${sexSym(k.m.sex)}`, () => go(k.m.uid), "show this mouse's card"), h("span", { class: "mi-sub" }, [k.m.dob, status(k)].filter(Boolean).join(" · ")))),
        p.kids.length > 30 ? h("div", { class: "muted small" }, `… and ${p.kids.length - 30} more`) : null));
    }
    box.append(...[recordsEl("Matings", m.matings, x => `${x.date}  ·  with ${(x.partners || []).map(t => "#" + t).join(", ") || "—"}${x.hasPlug ? "  ·  plug" : ""}`),
      recordsEl("Weights", m.weightRecords, x => `${x.date}${x.time ? " " + x.time : ""}  ·  ${x.weight} g${x.source ? "  ·  " + x.source : ""}`),
      recordsEl("Injections", m.injectionRecords, x => `${x.date}  ·  ${x.name}`)].filter(Boolean));
    const bar = h("div", { class: "bar mi-acts" });
    if (dead) bar.append(h("button", { class: "mini primary", onclick: () => acts.restore(m.uid) }, "Restore"), h("button", { class: "mini", onclick: () => acts.edit(m.uid) }, "Edit"));
    else if (rec.cage) bar.append(h("button", { class: "mini primary", onclick: () => acts.openCage(rec.cage.id) }, "Open cage"));
    if (dead && rec.cage) bar.append(h("button", { class: "mini", title: "the cage this mouse was in still exists", onclick: () => acts.openCage(rec.cage.id) }, `Open cage ${rec.cage.short || rec.cage.id}`));
    box.append(bar); r.append(box);
  }

  MH.info = { find, parent, offspring, profile, show, back, reset, current, render, newState, state: st };
})(window.MH = window.MH || {});
