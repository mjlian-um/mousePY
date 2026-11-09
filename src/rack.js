"use strict";
/* Rack tab — where every cage stands in the animal room, as an overview: strain, cage number, category (breeding / female / male).
   Every rack has its own name, size and naming of rows and columns (numbers or letters that fill in from where you start, e.g. A–G or N–T, counted from either end);
   see the "racks" block in ops.js for the data. A cage's place is c.slot = {rack,row,col} (positions; the labels are only names for them).
   All changes go through ops (placeCage, setRack …) so they are undoable and saved in the shared file. Cage type colours are the same as in the Cages tab. */
(function (MH) {
  const { h, form, confirmBox, overlay } = MH.dom, O = MH.ops;
  const A = () => MH.app, col = () => MH.app.S.colony;
  const st = { sel: "" };                                    // selected cage id (in a rack or in “Not placed”)

  /* one colour per mouseline (golden-angle hues, in alphabetical order so neighbours differ a lot) */
  function strainColor(name) {
    const c = col(), names = c ? [...new Set([...c.strains.map(s => s.name), ...c.cages.map(x => x.strain)])].sort((a, b) => a.localeCompare(b)) : [];
    const i = Math.max(0, names.indexOf(name));
    return `hsl(${Math.round((i * 137.508) % 360)},62%,48%)`;
  }
  const strainDot = name => h("span", { class: "sdot", style: `--sc:${strainColor(name)}` });
  const typeOf = c => A().TYPES.find(t => t.key === c.type);
  const where = s => O.rackLayout(col()).slotName(s).text;                 // "Rack 2, slot 4A"
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

  /* ---------- actions ---------- */
  function say(msg) { A().setStatus(msg); }
  function refresh() { A().renderAll(); }
  function move(cageId, to) {
    try {
      const c = O.cageById(col(), cageId), r = O.placeCage(col(), cageId, to); st.sel = "";
      A().after(r.swapped ? `Cage ${c.short} ⇄ cage ${(O.cageById(col(), r.swapped) || {}).short || r.swapped}: swapped places` : `Cage ${c.short} → ${where(to)}`, { keepSel: true });
    } catch (e) { say(e.message); }
  }
  function clickSlot(rack, row, column) {
    const c = O.rackLayout(col()).cageAt(rack, row, column);
    if (c) {
      if (!st.sel) st.sel = c.id; else if (st.sel === c.id) st.sel = ""; else return move(st.sel, { rack, row, col: column });
      return refresh();
    }
    if (st.sel) return move(st.sel, { rack, row, col: column });
    say("First click a cage (in a rack, or in “Not placed” on the right), then click an empty place.");
  }
  function autoPlace() {
    try { const r = O.autoPlaceCages(col()); A().after(`Placed ${plural(r.placed, "cage")} in the racks${r.left ? ` — ${r.left} did not fit (make the racks bigger)` : ""}`, { keepSel: true }); }
    catch (e) { say(e.message); }
  }
  function clearAll() {
    confirmBox("Empty the racks?", "Every cage becomes “not placed”. The cages and mice are not changed, and Undo brings the places back.", "Empty the racks", () => {
      try { const n = O.clearRack(col()); st.sel = ""; A().after(`${plural(n, "cage")} taken out of the racks`); } catch (e) { say(e.message); }
    }, true);
  }
  function takeOut(cageId) { try { O.unplaceCage(col(), cageId); A().after("Cage taken out of the rack", { keepSel: true }); } catch (e) { say(e.message); } }
  /* from the Cages tab: show this cage in its rack */
  function show(cageId) {
    st.sel = cageId; A().S.tab = "rack"; A().renderAll();
    const el = document.querySelector(`#main .rcell[data-cage="${CSS.escape(cageId)}"]`); if (el) el.scrollIntoView({ block: "center", inline: "center" });
  }

  /* ---------- rack size for all racks (also offered inside ⚙ Settings) ---------- */
  const sizeFields = cfg => [
    { key: "racks", label: "Number of racks", type: "number", min: 1, step: 1, value: cfg.racks },
    { key: "rows", label: "Rows per rack (shelves, counted from the top)", type: "number", min: 1, step: 1, value: cfg.rows },
    { key: "cols", label: "Columns per rack (cages in a row, counted from the left)", type: "number", min: 1, step: 1, value: cfg.cols,
      hint: "Rows and columns are applied to every rack when you change them. A rack with its own size keeps it if you only change the number of racks; for names, letters and a different size use “✎ Edit” on that rack." }];
  /* apply what a form returned; throws Error(message) for a bad number; does nothing when nothing changed */
  function applySize(v) {
    const cfg = O.rackConfig(col());
    if (Number(v.racks) === cfg.racks && Number(v.rows) === cfg.rows && Number(v.cols) === cfg.cols) return false;
    O.setRackSize(col(), v); A().after(`Racks: ${v.racks} × (${v.rows} rows × ${v.cols} columns)`, { keepSel: true }); return true;
  }
  function setup() {
    if (!col()) return;
    form("Rack size", sizeFields(O.rackConfig(col())), v => { applySize(v); },
      { okLabel: "Save", intro: "The racks as they stand in your room, e.g. 3 racks of 8 rows × 7 columns. Shared by the whole team (saved in the data file). Cages keep their place when you change this; one that no longer fits shows as “not placed” and returns if you make the racks bigger again." });
  }

  /* ---------- one rack: name, size, how rows / columns are named ---------- */
  function editRack(index) {
    const c = col(), lay = O.rackLayout(c), r = lay.racks[index]; if (!r) return;
    overlay(`Rack ${index + 1}: name and labels`, (box, close) => {
      const text = (v, ph, w) => h("input", { type: "text", value: v, placeholder: ph || "", style: w ? `width:${w}px` : "" });
      const num = v => h("input", { type: "number", value: v, min: 1, max: 30, step: 1, style: "width:70px" });
      const sel = (opts, v) => { const s = h("select", null, opts.map(([val, lab]) => h("option", { value: val }, lab))); s.value = v; return s; };
      const name = text(r.name, `Rack ${index + 1}`, 220), rows = num(r.rows), cols = num(r.cols);
      const order = sel([["col-row", "column, then row  (4A)"], ["row-col", "row, then column  (A4)"]], r.slotOrder);
      /* one side (rows or columns): kind, start, own list, direction */
      const side = (label, spec, ends) => {
        const kind = sel([["numbers", "Numbers"], ["letters", "Letters"], ["custom", "My own list"]], spec.kind), start = text(spec.start, "", 70), list = text(spec.list, "e.g. top, middle, bottom", 260);
        const dir = sel([["fwd", `counted from the ${ends[0]}`], ["rev", `counted from the ${ends[1]}`]], spec.reverse ? "rev" : "fwd");
        const startLbl = h("label", { class: "fld rk-in" }, "starts at", start), listLbl = h("label", { class: "fld rk-in" }, "names (separate with commas)", list);
        const sync = () => { startLbl.style.display = kind.value === "custom" ? "none" : ""; listLbl.style.display = kind.value === "custom" ? "" : "none"; start.placeholder = kind.value === "letters" ? "A" : "1"; };
        const get = () => ({ kind: kind.value, start: start.value, list: list.value, reverse: dir.value === "rev" });
        sync();
        return { el: h("div", { class: "rk-side" }, h("h4", null, label), h("div", { class: "rk-line" }, h("label", { class: "fld rk-in" }, "names", kind), startLbl, listLbl, h("label", { class: "fld rk-in" }, "direction", dir))), get, ctl: [kind, start, list, dir], sync };
      };
      const rs = side("Row names (shelves)", r.rowNames, ["top", "bottom"]), cs = side("Column names (positions in a row)", r.colNames, ["left", "right"]);
      const prev = h("div", { class: "rk-prev" }), err = h("div", { class: "form-err" });
      const labels = () => ({ rows: O.rackLabels(rs.get(), Number(rows.value) || r.rows, "Row"), cols: O.rackLabels(cs.get(), Number(cols.value) || r.cols, "Column") });
      const draw = () => {
        rs.sync(); cs.sync(); prev.innerHTML = "";
        try {
          const L = labels(), a = L.cols[0], b = L.rows[0];
          prev.append(h("div", null, h("b", null, "Rows, top → bottom: "), L.rows.join("  ")), h("div", null, h("b", null, "Columns, left → right: "), L.cols.join("  ")),
            h("div", { class: "muted small" }, `The top-left place is “${(name.value.trim() || `Rack ${index + 1}`)}, slot ${order.value === "row-col" ? O.rackJoin(b, a) : O.rackJoin(a, b)}”.`)); err.textContent = "";
        } catch (e) { prev.append(h("span", { class: "muted small" }, "—")); err.textContent = e.message; }
      };
      [name, rows, cols, order, ...rs.ctl, ...cs.ctl].forEach(el => { el.addEventListener("input", draw); el.addEventListener("change", draw); });
      const save = () => {
        try {
          O.setRack(col(), index, { name: name.value, rows: rows.value, cols: cols.value, rowNames: rs.get(), colNames: cs.get(), slotOrder: order.value });
          A().after(`${name.value.trim() || `Rack ${index + 1}`} updated`, { keepSel: true }); close();
        } catch (e) { err.textContent = e.message; }
      };
      box.append(h("p", { class: "muted small" }, "Type only where the names start (A, N, 5 …) — the rest fills in by itself. Counting “from the right / bottom” gives the first name to that end. A cage never moves when you rename; only its label changes."),
        h("div", { class: "rk-line" }, h("label", { class: "fld rk-in" }, "Rack name", name), h("label", { class: "fld rk-in" }, "rows", rows), h("label", { class: "fld rk-in" }, "columns", cols)),
        rs.el, cs.el, h("div", { class: "rk-line" }, h("label", { class: "fld rk-in" }, "A slot is written as", order)),
        h("div", { class: "rk-prevbox" }, h("h4", null, "Preview"), prev), err,
        h("div", { class: "form-btns" }, h("button", { onclick: close }, "Cancel"), h("button", { class: "primary", onclick: save }, "Save")));
      box.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); save(); } });
      draw();
    }, { wide: true });
  }

  /* ---------- drawing ---------- */
  function cellEl(lay, rack, row, column) {
    const c = lay.cageAt(rack, row, column), slot = `${rack},${row},${column}`, here = lay.slotName({ rack, row, col: column }).text;
    if (!c) return h("div", { class: "rcell empty", "data-slot": slot, title: `${here} — empty`, onclick: () => clickSlot(rack, row, column) });
    const t = typeOf(c), dim = !A().passes(c);
    return h("div", { class: `rcell t-${A().COLOR_OF[c.type] || "other"}${dim ? " dim" : ""}${c.id === st.sel ? " sel" : ""}`, "data-slot": slot, "data-cage": c.id, style: `--sc:${strainColor(c.strain)}`,
      title: `${c.id}\n${c.strain} · ${t ? t.label : "?"} · ${A().compText(c)}\n${here}\nDouble-click to open the cage`,
      onclick: () => clickSlot(rack, row, column), ondblclick: () => A().goToCage(c.id) },
      h("span", { class: "rc-bar" }), h("b", { class: "rc-no" }, c.short || c.id), h("span", { class: "rc-st" }, c.strain), h("span", { class: "badge " + (c.prefix || "other") }, t ? t.code : "?"));
  }
  function rackEl(lay, index) {
    const r = lay.racks[index], rack = index + 1, grid = h("div", { class: "rgrid", style: `grid-template-columns:auto repeat(${r.cols},var(--rw))` });
    grid.append(h("span"));
    for (let x = 1; x <= r.cols; x++) grid.append(h("span", { class: "rh" }, r.colLabels[x - 1]));
    for (let y = 1; y <= r.rows; y++) { grid.append(h("span", { class: "rh" }, r.rowLabels[y - 1])); for (let x = 1; x <= r.cols; x++) grid.append(cellEl(lay, rack, y, x)); }
    const used = [...lay.at.keys()].filter(k => k.startsWith(rack + ",")).length;
    return h("div", { class: "rack", "data-rack": rack }, h("div", { class: "rack-hd" }, h("b", null, r.name), h("button", { class: "mini", title: "Rack name, size, how rows and columns are named", onclick: () => editRack(index) }, "✎ Edit"),
      h("span", { class: "spacer" }), h("span", { class: "muted small" }, `${used} of ${r.rows * r.cols} places used`)), grid);
  }
  function renderMain(main) {
    const c = col(), lay = O.rackLayout(c), used = lay.at.size, n = lay.unplaced.length, k = lay.racks.length;
    const same = lay.racks.every(r => r.rows === lay.racks[0].rows && r.cols === lay.racks[0].cols);
    main.append(h("div", { class: "bar top" },
      h("button", { class: "mini", onclick: setup }, "⚙ Rack size…"),
      n ? h("button", { class: "mini primary", title: "put every cage that has no place into the free places, grouped by mouseline", onclick: autoPlace }, `Auto-place ${plural(n, "cage")}`) : null,
      used ? h("button", { class: "mini danger", onclick: clearAll }, "Empty the racks…") : null,
      h("span", { class: "spacer" }),
      h("span", { class: "muted small" }, `${plural(k, "rack")}${same ? ` of ${lay.racks[0].rows} × ${lay.racks[0].cols}` : ""} · ${used} of ${lay.capacity} places used${n ? ` · ${plural(n, "cage")} not placed` : ""}`)));
    main.append(h("div", { class: "muted small rk-hint" }, "Click a cage, then click an empty place to move it (or another cage to swap). Double-click a cage to open it. ✎ Edit on a rack: its name, size and how rows / columns are named (A–G, N–T, 1–7, from either end). Colour = cage type (yellow breeding, red female, blue male); the coloured bar on top = mouseline (see the dots in the list on the left); faded = not matching the filters / search."));
    if (!c.cages.length) { main.append(h("div", { class: "empty" }, "There are no cages yet.")); return; }
    const wrap = h("div", { class: "racks" + (st.sel ? " moving" : "") });
    for (let i = 0; i < k; i++) wrap.append(rackEl(lay, i));
    main.append(wrap);
  }
  function renderRight(r) {
    const c = col(), lay = O.rackLayout(c), sel = st.sel ? O.cageById(c, st.sel) : null; if (!sel) st.sel = "";
    r.append(h("h2", { class: "sec" }, "Selected cage"));
    if (sel) {
      const t = typeOf(sel), loc = lay.locationOf(sel);
      r.append(h("div", { class: "rk-card t-" + (A().COLOR_OF[sel.type] || "other") },
        h("div", null, strainDot(sel.strain), h("b", null, sel.id), "  ", h("span", { class: "badge " + (sel.prefix || "other") }, t ? t.code : "?")),
        h("div", { class: "small" }, sel.strain), h("div", { class: "muted small" }, `${t ? t.label : ""} · ${A().compText(sel)}`),
        h("div", { class: "small", style: "margin-top:4px" }, loc ? loc.text : "Not placed — click an empty place in a rack."),
        h("div", { class: "bar", style: "margin-top:6px" }, h("button", { class: "mini", onclick: () => A().goToCage(sel.id) }, "Open cage"),
          loc ? h("button", { class: "mini", onclick: () => takeOut(sel.id) }, "Take out of rack") : null, h("button", { class: "mini", onclick: () => { st.sel = ""; refresh(); } }, "Deselect"))));
    } else r.append(h("div", { class: "muted small" }, "Click a cage in a rack, or one of the cages below."));
    r.append(h("h2", { class: "sec", style: "margin-top:16px" }, `Not placed (${lay.unplaced.length})`));
    if (!lay.unplaced.length) { r.append(h("div", { class: "muted small" }, "Every cage has a place.")); return; }
    const by = new Map(); lay.unplaced.forEach(x => { if (!by.has(x.strain)) by.set(x.strain, []); by.get(x.strain).push(x); });
    [...by].sort((a, b) => a[0].localeCompare(b[0])).forEach(([strain, list]) => {
      r.append(h("div", { class: "rk-sh" }, strainDot(strain), strain, h("span", { class: "muted small" }, ` ${list.length}`)),
        h("div", { class: "rk-chips" }, list.sort((a, b) => (a.short || "").localeCompare(b.short || "", undefined, { numeric: true })).map(x =>
          h("button", { class: `rk-chip t-${A().COLOR_OF[x.type] || "other"}${x.id === st.sel ? " sel" : ""}${A().passes(x) ? "" : " dim"}`, "data-cage": x.id, title: `${x.id} · ${typeOf(x) ? typeOf(x).label : ""} · ${A().compText(x)}`, onclick: () => { st.sel = st.sel === x.id ? "" : x.id; refresh(); } }, x.short || x.id))));
    });
  }

  /* ---------- file handling ---------- */
  /* re-reading an old .msj replaces the cages: take the rack setup (names, sizes, labels) and the places of cages with the same ID along */
  function carry(old, fresh) {
    if (!old || !fresh) return 0;
    const keep = {}; for (const k of ["racks", "rackCount", "rackRows", "rackCols"]) if (old.settings && old.settings[k] != null) keep[k] = structuredClone(old.settings[k]);
    if (Object.keys(keep).length) fresh.settings = { ...(fresh.settings || {}), ...keep };
    const byId = new Map(old.cages.map(c => [c.id, c])); let n = 0;
    for (const c of fresh.cages) { const o = byId.get(c.id); if (o && o.slot) { c.slot = { ...o.slot }; n++; } }
    return n;
  }
  function csvRows(colony) {
    const lay = O.rackLayout(colony), rows = [["Rack", "Slot", "Row", "Column", "Cage", "Mouseline", "Type", "Mice"]];
    const line = (c, s) => { const r = s ? lay.racks[s.rack - 1] : null; return [r ? r.name : "", s ? lay.slotName(s).slot : "", r ? r.rowLabels[s.row - 1] : "", r ? r.colLabels[s.col - 1] : "", c.id, c.strain, c.type, c.mice.length]; };
    const placed = [...lay.at.values()].sort((a, b) => a.slot.rack - b.slot.rack || a.slot.row - b.slot.row || a.slot.col - b.slot.col);
    placed.forEach(c => rows.push(line(c, c.slot))); lay.unplaced.forEach(c => rows.push(line(c, null)));
    return rows;
  }
  const reset = () => { st.sel = ""; };

  MH.rack = { renderMain, renderRight, setup, editRack, sizeFields, applySize, strainColor, strainDot, show, carry, csvRows, reset, state: st };
})(window.MH = window.MH || {});
