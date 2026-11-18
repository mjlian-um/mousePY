"use strict";
/* Notes tab — a summary of the STRAIN NOTES: the same text as “Strain notes” on the Breeding page (colony.breeding.strains[name].notes), one block per mouseline,
   laid out as a small HTML document that can be printed, copied (headings and bullets survive a paste into Word / e-mail / a doc) or saved as an .html file.
   The notes are edited right here too (✎ Edit notes): it is the same text, so a change shows on the Breeding page and the other way round. No cage / mom lines
   (those stay on the Breeding page's own worksheet) and no purpose text. Only the print option below is remembered (per computer, best effort). */
(function (MH) {
  const D = MH.dates, T = MH.tracker, { h, download } = MH.dom;
  const A = () => MH.app, S = () => MH.app.S, col = () => S().colony, br = () => T.ensureBreeding(col());

  /* ---------- print settings ---------- */
  const OPT_KEY = "mousepy.notesopt", opt = { empty: false };
  let editing = false;
  try { const o = JSON.parse(localStorage.getItem(OPT_KEY) || "{}"); if (typeof o.empty === "boolean") opt.empty = o.empty; } catch (e) { /* storage may be unavailable */ }
  const saveOpt = () => { try { localStorage.setItem(OPT_KEY, JSON.stringify(opt)); } catch (e) { /* ignore */ } };

  /* ---------- the data: every mouseline with its note lines ---------- */
  /* one note per line; a leading “- ” / “•” is dropped (the list adds its own marker), blank lines are skipped */
  const noteLines = text => String(text || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => l.replace(/^[-•*]\s*/, ""));
  const strainNames = () => [...new Set([...col().strains.map(s => s.name), ...Object.keys(br().strains)])].sort((a, b) => a.localeCompare(b));   // note-only mouselines (no cage) count too
  const metaOf = name => (br().strains[name] = br().strains[name] || { purpose: "", notes: "", collapsed: false });   // same record the Breeding page writes (smeta)
  function entries() {   // the search box filters by mouseline name or any words in a note
    const meta = br().strains, s = (S().q || "").toLowerCase();
    return strainNames().map(name => ({ name, raw: (meta[name] || {}).notes || "", lines: noteLines((meta[name] || {}).notes) }))
      .filter(r => !s || (r.name + "\n" + r.lines.join("\n")).toLowerCase().includes(s));
  }
  const picked = r => !S().strain || r.name === S().strain;
  const shown = () => entries().filter(r => picked(r) && (opt.empty || r.lines.length));   // what is printed, copied and saved
  function lines() {   // the left column: how many notes each mouseline has
    const list = entries();
    return { total: list.reduce((a, r) => a + r.lines.length, 0), rows: list.map(r => ({ name: r.name, n: r.lines.length })), tip: n => (n ? `${n} note${n > 1 ? "s" : ""}` : "no notes") };
  }
  const weekOf = () => A().weekOf();   // automatically the next Monday (the Breeding page's box is the same one)
  const title = () => `Strain Notes — Week of ${D.fmtMDY(weekOf())}`;

  /* ---------- the document (what is shown, printed, copied and saved) ---------- */
  function docEl(list) {
    const doc = h("div", { class: "ndoc" }, h("h1", null, title()));
    list.forEach(r => {
      doc.append(h("h2", null, r.name));
      doc.append(r.lines.length ? h("ul", null, r.lines.map(l => h("li", null, l))) : h("p", { class: "none" }, "(no notes)"));
    });
    if (!list.length) doc.append(h("p", { class: "none" }, "No notes to show. Press ✎ Edit notes (right) to write some, or pick another mouseline."));
    return doc;
  }
  /* editing: every mouseline (also those without notes) gets a box with its raw text; each keystroke goes into the strain note itself */
  function editEl(list) {
    const doc = h("div", { class: "ndoc" }, h("h1", null, title()),
      h("p", { class: "none" }, "Editing the strain notes: one note per line. It is the same text as “Strain notes” on the Breeding page. Press ✓ Done editing when you are finished."));
    list.forEach(r => {
      const ta = h("textarea", { class: "nedit", placeholder: "Notes for this mouseline…", rows: String(Math.min(14, Math.max(2, r.raw.split(/\r?\n/).length + 1))), "data-strain": r.name });
      ta.value = r.raw;
      ta.oninput = () => { metaOf(r.name).notes = ta.value; A().markDirty(); A().renderSide(); };
      doc.append(h("h2", null, r.name), ta);
    });
    if (!list.length) doc.append(h("p", { class: "none" }, "No mouseline matches."));
    return doc;
  }
  const docHtml = list => docEl(list).innerHTML;
  const plainText = list => [title(), "", ...list.flatMap(r => [r.name, ...(r.lines.length ? r.lines.map(l => "- " + l) : ["(no notes)"]), ""])].join("\n").replace(/\n+$/, "\n");
  const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const FILE_CSS = `body{font:14px/1.5 Georgia,"Times New Roman",serif;color:#111;max-width:780px;margin:24px auto;padding:0 16px}h1{font-size:20px;margin:0 0 6px}h2{font-size:16px;margin:16px 0 4px;border-bottom:1px solid #111}`
    + `ul{margin:2px 0 6px 12px;padding:0 10px 0 26px;list-style-type:"- "}li{margin:1px 0;padding-left:2px}p.none{margin:2px 0 6px 12px;color:#666}@page{margin:14mm}`;
  const fileHtml = list => `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>${esc(title())}</title><style>${FILE_CSS}</style></head><body>\n${docHtml(list)}\n</body></html>\n`;

  /* ---------- actions ---------- */
  function printNotes() {
    const list = shown(); if (!list.length) { alert("Nothing to print: there are no notes for this selection."); return; }
    const p = document.getElementById("print"); p.innerHTML = ""; p.append(docEl(list)); window.print();
  }
  function saveHtml() {
    const list = shown(); if (!list.length) { alert("Nothing to save: there are no notes for this selection."); return; }
    download(`strain_notes_${D.todayISO()}.html`, fileHtml(list), "text/html"); A().setStatus("Saved the notes as an .html file: open it in any browser to print or copy.");
  }
  /* copy with formatting: the browser's rich clipboard when it allows it, else select a copy of the document and use the ordinary copy command (both keep headings and bullets) */
  async function copyDoc() {
    const list = shown(), html = docHtml(list), text = plainText(list); let how = "";
    if (!list.length) { alert("Nothing to copy: there are no notes for this selection."); return ""; }
    try {
      if (navigator.clipboard && window.ClipboardItem && window.isSecureContext) {
        await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]); how = "rich";
      }
    } catch (e) { how = ""; }
    if (!how) {
      const tmp = h("div", { style: "position:fixed;left:-9999px;top:0;width:700px", class: "paper" }, docEl(list)); document.body.append(tmp);
      const sel = window.getSelection(), range = document.createRange(); range.selectNodeContents(tmp); sel.removeAllRanges(); sel.addRange(range);
      try { how = document.execCommand("copy") ? "selection" : ""; } catch (e) { how = ""; }
      sel.removeAllRanges(); tmp.remove();
    }
    api.lastCopy = { how, html, text };
    A().setStatus(how ? `Copied the notes of ${list.length} mouseline${list.length > 1 ? "s" : ""} — paste into Word, e-mail or a doc and the headings and bullets stay.` : "Could not copy here: use Save .html and copy from that page.");
    return how;
  }
  function csvRows() { return [["Mouseline", "Notes"], ...shown().filter(r => r.lines.length).map(r => [r.name, r.lines.join("\n")])]; }

  /* ---------- the page ---------- */
  function renderMain(main) {
    main.append(h("div", { class: "paper" }, editing ? editEl(entries().filter(picked)) : docEl(shown())));
  }
  function renderRight(r) {
    const wk = h("input", { type: "date", title: "Automatically the next Monday. Pick another date to print another week (until the program is closed); clear the box to go back." }); wk.value = weekOf();
    wk.onchange = () => { A().setWeekOf(wk.value); A().renderAll(); };
    const empty = h("input", { type: "checkbox" }); empty.checked = !!opt.empty; empty.onchange = () => { opt.empty = empty.checked; saveOpt(); A().renderAll(); };
    const copy = h("button", { id: "btnNotesCopy", title: "Copy the notes with their formatting, to paste into Word, an e-mail or a doc" }, "📋 Copy");
    copy.onclick = async () => { if (await copyDoc()) { copy.textContent = "Copied ✓"; setTimeout(() => { copy.textContent = "📋 Copy"; }, 1800); } };
    r.append(h("button", { id: "btnNotesEdit", class: editing ? "primary wide-btn" : "wide-btn", style: "margin:0 0 14px", title: "Write or change the strain notes on this page", onclick: () => { editing = !editing; A().renderAll(); } }, editing ? "✓ Done editing" : "✎ Edit notes"),
      h("h2", { class: "sec" }, "Print settings"),
      h("label", { class: "fld" }, "Week of", wk),
      h("label", { class: "kv nopt" }, empty, " Also list mouselines without notes"),
      h("div", { class: "nbtns" }, h("button", { class: "primary", id: "btnNotesPrint", title: "Print the page as shown", onclick: printNotes }, "🖨 Print"), copy,
        h("button", { id: "btnNotesSave", title: "Save the page as an .html file that any browser can open and print", onclick: saveHtml }, "💾 Save .html…")),
      h("p", { class: "muted small" }, "These are the Strain notes of the Breeding page: a note written here shows there and the other way round. Print, Copy and Save use the page as shown: the mouseline picked on the left, or all of them."),
      h("p", { class: "muted small" }, "Copy keeps headings and bullets when you paste into Word, e-mail or a doc. Save .html makes a file any browser can open, print or copy from."));
  }

  const api = { renderMain, renderRight, lines, csvRows, docHtml, plainText, fileHtml, shown, options: opt, lastCopy: null, resetEdit: () => { editing = false; } };
  MH.notesUI = api;
})(window.MH = window.MH || {});
