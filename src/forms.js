"use strict";
/* Dialogs for every colony action. Each takes the app state S and an `after(message)` callback that refreshes the screen.
   Dialogs only hold IDs (cage id / mouse uid), never object references, because undo/redo swaps the underlying objects. */
(function (MH) {
  const D = MH.dates, O = MH.ops, { h, form, overlay, confirmBox } = MH.dom;
  const today = () => D.todayISO();
  const SEXES = [{ value: "F", label: "Female" }, { value: "M", label: "Male" }, { value: "U", label: "Unknown" }];
  const FURS = ["Black", "Agouti", "Albino"];
  const plural = (n, w) => `${n} ${n === 1 ? w : w === "mouse" ? "mice" : w + "s"}`;
  const tagOf = m => m.tag || "(no ID)";
  const strainOptions = col => col.strains.map(s => s.name).sort((a, b) => a.localeCompare(b));

  /* ---------- mouselines & cages ---------- */
  function newStrain(S, after) {
    form("New mouseline", [{ key: "name", label: "Mouseline name", required: true, hint: "A mouseline groups cages (a strain / project / cross)." }],
      v => { O.addStrain(S.colony, v.name); after(`Added mouseline ${v.name}`); }, { okLabel: "Add" });
  }
  /* rename a mouseline: its cages, mice, litters, the sacrificed list and the Breeding page's strain notes all follow (one undo step) */
  function editStrain(S, name, after) {
    form("Edit mouseline", [{ key: "name", label: "Mouseline name", value: name, required: true, hint: "Renames it everywhere: its cages, mice, litters, the sacrificed list and its strain notes on the Breeding page." }],
      v => {
        if (v.name === name) return;
        O.renameStrain(S.colony, name, v.name);
        if (S.strain === name) S.strain = v.name;
        if (S.shut.has(name)) { S.shut.delete(name); S.shut.add(v.name); }
        after(`Renamed mouseline ${name} → ${v.name}`);
      }, { okLabel: "Rename" });
  }
  function deleteStrain(S, name, after) {
    const cages = S.colony.cages.filter(c => c.strain === name), mice = cages.reduce((a, c) => a + c.mice.length, 0);
    confirmBox("Delete mouseline", `Delete "${name}" and its ${plural(cages.length, "cage")} (${plural(mice, "mouse")}) permanently? This can be undone with Undo until you close the page.`, "Delete",
      () => { O.deleteStrain(S.colony, name); if (S.strain === name) S.strain = null; S.shut.delete(name); after(`Deleted mouseline ${name}`); }, true);
  }
  function newCage(S, strain, after) {
    const col = S.colony;
    form("New cage", [
      { key: "id", label: "Cage ID", required: true, hint: "Prefix sets the type: B breeding · E timed · F female stock · M male stock · SM stud male. Must be unique." },
      { key: "strain", label: "Mouseline", type: "select", options: strainOptions(col), value: strain || S.strain || strainOptions(col)[0] },
      { key: "notes", label: "Notes", type: "textarea" }],
    v => { const c = O.addCage(col, v); S.open.add(c.id); after(`Added cage ${c.id}`); }, { okLabel: "Add cage" });
  }
  function editCage(S, cageId, after) {
    const col = S.colony, c = O.cageById(col, cageId); if (!c) return;
    form(`Edit cage ${c.short}`, [
      { key: "id", label: "Cage ID", value: c.id, required: true },
      { key: "strain", label: "Mouseline", type: "select", options: strainOptions(col), value: c.strain, hint: "Changing it also moves the mice to the new mouseline." },
      { key: "notes", label: "Notes", type: "textarea", value: c.notes }],
    (v, close) => {
      const patch = { id: v.id, strain: v.strain, notes: v.notes };
      try { O.editCage(col, cageId, patch); S.open.delete(cageId); S.open.add(v.id); after(`Edited cage ${v.id}`); }
      catch (e) {
        if (e.code !== "EXISTS") throw e;
        confirmBox("Merge cages", `Cage ${v.id} already exists. Merge the mice and litters of cage ${c.id} into it?`, "Merge", () => {
          O.editCage(col, cageId, patch, { merge: true }); S.open.add(v.id); after(`Merged cage ${c.id} into ${v.id}`); });
      }
    });
  }
  function deleteCage(S, cageId, after) {
    const c = O.cageById(S.colony, cageId); if (!c) return;
    confirmBox("Delete cage", `Delete cage ${c.id} permanently, including ${plural(c.mice.length, "mouse")} and ${plural(c.litters.length, "litter")} inside it?`, "Delete",
      () => { O.deleteCage(S.colony, cageId); S.open.delete(cageId); after(`Deleted cage ${c.id}`); }, true);
  }

  /* ---------- mice ---------- */
  /* Mother / Father as a picker (mouseline -> ear tag). ms = the mice being edited ([] for a new mouse); a pick is {uid, tag}. */
  const parentField = (col, c, ms, which) => {
    const sex = which === "mother" ? "F" : "M", tk = which + "Tag", uk = which + "Uid";
    const same = ms.length && ms.every(m => m[tk] === ms[0][tk] && (m[uk] || "") === (ms[0][uk] || ""));
    const r = same ? MH.pick.resolve(col, ms[0][tk], ms[0][uk], { sex, strain: c.strain }) : null;
    return { key: which, label: which === "mother" ? "Mother" : "Father", type: "custom",
      widget: MH.pick.widget(col, { sex, strain: c.strain, excludeUid: ms.length === 1 ? ms[0].uid : "", value: r ? [r] : [] }),
      hint: ms.length > 1 && !same ? "These mice differ — leave this untouched to keep each mouse's own." : "" };
  };
  const parentValues = v => ({ motherTag: v.mother[0] ? v.mother[0].tag : "", motherUid: v.mother[0] ? v.mother[0].uid : "", fatherTag: v.father[0] ? v.father[0].tag : "", fatherUid: v.father[0] ? v.father[0].uid : "" });
  const mouseFields = (col, c, m, extra) => [
    { key: "tag", label: "Mouse ID (ear tag)", value: m ? m.tag : "" },
    { key: "sex", label: "Sex", type: "select", options: SEXES, value: m ? m.sex : (O.cageSex(c) || "F"),
      hint: O.cageSex(c) ? `${O.cageSex(c) === "M" ? "Male" : "Female"} cage: only ${O.cageSex(c) === "M" ? "male" : "female"} mice are accepted here.` : "" },
    { key: "dob", label: "Date of birth", type: "date", value: m ? m.dob : today(), required: true },
    { key: "genotype", label: "Genotype", value: m ? m.genotype : "", suggest: [...new Set([...c.mice.map(x => x.genotype), O.settings(col).weanGenotype])].filter(Boolean) },
    { key: "fur", label: "Fur", type: "select", options: FURS, value: m ? m.fur || "Black" : "Black" },
    parentField(col, c, m ? [m] : [], "mother"),
    parentField(col, c, m ? [m] : [], "father"),
    { key: "notes", label: "Notes", type: "textarea", value: m ? m.notes : "" },
  ];
  function newMouse(S, cageId, after) {
    const col = S.colony, c = O.cageById(col, cageId); if (!c) return;
    form(`New mouse in cage ${c.short}`, mouseFields(col, c, null), v => {
      if (v.tag && c.mice.some(m => m.tag === v.tag)) throw new Error(`A mouse with ID ${v.tag} is already in this cage.`);
      const bad = O.sexConflict(c, v.sex); if (bad) throw new Error("⚠ " + bad);   // a male cage takes only males, a female cage only females
      const { mother, father, ...rest } = v;
      O.addMouse(col, cageId, { ...rest, ...parentValues(v) }); after(`Added mouse ${v.tag || "(no ID)"} to cage ${c.short}`);
    }, { okLabel: "Add mouse", wide: true });
  }
  function editMice(S, uids, after) {
    const col = S.colony, locs = uids.map(u => O.locate(col, u)).filter(Boolean); if (!locs.length) return;
    const ms = locs.map(l => l.mouse), c = locs[0].cage, one = ms.length === 1;
    const common = k => (ms.every(m => m[k] === ms[0][k]) ? ms[0][k] : null);   // null = differs
    let fields = mouseFields(col, c, one ? ms[0] : null);
    if (!one) {
      fields = fields.filter(f => f.key !== "tag").map(f => {
        if (f.type === "custom") return parentField(col, c, ms, f.key);
        const cv = common(f.key), mixed = cv === null;
        const opts = f.type === "select" && mixed ? [{ value: "", label: "(multiple values)" }, ...f.options.map(o => (typeof o === "object" ? o : { value: o, label: o }))] : f.options;
        return { ...f, options: opts, value: mixed ? "" : cv, mixed, required: false };
      });
    } else fields = fields.map(f => ({ ...f, mixed: false }));
    const init = Object.fromEntries(fields.map(f => [f.key, f.value]));
    form(one ? `Edit mouse ${tagOf(ms[0])}` : `Edit ${ms.length} mice`, fields, v => {
      const patch = {};
      for (const f of fields) {
        if (f.type === "custom") {                                 // mother / father picker: only if the user touched it
          if (!f.widget.dirty()) continue;
          const p = v[f.key][0]; patch[f.key + "Tag"] = p ? p.tag : ""; patch[f.key + "Uid"] = p ? p.uid : ""; continue;
        }
        if (f.mixed && v[f.key] === "") continue;                 // left as "(multiple)" = unchanged
        if (v[f.key] !== (init[f.key] ?? "")) patch[f.key] = v[f.key];
      }
      if (!Object.keys(patch).length) return;
      if (patch.sex !== undefined) { const bad = O.sexConflict(c, patch.sex); if (bad) throw new Error("⚠ " + bad + " Move the mouse to another cage first, or rename the cage."); }
      O.editMice(col, ms.map(m => m.uid), patch); after(`Edited ${plural(ms.length, "mouse")}`);
    }, { intro: one ? "" : "Only the fields you change are applied to all selected mice.", wide: true });
  }
  function deleteMice(S, uids, after) {
    confirmBox("Delete mouse", `Delete ${plural(uids.length, "mouse")} permanently? (To keep a record, use Sac instead.)`, "Delete", () => { O.deleteMice(S.colony, uids); after(`Deleted ${plural(uids.length, "mouse")}`); }, true);
  }
  function sacMice(S, uids, after) {
    form(`Sacrifice ${plural(uids.length, "mouse")}`, [
      { key: "date", label: "Date of sacrifice", type: "date", value: today(), required: true },
      { key: "reason", label: "Reason", type: "textarea", hint: "Stored in the Archive tab (MouseJ: List of Sacrificed Mice)." }],
    v => { O.sacMice(S.colony, uids, v); S.sel.clear(); after(`Sacrificed ${plural(uids.length, "mouse")} — see Archive`); }, { okLabel: "Sacrifice" });
  }
  function sacLitter(S, cageId, litterUid, after) {
    const c = O.cageById(S.colony, cageId), l = c && c.litters.find(x => x.uid === litterUid); if (!l) return;
    form(`Sacrifice litter of ${l.count} pups`, [
      { key: "date", label: "Date of sacrifice", type: "date", value: today(), required: true }, { key: "reason", label: "Reason", type: "textarea" }],
    v => { O.sacLitter(S.colony, cageId, litterUid, v); after(`Sacrificed litter (${l.count} pups) — see Archive`); }, { okLabel: "Sacrifice" });
  }
  function moveMice(S, uids, after) {
    const col = S.colony, locs = uids.map(u => O.locate(col, u)).filter(Boolean); if (!locs.length) return;
    const from = new Set(locs.map(l => l.cage.id));
    /* the destination is chosen in steps: the cages of the mice's own mouseline first, "Other mouselines" for another one, then the cages of that mouseline */
    const home = locs[0].mouse.strain || locs[0].cage.strain, picker = MH.pick.cageDrill(col, { strain: home, exclude: from.size === 1 ? [...from] : [] });
    form(`Move ${plural(locs.length, "mouse")}`, [
      { key: "to", label: "To cage", type: "custom", widget: picker, hint: "Same mouseline first — “Other mouselines ▸” steps to another mouseline and then to its cages." },
      { key: "newId", label: "…or a new cage ID", hint: "Creates the cage in the same mouseline as the first mouse." }],
    (v, close) => {
      v.to = v.to[0] || "";
      if (!v.to && !v.newId) throw new Error("Choose a cage or enter a new cage ID.");
      const target = v.newId ? null : O.cageById(col, v.to);
      /* a male cage takes only males, a female cage only females (a NEW cage's type comes from the first letters of its number) */
      const dest = target || { id: v.newId.trim(), type: MH.msj.cageType(v.newId.trim()), prefix: MH.msj.cagePrefix(v.newId.trim()) };
      const wrong = locs.filter(l => O.sexConflict(dest, l.mouse.sex));
      if (wrong.length) throw new Error(`⚠ ${O.sexConflict(dest, wrong[0].mouse.sex)} Not allowed: ${wrong.map(l => tagOf(l.mouse)).join(", ")}.`);
      const diff = target && locs.some(l => l.mouse.strain !== target.strain);
      const go = () => { const r = O.moveMice(col, locs.map(l => l.mouse.uid), v.newId ? "" : v.to, v.newId ? { id: v.newId } : null); S.sel.clear(); if (v.newId) S.open.add(v.newId); else S.open.add(v.to); after(`Moved ${plural(r.moved, "mouse")}`); };
      if (diff) confirmBox("Moving to different mouseline", `You are moving mice to cage ${target.id} in "${target.strain}". Their mouseline will change. Continue?`, "Move", go); else go();
    }, { okLabel: "Move" });
  }

  /* ---------- breeding actions ---------- */
  function mate(S, uids, after) {
    const col = S.colony, ms = uids.map(u => O.locate(col, u)).filter(Boolean).map(l => l.mouse);
    const males = ms.filter(m => m.sex === "M"), females = ms.filter(m => m.sex === "F");
    if (!ms.length) { alert("Tick the female — and the male too, if he is in the cage — then press Mate."); return; }
    /* the mice you ticked are filled in; either side can be completed (or changed) from the step-wise lists: the same mouseline first, then other mouselines.
       So a male that lives in another cage does not have to be ticked. */
    const lead = O.locate(col, (females[0] || males[0]).uid), home = lead.mouse.strain || lead.cage.strain, as = m => ({ uid: m.uid, tag: m.tag });
    const fw = MH.pick.widget(col, { sex: "F", strain: home, cage: lead.cage.id, multiple: true, value: females.map(as), placeholder: "+ add a female …" });
    const mw = MH.pick.widget(col, { sex: "M", strain: home, cage: lead.cage.id, multiple: true, value: males.map(as), placeholder: "+ add a male …" });
    const run = (fs, mls, v) => { O.mate(col, mls.map(m => m.uid), fs.map(m => m.uid), v); S.sel.clear(); after(`Mating recorded: ${fs.map(tagOf).join(", ")} × ${mls.map(tagOf).join(", ")}`); };
    form("Mate", [
      { key: "females", label: "Female(s)", type: "custom", widget: fw, required: true },
      { key: "males", label: "Male(s)", type: "custom", widget: mw, required: true, hint: "Several males: the father of the pups stays unclear." },
      { key: "date", label: "Mating date", type: "date", value: today(), required: true },
      { key: "hasPlug", label: "Plug seen", type: "checkbox", hint: "Leave it off for the day the male is put in; tick it on the plug day (the cage and the Breeding card keep both)." }],
    v => {
      if ([...v.females, ...v.males].some(x => !x.uid)) throw new Error("Choose the mice from the lists: an ear tag that is not in the colony cannot be mated.");
      const fs = v.females.map(x => ({ uid: x.uid, tag: x.tag })), mls = v.males.map(x => ({ uid: x.uid, tag: x.tag }));
      if (mls.length > 1) confirmBox("Multiple males selected", "You have selected multiple males. Father lineage for the offspring will be unclear. Do you want to continue?", "Continue", () => run(fs, mls, v));
      else run(fs, mls, v);
    }, { intro: "Female(s) × male(s). The mice you ticked are already filled in.", okLabel: "Record mating", wide: true });
  }
  function newPups(S, cageId, after) {
    const col = S.colony, c = O.cageById(col, cageId); if (!c) return;
    const dams = c.mice.filter(m => m.sex === "F");
    /* the father: her latest mating (when she is the only female in the cage), with a ⚠ + "father is correct" box when that mating is more than 20 days from the DOB */
    const fp = MH.pick.fatherPick(col, { dam: dams.length === 1 ? dams[0] : null, strain: c.strain, cage: c.id, dob: today() }), lastM = fp.suggested.rec;
    form(`New pups in cage ${c.short}`, [
      { key: "motherUid", label: "Mother", type: "select", options: [{ value: "", label: "(unknown)" }, ...dams.map(m => ({ value: m.uid, label: tagOf(m) }))], value: dams.length === 1 ? dams[0].uid : "" },
      { key: "father", label: "Father", type: "custom", widget: fp, hint: lastM ? "Taken from her latest mating — change it if wrong. Leave empty if unknown." : "Pick from the colony. Leave empty if unknown." },
      { key: "count", label: "Number of pups", type: "number", min: 1, step: 1, required: true },
      { key: "dob", label: "Date of birth", type: "date", value: today(), required: true, onchange: iso => fp.setDob(iso) },
      { key: "notes", label: "Notes", type: "textarea" }],
    v => { const { father, ...rest } = v; O.addPups(col, cageId, { ...rest, fatherTag: father[0] ? father[0].tag : "", fatherUid: father[0] ? father[0].uid : "" }); S.open.add(cageId); after(`Added litter of ${v.count} to cage ${c.short}`); }, { okLabel: "Add pups", wide: true });
  }
  function editLitter(S, cageId, litterUid, after) {
    const c = O.cageById(S.colony, cageId), l = c && c.litters.find(x => x.uid === litterUid); if (!l) return;
    const cur = MH.pick.resolve(S.colony, l.fatherTag, l.fatherUid, { sex: "M", strain: c.strain }), fw = MH.pick.widget(S.colony, { sex: "M", strain: c.strain, cage: c.id, value: cur ? [cur] : [] });
    form("Edit litter", [
      { key: "dob", label: "Date of birth", type: "date", value: l.dob, required: true },
      { key: "count", label: "Number of pups", type: "number", min: 1, step: 1, value: l.count, required: true },
      { key: "father", label: "Father", type: "custom", widget: fw }, { key: "notes", label: "Notes", type: "textarea", value: l.notes }],
    v => {
      const { father, ...rest } = v;
      O.editLitter(S.colony, cageId, litterUid, fw.dirty() ? { ...rest, fatherTag: father[0] ? father[0].tag : "", fatherUid: father[0] ? father[0].uid : "" } : rest); after("Edited litter");
    }, { wide: true });
  }
  function deleteLitter(S, cageId, litterUid, after) {
    confirmBox("Delete litter", "Delete this litter permanently? (To keep a record, use Sac.)", "Delete", () => { O.deleteLitter(S.colony, cageId, litterUid); after("Deleted litter"); }, true);
  }

  /* wean: say how many males / females go into which cage(s) — any number of cages. The pups become mice with no ear tag and no genotype
     (add those later with Edit); a cage name that does not exist yet is created. */
  function wean(S, cageId, litterUid, after) {
    const col = S.colony, c = O.cageById(col, cageId), l = c && c.litters.find(x => x.uid === litterUid); if (!l) return;
    if (!(l.count > 0)) { alert("Cannot wean because the number of pups is invalid."); return; }
    const rows = [{ sex: "M", count: "", cageId: "" }, { sex: "F", count: "", cageId: "" }];
    const maleType = x => x.type === "male" || x.type === "stud";
    overlay(`Wean ${plural(l.count, "pup")} — cage ${c.short}, born ${l.dob}`, (box, close) => {
      const list = h("div", { class: "wn-rows" }), sum = h("div", { class: "wn-sum" }), err = h("div", { class: "form-err" });
      const dl = sex => h("datalist", { id: "wn_dl_" + sex }, col.cages.filter(x => (sex === "M" ? maleType(x) : x.type === "female"))
        .sort((a, b) => (a.strain === c.strain ? 0 : 1) - (b.strain === c.strain ? 0 : 1) || a.strain.localeCompare(b.strain) || a.short.localeCompare(b.short, undefined, { numeric: true }))
        .map(x => h("option", { value: x.id, label: `${x.strain} · ${plural(x.mice.length, "mouse")}` })));
      const active = () => rows.filter(r => r.cageId.trim() || String(r.count).trim() !== "");
      /* a blank number means "all the rest" (only if exactly one row is blank) */
      const counts = () => {
        const act = active(), nums = act.map(r => (String(r.count).trim() === "" ? null : Number(r.count)));
        const given = nums.reduce((a, n) => a + (Number.isInteger(n) && n > 0 ? n : 0), 0), blanks = nums.filter(n => n === null).length;
        return act.map((r, i) => (nums[i] === null ? (blanks === 1 ? Math.max(l.count - given, 0) : null) : nums[i]));
      };
      const noteFor = (r, used) => {
        const id = r.cageId.trim(); if (!id) return { t: used ? "Enter the cage these go to." : "", warn: !!used };
        const to = O.cageById(col, id);
        if (!to) {   // a NEW cage takes its type from the number's first letters (F_… female, M_… male): warn when that contradicts the sex of the pups
          const ty = MH.msj.cageType(id), wrong = r.sex === "M" ? ty === "female" : maleType({ type: ty });
          return { t: `New cage — will be created in ${c.strain}.` + (wrong ? ` ⚠ the number starts with “${MH.msj.cagePrefix(id)}”, which makes it a ${ty} cage, but these are ${r.sex === "M" ? "males" : "females"}` : ""), warn: wrong };
        }
        const bits = [`Existing cage · ${plural(to.mice.length, "mouse")}`];
        if (to.strain !== c.strain) bits.push(`⚠ in mouseline "${to.strain}" (the pups will join it)`);
        if (r.sex === "M" && to.type === "female") bits.push("⚠ looks like a female cage");
        if (r.sex === "F" && maleType(to)) bits.push("⚠ looks like a male cage");
        return { t: bits.join(" · "), warn: bits.length > 1 };
      };
      const update = () => {
        const act = active(), cs = counts(); let total = 0;
        cs.forEach(n => { total += Number.isInteger(n) && n > 0 ? n : 0; });
        const left = l.count - total;
        sum.className = "wn-sum " + (left === 0 && cs.every(n => Number.isInteger(n) && n > 0) ? "ok" : "bad");
        sum.textContent = left === 0 ? `All ${plural(l.count, "pup")} assigned ✓` : left > 0 ? `${total} of ${l.count} pups assigned — ${left} left to place` : `${total} assigned — ${-left} more than the litter has`;
        list.querySelectorAll(".wn-row").forEach(el => {
          const r = rows[Number(el.dataset.i)], i = act.indexOf(r), n = i >= 0 ? cs[i] : null, nt = el.querySelector(".wn-note"), x = noteFor(r, i >= 0);
          nt.textContent = x.t; nt.className = "wn-note" + (x.warn ? " wn-warn" : "");
          el.querySelector("input.n").placeholder = i >= 0 && String(r.count).trim() === "" && Number.isInteger(n) ? `rest = ${n}` : "number";
        });
      };
      const draw = () => {
        list.innerHTML = "";
        rows.forEach((r, i) => {
          const sx = h("select", null, h("option", { value: "M" }, "♂ Male"), h("option", { value: "F" }, "♀ Female")); sx.value = r.sex;
          const num = h("input", { class: "n", type: "number", min: 1, step: 1, value: r.count, placeholder: "number" });
          const cg = h("input", { type: "text", list: "wn_dl_" + r.sex, placeholder: "cage no. (type or pick; a new name creates it)", value: r.cageId });
          sx.onchange = () => { r.sex = sx.value; draw(); };
          num.oninput = () => { r.count = num.value; update(); }; cg.oninput = () => { r.cageId = cg.value; update(); };
          list.append(h("div", { class: "wn-row", "data-i": i }, sx, num, cg,
            rows.length > 1 ? h("button", { class: "mini", title: "Remove this cage", onclick: () => { rows.splice(i, 1); draw(); } }, "✕") : h("span"), h("div", { class: "wn-note" })));
        });
        update();
      };
      draw();
      const submit = () => {
        err.textContent = "";
        const act = active(), cs = counts();
        const groups = act.map((r, i) => ({ sex: r.sex, count: cs[i], cageId: r.cageId.trim() }));
        if (!groups.length) { err.textContent = "Enter how many males and females, and their cage numbers."; return; }
        const other = groups.filter(g => { const t = O.cageById(col, g.cageId); return t && t.strain !== c.strain; });
        const go = () => {
          let r; try { r = O.wean(col, cageId, litterUid, groups); } catch (e) { err.textContent = e.message; return; }
          close(); S.open.add(cageId); r.placed.forEach(p => S.open.add(p.cageId));
          const sh = id => id;   // full cage numbers (as on the Cages page)
          after(`Weaned ${plural(l.count, "pup")}: ${r.placed.map(p => `${p.count} ${p.sex === "M" ? "male" : "female"} → ${sh(p.cageId)}`).join(", ")}${r.created.length ? ` (new cage${r.created.length > 1 ? "s" : ""} ${r.created.map(sh).join(", ")})` : ""}`);
        };
        if (other.length) confirmBox("Different mouseline", `Cage ${other[0].cageId} is in another mouseline than this litter (${c.strain}). The pups will take that mouseline. Continue?`, "Wean", go); else go();
      };
      box.append(dl("M"), dl("F"),
        h("p", { class: "muted small" }, "Give the number of males and females and the cage each group goes to. Add more cages if you split them (e.g. two female cages). Leave one number empty to mean “all the rest”. The pups are created without ear tag or genotype — add those later with Edit."),
        list, h("button", { class: "mini", onclick: () => { rows.push({ sex: rows[rows.length - 1].sex, count: "", cageId: "" }); draw(); } }, "+ another cage"),
        sum, err, h("div", { class: "form-btns" }, h("button", { onclick: close }, "Cancel"), h("button", { class: "primary", onclick: submit }, "Wean")));
      box.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); submit(); } });
    }, { wide: true, sticky: true });
  }

  /* ---------- weighing on the Mac trackpad ---------- */
  const lastWeight = m => { const r = (m.weightRecords || [])[(m.weightRecords || []).length - 1]; return r ? `${r.weight} g · ${r.date.slice(5)}${r.time ? " " + r.time : ""}` : ""; };
  const weighLabel = (m, i, n) => `${m.tag ? "#" + m.tag : "no ID" + (n > 1 ? " (" + (i + 1) + ")" : "")} ${m.sex === "F" ? "♀" : m.sex === "M" ? "♂" : "?"}`;
  /* a cage (or the ticked mice of it): weigh them one after the other; each reading goes straight into the mouse's Weight records, stamped with date + time */
  function weighMice(S, cageId, uids, after) {
    const col = S.colony, c = O.cageById(col, cageId); if (!c) return;
    const mice = uids && uids.length ? c.mice.filter(m => uids.includes(m.uid)) : c.mice;
    if (!mice.length) return;
    MH.weigh.weigh({
      title: `Weigh on trackpad — cage ${c.short}`,
      items: mice.map((m, i) => ({ key: m.uid, label: weighLabel(m, i, mice.length), sub: lastWeight(m) })),
      commit: (it, e) => {
        O.addWeights(col, [{ uid: it.key, ...e }]);
        const refresh = msg => { try { after(msg, { keepSel: true }); } catch (err) { console.error(err); } };   // the weight is stored even if redrawing the page behind fails
        refresh(`${it.label}: ${e.weight} g recorded (${e.date} ${e.time})`);
        return () => { O.history.undo(col); refresh(`Undid the weight of ${it.label}`); };
      },
    });
  }

  /* per-mouse Record window: mating / weight / injection grids */
  function records(S, uid, after) {
    const col = S.colony, loc = O.locate(col, uid); if (!loc) return; const m = loc.mouse;
    const st = { matings: structuredClone(m.matings), weights: structuredClone(m.weightRecords), injections: structuredClone(m.injectionRecords) };
    overlay(`Records — ${tagOf(m)} (cage ${loc.cage.short})`, (box, close) => {
      const body = h("div"), err = h("div", { class: "form-err" });
      const section = (title, list, cols, blank, extra) => {
        const tb = h("tbody");
        list.forEach((r, i) => tb.append(h("tr", null, cols.map(cd => {
          if (cd.type === "partners") {   // mating partners: pick males from the colony (mouseline -> ear tag) so the family tree is stored, not just a typed number
            const same = (r.partnerUids || []).length === (r.partners || []).length;
            const val = (r.partners || []).map((t, k) => MH.pick.resolve(col, t, same ? r.partnerUids[k] : "", { sex: "M", strain: m.strain })).filter(Boolean);
            const w = MH.pick.widget(col, { sex: "M", strain: m.strain, cage: loc.cage.id, multiple: true, value: val, onchange: v => { r.partners = v.map(x => x.tag); r.partnerUids = v.map(x => x.uid); } });
            return h("td", null, w.el);
          }
          const inp = h("input", { type: cd.type === "checkbox" ? "checkbox" : cd.type === "date" ? "date" : cd.type === "time" ? "time" : "text", placeholder: cd.ph || "", style: cd.w ? `width:${cd.w}px` : "" });
          if (cd.ro) { inp.readOnly = true; inp.tabIndex = -1; inp.title = cd.ro; }
          const get = () => cd.get ? cd.get(r) : r[cd.key];
          if (cd.type === "checkbox") inp.checked = !!get(); else inp.value = get() ?? "";
          inp.oninput = inp.onchange = () => { const v = cd.type === "checkbox" ? inp.checked : inp.value; if (cd.set) cd.set(r, v); else r[cd.key] = v; };
          return h("td", null, inp);
        }), h("td", null, h("button", { class: "mini", onclick: () => { list.splice(i, 1); draw(); } }, "✕")))));
        return h("div", null, h("h4", { class: "sec" }, title), list.length ? h("table", { class: "tbl" }, h("thead", null, h("tr", null, [...cols.map(c => c.label), ""].map(x => h("th", null, x)))), tb) : h("div", { class: "muted small" }, "No records."),
          h("button", { class: "mini", onclick: () => { list.push(blank()); draw(); } }, "+ add"), extra || null);
      };
      /* ⚖ button of the Weight records: weigh this mouse on the trackpad and add the reading as a new row (saved with “Save records”) */
      const trackpadBtn = () => !(MH.scale && MH.scale.possible()) ? null : h("button", { class: "mini", title: "measure the weight with the Mac trackpad", onclick: () => {
        MH.weigh.weigh({ title: `Weigh on trackpad — ${tagOf(m)}`, items: [{ key: uid, label: tagOf(m), sub: lastWeight(m) }],
          commit: (it, e) => { const row = { date: e.date, time: e.time, weight: e.weight, source: e.source }; st.weights.push(row); draw(); return () => { st.weights.splice(st.weights.indexOf(row), 1); draw(); }; } });
      } }, "⚖ from trackpad");
      const draw = () => { body.innerHTML = ""; body.append(
        section("Mating records", st.matings, [{ key: "date", label: "Date", type: "date" }, { label: "Partner male(s)", type: "partners" }, { key: "hasPlug", label: "Plug", type: "checkbox" }], () => ({ date: today(), hasPlug: false, partners: [], partnerUids: [] })),
        section("Weight records", st.weights, [{ key: "date", label: "Date weighed", type: "date" }, { key: "time", label: "Time", type: "time", w: 92 }, { key: "weight", label: "Weight (g)", w: 80 },
          { key: "source", label: "Via", w: 70, ro: "how the weight was measured" }], () => ({ date: today(), time: D.nowHM(), weight: "" }), trackpadBtn()),
        section("Injection records", st.injections, [{ key: "date", label: "Date", type: "date" }, { key: "name", label: "Injection", w: 180 }], () => ({ date: today(), name: "" }))); };
      draw();
      box.append(body, err, h("div", { class: "form-btns" }, h("button", { onclick: close }, "Cancel"), h("button", { class: "primary", onclick: () => {
        try { O.setRecords(col, uid, st); } catch (e) { err.textContent = e.message; return; } close(); after(`Updated records of ${tagOf(m)}`); } }, "Save records")));
    }, { wide: true, sticky: true });
  }

  /* ---------- archive (sacrificed list) ---------- */
  function restoreSac(S, uids, after) {
    const n = uids.length;
    confirmBox("Restore", `Restore ${plural(n, "mouse")} to ${n === 1 ? "its" : "their"} original cage?`, "Restore", () => { O.restoreSac(S.colony, uids); S.asel.clear(); after(`Restored ${plural(n, "mouse")}`); });
  }
  function editSac(S, uid, after) {
    const e = S.colony.archive.find(x => x.uid === uid); if (!e) return;
    form(`Edit sacrifice record ${e.tag || "(no ID)"}`, [
      { key: "sacDate", label: "Date of sacrifice", type: "date", value: e.sacDate, required: true }, { key: "reason", label: "Reason", type: "textarea", value: e.reason }],
    v => { O.editSac(S.colony, uid, v); after("Edited sacrifice record"); });
  }
  function cleanUp(S, after) {
    form("Clean up sacrificed list", [{ key: "before", label: "Delete all records before", type: "date", value: `${new Date().getFullYear() - 1}-01-01`, required: true }],
      (v, close) => {
        const n = S.colony.archive.filter(e => e.sacDate && e.sacDate < v.before).length;
        if (!n) throw new Error("No records before that date.");
        confirmBox("Clean up", `Permanently delete ${plural(n, "record")} from before ${v.before}?`, "Delete", () => { O.cleanUpSac(S.colony, v.before); S.asel.clear(); after(`Cleaned up ${plural(n, "record")}`); }, true);
      }, { okLabel: "Continue" });
  }

  MH.forms = { newStrain, editStrain, deleteStrain, newCage, editCage, deleteCage, newMouse, editMice, deleteMice, sacMice, sacLitter, moveMice, mate, newPups, editLitter, deleteLitter, wean, weighMice, lastWeight, records, restoreSac, editSac, cleanUp };
})(window.MH = window.MH || {});
