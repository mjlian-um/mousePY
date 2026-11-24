"use strict";
/* Colony actions (MouseJ's add / edit / sacrifice / delete / mate / pups / wean …) as plain functions with undo/redo.
   Every action validates first, then mutates the colony in place; on any error the colony is restored untouched.
   Rule for undo: `col.archive` is never mutated in place — actions assign a new array (so snapshots can share it). */
(function (MH) {
  const D = MH.dates;

  /* thresholds default to the values in your MouseJ user.config */
  const DEFAULT_SETTINGS = {
    weanlingAge: 21, maxAdults: 5, maxAdultsWithPups: 2, maxPupLitters: 1, infertileAgeMonths: 6,
    postweanlingDays: 7, matingDisplayDays: 18, femaleMatingAge: 42, maleMatingAge: 56, weanGenotype: "TBA", userName: "",
    showPostweanIcon: false,   // your MouseJ has PostweanIcon = False
    rackCount: 3, rackRows: 8, rackCols: 7,   // the Rack tab: 3 racks of 8 rows x 7 columns until you set your own (shared by the team, saved in the data file)
  };
  const settings = col => ({ ...DEFAULT_SETTINGS, ...(col.settings || {}) });

  const SEX = { F: "F", M: "M", U: "U", Female: "F", Male: "M", Unknown: "U", "?": "U" };
  const newUid = () => "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const isoOk = s => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !isNaN(D.parseISO(s));
  const cageById = (col, id) => col.cages.find(c => c.id === id);
  function needCage(col, id) { const c = cageById(col, id); if (!c) throw new Error(`Cage ${id} not found.`); return c; }
  function locate(col, uid) {
    for (const c of col.cages) { const i = c.mice.findIndex(m => m.uid === uid); if (i >= 0) return { cage: c, mouse: c.mice[i], index: i }; }
    return null;
  }
  function needMice(col, uids) {
    if (!uids || !uids.length) throw new Error("Please select a mouse.");
    return uids.map(u => { const l = locate(col, u); if (!l) throw new Error("Mouse not found (it may have been moved or deleted)."); return l; });
  }
  const makeCage = (col, id, strain, notes) => ({ id, ...MH.msj.cageFields(id), strain, dateCreated: D.todayISO(), notes: notes || "", mice: [], litters: [] });
  function makeMouse(f, strain) {
    return { uid: newUid(), tag: (f.tag || "").trim(), sex: SEX[f.sex] || "U", dob: f.dob, genotype: (f.genotype || "").trim(), fur: f.fur || "Black",
      strain, notes: f.notes || "", motherTag: (f.motherTag || "").trim(), fatherTag: (f.fatherTag || "").trim(), motherUid: f.motherUid || "", fatherUid: f.fatherUid || "", isPregnant: false,
      isNewlyWeaned: !!f.isNewlyWeaned, matings: [], dateCreated: D.todayISO(), weightRecords: [], injectionRecords: [], ageReminders: [] };
  }
  function ensureArchiveUids(col) { (col.archive || []).forEach(e => { if (!e.uid) e.uid = newUid(); }); }

  /* ---------- undo / redo ---------- */
  const LIMIT = 60; let undoStack = [], redoStack = [];
  /* breeding records are NOT part of undo snapshots: they are edited freely (notes, dates) outside the undo stack, and an undo of a
     cage action must never roll back what you typed since. Records are keyed by mouse uid, so undone cage changes re-link by themselves. */
  const snapshot = col => ({ strains: structuredClone(col.strains), cages: structuredClone(col.cages), archive: col.archive, settings: col.settings ? structuredClone(col.settings) : null });
  function restore(col, s) {
    col.strains = s.strains; col.cages = s.cages; col.archive = s.archive;
    if (s.settings) col.settings = s.settings; else delete col.settings;
  }
  function renameBreedingCage(col, from, to) {   // cage-level breeding meta + "no dam" placeholder follow a renamed cage
    const b = col.breeding; if (!b) return;
    if (b.cages && b.cages[from]) { b.cages[to] = b.cages[from]; delete b.cages[from]; }
    if (b.dams && b.dams["cage:" + from]) { b.dams["cage:" + to] = b.dams["cage:" + from]; delete b.dams["cage:" + from]; }
  }
  /* An action can leave a `hook` ({undo(col), redo(col)}) that undo / redo run right after they restore the snapshot: for the few changes that also touch the
     breeding records, which the snapshots do not cover (renaming a mouseline moves its strain notes; undoing the rename must move them back). */
  let pendingHook = null;
  function run(col, label, fn) {
    if (MH.readOnly) throw new Error("This file is open read-only — someone else has it open. You can look around and export, but changes cannot be saved.");
    const before = snapshot(col); let res; pendingHook = null;
    try { res = fn(); } catch (e) { pendingHook = null; restore(col, before); throw e; }
    undoStack.push({ label, snap: before, hook: pendingHook }); pendingHook = null; if (undoStack.length > LIMIT) undoStack.shift(); redoStack.length = 0;
    return res;
  }
  const history = {
    reset() { undoStack = []; redoStack = []; },
    canUndo: () => undoStack.length > 0, canRedo: () => redoStack.length > 0,
    undoLabel: () => (undoStack.length ? undoStack[undoStack.length - 1].label : ""), redoLabel: () => (redoStack.length ? redoStack[redoStack.length - 1].label : ""),
    undo(col) { const e = undoStack.pop(); if (!e) return ""; redoStack.push({ label: e.label, snap: snapshot(col), hook: e.hook }); restore(col, e.snap); if (e.hook) e.hook.undo(col); return e.label; },
    redo(col) { const e = redoStack.pop(); if (!e) return ""; undoStack.push({ label: e.label, snap: snapshot(col), hook: e.hook }); restore(col, e.snap); if (e.hook) e.hook.redo(col); return e.label; },
  };

  /* ---------- actions ---------- */
  /* A male cage (M, SM) holds only males and a female cage (F) only females; breeding, timed and other cages hold either. The dialogs use this to refuse a mouse of the
     wrong sex (adding, moving, changing its sex). `sexConflict` is "" when the sex fits, else the sentence to show. */
  const cageSex = c => (c.type === "male" || c.type === "stud" ? "M" : c.type === "female" ? "F" : "");
  function sexConflict(c, sex) {
    const want = cageSex(c); if (!want || SEX[sex] === want) return "";
    const word = want === "M" ? "male" : "female", pre = c.prefix || (MH.msj.cagePrefix ? MH.msj.cagePrefix(c.id) : "");
    return `Cage ${c.id} is a ${word} cage (the number starts with “${pre}”): only ${word} mice can be put in it.`;
  }
  const ops = { history, settings, newUid, locate, cageById, ensureArchiveUids, cageSex, sexConflict };
  const def = (name, label, fn) => { ops[name] = (col, ...args) => run(col, label, () => fn(col, ...args)); };

  /* mouselines */
  def("addStrain", "New mouseline", (col, name) => {
    name = (name || "").trim(); if (!name) throw new Error("Please enter a mouseline name.");
    if (col.strains.some(s => s.name === name)) throw new Error("That mouseline already exists.");
    col.strains.push({ name, notes: "", dateCreated: D.todayISO() });
  });
  function renameBreedingStrain(col, from, to) {   // the Breeding page's strain notes / purpose and the "gone dam" snapshots follow a renamed mouseline
    const b = col.breeding; if (!b) return;
    const src = b.strains && b.strains[from];
    if (src !== undefined) {
      const dst = b.strains[to];
      if (dst) { dst.notes = [dst.notes, src.notes].filter(t => t && String(t).trim()).join("\n"); dst.purpose = dst.purpose || src.purpose; } else b.strains[to] = src;   // leftover notes of a deleted mouseline of that name are kept (joined)
      delete b.strains[from];
    }
    Object.values(b.dams || {}).forEach(d => { if (d && d.snap && d.snap.strain === from) d.snap.strain = to; });
  }
  def("renameStrain", "Rename mouseline", (col, from, to) => {
    to = (to || "").trim(); if (!to) throw new Error("Please enter a mouseline name.");
    const s = col.strains.find(x => x.name === from); if (!s) throw new Error("Mouseline not found.");
    if (to === from) return { cages: 0, mice: 0 };
    if (col.strains.some(x => x.name === to)) throw new Error("That mouseline already exists.");
    s.name = to; let cages = 0, mice = 0;
    col.cages.forEach(c => {
      if (c.strain === from) { c.strain = to; cages++; }
      c.mice.forEach(m => { if (m.strain === from) { m.strain = to; mice++; } }); c.litters.forEach(l => { if (l.strain === from) l.strain = to; });
    });
    col.archive = col.archive.map(e => (e.strain === from ? { ...e, strain: to } : e));   // a new array: the archive is shared with undo snapshots and never mutated in place
    renameBreedingStrain(col, from, to);
    pendingHook = { undo: c => renameBreedingStrain(c, to, from), redo: c => renameBreedingStrain(c, from, to) };
    return { cages, mice };
  });
  def("deleteStrain", "Delete mouseline", (col, name) => {
    if (!col.strains.some(s => s.name === name)) throw new Error("Mouseline not found.");
    const gone = col.cages.filter(c => c.strain === name);
    col.cages = col.cages.filter(c => c.strain !== name); col.strains = col.strains.filter(s => s.name !== name);
    return { cages: gone.length, mice: gone.reduce((a, c) => a + c.mice.length, 0) };
  });

  /* cages */
  def("addCage", "New cage", (col, f) => {
    const id = (f.id || "").trim(); if (!id) throw new Error("Please enter a cage ID.");
    if (cageById(col, id)) throw new Error("The cage ID already exists. Please rename it.");
    if (!col.strains.some(s => s.name === f.strain)) throw new Error("Please choose a mouseline.");
    const c = makeCage(col, id, f.strain, f.notes); col.cages.push(c); return c;
  });
  def("editCage", "Edit cage", (col, cageId, patch, opts = {}) => {
    const c = needCage(col, cageId);
    if (patch.strain !== undefined && patch.strain !== c.strain) {
      if (!col.strains.some(s => s.name === patch.strain)) throw new Error("Please choose a mouseline.");
      c.strain = patch.strain; c.mice.forEach(m => { m.strain = patch.strain; }); c.litters.forEach(l => { l.strain = patch.strain; });
    }
    if (patch.notes !== undefined) c.notes = patch.notes;
    const nid = patch.id === undefined ? c.id : patch.id.trim();
    if (!nid) throw new Error("Please enter a cage ID.");
    if (nid !== c.id) {
      const other = cageById(col, nid);
      if (other) {
        if (!opts.merge) { const e = new Error(`Cage ${nid} already exists.`); e.code = "EXISTS"; throw e; }
        other.mice.push(...c.mice.map(m => ({ ...m, strain: other.strain }))); other.litters.push(...c.litters.map(l => ({ ...l, strain: other.strain })));
        col.cages = col.cages.filter(x => x !== c); return other;
      }
      renameBreedingCage(col, c.id, nid); c.id = nid; Object.assign(c, MH.msj.cageFields(nid));
    }
    return c;
  });
  def("deleteCage", "Delete cage", (col, cageId) => {
    const c = needCage(col, cageId); col.cages = col.cages.filter(x => x !== c); return { mice: c.mice.length, litters: c.litters.length };
  });
  def("finishPostweanling", "Done post-weanling", (col, cageId) => { needCage(col, cageId).mice.forEach(m => { m.isNewlyWeaned = false; }); });

  /* mice */
  def("addMouse", "Add mouse", (col, cageId, f) => {
    const c = needCage(col, cageId);
    if (!isoOk(f.dob)) throw new Error("Please enter a valid date of birth.");
    const m = makeMouse(f, c.strain); c.mice.push(m); return m;
  });
  def("editMice", "Edit mouse", (col, uids, patch) => {
    const locs = needMice(col, uids);
    if (patch.dob !== undefined && !isoOk(patch.dob)) throw new Error("Please enter a valid date of birth.");
    if (patch.sex !== undefined && !SEX[patch.sex]) throw new Error("Invalid sex.");
    for (const { mouse } of locs) for (const k of ["tag", "dob", "genotype", "fur", "notes", "motherTag", "fatherTag", "motherUid", "fatherUid"]) if (patch[k] !== undefined) mouse[k] = patch[k];
    if (patch.sex !== undefined) locs.forEach(({ mouse }) => { mouse.sex = SEX[patch.sex]; if (mouse.sex !== "F") mouse.isPregnant = false; });
    return locs.length;
  });
  def("setPregnant", "Pregnant flag", (col, uid, flag) => {
    const { mouse } = needMice(col, [uid])[0]; if (flag && mouse.sex !== "F") throw new Error("Only females can be pregnant."); mouse.isPregnant = !!flag;
  });
  def("moveMice", "Move mice", (col, uids, toCageId, create) => {
    const locs = needMice(col, uids);
    if (create && create.id) {   // move into a brand-new cage (same mouseline as the first mouse unless told otherwise)
      const id = create.id.trim();
      if (cageById(col, id)) throw new Error("The cage ID already exists. Please rename it.");
      col.cages.push(makeCage(col, id, create.strain || locs[0].cage.strain, "")); toCageId = id;
    }
    const to = needCage(col, toCageId); let moved = 0, strainChanged = 0;
    for (const { cage, mouse } of locs) {
      if (cage === to) continue;
      cage.mice = cage.mice.filter(m => m !== mouse); to.mice.push(mouse); moved++;
      if (mouse.strain !== to.strain) { mouse.strain = to.strain; strainChanged++; }
    }
    return { moved, strainChanged };
  });
  def("deleteMice", "Delete mice", (col, uids) => {
    const locs = needMice(col, uids); locs.forEach(({ cage, mouse }) => { cage.mice = cage.mice.filter(m => m !== mouse); }); return locs.length;
  });

  /* sacrifice + archive (sacrificed list) */
  const copyRecs = list => (list || []).map(r => ({ ...r }));   // copies: the archive is shared with undo snapshots and must never see later edits of a live mouse
  const entryFromMouse = (m, cage, date, reason) => ({ uid: m.uid, tag: m.tag, sex: m.sex, dob: m.dob, genotype: m.genotype, fur: m.fur, strain: m.strain || cage.strain,
    cage: cage.id, sacDate: date, reason: reason || "", motherTag: m.motherTag, fatherTag: m.fatherTag, motherUid: m.motherUid || "", fatherUid: m.fatherUid || "", notes: m.notes, isPregnant: m.isPregnant, matings: m.matings,
    weightRecords: copyRecs(m.weightRecords), injectionRecords: copyRecs(m.injectionRecords) });   // MouseJ's sacrificed list keeps weight + injection too
  def("sacMice", "Sacrifice mice", (col, uids, f) => {
    const locs = needMice(col, uids); if (!isoOk(f.date)) throw new Error("Please enter a valid sacrifice date.");
    const entries = locs.map(({ cage, mouse }) => entryFromMouse(mouse, cage, f.date, f.reason));
    locs.forEach(({ cage, mouse }) => { cage.mice = cage.mice.filter(m => m !== mouse); });
    col.archive = col.archive.concat(entries); return entries.length;
  });
  def("sacLitter", "Sacrifice litter", (col, cageId, litterUid, f) => {
    const c = needCage(col, cageId), l = c.litters.find(x => x.uid === litterUid); if (!l) throw new Error("Litter not found.");
    if (!isoOk(f.date)) throw new Error("Please enter a valid sacrifice date.");
    const entries = Array.from({ length: l.count }, () => ({ uid: newUid(), tag: "", sex: "U", dob: l.dob, genotype: "", fur: l.fur || "Black", strain: l.strain || c.strain,
      cage: c.id, sacDate: f.date, reason: f.reason || "", motherTag: l.motherTag, fatherTag: l.fatherTag, motherUid: l.motherUid || "", fatherUid: l.fatherUid || "", notes: l.notes || "", isPregnant: false, matings: [] }));
    c.litters = c.litters.filter(x => x !== l); col.archive = col.archive.concat(entries); return entries.length;
  });
  def("restoreSac", "Restore sacrificed", (col, uids) => {
    const sel = col.archive.filter(e => uids.includes(e.uid)); if (!sel.length) throw new Error("Select an entire row to restore a mouse.");
    for (const e of sel) {
      const id = e.cage || "Restored"; let cage = cageById(col, id);
      if (!cage) {
        const strain = e.strain || "(unnamed)"; if (!col.strains.some(s => s.name === strain)) col.strains.push({ name: strain, notes: "", dateCreated: D.todayISO() });
        cage = makeCage(col, id, strain, ""); col.cages.push(cage);
      }
      cage.mice.push({ uid: e.uid, tag: e.tag, sex: e.sex, dob: e.dob, genotype: e.genotype, fur: e.fur || "Black", strain: e.strain || cage.strain, notes: e.notes || "",
        motherTag: e.motherTag || "", fatherTag: e.fatherTag || "", motherUid: e.motherUid || "", fatherUid: e.fatherUid || "", isPregnant: !!e.isPregnant, isNewlyWeaned: false, matings: e.matings || [], dateCreated: D.todayISO(),
        weightRecords: copyRecs(e.weightRecords), injectionRecords: copyRecs(e.injectionRecords), ageReminders: [] });
    }
    col.archive = col.archive.filter(e => !uids.includes(e.uid)); return sel.length;
  });
  def("editSac", "Edit sacrifice record", (col, uid, patch) => {
    if (patch.sacDate !== undefined && !isoOk(patch.sacDate)) throw new Error("Please enter a valid date.");
    if (!col.archive.some(e => e.uid === uid)) throw new Error("Record not found.");
    col.archive = col.archive.map(e => (e.uid === uid ? { ...e, ...patch } : e));
  });
  def("cleanUpSac", "Clean up sacrificed list", (col, beforeISO) => {
    if (!isoOk(beforeISO)) throw new Error("Please enter a valid date.");
    const n = col.archive.filter(e => e.sacDate && e.sacDate < beforeISO).length; col.archive = col.archive.filter(e => !(e.sacDate && e.sacDate < beforeISO)); return n;
  });

  /* ---------- racks (Rack tab) ----------
     Settings: settings.racks = [{name, rows, cols, rowNames, colNames, slotOrder}] — one entry per rack, each with its own name, size and naming:
        rowNames / colNames = {kind:"numbers"|"letters"|"custom", start:"A", list:"a, b, c", reverse:false}
          numbers / letters: type only where it starts (A, N, 5 …) and the rest fills in; custom: your own list. reverse = counted from the bottom / the right.
        slotOrder = "col-row" (4A) | "row-col" (A4).
     (Files from the first Rack version have settings.rackCount / rackRows / rackCols instead: read as that many racks of the same size, numbered 1, 2, 3 …)
     A cage's place is c.slot = {rack,row,col}: 1-based POSITIONS (1 = left / top), whatever the labels say — renaming or reversing the labels never moves a cage.
     Both are in the undo snapshots. A cage keeps its slot when it is renamed; a deleted cage frees its place. */
  const RACK_MAX = 20, SIDE_MAX = 30;
  const normSpec = s => { s = s || {}; const kind = ["numbers", "letters", "custom"].includes(s.kind) ? s.kind : "numbers"; return { kind, start: String(s.start == null ? "" : s.start), list: String(s.list || ""), reverse: !!s.reverse }; };
  const sideN = (v, d) => { v = Math.floor(Number(v)); return Number.isFinite(v) && v >= 1 ? Math.min(v, SIDE_MAX) : d; };
  const normRack = (r, i, d) => { r = r || {}; return { name: String(r.name || "").trim().slice(0, 40) || `Rack ${i + 1}`, rows: sideN(r.rows, d.rows), cols: sideN(r.cols, d.cols),
    rowNames: normSpec(r.rowNames), colNames: normSpec(r.colNames), slotOrder: r.slotOrder === "row-col" ? "row-col" : "col-row" }; };
  const rackCfg = col => {
    const s = settings(col), d = { rows: sideN(s.rackRows, 8), cols: sideN(s.rackCols, 7) };
    const list = Array.isArray(s.racks) && s.racks.length ? s.racks.slice(0, RACK_MAX).map((r, i) => normRack(r, i, d))
      : Array.from({ length: Math.min(RACK_MAX, Math.max(1, Math.floor(Number(s.rackCount)) || 3)) }, (_, i) => normRack({}, i, d));
    return { racks: list.length, rows: list[0].rows, cols: list[0].cols, list };   // racks/rows/cols = the number of racks and the size of the first one (the quick "Rack size…" form)
  };
  const saveRacks = (col, list) => { const s = { ...(col.settings || {}), racks: list }; delete s.rackCount; delete s.rackRows; delete s.rackCols; col.settings = s; };
  /* labels */
  const letterName = i => { let s = ""; for (let k = i + 1; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(65 + ((k - 1) % 26)) + s; return s; };   // 0 A … 25 Z, 26 AA
  const letterIndex = s => s.split("").reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  /* the n labels of one side, by POSITION (1 = left / top). Throws a readable Error when the spec cannot be used. what = "Row" | "Column" */
  function nameLabels(spec, n, what) {
    const sp = normSpec(spec); let seq;
    if (sp.kind === "letters") {
      const st = (sp.start.trim() || "A").toUpperCase(); if (!/^[A-Z]{1,3}$/.test(st)) throw new Error(`${what} names: start with a letter such as A (not “${sp.start}”).`);
      const a = letterIndex(st); seq = Array.from({ length: n }, (_, i) => letterName(a + i));
    } else if (sp.kind === "numbers") {
      const t = sp.start.trim() || "1", st = Number(t); if (!/^\d+$/.test(t) || st > 999) throw new Error(`${what} names: start with a whole number such as 1 (not “${sp.start}”).`);
      seq = Array.from({ length: n }, (_, i) => String(st + i));
    } else {
      const items = sp.list.split(/[,;\n]+/).map(x => x.trim()).filter(Boolean);
      if (items.length < n) throw new Error(`${what} names: type ${n} names separated by commas (you typed ${items.length}).`);
      seq = items.slice(0, n);
    }
    return sp.reverse ? seq.reverse() : seq;
  }
  const safeLabels = (spec, n, what) => { try { return nameLabels(spec, n, what); } catch (e) { return Array.from({ length: n }, (_, i) => String(i + 1)); } };   // display must never fail on odd data
  const joinSlot = (a, b) => { const k = s => (/^\d+$/.test(s) ? "n" : /^[A-Za-z]+$/.test(s) ? "l" : "x"); return k(a) !== "x" && k(b) !== "x" && k(a) !== k(b) ? a + b : `${a}-${b}`; };   // 4 + A -> 4A; 4 + 3 -> 4-3
  /* positions in the order the labels run (first label first): auto-place fills in this order */
  const posOrder = (spec, n) => { const p = Array.from({ length: n }, (_, i) => i + 1); return normSpec(spec).reverse ? p.reverse() : p; };
  const slotOk = (cfg, s) => { const r = !!s && Number.isInteger(s.rack) ? cfg.list[s.rack - 1] : null; return !!r && [s.row, s.col].every(Number.isInteger) && s.row >= 1 && s.row <= r.rows && s.col >= 1 && s.col <= r.cols; };
  const slotKey = s => `${s.rack},${s.row},${s.col}`;
  /* who sits where. A cage whose slot is outside the racks (they were made smaller) or already taken counts as "not placed"; its slot is kept in the file,
     so making the racks bigger again brings it back. */
  function rackLayout(col) {
    const cfg = rackCfg(col), at = new Map(), unplaced = [];
    for (const c of col.cages) { if (slotOk(cfg, c.slot) && !at.has(slotKey(c.slot))) at.set(slotKey(c.slot), c); else unplaced.push(c); }
    const racks = cfg.list.map(r => ({ ...r, rowLabels: safeLabels(r.rowNames, r.rows, "Row"), colLabels: safeLabels(r.colNames, r.cols, "Column") }));
    const name = s => { const r = racks[s.rack - 1]; const t = r.slotOrder === "row-col" ? joinSlot(r.rowLabels[s.row - 1], r.colLabels[s.col - 1]) : joinSlot(r.colLabels[s.col - 1], r.rowLabels[s.row - 1]); return { rack: r.name, slot: t, text: `${r.name}, slot ${t}`, short: `${r.name} · ${t}` }; };
    return { cfg, racks, at, unplaced, capacity: cfg.list.reduce((a, r) => a + r.rows * r.cols, 0), cageAt: (rack, row, column) => at.get(`${rack},${row},${column}`) || null,
      slotName: name, locationOf: c => (c && slotOk(cfg, c.slot) && at.get(slotKey(c.slot)) === c ? name(c.slot) : null) };
  }
  const RACK_ORDER = ["breeding", "timed", "stud", "female", "male", "other"];
  const byStrainTypeNo = (a, b) => (a.strain || "").localeCompare(b.strain || "") || RACK_ORDER.indexOf(a.type) - RACK_ORDER.indexOf(b.type) || (a.short || "").localeCompare(b.short || "", undefined, { numeric: true });
  const checkLabels = list => list.forEach(r => { try { nameLabels(r.rowNames, r.rows, "Row"); nameLabels(r.colNames, r.cols, "Column"); } catch (e) { throw new Error(`${r.name}: ${e.message}`); } });
  /* quick form: number of racks + rows + columns. The first rack's size is what the form shows, so rows / columns are applied to EVERY rack only when you changed them
     (a rack with its own size keeps it when you only change the number of racks). New racks are named Rack N, numbered 1, 2, 3 … */
  def("setRackSize", "Rack size", (col, f) => {
    const num = (v, label, max) => { const n = Number(v); if (v === "" || v == null || !Number.isInteger(n) || n < 1 || n > max) throw new Error(`${label} must be a whole number from 1 to ${max}.`); return n; };
    const racks = num(f.racks, "Number of racks", RACK_MAX), rows = num(f.rows, "Rows per rack", SIDE_MAX), cols = num(f.cols, "Columns per rack", SIDE_MAX), cfg = rackCfg(col);
    let list = cfg.list.map(r => ({ ...r }));
    if (rows !== cfg.rows || cols !== cfg.cols) list.forEach(r => { r.rows = rows; r.cols = cols; });
    list = list.slice(0, racks); while (list.length < racks) list.push(normRack({ rows, cols }, list.length, { rows, cols }));
    checkLabels(list); saveRacks(col, list);
  });
  /* one rack: name, size, naming of rows and columns, how a slot is written. f may hold any of {name, rows, cols, rowNames, colNames, slotOrder} */
  def("setRack", "Edit rack", (col, index, f) => {
    const cfg = rackCfg(col), cur = cfg.list[index]; if (!cur) throw new Error("Rack not found.");
    const num = (v, label) => { const n = Number(v); if (v === "" || v == null || !Number.isInteger(n) || n < 1 || n > SIDE_MAX) throw new Error(`${label} must be a whole number from 1 to ${SIDE_MAX}.`); return n; };
    const next = normRack({ ...cur, ...f, rows: f.rows === undefined ? cur.rows : num(f.rows, "Rows"), cols: f.cols === undefined ? cur.cols : num(f.cols, "Columns"),
      rowNames: { ...cur.rowNames, ...(f.rowNames || {}) }, colNames: { ...cur.colNames, ...(f.colNames || {}) } }, index, cur);
    nameLabels(next.rowNames, next.rows, "Row"); nameLabels(next.colNames, next.cols, "Column");
    saveRacks(col, cfg.list.map((r, i) => (i === index ? next : r)));
  });
  /* put a cage on a place; a cage already there swaps with it (it takes the place the moved cage had, or becomes "not placed") */
  def("placeCage", "Move cage in rack", (col, cageId, to) => {
    const c = needCage(col, cageId), lay = rackLayout(col);
    if (!slotOk(lay.cfg, to)) throw new Error("That place is outside the racks.");
    const mine = lay.at.get(c.slot ? slotKey(c.slot) : "") === c ? { rack: c.slot.rack, row: c.slot.row, col: c.slot.col } : null, other = lay.at.get(slotKey(to));
    if (other === c) return { swapped: "" };
    if (other) { if (mine) other.slot = mine; else delete other.slot; }
    c.slot = { rack: to.rack, row: to.row, col: to.col };
    return { swapped: other ? other.id : "" };
  });
  def("unplaceCage", "Take cage out of rack", (col, cageId) => { const c = needCage(col, cageId); if (!c.slot) throw new Error("This cage has no place in a rack."); delete c.slot; });
  /* every cage without a place goes into the free places in the order the labels run (rack 1 first; row by row, each row from its first column label), grouped by
     mouseline, then breeding / female / male — so "from the right" / "from the bottom" racks are filled from there */
  def("autoPlaceCages", "Place cages in racks", col => {
    const lay = rackLayout(col), todo = [...lay.unplaced].sort(byStrainTypeNo), free = [];
    if (!todo.length) throw new Error("Every cage already has a place in a rack.");
    lay.racks.forEach((r, i) => { for (const y of posOrder(r.rowNames, r.rows)) for (const x of posOrder(r.colNames, r.cols)) if (!lay.at.has(`${i + 1},${y},${x}`)) free.push({ rack: i + 1, row: y, col: x }); });
    if (!free.length) throw new Error(`All ${lay.capacity} places are taken — make the racks bigger first (Rack size…).`);
    let placed = 0; for (const c of todo) { const s = free.shift(); if (!s) break; c.slot = s; placed++; }
    return { placed, left: todo.length - placed };
  });
  def("clearRack", "Empty the racks", col => { let n = 0; for (const c of col.cages) if (c.slot) { delete c.slot; n++; } if (!n) throw new Error("No cage has a place in a rack yet."); return n; });
  ops.rackLayout = rackLayout; ops.rackConfig = rackCfg; ops.rackLabels = nameLabels; ops.rackJoin = joinSlot;

  /* breeding actions */
  def("mate", "Mate", (col, maleUids, femaleUids, f) => {
    if (!maleUids.length || !femaleUids.length) throw new Error("Select at least one male and one female.");
    if (!isoOk(f.date)) throw new Error("Please enter a valid mating date.");
    const males = needMice(col, maleUids), females = needMice(col, femaleUids);
    if (males.some(x => x.mouse.sex !== "M")) throw new Error("The male selection contains a non-male.");
    if (females.some(x => x.mouse.sex !== "F")) throw new Error("The female selection contains a non-female.");
    for (const { mouse } of females) {
      mouse.matings.push({ date: f.date, hasPlug: !!f.hasPlug, partners: males.map(x => x.mouse.tag).filter(Boolean), partnerUids: males.map(x => x.mouse.uid) });
      mouse.matings.sort((a, b) => a.date.localeCompare(b.date));
    }
    return females.length;
  });
  /* One mating record of a dam on the cage page, written from the Breeding card.  a = { kind: "intro" | "plug", date, was?, male?: {uid, tag}, remove? }
       "intro" = the day the male was put in (a record without plug), "plug" = the plug day (a record with "Plug seen"), exactly how the cage page and MouseJ use them.
     · remove: deletes the record of that kind and date
     · otherwise the record of that kind on `date` gets the male as its partner (created when it does not exist); when `was` is another date and has a record of the same kind
       (and none exists on `date` yet), that record is MOVED to `date` instead (the card's date was corrected) — so correcting a date never leaves a duplicate behind.
     Returns "added" | "moved" | "partner" | "removed" | "same".  One undo step. */
  def("recordMating", "Record mating", (col, damUid, a) => {
    const { mouse } = needMice(col, [damUid])[0];
    if (mouse.sex !== "F") throw new Error("A mating record belongs to a female.");
    const plug = a.kind === "plug", is = r => !!r.hasPlug === plug, ms = mouse.matings = mouse.matings || [];
    if (a.remove) { const i = ms.findIndex(r => is(r) && r.date === a.date); if (i < 0) return "same"; ms.splice(i, 1); return "removed"; }
    if (!isoOk(a.date)) throw new Error("Please enter a valid mating date.");
    const male = a.male && (a.male.uid || a.male.tag) ? a.male : null;
    if (male && male.uid) { const hit = locate(col, male.uid); if (hit && hit.mouse.sex !== "M") throw new Error("The partner must be a male."); }
    const partners = male ? [male.tag || ""].filter(Boolean) : [], partnerUids = male && male.uid ? [male.uid] : [];
    let rec = ms.find(r => is(r) && r.date === a.date), res = "same";
    if (!rec && a.was && a.was !== a.date) { rec = ms.find(r => is(r) && r.date === a.was); if (rec) { rec.date = a.date; res = "moved"; } }
    if (!rec) { rec = { date: a.date, hasPlug: plug, partners: [], partnerUids: [] }; ms.push(rec); res = "added"; }
    const has = male && (male.uid ? (rec.partnerUids || []).includes(male.uid) : (rec.partners || []).includes(male.tag));
    if (male && !has) { rec.partners = partners; rec.partnerUids = partnerUids; if (res === "same") res = "partner"; }
    ms.sort((x, y) => x.date.localeCompare(y.date));
    return res;
  });
  def("addPups", "New pups", (col, cageId, f) => {
    /* f.allowNoCount: the Breeding card may create a litter before the number of pups is known (the cage then shows ×? until Edit litter sets it) */
    const c = needCage(col, cageId), noCount = !!f.allowNoCount && (f.count === "" || f.count == null), n = noCount ? 0 : Number(f.count);
    if (!noCount && (!Number.isInteger(n) || n <= 0)) throw new Error("Please enter a valid number of pups.");
    if (!isoOk(f.dob)) throw new Error("Please enter a valid date of birth.");
    const mother = f.motherUid ? c.mice.find(m => m.uid === f.motherUid) : null;
    if (f.motherUid && !mother) throw new Error("The mother is not in this cage.");
    const l = { uid: newUid(), dob: f.dob, count: n, fur: f.fur || (mother && mother.fur) || "Black", motherTag: mother ? mother.tag : "", motherUid: mother ? mother.uid : "",
      fatherTag: (f.fatherTag || "").trim(), fatherUid: f.fatherUid || "", strain: c.strain, notes: f.notes || "", dateCreated: D.todayISO() };
    c.litters.push(l); if (mother) mother.isPregnant = false; return l;
  });
  def("editLitter", "Edit litter", (col, cageId, litterUid, patch) => {
    const c = needCage(col, cageId), l = c.litters.find(x => x.uid === litterUid); if (!l) throw new Error("Litter not found.");
    if (patch.dob !== undefined && !isoOk(patch.dob)) throw new Error("Please enter a valid date of birth.");
    if (patch.count !== undefined) { const n = Number(patch.count); if (!Number.isInteger(n) || n <= 0) throw new Error("Please enter a valid number of pups."); l.count = n; }
    for (const k of ["dob", "notes", "fatherTag", "fatherUid"]) if (patch[k] !== undefined) l[k] = patch[k];
  });
  def("deleteLitter", "Delete litter", (col, cageId, litterUid) => {
    const c = needCage(col, cageId); if (!c.litters.some(x => x.uid === litterUid)) throw new Error("Litter not found."); c.litters = c.litters.filter(x => x.uid !== litterUid);
  });
  /* wean: the litter's pups become individual mice, split into cages by sex.  groups = [{sex: "M"|"F", count, cageId}, ...] (any number of cages; the counts
     must add up to the litter size). A cage that does not exist yet is created in the litter's mouseline. Weaned mice get NO ear tag and NO genotype
     (they are added later with Edit); they keep DOB, fur, mother and father, and are flagged "newly weaned". One undo step reverts all of it. */
  def("wean", "Wean pups", (col, cageId, litterUid, groups) => {
    const c = needCage(col, cageId), l = c.litters.find(x => x.uid === litterUid); if (!l) throw new Error("Litter not found.");
    if (!Number.isInteger(l.count) || l.count <= 0) throw new Error("Cannot wean because the number of pups is invalid.");
    if (!Array.isArray(groups) || !groups.length) throw new Error("Say how many males and females go to which cage.");
    let total = 0;
    for (const g of groups) {
      if (!SEX[g.sex] || SEX[g.sex] === "U") throw new Error("Each group needs a sex (male or female).");
      if (!Number.isInteger(g.count) || g.count <= 0) throw new Error("Each group needs a number of pups greater than 0.");
      if (!(g.cageId || "").trim()) throw new Error(`Enter a cage for the ${g.count} ${SEX[g.sex] === "M" ? "male" : "female"} pup${g.count === 1 ? "" : "s"}.`);
      total += g.count;
    }
    if (total !== l.count) throw new Error(total < l.count ? `${l.count - total} of the ${l.count} pups are not assigned to a cage yet.` : `You assigned ${total} pups but the litter has ${l.count}.`);
    const created = [], placed = [];
    for (const g of groups) {
      const id = g.cageId.trim(); let to = cageById(col, id);
      if (!to) { to = makeCage(col, id, c.strain, ""); col.cages.push(to); created.push(id); }
      for (let i = 0; i < g.count; i++) {
        to.mice.push(makeMouse({ tag: "", sex: g.sex, dob: l.dob, genotype: "", fur: l.fur, notes: "", motherTag: l.motherTag, motherUid: l.motherUid, fatherTag: l.fatherTag, fatherUid: l.fatherUid, isNewlyWeaned: true }, to.strain));
      }
      placed.push({ cageId: to.id, sex: SEX[g.sex], count: g.count });
    }
    c.litters = c.litters.filter(x => x !== l);
    return { placed, created };
  });
  /* per-mouse records window: replace the whole record lists */
  const timeOk = s => /^([01]\d|2[0-3]):[0-5]\d$/.test(s || "");
  const byWhen = (a, b) => a.date.localeCompare(b.date) || (a.time || "").localeCompare(b.time || "");   // stable: same minute keeps the order recorded
  function checkWeight(r) {
    if (!isoOk(r.date)) throw new Error("Every weight record needs a valid date.");
    if (r.time && !timeOk(r.time)) throw new Error("A weight time must look like 14:05.");
    if (r.weight === "" || r.weight == null || isNaN(Number(r.weight))) throw new Error("Weights must be numbers.");
  }
  /* a weight record: {date, weight, time?, source?}  — time "HH:MM" (local) and source ("trackpad") are optional; MouseJ's records have neither */
  const cleanWeight = r => ({ date: r.date, weight: String(r.weight), ...(r.time ? { time: r.time } : {}), ...(r.source ? { source: r.source } : {}) });
  /* weigh one or many mice: entries [{uid, weight, date, time, source}] — ONE undo step */
  def("addWeights", "Record weights", (col, entries) => {
    if (!entries || !entries.length) throw new Error("There is no weight to record.");
    const found = entries.map(e => ({ e, loc: needMice(col, [e.uid])[0] }));
    for (const { e } of found) checkWeight(e);
    for (const { e, loc } of found) { loc.mouse.weightRecords.push(cleanWeight(e)); loc.mouse.weightRecords.sort(byWhen); }
    return found.length;
  });
  def("setRecords", "Edit records", (col, uid, rec) => {
    const { mouse } = needMice(col, [uid])[0];
    for (const r of rec.matings || []) if (!isoOk(r.date)) throw new Error("Every mating record needs a valid date.");
    for (const r of rec.weights || []) checkWeight(r);
    for (const r of rec.injections || []) { if (!isoOk(r.date)) throw new Error("Every injection record needs a valid date."); if (!r.name) throw new Error("Every injection needs a name."); }
    if (rec.matings) mouse.matings = rec.matings.map(r => ({ date: r.date, hasPlug: !!r.hasPlug, partners: r.partners || [], partnerUids: r.partnerUids || [] })).sort((a, b) => a.date.localeCompare(b.date));
    if (rec.weights) mouse.weightRecords = rec.weights.map(cleanWeight).sort(byWhen);
    if (rec.injections) mouse.injectionRecords = rec.injections.map(r => ({ date: r.date, name: r.name })).sort((a, b) => a.date.localeCompare(b.date));
  });
  def("setSettings", "Change settings", (col, patch) => { col.settings = { ...(col.settings || {}), ...patch }; });

  /* ---------- derived flags (MouseJ's cage icons) ---------- */
  function flags(col, cage) {
    const s = settings(col), age = m => D.ageDays(m.dob);
    const adults = cage.mice.filter(m => !m.isNewlyWeaned);
    const maxA = cage.litters.length ? s.maxAdultsWithPups : s.maxAdults;
    const matureM = cage.mice.filter(m => m.sex === "M" && (age(m) ?? 0) >= s.maleMatingAge);
    const matureF = cage.mice.filter(m => m.sex === "F" && (age(m) ?? 0) >= s.femaleMatingAge);
    return {
      overcrowded: adults.length > maxA || cage.litters.length > s.maxPupLitters,
      maleFight: matureM.length > 1,
      breeding: matureM.length > 0 && matureF.length > 0,
      infertile: cage.mice.filter(m => m.sex === "F" && (age(m) ?? 0) >= s.infertileAgeMonths * 30.44).length,
      postweanling: cage.mice.filter(m => m.isNewlyWeaned).length,
    };
  }
  ops.flags = flags;

  MH.ops = ops;
})(window.MH = window.MH || {});
