"use strict";
/* "Export ET": the ear tags + genotypes of a cage as plain text for the sticker printer, e.g.

       F2_F_10035-00662
       #1321	 Col2a1cre (Tg/+) - mTmG (Tg/+)
       #1322	 Col2a1cre (Tg/+) - mTmG (Tg/+)

   One block per cage: the full cage number, then one line per mouse = "#" + ear tag, a TAB, a space, the genotype (exactly the characters of the
   example above, so it pastes into the label software as it is). Mice without an ear tag (newly weaned pups) have nothing to print and are left
   out; the window says how many. Several cages are separated by a blank line. */
(function (MH) {
  const { h, overlay, download } = MH.dom;

  const byTag = (a, b) => a.tag.localeCompare(b.tag, undefined, { numeric: true });
  const tagged = c => c.mice.filter(m => (m.tag || "").trim());

  /* pure: cages -> { text, mice, untagged, cages } */
  function format(cages) {
    let mice = 0, untagged = 0;
    const blocks = cages.map(c => {
      const ms = tagged(c).map(m => ({ tag: m.tag.trim(), genotype: (m.genotype || "").trim() })).sort(byTag);
      mice += ms.length; untagged += c.mice.length - ms.length;
      return [c.id, ...ms.map(m => `#${m.tag}\t ${m.genotype}`.replace(/\s+$/, ""))].join("\n");
    });
    return { text: blocks.join("\n\n"), mice, untagged, cages: cages.length };
  }

  function copyText(ta) {
    ta.focus(); ta.select();
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(ta.value).catch(() => document.execCommand("copy"));
    return Promise.resolve(document.execCommand("copy"));
  }

  /* the window */
  function show(cages, title) {
    if (!cages.length) return;
    const f = format(cages), one = cages.length === 1;
    overlay(title || (one ? `Export ear tags + genotypes — cage ${cages[0].short}` : `Export ear tags + genotypes — ${cages.length} cages`), (box, close) => {
      const ta = h("textarea", { class: "et-text", readonly: true, spellcheck: "false", wrap: "off", rows: String(Math.min(24, Math.max(5, f.text.split("\n").length + 1))) });
      ta.value = f.text;
      const copy = h("button", { class: "primary" }, "Copy");
      copy.onclick = async () => { await copyText(ta); copy.textContent = "Copied ✓"; setTimeout(() => { copy.textContent = "Copy"; }, 1800); };
      const note = h("p", { class: "muted small et-note" }, `${f.mice} mice in ${cages.length} cage${one ? "" : "s"}`,
        f.untagged ? ` · ${f.untagged} without an ear tag not listed (add tags with Edit)` : "", " · one line per mouse: #tag, a tab, the genotype.");
      box.append(note, ta, h("div", { class: "form-btns" }, h("button", { onclick: close }, "Close"), h("span", { class: "spacer" }),
        h("button", { onclick: () => download(`ET_genotypes_${one ? "cage" + cages[0].short : cages.length + "cages"}_${MH.dates.todayISO()}.txt`, f.text.replace(/\n/g, "\r\n") + "\r\n", "text/plain") }, "Save .txt…"), copy));
      ta.addEventListener("focus", () => ta.select());
    }, { wide: true });
  }

  MH.labels = { format, show };
})(window.MH = window.MH || {});
