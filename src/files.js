"use strict";
/* Native-host file handling (desktop app only; in a plain browser none of this activates and the old download/upload flow is used).
   The Python side (host/app.py + host/storage.py) does the real work: lock file, atomic save, backups, change detection, recovery copy.
   This module is the UI around it: Open / Save / Save as, the lock banner, read-only mode, recovery prompt, settings, exports. */
(function (MH) {
  const { h, overlay, form } = MH.dom;
  const A = () => (window.pywebview && window.pywebview.api) || null;
  const native = () => !!A();
  const S = () => MH.app.S;
  const st = { info: null, notify: false };
  const base = p => (p || "").split(/[\\/]/).pop();
  const hhmm = d => new Date(d).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const say = t => MH.app.setStatus(t);

  const ready = new Promise(res => {
    if (A()) return res(true);
    window.addEventListener("pywebviewready", () => res(true), { once: true });
    setTimeout(() => res(!!A()), 2500);
  });

  function msgBox(title, text, buttons) {   // buttons: [{label, primary, onclick}]; returns nothing
    overlay(title, (box, close) => {
      box.append(h("p", { style: "white-space:pre-wrap" }, text), h("div", { class: "form-btns" },
        (buttons && buttons.length ? buttons : [{ label: "OK", primary: true }]).map(b => h("button", { class: b.primary ? "primary" : b.danger ? "danger-btn" : "", onclick: () => { close(); if (b.onclick) b.onclick(); } }, b.label))));
    }, { sticky: true });
  }
  /* Safety net: nothing may fail silently. An error from a button handler or from the Python side becomes a visible message
     (before this, a bad file filter made Open/Save do nothing at all and the user saw no explanation). */
  let lastErr = { text: "", at: 0 };
  function reportError(err, where) {
    const text = String((err && err.message) || err || "unknown error");
    if (/read-only/i.test(text)) { say("🔒 " + text.replace(/^Uncaught Error: /, "")); return; }          // already explained by the banner
    const now = Date.now(); if (text === lastErr.text && now - lastErr.at < 5000) return; lastErr = { text, at: now };
    console.error(where, err); say("⚠ " + text);
    if (!document.querySelector(".overlay")) msgBox("Something went wrong", `${text}\n\nYour data is still open here and nothing was changed on disk by this error. If it keeps happening, tell the developer what you clicked.`);
  }
  window.addEventListener("unhandledrejection", e => { reportError(e.reason, "unhandledrejection"); e.preventDefault(); });
  window.addEventListener("error", e => { if (e.message && !/ResizeObserver/.test(e.message)) reportError(e.error || e.message, "error"); });

  const ask = (title, text, okLabel) => new Promise(res => overlay(title, (box, close) => {
    box.append(h("p", { style: "white-space:pre-wrap" }, text), h("div", { class: "form-btns" }, h("button", { onclick: () => { close(); res(false); } }, "Cancel"), h("button", { class: "primary", onclick: () => { close(); res(true); } }, okLabel || "OK")));
  }, { sticky: true }));

  /* ---------- saving ---------- */
  function serialize(stamp) {
    const c = S().colony;
    if (stamp) c.meta = { revision: ((c.meta && c.meta.revision) || 0) + 1, savedAt: new Date().toISOString(), savedBy: (st.info && st.info.user) || "" };
    return JSON.stringify(c, null, 1);
  }
  function afterSave(r, text) {
    if (r.ok) {
      S().dirty = false; MH.app.renderAll(); say(`Saved ${base(S().path)} at ${hhmm(Date.now())}${r.backup ? " · previous version kept in backups" : ""}`); return r;
    }
    if (r.error === "conflict") { conflictDialog(text); return r; }
    if (r.error === "lock_lost" || r.error === "read_only") { S().lockLost = true; setReadOnly(true); say("🔒 You no longer hold the file — it was not saved."); return r; }
    msgBox("Could not save", `${r.message || r.error}\n\nNothing is lost: your changes are still open here${r.kept_locally ? " and a recovery copy was written on this computer" : ""}. Check the drive connection and press Save again.`);
    return r;
  }
  function conflictDialog(text) {
    msgBox("The file changed on the drive", `${base(S().path)} was changed by someone (or another copy of mousePY) after you opened it.\nSaving now would erase their changes. Their version is kept in the backups folder either way.`, [
      { label: "Save as a new file…", primary: true, onclick: () => saveAs() },
      { label: "Overwrite their changes", danger: true, onclick: async () => afterSave(await A().save(S().path, text, true), text) },
      { label: "Reload from drive (drop my changes)", onclick: () => openPath(S().path, { force: true }) },
      { label: "Cancel" }]);
  }
  async function save() {
    if (!native()) return;
    if (S().readOnly) { say("🔒 Read-only: the file is open elsewhere. Use Save as… to keep your own copy."); return; }
    if (!S().path) return saveAs();
    say("Saving…");
    const text = serialize(true);
    return afterSave(await A().save(S().path, text, false), text);
  }
  async function saveAs() {
    if (!native() || !S().colony) return;
    const cur = S().path ? base(S().path) : (S().fileName || "colony").replace(/\.(msj|xml|json)$/i, "") + ".mousehub.json";
    const pk = await A().pick_save(cur);
    if (!pk.ok) return msgBox("Cannot show the Save dialog", pk.message || pk.error);
    const p = pk.path; if (!p) return;   // cancelled
    const text = serialize(true), r = await A().save_as(p, text);
    if (!r.ok) {
      if (r.error === "locked") msgBox("File in use", `${base(p)} is currently open by ${r.holder.user} on ${r.holder.host}. Choose another name or ask them to close it.`);
      else msgBox("Could not save", r.message || r.error);
      return r;
    }
    Object.assign(S(), { path: r.path, fileName: r.name, readOnly: false, holder: null, lockLost: false, dirty: false }); MH.readOnly = false;
    MH.app.renderAll(); say(`Saved ${r.name} at ${hhmm(Date.now())} — you hold the file.`); return r;
  }

  /* ---------- opening ---------- */
  async function openDialog() {
    if (!native()) return;
    const r = await A().pick_open();
    if (!r.ok) return msgBox("Cannot show the Open dialog", r.message || r.error);
    if (r.path) await openPath(r.path);
  }
  async function openPath(path, opts = {}) {
    if (S().dirty && !opts.force && !(await ask("Unsaved changes", "Opening another file discards the changes you have not saved. Continue?", "Discard and open"))) return;
    say(`Opening ${path} …`);
    const r = await A().open_path(path, !!opts.takeOver);
    if (!r.ok) { say(r.message || r.error); msgBox("Cannot open the file", r.message || r.error, [{ label: "Retry", primary: true, onclick: () => openPath(path, opts) }, { label: "Close" }]); return r; }
    await MH.app.openText(r.text, r.name, { path: r.path, kind: r.kind, readOnly: r.read_only, holder: r.holder, force: true, reclaimed: r.reclaimed, sig: r.sig });
    return r;
  }
  async function retry(takeOver, quiet) {   // read-only → try to get the lock again (and reload the latest version)
    const s = S(); if (!native() || !s.path) return;
    if (!quiet && s.dirty && !(await ask("Reload?", "Reloading drops the changes you made while the file was read-only.", "Reload"))) return;
    const r = await A().open_path(s.path, !!takeOver);
    if (!r.ok) { if (!quiet) say(r.message || r.error); return; }
    if (r.read_only) { s.holder = r.holder; renderBanner(); if (!quiet) say(`Still in use by ${r.holder.user}.`); return; }
    s.dirty = false; await MH.app.openText(r.text, r.name, { path: r.path, kind: r.kind, readOnly: false, force: true, sig: r.sig });
    say(`You now hold ${r.name} — reloaded the latest version.`);
  }

  /* ---------- read-only state + banner ---------- */
  function setReadOnly(on) { S().readOnly = on; MH.readOnly = on; document.body.classList.toggle("ro", on); MH.app.renderAll(); }
  function renderBanner() {
    const el = document.getElementById("banner"); if (!el) return;
    el.innerHTML = ""; const s = S();
    if (!native() || !s.colony) { el.hidden = true; return; }
    el.hidden = false; el.className = "banner " + (s.readOnly ? "ro" : "ok");
    const btn = (label, fn, cls) => h("button", { class: "mini " + (cls || ""), onclick: fn }, label);
    if (s.readOnly) {
      const ho = s.holder;
      const why = s.lockLost ? "You lost the lock — someone took over while mousePY could not reach the drive. Your changes are still here; save them as a copy."
        : ho ? `${ho.user} on ${ho.host} has this file open${ho.since ? " since " + hhmm(ho.since) : ""}${ho.stale ? ` — no sign of life for ${Math.round(ho.age / 60)} min (looks stale)` : ""}.` : "This file is open elsewhere.";
      el.append(h("b", null, "🔒 Read-only"), h("span", null, why), h("span", { class: "spacer" }), btn("Retry", () => retry(false)),
        h("label", { class: "kv" }, (() => { const c = h("input", { type: "checkbox" }); c.checked = st.notify; c.onchange = () => { st.notify = c.checked; say(st.notify ? "Will check every 15 s and load the file when it is free." : "Stopped checking."); }; return c; })(), " notify me when it's free"),
        ...(ho && ho.stale ? [btn("Take over", () => retry(true), "danger")] : []), btn("Save as copy…", () => saveAs()));   // (native append() would print a literal "null")
    } else if (s.path) {
      el.append(h("span", null, "📁 ", h("b", null, s.path)), h("span", { class: "muted" }, " · 🔒 you hold the file — teammates can open it read-only"), h("span", { class: "spacer" }),
        s.dirty ? h("span", { class: "muted" }, "unsaved changes") : h("span", { class: "muted" }, "all saved"));
    } else {
      el.append(h("span", null, "📄 Not saved yet — "), h("b", null, "Save"), h("span", { class: "muted" }, " will ask where to put the shared file (an imported .msj is never overwritten)."));
    }
  }

  /* tell Python whether there are unsaved changes (its window-closing handler asks before quitting; it must not call into the page) */
  let lastDirty = false;
  function syncDirty() {
    if (!native() || !S().colony) return;
    const d = !!(S().dirty && !S().readOnly);
    if (d !== lastDirty) { lastDirty = d; A().set_dirty(d); }
  }

  /* ---------- background: lock watch + local recovery copy ---------- */
  async function poll() {
    const s = S(); if (!native() || !s.colony || !s.path) return;
    if (!s.readOnly) { const m = (await A().lock_status())[s.path]; if (m && m.lost) { s.lockLost = true; setReadOnly(true); say("🔒 Lost the lock on the file — save a copy to keep your changes."); } }
    else if (st.notify && !s.lockLost) await retry(false, true);
  }
  async function autosaveNow() { const s = S(); if (native() && s.colony && s.dirty && !s.readOnly) return A().autosave(s.path || "", serialize(false)); }
  async function checkRecovery() {
    if (!native()) return;
    const recs = await A().recoveries(); if (!recs.length) return;
    const r = recs[0], label = r.path ? base(r.path) : "an unsaved file";
    msgBox("Recover unsaved work?", `mousePY found changes to ${label} from ${new Date(r.savedAt).toLocaleString()} that were never saved (the app or the drive stopped first).`, [
      { label: "Recover", primary: true, onclick: () => recover(r) }, { label: "Discard", danger: true, onclick: () => A().discard_recovery(r.key) }, { label: "Decide later" }]);
  }
  async function recover(r) {
    const rec = await A().recovery(r.key); let ctx = { force: true, path: null, dirty: true };
    if (rec.path) {
      const o = await A().open_path(rec.path);
      if (o.ok && o.kind === "mousehub") {
        if (rec.base_sig && o.sig.sha256 === rec.base_sig.sha256) ctx = { force: true, path: o.path, readOnly: o.read_only, holder: o.holder, dirty: !o.read_only, sig: o.sig };
        else { await A().close_file(); say("The file on the drive changed after this copy was made — use Save as… to keep both versions."); }
      }
    }
    await MH.app.openText(rec.text, rec.path ? base(rec.path) : "recovered.json", ctx);
    if (ctx.path === null) { S().dirty = true; MH.app.renderAll(); }
  }

  /* ---------- settings + exports ---------- */
  function settings() {
    if (!native()) return;
    const c = st.info.config, p = S().path, folder = p ? p.replace(/[\\/][^\\/]*$/, "") + (p.includes("\\") ? "\\" : "/") + "backups" : "";
    const n = (v, d) => (v == null || v === "" || isNaN(Number(v)) ? d : Number(v)), scale = !!st.info.scale_possible;
    /* the rack size belongs to the data file (the whole team shares it), not to this computer — offered here only while a file is open and editable */
    const rackOn = !!S().colony && !S().readOnly && !!MH.rack;
    const rackFields = !rackOn ? [] : MH.rack.sizeFields(MH.ops.rackConfig(S().colony)).map((f, i) => ({ ...f,
      label: ["Rack tab: number of racks", "Rack tab: rows per rack (shelves, from the top)", "Rack tab: columns per rack (cages in a row)"][i],
      hint: i === 0 ? "Shared by the whole team: this is saved in the data file (Save), not only on this computer. Rack names, row / column names (A–G, N–T …, from either end) and a different size for one rack: Rack page ▸ “✎ Edit” on that rack." : undefined }));
    form("Settings", [
      { key: "user_name", label: "Your name (teammates see it when you have the file open)", value: c.user_name || st.info.user },
      { key: "smb_url", label: "Mac: smb:// address of the shared drive", value: c.smb_url || "", placeholder: "smb://server/share", hint: "mousePY clicks this link for you when the drive is not connected. Leave empty on Windows." },
      { key: "backup_keep", label: "Old versions to keep (safety backups)", type: "number", min: 5, step: 1, value: c.backup_keep || 40,
        hint: `Each time you save, the version being replaced is copied into a "backups" folder next to the data file${folder ? " (now: " + folder + ")" : ""} — at most one copy per 10 minutes, and always one at the first save after opening. When there are more copies than this number, the oldest are deleted. Raise it to be able to go back further in time; to restore, copy a backup file over the data file.` },
      ...(scale ? [   // Mac trackpad scale: how steady a reading must be before it is recorded by itself, and a correction factor
        { key: "scale_hold_s", label: "Trackpad scale: record by itself after the reading is steady for (seconds)", type: "number", min: 0.5, step: 0.5, value: n(c.scale_hold_s, 3), hint: "Restless mouse? Make it shorter, or press “Record now” in the weighing window." },
        { key: "scale_tol_g", label: "Trackpad scale: “steady” means it moves less than (± grams)", type: "number", min: 0.2, step: 0.1, value: n(c.scale_tol_g, 2) },
        { key: "scale_factor", label: "Trackpad scale: correction factor (1 = trust the trackpad)", type: "number", min: 0.5, step: 0.001, value: n(c.scale_factor, 1),
          hint: "The trackpad reports grams, but check it once: weigh something (e.g. 20 g) on a real scale and on the trackpad; factor = real ÷ trackpad." }] : []),
      ...rackFields],
    v => {
      if (rackOn) MH.rack.applySize({ racks: v.racks, rows: v.rows, cols: v.cols });   // a bad number throws here and is shown in the dialog (nothing is saved then)
      const patch = { user_name: v.user_name, smb_url: v.smb_url, backup_keep: Number(v.backup_keep) || 40 };
      if (scale) Object.assign(patch, { scale_hold_s: n(v.scale_hold_s, 3), scale_tol_g: n(v.scale_tol_g, 2), scale_factor: n(v.scale_factor, 1) || 1 });
      A().set_config(patch).then(info => { st.info = info; MH.app.renderAll(); say("Settings saved."); });
    });
  }
  async function saveText(name, text) {
    const r = await A().save_text(name, text);
    if (r.ok) say(`Saved ${r.path}`); else if (!r.cancelled) msgBox("Could not save", r.message || r.error);
    return r;
  }

  async function init() {
    await ready;
    if (!native()) return;
    st.info = await A().info();
    const ver = document.getElementById("appVer");   // the version sits next to the name in the header (the desktop app knows it; a plain browser page does not)
    if (ver && st.info.version) { ver.textContent = "v" + st.info.version; ver.title = `mousePY version ${st.info.version} · ${st.info.platform === "darwin" ? "Mac" : st.info.platform === "win32" ? "Windows" : st.info.platform}`; ver.hidden = false; }
    if (MH.app && MH.app.setUpcoming) MH.app.setUpcoming(st.info.config.show_upcoming !== false, false);   // the Cages page's "Next 21 days" panel: on unless switched off on this computer
    if (MH.theme) { if (st.info.config.theme) MH.theme.set(st.info.config.theme, false); MH.theme.onChange(m => A().set_config({ theme: m })); }   // theme is remembered per computer (the window keeps no browser storage)
    document.querySelectorAll("[data-native]").forEach(e => { e.hidden = false; });
    document.body.classList.add("native");
    setInterval(() => poll().catch(() => {}), 15000);
    setInterval(() => autosaveNow().catch(() => {}), 30000);
    MH.app.renderAll();
    await checkRecovery();
  }

  const setConfig = patch => (native() ? A().set_config(patch).then(info => { st.info = info; return info; }) : Promise.resolve(null));   // per-computer settings (desktop app only)
  MH.files = { native, ready, init, setConfig, openDialog, openPath, save, saveAs, retry, poll, autosaveNow, checkRecovery, renderBanner, syncDirty, saveText, settings, setReadOnly, msgBox, serialize, state: st,
    lastFile: () => (st.info && st.info.config.last_file) || "" };
})(window.MH = window.MH || {});
