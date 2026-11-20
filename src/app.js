"use strict";
/* mousePY UI — cage-centric. One compact row per cage; expand a cage to see/act on its mice. Archive tab = sacrificed list. */
(function (MH) {
  const D = MH.dates, B = MH.breeding, O = MH.ops, F = MH.forms, { h, download, confirmBox, overlay } = MH.dom;
  const $ = s => document.querySelector(s);

  const TYPES = [
    { key: "breeding", code: "B", label: "Breeding" }, { key: "timed", code: "E", label: "Timed" },
    { key: "stud", code: "SM", label: "Stud male" }, { key: "female", code: "F", label: "Female" },
    { key: "male", code: "M", label: "Male" }, { key: "other", code: "?", label: "Other" },
  ];
  const TYPE_ORDER = Object.fromEntries(TYPES.map((t, i) => [t.key, i]));
  const S = { colony: null, fileName: "", path: null, readOnly: false, holder: null, lockLost: false, tab: "cages", q: "", types: new Set(), strain: null, open: new Set(), shut: new Set(), sel: new Set(), asel: new Set(), alimit: 200, dirty: false, upcoming: true, weekOf: null };
  /* the Cages page's "Next 21 days" panel can be switched off; remembered per computer (settings file in the desktop app, localStorage in a browser) */
  const UP_KEY = "mousepy.upcoming";
  try { if (localStorage.getItem(UP_KEY) === "0") S.upcoming = false; } catch (e) { /* storage may be unavailable */ }
  function setUpcoming(on, persist = true) {
    S.upcoming = !!on;
    try { localStorage.setItem(UP_KEY, S.upcoming ? "1" : "0"); } catch (e) { /* ignore */ }
    if (persist && MH.files && MH.files.setConfig) MH.files.setConfig({ show_upcoming: S.upcoming });
    renderAll();
  }
  const sexSym = s => (s === "F" ? "♀" : s === "M" ? "♂" : "?");
  /* "Week of" on the printed lists (Breeding worksheet, Notes page): automatically the NEXT Monday. Changing the date in the box overrides it until the program is closed
     (it is not saved in the data file); clearing the box goes back to the next Monday. */
  const weekOf = () => S.weekOf || D.nextMonday(D.todayISO());
  const setWeekOf = v => { S.weekOf = v || null; };

  /* ---------- after every change ---------- */
  function after(msg, o) {
    S.dirty = true; if (!(o && o.keepSel)) S.sel.clear();
    renderAll(); if (msg) setStatus(`${msg} · Ctrl+Z to undo`);
  }
  function setStatus(t) { $("#status").textContent = t; }
  const hasColony = () => !!S.colony;

  /* ---------- derived, per-cage display values ---------- */
  /* where a cage stands in the racks ("Rack 2, slot 4A"); the layout is computed once per drawing */
  let layCache = null;
  const rackLay = () => (layCache = layCache || O.rackLayout(S.colony));
  const locOf = c => (S.colony ? rackLay().locationOf(c) : null);
  const haystack = c => [c.id, c.short, c.strain, c.notes, (locOf(c) || {}).text, ...c.mice.flatMap(m => [m.tag, m.genotype, m.fur, m.notes])].join(" ").toLowerCase();
  function passes(c, ignoreStrain) {
    if (S.types.size && !S.types.has(c.type)) return false;
    if (!ignoreStrain && S.strain && c.strain !== S.strain) return false;
    if (S.q && !haystack(c).includes(S.q.toLowerCase())) return false;
    return true;
  }
  function compText(c) {
    const n = { F: 0, M: 0, U: 0 }; c.mice.forEach(m => n[m.sex]++);
    const pups = c.litters.reduce((a, l) => a + (l.count || 0), 0), p = [];
    if (n.F) p.push(`${n.F}♀`); if (n.M) p.push(`${n.M}♂`); if (n.U) p.push(`${n.U}?`); if (pups) p.push(`+${pups} pups`);
    return p.join(" ") || "empty";
  }
  function genoText(c) {
    const g = new Map(); c.mice.forEach(m => g.set(m.genotype || "—", (g.get(m.genotype || "—") || 0) + 1));
    const arr = [...g].sort((a, b) => b[1] - a[1]).map(([k, n]) => (n > 1 ? `${k} ×${n}` : k));
    return arr.length > 2 ? arr.slice(0, 2).join(", ") + ` +${arr.length - 2}` : arr.join(", ");
  }
  function ageText(c) {   // youngest–oldest mouse in the cage, e.g. "2M1W–3M2W" (or just "3M3W" when they match)
    const ms = c.mice.filter(m => m.dob && (D.ageDays(m.dob) ?? -1) >= 0);
    if (!ms.length) return "";
    const young = ms.reduce((a, b) => (b.dob > a.dob ? b : a)), old = ms.reduce((a, b) => (b.dob < a.dob ? b : a));
    const lo = D.ageMW(young.dob), hi = D.ageMW(old.dob);
    return lo === hi ? lo : `${lo}–${hi}`;
  }
  /* cage colours: breeding (B, E) yellow · male (M, SM) blue · female (F) red */
  const COLOR_OF = { breeding: "breed", timed: "breed", male: "male", stud: "male", female: "female" };
  function cidEl(c) {   // the FULL cage number, with the short number (last 3 digits) picked out in bold
    const i = c.short ? c.id.lastIndexOf(c.short) : -1;
    if (i < 0) return h("span", { class: "cid" }, c.id);
    return h("span", { class: "cid" }, h("span", { class: "pre" }, c.id.slice(0, i)), h("b", null, c.short), h("span", { class: "post" }, c.id.slice(i + c.short.length)));
  }
  const chip = (text, cls, title) => h("span", { class: "chip " + (cls || ""), title }, text);
  const cLitters = c => c.litters.map(B.litterInfo);
  function chipsFor(c) {
    const out = [], fl = O.flags(S.colony, c), loc = locOf(c);
    if (loc) out.push(h("span", { class: "chip loc", title: `${loc.text} — click to show it on the Rack page`, onclick: ev => { ev.stopPropagation(); MH.rack.show(c.id); } }, "📍 " + loc.short));
    if (fl.overcrowded) out.push(chip("⚠ overcrowded", "overdue", `more than ${O.settings(S.colony).maxAdults} adults (${O.settings(S.colony).maxAdultsWithPups} with pups) or several litters`));
    if (fl.postweanling && O.settings(S.colony).showPostweanIcon) out.push(chip(`weaned ×${fl.postweanling}`, "due", "newly weaned — use “Done post-weanling” when finished"));
    if (c.type === "breeding" || c.type === "timed") {
      const b = B.cageBreeding(c);
      if (b.males.length) out.push(chip("♂ in cage", "ok", `adult male(s): ${b.males.join(", ") || "untagged"}`));
      const multi = b.dams.length > 1;
      for (const d of b.dams) {
        const w = multi && d.tag ? `#${d.tag} ` : "";
        if (d.setup) out.push(chip(`${w}mated ${D.fmtMD(d.setup)}`, "", "first mating record"));
        if (d.plug && !b.timed) {
          out.push(chip(`${w}plug ${D.fmtMD(d.plug)}`, "plug"));
          if (!b.litters.length) out.push(chip(`E12.5 ${D.fmtMD(d.e125)}`, "plug"), chip(`DOB ${D.fmtMD(d.targetDob)}`, "plug"));
        }
        if (d.msjPreg) out.push(chip(`${w}preg`, "preg", "marked pregnant"));
      }
      if (c.type === "timed" && b.dams.some(d => d.setup)) out.push(chip("timed: record plug in Breeding", "", "plug dates for timed cages are entered in the Breeding tab"));
    }
    cLitters(c).forEach(l => out.push(chip(`litter ${D.fmtMD(l.dob)} ×${l.count || "?"} → wean ${D.fmtMD(l.wean)}${l.state === "overdue" ? ` (${-l.daysToWean}d over)` : ""}`, l.state)));
    if (fl.maleFight) out.push(chip("♂♂", "muted", "more than one mature male — potential fights"));
    return out;
  }

  /* ---------- rendering: header ---------- */
  function renderHeader() {
    document.body.dataset.tab = S.tab; document.body.classList.toggle("hide-upcoming", !S.upcoming);
    document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === S.tab));
    $("#btnSave").textContent = S.dirty ? "Save .json •" : "Save .json";
    $("#btnSave").disabled = !hasColony() || S.readOnly; $("#btnCsv").disabled = !hasColony(); $("#btnSaveAs").disabled = !hasColony();
    if (MH.files) { MH.files.renderBanner(); MH.files.syncDirty(); }
    const u = $("#btnUndo"), r = $("#btnRedo");
    u.disabled = !O.history.canUndo(); r.disabled = !O.history.canRedo();
    u.title = O.history.canUndo() ? `Undo: ${O.history.undoLabel()} (Ctrl+Z)` : "Nothing to undo"; r.title = O.history.canRedo() ? `Redo: ${O.history.redoLabel()} (Ctrl+Y)` : "Nothing to redo";
    $("#q").placeholder = S.tab === "archive" ? "Search sacrificed: ID, genotype, reason…" : S.tab === "breeding" ? "Filter breeding cards: cage, ID, genotype, notes…" : S.tab === "notes" ? "Filter the strain notes: mouseline, words in a note…" : S.tab === "rack" ? "Highlight cages: number, mouseline, ID…" : "Search cage, tag, genotype, notes…";
  }
  function renderStatus() {
    if (!S.colony) { setStatus("No file loaded."); return; }
    const st = MH.msj.colonyStats(S.colony);
    setStatus(`${S.fileName} — ${st.strains} mouselines · ${st.cages} cages · ${st.mice} mice · ${st.litters} litters · ${st.archive} sacrificed`);
  }

  /* ---------- sidebar ---------- */
  function renderSide() {
    const col = S.colony, side = $("#side"); side.innerHTML = ""; if (!col) return;
    const cageTab = S.tab === "cages" || S.tab === "rack";   // the Rack tab uses the same filters (they fade the cages that do not match)
    if (cageTab) {
      side.append(h("h2", { class: "sec" }, "Cage type"));
      const tw = h("div", { class: "types" });
      TYPES.forEach(t => {
        if (!col.cages.some(c => c.type === t.key)) return;
        const n = col.cages.filter(c => c.type === t.key && passes(c)).length;
        tw.append(h("span", { class: "tchip" + (S.types.has(t.key) ? " on" : ""), "data-type": t.key, onclick: () => { S.types.has(t.key) ? S.types.delete(t.key) : S.types.add(t.key); renderAll(); } }, `${t.label} ${n}`));
      });
      side.append(tw);
    }
    side.append(h("h2", { class: "sec" }, "Mouseline"));
    /* the same list on every page; the number is what the page counts: cages (Cages, Rack), breeding dams (Breeding), sacrificed mice (Archive) */
    const lines = S.tab === "breeding" ? MH.breedingUI.lines() : S.tab === "notes" ? MH.notesUI.lines() : null;
    const total = lines ? lines.total : cageTab ? col.cages.filter(c => passes(c, true)).length : col.archive.length;
    const rows = lines ? lines.rows : [...col.strains].sort((a, b) => a.name.localeCompare(b.name)).map(s => ({ name: s.name, n: cageTab ? col.cages.filter(c => c.strain === s.name && passes(c, true)).length : col.archive.filter(e => e.strain === s.name).length }));
    side.append(h("div", { class: "strain-item" + (!S.strain ? " on" : ""), onclick: () => { S.strain = null; renderAll(); } }, h("span", null, "All mouselines"), h("span", { class: "n" }, total)));
    rows.forEach(r => {
      side.append(h("div", { class: "strain-item" + (S.strain === r.name ? " on" : "") + (lines && !r.n ? " zero" : ""), title: lines ? lines.tip(r.n) : "", onclick: () => { S.strain = S.strain === r.name ? null : r.name; renderAll(); } },
        h("span", null, S.tab === "rack" ? MH.rack.strainDot(r.name) : null, r.name), h("span", { class: "n" }, r.n)));
    });
    /* every mouseline action lives here, in the left column (never in the middle): new · edit (rename) · delete the picked one */
    side.append(h("button", { class: "mini wide-btn", id: "btnNewStrain", onclick: () => F.newStrain(S, after) }, "+ New mouseline"));
    if (S.strain && col.strains.some(s => s.name === S.strain)) {
      side.append(h("button", { class: "mini wide-btn", id: "btnEditStrain", title: `Rename “${S.strain}” (its cages, mice and notes follow)`, onclick: () => F.editStrain(S, S.strain, after) }, "✎ Edit mouseline"),
        h("button", { class: "mini wide-btn danger", id: "btnDeleteStrain", title: `Delete “${S.strain}” with its cages and mice`, onclick: () => F.deleteStrain(S, S.strain, after) }, "🗑 Delete mouseline"));
    } else side.append(h("p", { class: "muted small", id: "strainHint" }, "Pick a mouseline above to rename or delete it."));
  }

  /* ---------- cages tab ---------- */
  function cageEl(c) {
    const open = S.open.has(c.id), t = TYPES.find(x => x.key === c.type);
    const row = h("div", { class: "cage-row", onclick: () => { open ? S.open.delete(c.id) : S.open.add(c.id); renderMain(); } },
      h("div", { class: "cnum", title: `${c.id} · created ${c.dateCreated || "?"}` }, cidEl(c), h("span", { class: "badge " + (c.prefix || "other") }, t ? t.code : "?")),
      h("div", { class: "comp" }, compText(c)),
      h("div", { class: "geno", title: c.mice.map(m => m.genotype).join(", ") }, genoText(c)),
      h("div", { class: "age" }, ageText(c)),
      h("div", { class: "chips" }, chipsFor(c), c.notes ? h("span", { class: "cnote", title: c.notes }, c.notes) : null));
    const el = h("div", { class: "cage t-" + (COLOR_OF[c.type] || "other") + (open ? " open" : ""), "data-cage": c.id }, row);
    if (open) el.append(detailEl(c));
    return el;
  }

  /* A mouse's info card in a window of its own (the same card as on the Archive page: parents, offspring, records). Click a parent in it to walk up the family tree,
     ← back to return, Open cage to go to the cage. It has its own state, so the Archive page's card is not disturbed. */
  function showMouseInfo(uid) {
    const state = MH.info.newState(() => draw()); let holder, close;
    const draw = () => { holder.innerHTML = ""; MH.info.render(holder, S.colony, acts, state); };
    const acts = { openCage: id => { close(); goToCage(id); }, restore: u => F.restoreSac(S, [u], (m, o) => { after(m, o); draw(); }), edit: u => F.editSac(S, u, (m, o) => { after(m, o); draw(); }) };
    close = overlay(null, (box, cl) => { holder = h("div", { class: "mi-pop" }); box.append(holder, h("div", { class: "form-btns" }, h("button", { onclick: cl }, "Close"))); }, { wide: true });
    MH.info.show(uid, false, state);
  }
  /* Mother / Father cell: the ear tag is a link to that parent's info card. The parent is found by the family-tree id, else by an unambiguous ear tag; a tag that matches
     nobody (deleted, never entered, or shared by several mice) stays plain text. `hash`: write "#" before the tag (the litters table does). */
  function parentCell(child, which, hash) {
    const tag = child[which + "Tag"] || "", p = MH.info.parent(S.colony, child, which), text = tag ? (hash ? "#" : "") + tag : (p ? "(no ID)" : (hash ? "—" : ""));
    if (!p) return h("td", { title: tag ? "not in the data (deleted, never entered, or the ear tag is shared by several mice)" : "" }, text);
    return h("td", null, h("button", { class: "lnk", title: `Show ${which === "mother" ? "her" : "his"} info${p.kind === "sacrificed" ? " (sacrificed)" : ""}`, onclick: ev => { ev.stopPropagation(); showMouseInfo(p.m.uid); } }, text));
  }

  function detailEl(c) {
    const col = S.colony, d = h("div", { class: "detail" });
    d.append(h("div", { class: "bar" },
      h("button", { class: "mini", onclick: () => F.editCage(S, c.id, after) }, "Edit cage"),
      h("button", { class: "mini", onclick: () => F.newMouse(S, c.id, after) }, "+ Mouse"),
      h("button", { class: "mini", onclick: () => F.newPups(S, c.id, after) }, "+ Pups"),
      c.mice.length && MH.scale.possible() ? h("button", { class: "mini", title: "weigh the mice of this cage on the Mac trackpad; every weight is recorded with date and time", onclick: () => F.weighMice(S, c.id, null, after) }, "⚖ Weigh") : null,
      c.mice.length ? h("button", { class: "mini et-btn", title: "ear tags + genotypes of this cage as text for the sticker printer (opens a window to copy)", onclick: () => MH.labels.show([c]) }, "📋 Export ET") : null,
      c.mice.some(m => m.isNewlyWeaned) ? h("button", { class: "mini", onclick: () => { O.finishPostweanling(col, c.id); after(`Cage ${c.short}: post-weanling done`); } }, "Done post-weanling") : null,
      locOf(c) ? h("button", { class: "mini", title: "show this cage on the Rack page", onclick: () => MH.rack.show(c.id) }, "📍 " + locOf(c).text)
        : rackLay().at.size ? h("span", { class: "muted small", title: "open the Rack page to give it a place" }, "not in a rack") : null,
      h("span", { class: "spacer" }),
      h("span", { class: "muted small" }, `${c.id}${c.starred ? " ★" : ""} · created ${c.dateCreated || "?"} · ${c.strain}`),
      h("button", { class: "mini danger", onclick: () => F.deleteCage(S, c.id, after) }, "Delete cage")));
    if (c.notes) d.append(h("div", { class: "note" }, c.notes));

    if (c.mice.length) {
      const sel = c.mice.filter(m => S.sel.has(m.uid)).map(m => m.uid), allOn = sel.length === c.mice.length;
      d.append(h("h4", null, `Mice (${c.mice.length})`));
      if (sel.length) d.append(h("div", { class: "bar selbar" }, h("b", null, `${sel.length} selected`),
        h("button", { class: "mini", onclick: () => F.editMice(S, sel, after) }, "Edit"),
        h("button", { class: "mini", onclick: () => F.mate(S, sel, after) }, "Mate"),
        h("button", { class: "mini", onclick: () => F.sacMice(S, sel, after) }, "Sac"),
        h("button", { class: "mini", onclick: () => F.moveMice(S, sel, after) }, "Move…"),
        MH.scale.possible() ? h("button", { class: "mini", title: "weigh only the ticked mice on the trackpad", onclick: () => F.weighMice(S, c.id, sel, after) }, "⚖ Weigh") : null,
        sel.length === 1 ? h("button", { class: "mini", onclick: () => F.records(S, sel[0], after) }, "Records") : null,
        h("button", { class: "mini danger", onclick: () => F.deleteMice(S, sel, after) }, "Delete"),
        h("button", { class: "mini", onclick: () => { sel.forEach(u => S.sel.delete(u)); renderMain(); } }, "Clear")));
      const all = h("input", { type: "checkbox", title: "select all in this cage" }); all.checked = allOn;
      all.onchange = () => { c.mice.forEach(m => (all.checked ? S.sel.add(m.uid) : S.sel.delete(m.uid))); renderMain(); };
      d.append(h("table", { class: "tbl" },
        h("thead", null, h("tr", null, h("th", null, all), ["Tag", "Sex", "DOB", "Age", "Weight", "Genotype", "Fur", "Mother", "Father", "Status", ""].map(x => h("th", null, x)))),
        h("tbody", null, c.mice.map(m => {
          const a = D.ageDays(m.dob), cb = h("input", { type: "checkbox" }); cb.checked = S.sel.has(m.uid);
          cb.onchange = () => { cb.checked ? S.sel.add(m.uid) : S.sel.delete(m.uid); renderMain(); };
          const status = h("td", null,
            m.sex === "F" ? h("span", { class: "flag" + (m.isPregnant ? " on" : ""), title: "toggle pregnant", onclick: () => { O.setPregnant(col, m.uid, !m.isPregnant); after(`${m.tag || "Mouse"}: ${!m.isPregnant ? "marked" : "unmarked"} pregnant`, { keepSel: true }); } }, m.isPregnant ? "preg" : "preg?") : null,
            m.isNewlyWeaned ? h("span", { class: "flag on wn" }, "weaned") : null);
          return h("tr", { class: S.sel.has(m.uid) ? "sel" : "" }, h("td", null, cb), h("td", null, m.tag || "—"), h("td", null, sexSym(m.sex)), h("td", null, m.dob),
            h("td", null, D.ageMW(m.dob)), h("td", { class: "wt", title: F.lastWeight(m) ? "latest of " + m.weightRecords.length + " weight record(s) — see Records" : "no weight recorded" }, F.lastWeight(m).split(" · ")[0] || "—"),
            h("td", null, m.genotype), h("td", null, m.fur),
            parentCell(m, "mother"), parentCell(m, "father"), status,
            h("td", null, h("button", { class: "mini", title: "mating / weight / injection records", onclick: () => F.records(S, m.uid, after) }, "Records")));
        }))));
    } else d.append(h("div", { class: "muted small" }, "No mice in this cage. Use “+ Mouse” or Move mice here from another cage."));

    const matings = c.mice.filter(m => m.matings.length);
    if (matings.length) d.append(h("h4", null, "Mating records"), h("table", { class: "tbl" }, h("thead", null, h("tr", null, ["Female", "Date", "Male", "Plug"].map(x => h("th", null, x)))),
      h("tbody", null, matings.flatMap(m => m.matings.map(r => h("tr", null, h("td", null, "#" + (m.tag || "—")), h("td", null, r.date), h("td", null, r.partners.map(p => "#" + p).join(", ") || "—"), h("td", null, r.hasPlug ? "plug" : "")))))));
    if (c.litters.length) d.append(h("h4", null, "Litters"), h("table", { class: "tbl" }, h("thead", null, h("tr", null, ["DOB", "Pups", "Mother", "Father", "Wean (P21)", ""].map(x => h("th", null, x)))),
      h("tbody", null, c.litters.map(raw => { const l = B.litterInfo(raw);
        return h("tr", null, h("td", null, l.dob), h("td", null, l.count || "?"), parentCell(raw, "mother", true), parentCell(raw, "father", true),
          h("td", null, `${l.wean} (${l.daysToWean >= 0 ? "in " + l.daysToWean + " d" : -l.daysToWean + " d overdue"})`),
          h("td", { class: "acts" }, h("button", { class: "mini primary", onclick: () => F.wean(S, c.id, raw.uid, after) }, "Wean"),
            h("button", { class: "mini", onclick: () => F.sacLitter(S, c.id, raw.uid, after) }, "Sac"), h("button", { class: "mini", onclick: () => F.editLitter(S, c.id, raw.uid, after) }, "Edit"),
            h("button", { class: "mini danger", onclick: () => F.deleteLitter(S, c.id, raw.uid, after) }, "Delete"))); }))));
    return d;
  }

  function renderCages(main) {
    const col = S.colony, vis = col.cages.filter(c => passes(c));
    const od = S.upcoming ? 0 : MH.tracker.upcoming(col, 21).overdue.length;   // panel switched off: still say if a wean is overdue
    main.append(h("div", { class: "bar top" }, h("button", { class: "mini", onclick: () => F.newCage(S, S.strain, after) }, "+ New cage"),
      vis.length ? h("button", { class: "mini et-shown", title: "ear tags + genotypes of the cages listed below (use the search / filters to choose which) as text for the sticker printer", onclick: () => MH.labels.show(vis) }, `📋 Export ET · ${vis.length} cage${vis.length === 1 ? "" : "s"}`) : null,
      h("button", { class: "mini toggle" + (S.upcoming ? " on" : ""), id: "btnUp", title: S.upcoming ? "Hide the “Next 21 days” panel on the right" : "Show the “Next 21 days” panel on the right", onclick: () => setUpcoming(!S.upcoming) }, "📅 Next 21 days" + (od ? ` · ⚠ ${od} overdue` : "")),
      h("span", { class: "muted small" }, "Click a cage to open it · tick mice to Edit / Mate / Sac / Move / Delete")));
    if (!vis.length) { main.append(h("div", { class: "empty" }, "No cages match the current filters.")); return; }
    const groups = new Map(); vis.forEach(c => { if (!groups.has(c.strain)) groups.set(c.strain, []); groups.get(c.strain).push(c); });
    [...groups].sort((a, b) => a[0].localeCompare(b[0])).forEach(([strain, cages]) => {
      cages.sort((a, b) => TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.short.localeCompare(b.short, undefined, { numeric: true }));
      const mice = cages.reduce((a, c) => a + c.mice.length, 0), shut = S.shut.has(strain);
      main.append(h("div", { class: "strain-hd", onclick: () => { shut ? S.shut.delete(strain) : S.shut.add(strain); renderMain(); } },
        h("span", { class: "caret" }, shut ? "▶" : "▼"), h("h3", null, strain), h("span", { class: "muted small" }, `${cages.length} cages · ${mice} mice`), h("span", { class: "spacer" }),
        h("button", { class: "mini", onclick: e => { e.stopPropagation(); F.newCage(S, strain, after); } }, "+ Cage")));   // (mouseline actions are in the left column only)
      if (!shut) cages.forEach(c => main.append(cageEl(c)));
    });
  }

  /* ---------- archive tab (MouseJ: List of Sacrificed Mice) ---------- */
  function archiveRows() {
    const q = S.q.toLowerCase();
    return S.colony.archive.filter(e => (!S.strain || e.strain === S.strain) && (!q || [e.tag, e.genotype, e.strain, e.cage, e.reason, e.notes].join(" ").toLowerCase().includes(q)))
      .sort((a, b) => (b.sacDate || "").localeCompare(a.sacDate || "") || (a.tag || "").localeCompare(b.tag || ""));
  }
  function renderArchive(main) {
    const rows = archiveRows(), shown = rows.slice(0, S.alimit), sel = [...S.asel].filter(u => S.colony.archive.some(e => e.uid === u));
    main.append(h("div", { class: "bar top" }, h("b", null, `Sacrificed mice (${rows.length}${rows.length !== S.colony.archive.length ? ` of ${S.colony.archive.length}` : ""})`),
      sel.length ? [h("span", { class: "muted small" }, `${sel.length} selected`), h("button", { class: "mini primary", onclick: () => F.restoreSac(S, sel, after) }, "Restore"),
        sel.length === 1 ? h("button", { class: "mini", onclick: () => F.editSac(S, sel[0], after) }, "Edit") : null, h("button", { class: "mini", onclick: () => { S.asel.clear(); renderMain(); } }, "Clear")] : null,
      h("span", { class: "spacer" }), h("button", { class: "mini danger", onclick: () => F.cleanUp(S, after) }, "Clean up old records…")));
    if (!rows.length) { main.append(h("div", { class: "empty" }, "No sacrificed mice match.")); return; }
    const all = h("input", { type: "checkbox" }); all.checked = shown.length > 0 && shown.every(e => S.asel.has(e.uid));
    all.onchange = () => { shown.forEach(e => (all.checked ? S.asel.add(e.uid) : S.asel.delete(e.uid))); renderMain(); };
    /* mother / father as links (MouseJ's list has them too): click -> that mouse's info card, with a way back to this one */
    const parentCell = (e, which) => {
      const tag = e[which + "Tag"], p = MH.info.find(S.colony, e[which + "Uid"]);
      if (!p) return h("td", { title: tag ? "not in the data (deleted, or never entered)" : "" }, tag ? "#" + tag : "—");
      return h("td", null, h("button", { class: "lnk", title: `show ${which === "mother" ? "her" : "his"} info`, onclick: ev => { ev.stopPropagation(); if (MH.info.current() !== e.uid) MH.info.show(e.uid); MH.info.show(p.m.uid, true); } }, "#" + (tag || p.m.tag || "—")));
    };
    main.append(h("table", { class: "tbl arch" }, h("thead", null, h("tr", null, h("th", null, all), ["Date sacrificed", "Cage", "Mouseline", "ID", "Sex", "Genotype", "DOB", "Age at sac", "Mother", "Father", "Reason"].map(x => h("th", null, x)))),
      h("tbody", null, shown.map(e => {
        const cb = h("input", { type: "checkbox" }); cb.checked = S.asel.has(e.uid); cb.onchange = () => { cb.checked ? S.asel.add(e.uid) : S.asel.delete(e.uid); renderMain(); };
        return h("tr", { class: (S.asel.has(e.uid) ? "sel" : "") + (MH.info.current() === e.uid ? " viewing" : ""), "data-uid": e.uid, title: "Click for more info (parents, offspring, records)", onclick: () => MH.info.show(e.uid) },
          h("td", { onclick: ev => ev.stopPropagation() }, cb), h("td", null, e.sacDate), h("td", null, e.cage), h("td", null, e.strain), h("td", null, e.tag || "—"), h("td", null, sexSym(e.sex)),
          h("td", null, e.genotype), h("td", null, e.dob), h("td", null, D.ageMW(e.dob, e.sacDate)), parentCell(e, "mother"), parentCell(e, "father"), h("td", { title: e.reason }, e.reason));
      }))));
    if (rows.length > shown.length) main.append(h("button", { onclick: () => { S.alimit += 300; renderMain(); } }, `Show more (${rows.length - shown.length} hidden)`));
  }

  /* ---------- main / right ---------- */
  function renderMain() {
    layCache = null; const main = $("#main"), keep = main.scrollTop; main.innerHTML = "";
    if (!S.colony) {
      main.append(h("div", { class: "empty" }, h("p", null, h("b", null, "Open your MouseJ file to begin")), h("p", null, "Click ", h("b", null, "Open…"), " or drop an .msj / .json file here."), h("p", { class: "small" }, "Everything stays on this computer — nothing is uploaded."),
        MH.files.native() && MH.files.lastFile() ? h("p", null, h("button", { class: "primary", onclick: () => MH.files.openPath(MH.files.lastFile()) }, "Open last file: " + MH.files.lastFile().split(/[\\/]/).pop()), h("div", { class: "small muted" }, MH.files.lastFile())) : null));
      return;
    }
    if (S.tab === "archive") renderArchive(main); else if (S.tab === "breeding") MH.breedingUI.renderMain(main); else if (S.tab === "notes") MH.notesUI.renderMain(main); else if (S.tab === "rack") MH.rack.renderMain(main); else renderCages(main);
    main.scrollTop = keep;
  }
  function rerenderBreeding() {   // mouseline list (its counts change when a record is hidden / removed / added) + main + calendar, keeping all three scroll positions
    const m = $("#main"), r = $("#right"), s = $("#side"), sm = m.scrollTop, sr = r.scrollTop, ss = s.scrollTop; m.innerHTML = ""; r.innerHTML = "";
    renderSide(); MH.breedingUI.renderMain(m); MH.breedingUI.renderRight(r); m.scrollTop = sm; r.scrollTop = sr; s.scrollTop = ss;
  }
  function markDirty() {
    if (S.readOnly) { setStatus("🔒 Read-only: this change will not be saved. Use Save as… to keep your own copy."); return; }
    if (!S.dirty) { S.dirty = true; renderHeader(); }
  }
  function renderRight() {
    const r = $("#right"); r.innerHTML = ""; if (!S.colony) return;
    if (S.tab === "breeding") { MH.breedingUI.renderRight(r); return; }
    if (S.tab === "notes") { MH.notesUI.renderRight(r); return; }
    if (S.tab === "archive") { MH.info.render(r, S.colony, { restore: u => F.restoreSac(S, [u], after), edit: u => F.editSac(S, u, after), openCage: goToCage }); return; }
    if (S.tab === "rack") { MH.rack.renderRight(r); return; }
    if (S.tab !== "cages") return;
    const up = MH.tracker.upcoming(S.colony, 21), today = D.todayISO();
    const mk = it => h("div", { class: "up-item", onclick: () => goToCage(it.cageId) },
      h("span", { class: "k " + it.kind }, it.label), h("span", { class: "c" }, it.short), h("span", { class: "t" }, `${it.text} · ${it.strain}`));
    if (up.overdue.length) r.append(h("div", { class: "overdue-box" }, h("b", null, `⚠ ${up.overdue.length} overdue wean${up.overdue.length > 1 ? "s" : ""}`), up.overdue.map(mk)));
    r.append(h("div", { class: "up-hd" }, h("h2", { class: "sec" }, "Next 21 days"), h("button", { class: "mini", id: "btnUpHide", title: "Hide this panel (the 📅 button above the cages brings it back)", onclick: () => setUpcoming(false) }, "Hide ✕")));
    if (!up.items.length) r.append(h("div", { class: "muted small" }, "Nothing scheduled."));
    const byDay = new Map(); up.items.forEach(it => { if (!byDay.has(it.date)) byDay.set(it.date, []); byDay.get(it.date).push(it); });
    byDay.forEach((items, date) => r.append(h("div", { class: "up-day" + (date === today ? " today" : "") }, D.fmtWDMD(date) + (date === today ? " · today" : "")), ...items.map(mk)));
    r.append(h("p", { class: "muted small" }, "From your breeding records (plug → E12.5 / DOB, litter → P21 wean, timed stages). The full calendar is in the Breeding tab."));
  }
  function renderAll() { layCache = null; renderHeader(); if (S.colony) renderStatus(); renderSide(); renderMain(); renderRight(); }
  /* the Archive tab's info panel changed what it shows: mark that row in the list and redraw the panel (not the whole list) */
  MH.info.state.onChange = () => {
    document.querySelectorAll("tr.viewing").forEach(t => t.classList.remove("viewing"));
    const u = MH.info.current(), tr = u ? document.querySelector(`tr[data-uid="${CSS.escape(u)}"]`) : null; if (tr) tr.classList.add("viewing");
    if (S.colony && S.tab === "archive") renderRight();
  };

  function goToCage(id) {
    S.tab = "cages"; S.strain = null; S.q = ""; $("#q").value = ""; S.types.clear(); S.open.add(id);
    const c = S.colony.cages.find(x => x.id === id); if (c) S.shut.delete(c.strain);
    renderAll(); const el = document.querySelector(`[data-cage="${CSS.escape(id)}"]`); if (el) el.scrollIntoView({ block: "center" });
  }

  /* ---------- history ---------- */
  const dropStaleStrain = () => { if (S.strain && !S.colony.strains.some(s => s.name === S.strain)) S.strain = null; };   // the picked mouseline may be gone after an undo / redo (renamed, new, deleted)
  function undo() { if (!S.colony) return; const l = O.history.undo(S.colony); if (l) { S.dirty = true; S.sel.clear(); dropStaleStrain(); renderAll(); setStatus(`Undid: ${l}`); } }
  function redo() { if (!S.colony) return; const l = O.history.redo(S.colony); if (l) { S.dirty = true; S.sel.clear(); dropStaleStrain(); renderAll(); setStatus(`Redid: ${l}`); } }

  /* ---------- files ---------- */
  /* ctx (desktop app): {path, kind:"mousepy"|"msj", readOnly, holder, dirty}. An imported .msj never gets a path: its first Save asks where to put the shared file. */
  function loadColony(colony, name, ctx = {}) {
    O.ensureArchiveUids(colony); O.history.reset();
    if (MH.msj.isOwnFormat(colony.format)) colony.format = MH.msj.FORMAT;   // a file from before the rename says "mousehub": it is written as "mousepy" the next time it is saved
    S.colony = colony; S.fileName = name; S.strain = null; S.q = ""; $("#q").value = ""; S.types.clear(); S.open.clear(); S.shut.clear(); S.sel.clear(); S.asel.clear(); S.alimit = 200; MH.info.reset(); MH.rack.reset();
    S.path = ctx.kind === "msj" ? null : (ctx.path || null); S.readOnly = !!ctx.readOnly; S.holder = ctx.holder || null; S.lockLost = false; MH.readOnly = S.readOnly;
    S.dirty = !!ctx.dirty && !S.readOnly; document.body.classList.toggle("ro", S.readOnly);
    renderAll();
  }
  const openText = (text, name, ctx) => openFile({ text: async () => text, name }, ctx);
  async function openFile(file, ctx = {}) {
    try {
      const text = await file.text(), head = text.replace(/^﻿/, "").trimStart()[0];
      let colony;
      if (head === "<") colony = MH.msj.parseMsj(text, file.name);
      else if (head === "{") {
        const obj = JSON.parse(text);
        if (MH.tracker.isTrackerJson(obj)) { importTrackerFile(obj, file.name); return; }   // your old breeding-tracker .json
        if (!MH.msj.isOwnFormat(obj.format)) { setStatus("Not a mousePY file."); return; }
        if (ctx.fromDrop && MH.files.native()) { setStatus("To edit a mousePY file use Open… (so mousePY can lock it for the team)."); return; }
        colony = obj;
      } else { setStatus("Unrecognised file type (expected .msj, .xml or mousePY .json)."); return; }
      const go = () => {
        let carried = 0;
        if (head === "<" && S.colony) { carried = MH.tracker.carryBreeding(S.colony, colony); MH.rack.carry(S.colony, colony); }   // keep your breeding records, rack size and cage places when re-reading an .msj
        loadColony(colony, file.name, ctx); if (carried) setStatus(`${S.fileName} loaded — ${carried} breeding record(s) carried over.`);
      };
      if (!ctx.force && S.colony && (S.dirty || S.colony.source.kind !== "msj" || head === "<"))
        confirmBox("Replace current data?", `Opening ${file.name} replaces everything currently loaded${S.dirty ? " — including your unsaved changes" : ""}. mousePY's own .json is the master copy once you start editing here; an old .msj would overwrite those edits${head === "<" ? " (your breeding records are carried over)" : ""}.`, "Replace", go, true);
      else go();
    } catch (e) { setStatus("Could not open file: " + e.message); }
  }
  function importTrackerFile(obj, name) {
    if (!S.colony) { setStatus("Open your .msj (or mousePY .json) first, then open the breeding-tracker .json to attach its records."); return; }
    const run = () => {
      const r = MH.tracker.importTrackerJson(S.colony, obj); S.dirty = true; S.tab = "breeding"; $("#main").scrollTop = 0; renderAll();
      setStatus(`Imported ${name}: ${r.moms} moms — ${r.matched} matched a dam in the cages${r.gone ? `, ${r.gone} not found (shown as 🚫 gone)` : ""}.`);
    };
    const had = MH.tracker.meaningfulCount(S.colony);
    if (had) confirmBox("Replace breeding records?", `${name} replaces the ${had} breeding record(s) currently in mousePY with the ones in the file (cages and mice are not touched).`, "Replace", run, true); else run();
  }
  function saveJson() {
    const name = `mousepy_${D.todayISO()}.json`;
    download(name, JSON.stringify(S.colony, null, 1), "application/json"); S.dirty = false; renderHeader(); setStatus(`Saved ${name} (check your Downloads folder).`);
  }
  const csvCell = v => { const s = String(v ?? ""); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  function exportCsv() {
    const col = S.colony; let rows, name;
    if (S.tab === "archive") {
      rows = [["Date sacrificed", "Cage", "Mouseline", "ID", "Sex", "Genotype", "DOB", "Reason", "Mother", "Father", "Notes"], ...archiveRows().map(e => [e.sacDate, e.cage, e.strain, e.tag, e.sex, e.genotype, e.dob, e.reason, e.motherTag, e.fatherTag, e.notes])]; name = `sacrificed_${D.todayISO()}.csv`;
    } else if (S.tab === "rack") {
      rows = MH.rack.csvRows(col); name = `racks_${D.todayISO()}.csv`;
    } else if (S.tab === "notes") {
      rows = MH.notesUI.csvRows(); name = `strain_notes_${D.todayISO()}.csv`;
    } else {
      rows = [["Mouseline", "Cage", "Type", "ID", "Sex", "DOB", "Age (wk)", "Age (M/W)", "Genotype", "Fur", "Mother", "Father", "Pregnant", "Newly weaned", "Last mating", "Last weight", "Notes", "Rack location"]];
      col.cages.filter(c => passes(c)).forEach(c => {
        const where = (locOf(c) || {}).text || "";
        c.mice.forEach(m => { const a = D.ageDays(m.dob), lm = m.matings.length ? m.matings[m.matings.length - 1].date : "", lw = m.weightRecords.length ? m.weightRecords[m.weightRecords.length - 1].weight : "";
          rows.push([c.strain, c.id, c.type, m.tag, m.sex, m.dob, a == null ? "" : (a / 7).toFixed(1), D.ageMW(m.dob), m.genotype, m.fur, m.motherTag, m.fatherTag, m.isPregnant ? "yes" : "", m.isNewlyWeaned ? "yes" : "", lm, lw, m.notes, where]); });
        c.litters.forEach(l => rows.push([c.strain, c.id, c.type, `(litter of ${l.count})`, "", l.dob, "", D.ageMW(l.dob), "", "", l.motherTag, l.fatherTag, "", "", "", "", l.notes, where]));
      }); name = `mice_${D.todayISO()}.csv`;
    }
    download(name, "﻿" + rows.map(r => r.map(csvCell).join(",")).join("\r\n"), "text/csv"); setStatus(`Exported ${rows.length - 1} rows to ${name} (Downloads folder).`);
  }

  /* ---------- wiring ---------- */
  $("#btnOpen").onclick = () => (MH.files.native() ? MH.files.openDialog() : $("#file").click());
  $("#btnSaveAs").onclick = () => MH.files.saveAs(); $("#btnSettings").onclick = () => MH.files.settings();
  window.addEventListener("error", ev => { if (/read-only/.test(ev.message || "")) { setStatus("🔒 " + ev.message.replace(/^Uncaught Error: /, "")); ev.preventDefault(); } });
  $("#file").onchange = e => { const f = e.target.files[0]; if (f) openFile(f); e.target.value = ""; };
  $("#btnSave").onclick = () => (MH.files.native() ? MH.files.save() : saveJson()); $("#btnCsv").onclick = exportCsv; $("#btnUndo").onclick = undo; $("#btnRedo").onclick = redo;
  document.querySelectorAll(".tabs button").forEach(b => { b.onclick = () => { if (b.dataset.tab === "notes" && S.tab !== "notes") MH.notesUI.resetEdit(); S.tab = b.dataset.tab; $("#main").scrollTop = 0; renderAll(); }; });   // the Notes page always opens as the printable page, not in edit mode
  $("#q").oninput = e => { S.q = e.target.value.trim(); S.alimit = 200; renderSide(); renderMain(); };
  /* Ctrl+S / Cmd+S = Save (Ctrl+Shift+S = Save as…, desktop app). Works while typing in a box too: the box is left first so pending edits are committed. */
  window.addEventListener("keydown", e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== "s") return;
    e.preventDefault();                                   // never let the browser open its own "Save page" dialog
    if (document.querySelector(".overlay") || !S.colony) return;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    setTimeout(() => { if (e.shiftKey) { if (MH.files.native()) MH.files.saveAs(); } else if (MH.files.native()) MH.files.save(); else saveJson(); }, 0);
  });
  window.addEventListener("keydown", e => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || document.querySelector(".overlay")) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod && k === "z" && !e.shiftKey) { e.preventDefault(); undo(); } else if (mod && (k === "y" || (k === "z" && e.shiftKey))) { e.preventDefault(); redo(); }
  });
  /* scrolling the page with the pointer over a focused number box (a weight, a count…) would silently turn the value up or down: drop the focus first so the wheel only scrolls */
  document.addEventListener("wheel", e => { const t = e.target; if (t && t.tagName === "INPUT" && t.type === "number" && document.activeElement === t) t.blur(); }, { passive: true, capture: true });
  window.addEventListener("beforeunload", e => { if (S.dirty) { e.preventDefault(); e.returnValue = ""; } });
  ["dragenter", "dragover"].forEach(ev => window.addEventListener(ev, e => { e.preventDefault(); document.body.classList.add("drop-on"); }));
  ["dragleave", "drop"].forEach(ev => window.addEventListener(ev, e => { e.preventDefault(); document.body.classList.remove("drop-on"); }));
  window.addEventListener("drop", e => { const f = e.dataTransfer.files[0]; if (f) openFile(f, { fromDrop: true }); });

  MH.app = { S, weekOf, setWeekOf, setUpcoming, renderAll, renderSide, openFile, openText, after, undo, redo, loadColony, markDirty, rerenderBreeding, goToCage, setStatus, passes, TYPES, COLOR_OF, compText };
  renderAll();
  MH.files.init();   // desktop app only: activates native Open/Save/lock when the Python bridge is present
})(window.MH = window.MH || {});
