"""End-to-end self-test: the REAL native window (WebView2 / WKWebView) + the REAL JavaScript + the REAL Python storage.
Run:  python host/app.py --selftest        (opens a hidden window, uses a temp folder, exits with 0 when everything passed)."""
from __future__ import annotations

import json
import os
import re
import shutil
import sys
import tempfile
import time
from pathlib import Path

import storage

EXIT_CODE = 1
HERE = Path(__file__).resolve().parent
MSJ = Path(os.environ.get("MOUSEPY_TEST_MSJ") or HERE.parent.parent / "2026-11.msj")   # your real file (read only); the test saves its own copies in a temp folder


def msj_cage_count() -> int:
    """How many cages the file really holds, counted straight from its XML (one <Cage ...> element each), independent of mousePY's own reader.
    Used instead of a hard-coded number so the test does not break every time the data file is replaced."""
    import re
    return len(re.findall(r"<Cage ", MSJ.read_text(encoding="utf-8-sig", errors="replace")))


class FakeGui:
    """Stands in for the lowest layer only (the OS file dialog, which needs a human). Everything above it is the real pywebview code, so a bad
    filter / argument is rejected here exactly as on a user's computer. Records the arguments it was given."""

    def __init__(self, real, api):
        self._real, self._api = real, api
        self.calls = []

    def __getattr__(self, name):
        return getattr(self._real, name)

    def create_file_dialog(self, dialog_type, directory, allow_multiple, save_filename, file_types, uid):
        import webview
        kind = "save" if dialog_type == webview.FileDialog.SAVE else "open"
        self.calls.append({"kind": kind, "directory": directory, "save_filename": save_filename, "file_types": tuple(file_types)})
        ans = (self._api._test or {}).get(kind)
        p = ans.pop(0) if isinstance(ans, list) and ans else None
        return (p,) if p else None


def run_js(window, body, timeout=60):
    """Run an async JS body that fills R; return R (or raise with the JS error)."""
    window.evaluate_js("window.__st = null; (async () => { try { const R = {}; " + body + "\n; window.__st = R; } catch (e) { window.__st = { __error: String(e && e.stack || e) }; } })(); 0")
    end = time.time() + timeout
    while time.time() < end:
        r = window.evaluate_js("window.__st")
        if r is not None:
            if "__error" in r:
                raise RuntimeError("JS: " + r["__error"])
            return r
        time.sleep(0.15)
    raise TimeoutError("JS flow did not finish: " + body[:80])


def run(window, api):
    global EXIT_CODE
    results = []

    def check(name, cond, detail=""):
        results.append((name, bool(cond), "" if cond else f"  <-- {detail}"))
        if os.environ.get("MOUSEPY_SELFTEST_VERBOSE"):   # progress while it runs (a stuck step is then easy to find)
            print(("PASS  " if cond else "FAIL  ") + name + ("" if cond else f"  <-- {detail}"), flush=True)

    tmp = Path(tempfile.mkdtemp(prefix="mousepy_selftest_"))
    share = tmp / "share"
    share.mkdir()
    try:
        end = time.time() + 40
        while time.time() < end and not window.evaluate_js("!!(window.MH && MH.files && MH.files.state && MH.files.state.info)"):
            time.sleep(0.3)
        check("native bridge is up in the real window", window.evaluate_js("MH.files.native() && MH.files.state.info.native"), "bridge not ready")
        if not MSJ.exists():
            results.append(("SKIPPED: 2026-11.msj not found next to the project", True, ""))
            raise SystemExit

        f1, f2, exp = share / "colony.mousepy.json", share / "second.mousepy.json", tmp / "export.csv"
        fake = FakeGui(window.gui, api)
        window.gui = fake
        g = type(api).pick_open.__globals__   # the module namespace Api runs in (it is "__main__" when started as  python host/app.py)
        api._test = {"save": [str(f1)], "open": [str(MSJ)]}

        # --- A0: the Open button itself (button -> JS -> Python -> pywebview's real dialog validation -> our file)
        r = run_js(window, """
            document.getElementById('btnOpen').click();
            for (let i = 0; i < 60 && !(MH.app.S.colony && MH.app.S.colony.cages.length); i++) await new Promise(r => setTimeout(r, 200));
            R.cages = MH.app.S.colony ? MH.app.S.colony.cages.length : 0; R.overlay = !!document.querySelector('.overlay');""")
        check("the Open button shows the native dialog (valid file filter) and loads the chosen file", r["cages"] == msj_cage_count() and not r["overlay"] and fake.calls and fake.calls[0]["kind"] == "open"
              and fake.calls[0]["file_types"] == tuple(g["TYPES"]), (r, fake.calls))
        r = run_js(window, "const x = await window.pywebview.api.pick_open(); R.ok = x.ok; R.path = x.path;")
        check("cancelling the Open dialog is not an error", r["ok"] is True and r["path"] is None, r)

        # a broken filter must be REPORTED, not swallowed (this is what hid the original bug)
        good = g["TYPES"]
        g["TYPES"] = ("Bad / filter (*.json)",)
        try:
            r = run_js(window, """
                document.getElementById('btnOpen').click(); await new Promise(r => setTimeout(r, 900));
                const ov = document.querySelector('.overlay'); R.title = ov && ov.querySelector('h3') && ov.querySelector('h3').textContent; R.text = ov ? ov.innerText : '';
                if (ov) [...ov.querySelectorAll('button')].forEach(b => b.click());""")
        finally:
            g["TYPES"] = good
        check("a failing native dialog is shown to the user instead of doing nothing", r["title"] == "Cannot show the Open dialog" and "not a valid file filter" in r["text"], r)
        run_js(window, "const o = document.querySelector('.overlay'); if (o) o.remove(); R.x = 1;")

        # --- A: import the real .msj, edit, Save -> asks where (Save as), file + lock appear on the "share"
        r = run_js(window, f"""
            await MH.files.openPath({json.dumps(str(MSJ))});
            R.cages = MH.app.S.colony.cages.length; R.pathAfterMsj = MH.app.S.path; R.dirty0 = MH.app.S.dirty;
            const cid = MH.app.S.colony.cages.find(c => c.type === 'female').id;
            MH.ops.addMouse(MH.app.S.colony, cid, {{tag: 'ST1', sex: 'F', dob: '2026-09-01', genotype: 'WT'}}); MH.app.after('selftest edit');
            R.dirty1 = MH.app.S.dirty; R.cid = cid;
            R.bannerBefore = document.getElementById('banner').innerText;
            document.getElementById('btnSave').click();          // the real Save button: no path yet -> native Save dialog -> file written
            for (let i = 0; i < 40 && !MH.app.S.path; i++) await new Promise(r => setTimeout(r, 150));
            await new Promise(r => setTimeout(r, 300));
            R.path = MH.app.S.path; R.dirty2 = MH.app.S.dirty; R.banner = document.getElementById('banner').innerText; R.overlay = !!document.querySelector('.overlay');""")
        check("real .msj opens in the native window (as many cages as the file holds, counted from its XML) and has no save path yet", (r["cages"], r["pathAfterMsj"], r["dirty0"]) == (msj_cage_count(), None, False), r)
        check("the banner warned 'Not saved yet' before, and is gone after Save", "Not saved yet" in r["bannerBefore"] and "Not saved yet" not in r["banner"] and not r["overlay"], r)
        check("Save on an imported .msj asks where, writes the file, takes the lock", f1.exists() and Path(str(f1) + ".lock").exists() and r["path"] == str(f1) and r["dirty2"] is False, r)
        saved = json.loads(f1.read_text(encoding="utf-8"))
        check("saved file is mousePY JSON (format \"mousepy\") with who/when stamped in", saved["format"] == "mousepy" and saved["meta"]["revision"] == 1 and saved["meta"]["savedBy"], saved.get("meta"))
        check("the added mouse is in the saved file", any(m["tag"] == "ST1" for c in saved["cages"] for m in c["mice"]))
        check("banner shows the path and that you hold the file", str(f1) in r["banner"] and "you hold the file" in r["banner"], r["banner"])
        lock = json.loads(Path(str(f1) + ".lock").read_text())
        check("lock file names you and this computer", lock["user"] == api._cfg.user and lock["app"] == "mousePY", lock)

        # --- B: second edit + plain Save in place (no dialog), revision increments, nothing left behind
        r = run_js(window, """
            const S = MH.app.S; MH.ops.addMouse(S.colony, S.colony.cages.find(c => c.type === 'female').id, {tag: 'ST2', sex: 'M', dob: '2026-09-01'}); MH.app.after('2');
            await MH.files.save(); await new Promise(r => setTimeout(r, 300)); R.dirty = S.dirty; R.status = document.getElementById('status').textContent;""")
        saved = json.loads(f1.read_text(encoding="utf-8"))
        check("second Save writes in place (revision 2, no new dialog)", saved["meta"]["revision"] == 2 and any(m["tag"] == "ST2" for c in saved["cages"] for m in c["mice"]) and r["dirty"] is False, r)
        check("no temp files left on the share", not list(share.glob(".*tmp*")))

        # --- B2: Ctrl+S saves (even while a text box has the focus)
        r = run_js(window, """
            const S = MH.app.S; MH.ops.addMouse(S.colony, S.colony.cages.find(c => c.type === 'female').id, {tag: 'ST4', sex: 'F', dob: '2026-09-01'}); MH.app.after('ctrl+s');
            R.dirtyBefore = S.dirty; document.getElementById('q').focus();
            window.dispatchEvent(new KeyboardEvent('keydown', {key: 's', ctrlKey: true, bubbles: true, cancelable: true}));
            await new Promise(r => setTimeout(r, 800)); R.dirtyAfter = S.dirty;""")
        saved = json.loads(f1.read_text(encoding="utf-8"))
        check("Ctrl+S saves in place (revision 3), even with the search box focused", r["dirtyBefore"] and not r["dirtyAfter"] and saved["meta"]["revision"] == 3 and any(m["tag"] == "ST4" for c in saved["cages"] for m in c["mice"]), r)

        # --- C: a teammate holds the second file -> opens read-only; edits are refused; lock released by closing the first file
        shutil.copy(f1, f2)
        ben = storage.FileLock(f2, user="Ben", host="LAB-PC-2")
        check("teammate takes the lock on file 2", ben.acquire()["ok"])
        sha_before = storage.sha256_file(f2)
        r = run_js(window, f"""
            await MH.files.openPath({json.dumps(str(f2))});
            const S = MH.app.S; R.ro = S.readOnly; R.holder = S.holder && S.holder.user; R.banner = document.getElementById('banner').innerText;
            R.saveDisabled = document.getElementById('btnSave').disabled;
            try {{ MH.ops.addMouse(S.colony, S.colony.cages[0].id, {{tag: 'NOPE', sex: 'F', dob: '2026-09-01'}}); R.edit = 'allowed'; }} catch (e) {{ R.edit = e.message; }}
            await MH.files.save(); R.dirty = S.dirty;""")
        check("file held by Ben opens read-only and names Ben", r["ro"] is True and r["holder"] == "Ben" and "Ben" in r["banner"] and "Read-only" in r["banner"], r)
        check("read-only: Save disabled, edits refused with a clear message", r["saveDisabled"] is True and "read-only" in r["edit"] and r["dirty"] is False, r)
        check("read-only: file on the share untouched", storage.sha256_file(f2) == sha_before)
        check("opening another file released our lock on the first one", not Path(str(f1) + ".lock").exists())
        ben.release()
        r = run_js(window, "await MH.files.retry(false, true); const S = MH.app.S; R.ro = S.readOnly; R.banner = document.getElementById('banner').innerText;")
        check("when Ben closes it, Retry gets the lock and reloads", r["ro"] is False and "you hold the file" in r["banner"] and json.loads(Path(str(f2) + ".lock").read_text())["user"] == api._cfg.user, r)

        # --- D: someone changes the file behind our back -> conflict dialog, overwrite keeps their version in backups/
        f2.write_text(json.dumps({**json.loads(f2.read_text(encoding="utf-8")), "external_marker": "TEAMMATE"}), encoding="utf-8")
        r = run_js(window, """
            const S = MH.app.S; MH.ops.addMouse(S.colony, S.colony.cages.find(c => c.type === 'female').id, {tag: 'ST3', sex: 'F', dob: '2026-09-01'}); MH.app.after('3');
            await MH.files.save(); await new Promise(r => setTimeout(r, 400));
            const ov = document.querySelector('.overlay h3'); R.title = ov && ov.textContent; R.dirty = S.dirty;""")
        check("changed-on-drive save is refused with a conflict dialog", r["title"] == "The file changed on the drive" and r["dirty"] is True and "TEAMMATE" in f2.read_text(encoding="utf-8"), r)
        run_js(window, "[...document.querySelectorAll('.overlay button')].find(b => b.textContent.startsWith('Overwrite')).click(); await new Promise(r => setTimeout(r, 800));")
        bak = list((share / "backups").glob("second.mousepy_*.json"))
        check("overwrite works and the teammate's version is kept in backups/", "TEAMMATE" not in f2.read_text(encoding="utf-8") and any("TEAMMATE" in b.read_text(encoding="utf-8") for b in bak), bak)

        # --- E: lock taken over while we were away -> next poll flips to read-only and offers Save as copy
        sess = api._sessions[str(f2)]
        storage.atomic_write(Path(str(f2) + ".lock"), json.dumps({"token": "someone-else", "user": "Cara", "host": "LAB-PC-3", "pid": 1, "app": "mousePY", "since": "2026-11-06T12:00:00+00:00"}).encode())
        if not sess.lock.heartbeat():
            sess.lost = True
        r = run_js(window, "await MH.files.poll(); const S = MH.app.S; R.ro = S.readOnly; R.lost = S.lockLost; R.banner = document.getElementById('banner').innerText; R.saveDisabled = document.getElementById('btnSave').disabled;")
        check("lost lock is detected: read-only, 'you lost the lock', Save as copy offered", r["ro"] and r["lost"] and "lost the lock" in r["banner"] and "Save as copy" in r["banner"] and r["saveDisabled"], r)
        os.unlink(str(f2) + ".lock")

        # --- F: local recovery copy: autosave while dirty, offered on next start, restores the unsaved edit
        r = run_js(window, f"""
            await MH.files.openPath({json.dumps(str(f2))}, {{force: true}});
            const S = MH.app.S; R.ro = S.readOnly;
            MH.ops.addMouse(S.colony, S.colony.cages.find(c => c.type === 'female').id, {{tag: 'UNSAVED9', sex: 'F', dob: '2026-09-01'}}); MH.app.after('4');
            await MH.files.autosaveNow();""")
        check("autosave keeps a recovery copy of unsaved work on THIS computer", len(storage.autosave_list()) == 1 and not r["ro"], storage.autosave_list())
        check("the page reports 'unsaved changes' to Python (used by the quit-without-saving prompt)", api._dirty is True, api._dirty)
        r = run_js(window, """
            await MH.files.checkRecovery(); await new Promise(r => setTimeout(r, 300));
            R.title = (document.querySelector('.overlay h3') || {}).textContent;
            [...document.querySelectorAll('.overlay button')].find(b => b.textContent === 'Recover').click(); await new Promise(r => setTimeout(r, 1200));
            const S = MH.app.S; R.has = S.colony.cages.some(c => c.mice.some(m => m.tag === 'UNSAVED9')); R.dirty = S.dirty; R.ro = S.readOnly;""")
        check("recovery prompt offered and restores the unsaved edit (still unsaved, file still locked by us)", r["title"] == "Recover unsaved work?" and r["has"] and r["dirty"] and not r["ro"], r)
        run_js(window, "await MH.files.save(); await new Promise(r => setTimeout(r, 400));")
        check("saving after recovery clears the recovery copy", storage.autosave_list() == [] and "UNSAVED9" in f2.read_text(encoding="utf-8"), storage.autosave_list())
        check("…and the unsaved-changes flag goes back to false", api._dirty is False, api._dirty)

        # --- G: exports go through the native Save dialog (not the browser Downloads folder); settings round-trip
        api._test["save"] = [str(exp)]
        run_js(window, "MH.dom.download('mice.csv', 'a,b\\n1,2'); await new Promise(r => setTimeout(r, 600));")
        check("CSV/ICS export writes where the native dialog says", exp.exists() and exp.read_text(encoding="utf-8") == "a,b\n1,2", exp.exists())
        r = run_js(window, "const i = await window.pywebview.api.set_config({user_name: 'Selftest Anna', smb_url: 'smb://srv/lab'}); R.user = i.user; R.smb = i.config.smb_url;")
        check("settings (name, smb address) are stored per computer", (r["user"], r["smb"]) == ("Selftest Anna", "smb://srv/lab"), r)

        r = run_js(window, """
            MH.theme.set('dark'); await new Promise(r => setTimeout(r, 500)); R.a1 = document.documentElement.dataset.theme; R.bg1 = getComputedStyle(document.body).backgroundColor;
            MH.theme.set('light'); await new Promise(r => setTimeout(r, 500)); R.a2 = document.documentElement.dataset.theme; R.bg2 = getComputedStyle(document.body).backgroundColor;""")
        check("light / dark theme switch works in the real window and is remembered per computer", r["a1"] == "dark" and r["a2"] == "light" and r["bg1"] != r["bg2"] and api._cfg.data["theme"] == "light", (r, api._cfg.data.get("theme")))

        r = run_js(window, "MH.files.settings(); await new Promise(r => setTimeout(r, 300)); const ov = document.querySelector('.overlay'); R.text = ov ? ov.innerText : ''; if (ov) ov.remove(); R.x = 1;")
        check("Settings explains what 'old versions to keep' means and names the real backups folder", "Old versions to keep" in r["text"] and "oldest are deleted" in r["text"] and str(f2.parent / "backups") in r["text"], (str(f2.parent / "backups"), r["text"]))

        # --- H: weighing on the trackpad (a SIMULATED trackpad; the real one needs a Mac). Real window + real JS + real polling through the bridge.
        r = run_js(window, """
            const api = window.pywebview.api, S = MH.app.S;
            MH.files.state.info = await api.set_config({scale_hold_s: 1, scale_tol_g: 2, scale_factor: 1});     // short hold so the test is quick
            const cage = S.colony.cages.find(c => c.mice.length >= 2 && c.mice.every(m => m.tag));
            R.cid = cage.id; R.uids = cage.mice.slice(0, 2).map(m => m.uid); R.possible = MH.scale.possible();
            S.open.add(cage.id); MH.app.renderAll();
            const btn = [...document.querySelectorAll('.cage[data-cage] .detail .bar .mini')].find(b => b.textContent === '⚖ Weigh');
            R.hasButton = !!btn; R.weightHeader = [...document.querySelectorAll('.cage[data-cage] .detail th')].some(t => t.textContent === 'Weight');
            btn.click(); await new Promise(r => setTimeout(r, 900));
            const ov = document.querySelector('.overlay'); R.title = ov && ov.querySelector('h3').textContent; R.sim = ov && /SIMULATED/.test(ov.innerText) && ov.querySelector('.wg-sim').style.display !== 'none';
            R.rows = ov ? ov.querySelectorAll('.wg-list tbody tr').length : 0; R.step0 = ov && ov.querySelector('.wg-step').textContent;""")
        check("the cage has a ⚖ Weigh button and a Weight column; it opens the weighing window with the trackpad (marked SIMULATED)",
              r["possible"] and r["hasButton"] and r["weightHeader"] and "Weigh on trackpad" in (r["title"] or "") and r["sim"] and r["rows"] >= 2 and "Rest one finger" in (r["step0"] or ""), r)
        cid, (u1, u2) = r["cid"], r["uids"]
        r = run_js(window, f"""
            const api = window.pywebview.api, S = MH.app.S, sleep = ms => new Promise(r => setTimeout(r, ms)), step = () => document.querySelector('.overlay .wg-step').textContent;
            const waitFor = async (fn, ms = 25000) => {{ const t0 = Date.now(); while (Date.now() - t0 < ms) {{ if (fn()) return true; await sleep(100); }} return false; }};
            const mouse = uid => MH.ops.locate(S.colony, uid).mouse, sim = m => m.weightRecords.some(w => w.source === 'simulated');
            const numEl = document.querySelector('.overlay .wg-num'); window.__seen = []; new MutationObserver(() => window.__seen.push(numEl.textContent)).observe(numEl, {{childList: true, characterData: true, subtree: true}});
            await api.scale_sim(true, 12); R.zeroed = await waitFor(() => /Zeroed/.test(step())); R.afterFinger = step();
            await api.scale_sim(true, 37);                           // 25 g on top of the finger, steady
            R.got1 = await waitFor(() => sim(mouse({json.dumps(u1)})));
            const m1 = mouse({json.dumps(u1)}); R.w1 = m1.weightRecords[m1.weightRecords.length - 1]; R.n1 = m1.weightRecords.length;
            R.afterFirst = step(); R.seen = window.__seen.slice();
            await sleep(3000);                                       // the same mouse is still on the pad: nothing more must be recorded
            R.m2Count = mouse({json.dumps(u2)}).weightRecords.length; R.dirty = S.dirty;
            await api.scale_sim(true, 12); await waitFor(() => /Now put|Put the next/.test(step()));        // lifted off -> ready again
            await api.scale_sim(true, 43.5);                         // second mouse, 31.5 g
            R.got2 = await waitFor(() => sim(mouse({json.dumps(u2)})));
            const m2 = mouse({json.dumps(u2)}); R.w2 = m2.weightRecords[m2.weightRecords.length - 1]; R.n2 = m2.weightRecords.length;
            R.rowText = document.querySelector('.overlay .wg-list').innerText; R.undoLabel = MH.ops.history.undoLabel(); R.today = MH.dates.todayISO();
            R.err = document.querySelector('.overlay .form-err').textContent; R.dbg = document.querySelector('.overlay .wg-dbg').textContent; R.stepNow = step();""", timeout=120)
        w1, w2 = r.get("w1") or {}, r.get("w2") or {}
        check("finger resting -> the pad is zeroed and asks for the mouse", "Zeroed" in r["afterFinger"], r["afterFinger"])
        check("a steady 25 g (on top of the 12 g finger) is recorded by itself for the first mouse: 25.0 g with today's date, a time and source",
              w1.get("weight") == "25.0" and w1.get("date") == r["today"] and len(w1.get("time", "")) == 5 and w1.get("source") == "simulated" and r["n1"] >= 1, r)
        check("the live number showed ~25 g while weighing, and the window confirmed the recording", any(abs(float(x) - 25) < 1 for x in r["seen"]) and "recorded for" in r["afterFirst"], (r["seen"][-8:], r["afterFirst"]))
        check("the same mouse left on the pad is NOT recorded a second time; the file is now marked unsaved", r["m2Count"] == r["n2"] - 1 and r["dirty"] is True, r)
        check("lifting it off and putting the second mouse on records 31.5 g for the second mouse", w2.get("weight") == "31.5" and w2.get("source") == "simulated", r)
        check("the list in the window shows both readings; each reading is an undo step", "25.0 g" in r["rowText"] and "31.5 g" in r["rowText"] and r["undoLabel"] == "Record weights", r["rowText"])
        r = run_js(window, f"""
            const S = MH.app.S, sleep = ms => new Promise(r => setTimeout(r, ms));
            [...document.querySelectorAll('.overlay button')].find(b => b.textContent === 'Undo last').click(); await sleep(300);
            const m2 = MH.ops.locate(S.colony, {json.dumps(u2)}).mouse; R.second = m2.weightRecords.some(w => w.weight === '31.5');
            const m1 = MH.ops.locate(S.colony, {json.dumps(u1)}).mouse; R.first = m1.weightRecords.some(w => w.weight === '25.0' && w.source === 'simulated');
            R.doneLabel = [...document.querySelectorAll('.overlay button')].find(b => b.textContent.startsWith('Done')).textContent;
            [...document.querySelectorAll('.overlay button')].find(b => b.textContent.startsWith('Done')).click(); await sleep(600);
            R.open = !!document.querySelector('.overlay');
            const cell = [...document.querySelectorAll('.cage[data-cage] .detail td.wt')].map(td => td.textContent); R.cells = cell;""")
        check("'Undo last' takes the second reading back out, the first stays", r["second"] is False and r["first"] is True, r)
        check("Done closes the window and the Weight column of the cage shows the recorded weight", r["open"] is False and "25.0 g" in r["cells"] and r["doneLabel"].startswith("Done (1"), r)
        check("closing the weighing window stops the trackpad", api._tp_obj is not None and api._tp_obj.running is False, api._tp_obj and api._tp_obj.running)

        # the Records window of one mouse: ⚖ from trackpad adds a row to its weight grid, saved with "Save records"
        r = run_js(window, f"""
            const api = window.pywebview.api, S = MH.app.S, sleep = ms => new Promise(r => setTimeout(r, ms));
            MH.forms.records(S, {json.dumps(u2)}, MH.app.after); await sleep(300);
            const rec = document.querySelector('.overlay'); R.hasBtn = !!([...rec.querySelectorAll('button')].find(b => b.textContent.includes('from trackpad'))); 
            [...rec.querySelectorAll('button')].find(b => b.textContent.includes('from trackpad')).click(); await sleep(900);
            const waitFor = async (fn, ms = 25000) => {{ const t0 = Date.now(); while (Date.now() - t0 < ms) {{ if (fn()) return true; await sleep(100); }} return false; }};
            const step = () => [...document.querySelectorAll('.overlay .wg-step')].pop().textContent;
            await api.scale_sim(true, 10); R.zeroed = await waitFor(() => /Zeroed/.test(step())); await api.scale_sim(true, 36.4);
            R.got = await waitFor(() => [...document.querySelectorAll('.overlay')].some(o => /recorded for/.test(o.innerText))); await sleep(200);
            R.titles = [...document.querySelectorAll('.overlay h3')].map(x => x.textContent);
            const top = [...document.querySelectorAll('.overlay')].pop(); R.topIsWeigh = /Weigh on trackpad/.test(top.querySelector('h3').textContent);
            document.dispatchEvent(new KeyboardEvent('keydown', {{key: 'Escape', bubbles: true, cancelable: true}})); await sleep(300);
            R.afterEsc = [...document.querySelectorAll('.overlay h3')].map(x => x.textContent);       // Esc closes only the weighing window, not the Records window under it
            const rows = [...document.querySelectorAll('.overlay .tbl tbody tr')].map(tr => [...tr.querySelectorAll('input')].map(i => i.value).join('|')); R.rows = rows;
            R.hasTime = [...document.querySelectorAll('.overlay th')].some(t => t.textContent === 'Time');
            [...document.querySelector('.overlay').querySelectorAll('button')].find(b => b.textContent === 'Save records').click(); await sleep(400);
            const m = MH.ops.locate(S.colony, {json.dumps(u2)}).mouse; R.saved = m.weightRecords[m.weightRecords.length - 1]; R.left = !!document.querySelector('.overlay');""")
        check("Records window: has ⚖ from trackpad; the reading becomes a grid row with date | time | weight | via, and the grid has a Time column",
              r["hasBtn"] and r["topIsWeigh"] and r["hasTime"] and any(x.endswith("|26.4|simulated") and x.count("|") == 3 for x in r["rows"]), r)
        check("Esc closes only the window on top (the weighing window); the Records window with the new row stays", len(r["afterEsc"]) == 1 and "Records" in r["afterEsc"][0] and any("26.4" in x for x in r["rows"]), (r["afterEsc"], r["rows"]))
        check("‘Save records’ stores the trackpad weight (26.4 g) with time and source", r["saved"]["weight"] == "26.4" and r["saved"].get("source") == "simulated" and len(r["saved"].get("time", "")) == 5 and r["left"] is False, r["saved"])
        # the Breeding tab: ⚖ next to today's box of the dam's weight log fills the box AND the dam's own Weight records; one undo takes both back
        r = run_js(window, """
            const api = window.pywebview.api, S = MH.app.S, T = MH.tracker, sleep = ms => new Promise(r => setTimeout(r, ms)), today = MH.dates.todayISO();
            const waitFor = async (fn, ms = 25000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(100); } return false; };
            const step = () => [...document.querySelectorAll('.overlay .wg-step')].pop().textContent, top = () => [...document.querySelectorAll('.overlay')].pop();
            const cardOf = e => [...document.querySelectorAll('#main .card')].find(c => c.querySelector('.cageno').firstChild.textContent === e.short && c.querySelector('.tag').textContent.startsWith('#' + e.tag));
            const btn = (root, txt) => [...root.querySelectorAll('button')].find(b => b.textContent === txt || b.textContent.startsWith(txt));
            await api.scale_sim(false, 0);
            S.tab = 'breeding'; MH.app.renderAll();
            const ent = T.roster(S.colony).find(x => !x.gone && x.info && x.info.dam.uid && !x.manual); R.found = !!ent; R.tag = ent.tag; R.short = ent.short;
            ent.rec.weightLog[today] = '19.0'; MH.app.renderAll();                       // a value typed earlier today
            const uid = ent.info.dam.uid, mouse = () => MH.ops.locate(S.colony, uid).mouse, b0 = cardOf(ent).querySelector('.wt-scale'); R.hasBtn = !!b0; R.n0 = mouse().weightRecords.length;
            S.dirty = false; b0.click(); await sleep(900);
            R.title = top().querySelector('h3').textContent; R.sim = /SIMULATED/.test(top().innerText);
            await api.scale_sim(true, 10); R.zeroed = await waitFor(() => /Zeroed/.test(step())); await api.scale_sim(true, 32.5);
            R.got = await waitFor(() => ent.rec.weightLog[today] === '22.5'); await sleep(400);
            R.log = ent.rec.weightLog[today]; R.n1 = mouse().weightRecords.length; R.rec = mouse().weightRecords[R.n1 - 1];
            R.box = cardOf(ent).querySelector('.wt-today input').value; R.status = document.getElementById('status').textContent; R.dirty = S.dirty;
            btn(top(), 'Undo last').click(); await sleep(400);
            R.logUndo = ent.rec.weightLog[today]; R.nUndo = mouse().weightRecords.length; R.boxUndo = cardOf(ent).querySelector('.wt-today input').value;
            btn(top(), 'Close').click(); await sleep(500); R.closed = !document.querySelector('.overlay');
            // a dam that is only a record (not a mouse in the colony): the log is filled, nothing else
            T.addManualDam(S.colony, ent.strain, 'ZZ9', 'T9', ''); MH.app.renderAll();
            const man = T.roster(S.colony).find(x => x.manual && x.tag === 'T9'); const b1 = cardOf(man).querySelector('.wt-scale'); R.hasBtnMan = !!b1;
            await api.scale_sim(false, 0); b1.click(); await sleep(900);
            await api.scale_sim(true, 10); await waitFor(() => /Zeroed/.test(step())); await api.scale_sim(true, 33);
            R.gotMan = await waitFor(() => man.rec.weightLog[today] === '23.0'); await sleep(300);
            R.manLog = man.rec.weightLog[today]; R.manStatus = document.getElementById('status').textContent;
            btn(top(), 'Done').click(); await sleep(500); T.removeEntry(S.colony, man); MH.app.renderAll(); await api.scale_sim(false, 0);""", timeout=150)
        rec = r.get("rec") or {}
        check("Breeding tab: a dam's weight log has a ⚖ button; it opens the weighing window for her", r["found"] and r["hasBtn"] and "Weigh on trackpad" in r["title"] and f"#{r['tag']}" in r["title"] and r["sim"], r)
        check("the reading (22.5 g) fills today's box (replacing the 19.0 typed earlier) and the file is marked unsaved", r["zeroed"] and r["log"] == "22.5" and r["box"] == "22.5" and r["dirty"] is True, r)
        check("…and is also recorded in the dam's own Weight records with date, time and source", r["n1"] == r["n0"] + 1 and rec.get("weight") == "22.5" and len(rec.get("time", "")) == 5 and rec.get("source") == "simulated" and "recorded" in r["status"], (rec, r["status"]))
        check("‘Undo last’ brings back the 19.0 in the box and takes the record out of the dam's Weight records", r["logUndo"] == "19.0" and r["boxUndo"] == "19.0" and r["nUndo"] == r["n0"] and r["closed"], r)
        check("a dam that is only a record (not a mouse in the colony) gets the reading in her weight log, and the status says so", r["hasBtnMan"] and r["manLog"] == "23.0" and "weight log only" in r["manStatus"], r)
        # --- L: Breeding card — weight log shows 7 days, today's box has no ▲▼ arrows and ignores the wheel; the stage selector (no plug/preg · plug+ · preg · kids+) sits above the weights
        r = run_js(window, """
            const S = MH.app.S, T = MH.tracker, D = MH.dates, sleep = ms => new Promise(r => setTimeout(r, ms)), today = D.todayISO();
            const cardOf = e => [...document.querySelectorAll('#main .card')].find(c => c.querySelector('.cageno').firstChild.textContent === e.short && c.querySelector('.tag').textContent.startsWith('#' + e.tag));
            S.tab = 'breeding'; MH.app.renderAll();
            const ent = T.roster(S.colony).find(x => !x.gone && x.info && !x.manual && !x.rec.timed); R.found = !!ent;
            const reset = () => { Object.assign(ent.rec, { follow: false, plugSeen: false, preg: false, kids: false, plugFollow: false, folded: false }); MH.app.renderAll(); return cardOf(ent); };
            const on = c => [...c.querySelectorAll('.stage .stg.on')].map(b => b.textContent), click = (c, txt) => [...c.querySelectorAll('.stage .stg')].find(b => b.textContent === txt).click();
            const bg = () => cardOf(ent).style.background;
            let card = reset();
            R.cells = card.querySelectorAll('.wtrack .wt-cell').length; R.first = card.querySelector('.wtrack .wt-cell').firstChild.textContent; R.wantFirst = D.fmtMD(D.addDays(today, -6));
            R.last = card.querySelector('.wtrack .wt-cell:last-of-type').classList.contains('wt-today');
            const inp = card.querySelector('.wt-today input'); R.nospinClass = inp.classList.contains('nospin');
            R.spin = getComputedStyle(inp).appearance;                       // 'textfield' = no ▲▼ arrows (a plain number box has 'auto')
            const plain = document.createElement('input'); plain.type = 'number'; document.body.append(plain); R.plainSpin = getComputedStyle(plain).appearance; plain.remove();
            inp.value = '20.5'; inp.focus(); R.focusedBefore = document.activeElement === inp;
            inp.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }));
            R.focusedAfter = document.activeElement === inp; R.valueAfter = inp.value;
            R.kids = [...card.children].map(c => c.className.split(' ')[0]);
            R.labels = [...card.querySelectorAll('.stage .stg')].map(b => b.textContent); R.on0 = on(card);
            R.corner = [...card.querySelectorAll('.hd-right .badge')].map(b => b.textContent);
            S.dirty = false; click(card, 'plug+'); card = cardOf(ent);
            R.plug = { on: on(card), flags: [ent.rec.plugSeen, ent.rec.preg, ent.rec.kids], bg: bg(), dirty: S.dirty };
            click(card, 'preg'); R.both = { on: on(cardOf(ent)), flags: [ent.rec.plugSeen, ent.rec.preg, ent.rec.kids], bg: bg() };
            click(cardOf(ent), 'kids+'); R.kidsToo = { on: on(cardOf(ent)), bg: bg() };
            click(cardOf(ent), 'kids+'); click(cardOf(ent), 'preg'); click(cardOf(ent), 'plug+'); R.cleared = { on: on(cardOf(ent)), flags: [ent.rec.plugSeen, ent.rec.preg, ent.rec.kids], bg: bg() };
            click(cardOf(ent), 'preg'); click(cardOf(ent), 'no plug/preg'); R.none = { on: on(cardOf(ent)), flags: [ent.rec.plugSeen, ent.rec.preg, ent.rec.kids], bg: bg() };
            ent.rec.follow = true; ent.rec.preg = true; ent.rec.kids = true; MH.app.renderAll(); R.colours = bg();
            ent.rec.follow = false; ent.rec.preg = true; ent.rec.kids = false; MH.app.renderAll(); R.pregOnly = bg();
            card = reset(); ent.rec.folded = true; MH.app.renderAll(); const st = cardOf(ent).querySelector('.stage'); R.foldedVisible = !!st && st.offsetParent !== null && !!st.querySelector('.stg');
            card = reset(); if (!ent.rec.sections.includes('plug')) ent.rec.sections.push('plug'); const oldPlug = ent.rec.plugDate; ent.rec.plugDate = ''; MH.app.renderAll(); card = cardOf(ent);
            const pf = [...card.querySelectorAll('label.fld')].find(l => l.textContent.startsWith('plug E0.5')).querySelector('input'); pf.value = '11/1'; pf.dispatchEvent(new Event('change', { bubbles: true })); await sleep(200);
            R.dateToPlug = { plugDate: ent.rec.plugDate, plugSeen: ent.rec.plugSeen, on: on(cardOf(ent)) };
            ent.rec.plugDate = oldPlug; reset();""", timeout=60)
        check("Breeding card: the weight log shows 7 days (the 6 days before today + today); today is the last box", r["found"] and r["cells"] == 7 and r["first"] == r["wantFirst"] and r["last"], r)
        check("today's weight box has no ▲▼ arrows, and the mouse wheel over it drops the focus instead of changing the number", r["nospinClass"] and r["spin"] == "textfield" and r["plainSpin"] != "textfield" and r["focusedBefore"] and not r["focusedAfter"] and r["valueAfter"] == "20.5", r)
        check("the stage selector sits between the card body and the weights, with the four choices; with nothing set, ‘no plug/preg’ is lit", r["kids"].index("stage") == r["kids"].index("wtrack") - 1 and r["kids"].index("card-body") < r["kids"].index("stage") and r["labels"] == ["no plug/preg", "plug+", "preg", "kids+"] and r["on0"] == ["no plug/preg"], (r["kids"], r["labels"], r["on0"]))
        check("the corner keeps only the general buttons (male, follow, plug f/u): no preg / kids badges any more", any("follow" in t for t in r["corner"]) and any("plug f/u" in t for t in r["corner"]) and not any(t in ("preg", "🟣 preg") or "kids" in t for t in r["corner"]), r["corner"])
        check("plug+ on its own: lit, file marked unsaved, and the card keeps its colour (plug+ has none)", r["plug"]["on"] == ["plug+"] and r["plug"]["flags"] == [True, False, False] and r["plug"]["bg"] == "" and r["plug"]["dirty"] is True, r["plug"])
        check("plug+ and preg can be on together, and the card turns purple", r["both"]["on"] == ["plug+", "preg"] and r["both"]["flags"] == [True, True, False] and "237, 233, 254" in r["both"]["bg"], r["both"])
        check("adding kids+ keeps the colour rule: purple corner, green card", r["kidsToo"]["on"] == ["plug+", "preg", "kids+"] and "220, 252, 231" in r["kidsToo"]["bg"] and "196, 181, 253" in r["kidsToo"]["bg"], r["kidsToo"])
        check("clicking a lit stage again switches it off; all three off lights ‘no plug/preg’ and the colour goes", r["cleared"]["on"] == ["no plug/preg"] and r["cleared"]["flags"] == [False, False, False] and r["cleared"]["bg"] == "", r["cleared"])
        check("‘no plug/preg’ switches plug+, preg and kids+ off in one go", r["none"]["on"] == ["no plug/preg"] and r["none"]["flags"] == [False, False, False] and r["none"]["bg"] == "", r["none"])
        check("the colour rule is unchanged: follow + preg + kids → yellow corner, green card; preg alone → purple card", "253, 230, 138" in r["colours"] and "220, 252, 231" in r["colours"] and r["pregOnly"] != "" and "237, 233, 254" in r["pregOnly"], (r["colours"], r["pregOnly"]))
        check("the stage selector stays visible when the card is folded (like the weights)", r["foldedVisible"], r)
        check("typing a plug date in the Plug section lights plug+", r["dateToPlug"]["plugSeen"] is True and r["dateToPlug"]["plugDate"].endswith("-11-01") and "plug+" in r["dateToPlug"]["on"], r["dateToPlug"])
        # --- M: Breeding card, Pups — "Update cage" sends the record's DOB / number to the cage's litter (asks first, one undo); "remove litter from cage" when the record has no pups
        r = run_js(window, """
            const S = MH.app.S, T = MH.tracker, D = MH.dates, O = MH.ops, sleep = ms => new Promise(r => setTimeout(r, ms));
            const cardOf = e => [...document.querySelectorAll('#main .card')].find(c => c.querySelector('.cageno').firstChild.textContent === e.short && c.querySelector('.tag').textContent.startsWith('#' + e.tag));
            const top = () => [...document.querySelectorAll('.overlay')].pop(), btn = (root, txt) => [...root.querySelectorAll('button')].find(b => b.textContent === txt);
            S.tab = 'breeding'; MH.app.renderAll();
            const ent = T.roster(S.colony).find(x => !x.gone && x.info && !x.manual && !x.rec.timed && x.info.dam.litter && x.info.dam.litter.uid && O.cageById(S.colony, x.cageId).litters.length === 1); R.found = !!ent;
            const litters = () => O.cageById(S.colony, ent.cageId).litters, lit = () => litters().find(x => x.uid === ent.info.dam.litter.uid);
            const was = { dob: lit().dob, count: lit().count }, n0 = litters().length; R.was = was;
            const warn = () => cardOf(ent).querySelector('.warn'), warnBtns = () => (warn() ? [...warn().querySelectorAll('button')].map(b => b.textContent) : []), badge = () => !!cardOf(ent).querySelector('.warn-badge');
            O.history.reset(); if (!ent.rec.sections.includes('pups')) ent.rec.sections.push('pups'); ent.rec.folded = false;
            ent.rec.pupsDob = was.dob; ent.rec.pupsBorn = ent.rec.pupsCurrent = String(was.count); MH.app.renderAll(); R.synced = { btns: warnBtns(), badge: badge() };
            const newDob = D.addDays(was.dob, 1), newCount = was.count + 2; R.newDob = newDob; R.newCount = newCount;
            ent.rec.pupsDob = newDob; ent.rec.pupsBorn = ent.rec.pupsCurrent = String(newCount); MH.app.renderAll(); R.btns = warnBtns(); R.badge = badge();
            S.dirty = false; btn(warn(), 'Update cage').click(); await sleep(200);
            R.dlg = { title: top().querySelector('h3').textContent, text: top().querySelector('p').textContent };
            btn(top(), 'Cancel').click(); await sleep(200); R.cancelled = { dob: lit().dob, count: lit().count, dirty: S.dirty, open: !!top(), undo: O.history.canUndo() };
            btn(warn(), 'Update cage').click(); await sleep(200); btn(top(), 'Update cage').click(); await sleep(400);
            R.done = { dob: lit().dob, count: lit().count, dirty: S.dirty, btns: warnBtns(), badge: badge(), status: document.getElementById('status').textContent, undo: O.history.undoLabel(), src: ent.rec.src.pups };
            MH.app.undo(); await sleep(300); R.undone = { dob: lit().dob, count: lit().count, btns: warnBtns(), recDob: ent.rec.pupsDob };
            ent.rec.src.pups = was.dob;                                       // a record that is in step with the cage again (what a normal record looks like)
            ent.rec.pupsDob = ''; ent.rec.pupsBorn = ''; ent.rec.pupsCurrent = ''; ent.rec.sections = ent.rec.sections.filter(k => k !== 'pups'); MH.app.renderAll();
            R.closedSection = { warn: !!warn(), badge: badge() };
            cardOf(ent).querySelector('.warn-badge').click(); await sleep(300); R.reopened = { btns: warnBtns(), section: ent.rec.sections.includes('pups') };
            S.dirty = false; btn(warn(), 'remove litter from cage').click(); await sleep(200);
            R.rmDlg = { title: top().querySelector('h3').textContent, text: top().querySelector('p').textContent, danger: !!top().querySelector('.danger-btn') };
            btn(top(), 'Delete litter').click(); await sleep(400);
            R.removed = { n: litters().length, recDob: ent.rec.pupsDob, badge: badge(), warn: !!warn(), dirty: S.dirty, status: document.getElementById('status').textContent };
            MH.app.undo(); await sleep(300); R.restored = { n: litters().length, dob: lit().dob, count: lit().count, badge: badge() };
            ent.rec.pupsDob = was.dob; ent.rec.pupsBorn = ent.rec.pupsCurrent = String(was.count); MH.app.renderAll(); R.n0 = n0;""", timeout=60)
        check("Breeding card, Pups: when the record equals the cage there is no warning; once they differ the warning offers ‘use cage data’ and ‘Update cage’ (and the corner shows ⚠ pups)", r["found"] and r["synced"] == {"btns": [], "badge": False} and r["btns"] == ["use cage data", "Update cage"] and r["badge"], r)
        check("‘Update cage’ asks first (names the cage, the old and the new litter, says Ctrl+Z undoes it); Cancel changes nothing", r["dlg"]["title"] == "Update cage" and "Ctrl+Z" in r["dlg"]["text"] and "pups" in r["dlg"]["text"] and r["cancelled"] == {"dob": r["was"]["dob"], "count": r["was"]["count"], "dirty": False, "open": False, "undo": False}, r)
        check("confirming puts the record's DOB and number into the cage's litter, marks the file unsaved, clears the warning and is one undo step", r["done"]["dob"] == r["newDob"] and r["done"]["count"] == r["newCount"] and r["done"]["dirty"] is True and r["done"]["btns"] == [] and not r["done"]["badge"] and "Updated the litter" in r["done"]["status"] and r["done"]["undo"] == "Edit litter" and r["done"]["src"] == r["newDob"], r)
        check("Ctrl+Z puts the cage's litter back; the record keeps what you typed, so the warning returns", r["undone"]["dob"] == r["was"]["dob"] and r["undone"]["count"] == r["was"]["count"] and r["undone"]["btns"] == ["use cage data", "Update cage"] and r["undone"]["recDob"] == r["newDob"], r)
        check("removed the Pups section (card empty): the ⚠ line with ‘use cage data’ and ‘remove litter from cage’ is still under the header (the buttons are always there), and so is the corner ⚠ pups; clicking the badge reopens the Pups section", r["closedSection"] == {"warn": True, "badge": True} and r["reopened"] == {"btns": ["use cage data", "remove litter from cage"], "section": True}, r)
        check("‘remove litter from cage’ asks (red button, says Ctrl+Z undoes it); confirming deletes only that litter, the record stays empty, and undo brings it back", r["rmDlg"]["title"] == "Remove litter from cage" and r["rmDlg"]["danger"] and "Ctrl+Z" in r["rmDlg"]["text"] and r["removed"]["n"] == r["n0"] - 1 and r["removed"]["recDob"] == "" and not r["removed"]["badge"] and not r["removed"]["warn"] and r["removed"]["dirty"] is True and "Deleted the litter" in r["removed"]["status"] and r["restored"] == {"n": r["n0"], "dob": r["was"]["dob"], "count": r["was"]["count"], "badge": True}, r)
        # --- R: Breeding card → cage when the cage has NO litter: the DOB typed on the card shows ⚠ and an "add litter to cage" button (asks, one undo; number optional); a number typed later offers Update cage;
        #        weaning on the cage page clears the card; clearing the DOB offers "remove litter from cage" even when a number is left in the record
        r = run_js(window, """
            const S = MH.app.S, T = MH.tracker, O = MH.ops, sleep = ms => new Promise(r => setTimeout(r, ms));
            const cardOf = e => [...document.querySelectorAll('#main .card')].find(c => c.querySelector('.cageno').firstChild.textContent === e.short && c.querySelector('.tag').textContent.startsWith('#' + e.tag));
            const top = () => [...document.querySelectorAll('.overlay')].pop(), btn = (root, txt) => [...root.querySelectorAll('button')].find(b => b.textContent === txt);
            S.tab = 'breeding'; S.strain = null; S.q = ''; MH.app.renderAll(); await sleep(300);
            const ent = T.roster(S.colony).find(x => !x.gone && x.info && x.info.dam.uid && !x.manual && !x.rec.timed && !x.info.dam.litter && !x.info.cage.litters.length && x.tag); R.found = !!ent;
            const CG = ent.cageId, uid = ent.info.dam.uid, cage = () => O.cageById(S.colony, CG), L = () => cage().litters[0];
            const warn = () => { const c = cardOf(ent); return c ? c.querySelector('.warn') : null; }, warnBtns = () => (warn() ? [...warn().querySelectorAll('button')].map(b => b.textContent) : []), badge = () => !!cardOf(ent).querySelector('.warn-badge');
            const field = lab => [...cardOf(ent).querySelectorAll('label.fld')].find(l => l.textContent.startsWith(lab)).querySelector('input');
            const type = async (lab, v) => { const i = field(lab); i.value = v; i.dispatchEvent(new Event('change')); await sleep(300); };
            O.history.reset(); ent.rec.sections = ['pups']; ent.rec.folded = false; ent.rec.pupsDob = ''; ent.rec.pupsBorn = ent.rec.pupsCurrent = ''; ent.rec.src.pups = ''; MH.app.renderAll(); await sleep(300);
            R.empty = { btns: warnBtns(), badge: badge() };
            ent.rec.folded = true; MH.app.renderAll(); await sleep(200); R.foldedEmpty = !!warn();
            ent.rec.folded = false; MH.app.renderAll(); await sleep(200);
            await type('DOB', '11/12/26');
            ent.rec.folded = true; MH.app.renderAll(); await sleep(200); R.foldedShows = { btns: warnBtns(), visible: !!warn() && warn().offsetParent !== null }; ent.rec.folded = false; MH.app.renderAll(); await sleep(200); R.typed = { dob: ent.rec.pupsDob, btns: warnBtns(), badge: badge(), text: warn() ? warn().textContent : '' };
            S.dirty = false; btn(warn(), 'add litter to cage').click(); await sleep(200);
            R.dlg = { title: top().querySelector('h3').textContent, text: top().querySelector('p').textContent };
            btn(top(), 'Cancel').click(); await sleep(200); R.cancelled = { n: cage().litters.length, dirty: S.dirty, open: !!top() };
            btn(warn(), 'add litter to cage').click(); await sleep(200); btn(top(), 'Add litter').click(); await sleep(400);
            R.added = { n: cage().litters.length, dob: L().dob, count: L().count, mother: L().motherUid === uid, dirty: S.dirty, btns: warnBtns(), badge: badge(), status: document.getElementById('status').textContent, undo: O.history.undoLabel(), src: ent.rec.src.pups };
            await type('# born', '6'); R.number = { btns: warnBtns(), badge: badge() };
            btn(warn(), 'Update cage').click(); await sleep(200); R.dlg2 = top().querySelector('p').textContent; btn(top(), 'Update cage').click(); await sleep(400);
            R.numbered = { count: L().count, btns: warnBtns(), badge: badge() };
            O.wean(S.colony, CG, L().uid, [{ sex: 'F', count: 6, cageId: CG }]); MH.app.renderAll(); await sleep(300);
            R.weaned = { dob: ent.rec.pupsDob, born: ent.rec.pupsBorn, now: ent.rec.pupsCurrent, section: ent.rec.sections.includes('pups'), n: cage().litters.length, badge: badge(), warn: !!warn() };
            MH.app.undo(); await sleep(300); S.tab = 'breeding'; MH.app.renderAll(); await sleep(300);
            R.unweaned = { n: cage().litters.length, dob: ent.rec.pupsDob, born: ent.rec.pupsBorn, section: ent.rec.sections.includes('pups'), badge: badge() };
            await type('DOB', ''); R.cleared = { dob: ent.rec.pupsDob, born: ent.rec.pupsBorn, btns: warnBtns(), badge: badge() };
            S.dirty = false; btn(warn(), 'remove litter from cage').click(); await sleep(200); R.rmDlg = { title: top().querySelector('h3').textContent, danger: !!top().querySelector('.danger-btn') };
            btn(top(), 'Delete litter').click(); await sleep(400);
            R.removed = { n: cage().litters.length, dirty: S.dirty, btns: warnBtns(), badge: badge(), status: document.getElementById('status').textContent };
            let guard = 0; while (O.history.canUndo() && guard++ < 10) MH.app.undo();
            ent.rec.pupsDob = ''; ent.rec.pupsBorn = ent.rec.pupsCurrent = ''; ent.rec.src.pups = ''; ent.rec.sections = ent.rec.sections.filter(k => k !== 'pups'); MH.app.renderAll(); await sleep(200);
            R.restored = { n: cage().litters.length, mice: cage().mice.length };""", timeout=90)
        check("Breeding card: a dam whose cage has no litter shows no warning while her card has no pups", r["found"] and r["empty"] == {"btns": [], "badge": False}, r["empty"])
        check("a FOLDED card with a pups conflict shows the ⚠ line and its buttons too (they are not hidden inside the folded part); with no conflict a folded card shows none", r["foldedEmpty"] is False and r["foldedShows"] == {"btns": ["clear pups here", "add litter to cage"], "visible": True}, (r["foldedEmpty"], r["foldedShows"]))
        check("typing a DOB on that card (the cage has no litter) shows the ⚠ with ‘clear pups here’ and ‘add litter to cage’, and the corner ⚠ pups — the button is there even though the number is not entered",
              r["typed"]["dob"] == "2026-11-12" and r["typed"]["btns"] == ["clear pups here", "add litter to cage"] and r["typed"]["badge"] and "no litter" in r["typed"]["text"], r["typed"])
        check("‘add litter to cage’ asks first (names the cage, the DOB, that the number is not entered, says Ctrl+Z undoes it); Cancel changes nothing",
              r["dlg"]["title"] == "Add litter to cage" and "11/12" in r["dlg"]["text"] and "not entered" in r["dlg"]["text"] and "Ctrl+Z" in r["dlg"]["text"] and r["cancelled"] == {"n": 0, "dirty": False, "open": False}, r["dlg"])
        check("confirming creates the litter in the cage (her DOB, her as mother, number still unknown), marks the file unsaved, clears the warning, is one undo step and the card remembers the cage has it",
              r["added"]["n"] == 1 and r["added"]["dob"] == "2026-11-12" and r["added"]["count"] == 0 and r["added"]["mother"] and r["added"]["dirty"] is True and r["added"]["btns"] == [] and not r["added"]["badge"] and "Added the litter" in r["added"]["status"] and r["added"]["undo"] == "New pups" and r["added"]["src"] == "2026-11-12", r["added"])
        check("typing the number on the card afterwards (the cage's litter has none) offers Update cage; confirming puts the number on the cage's litter and the warning goes",
              r["number"] == {"btns": ["use cage data", "Update cage"], "badge": True} and "6 pups" in r["dlg2"] and r["numbered"] == {"count": 6, "btns": [], "badge": False}, (r["number"], r["dlg2"], r["numbered"]))
        check("weaning that litter on the cage page clears the card (DOB, numbers, Pups section) — no warning left; Ctrl+Z on the wean fills it from the cage again",
              r["weaned"] == {"dob": "", "born": "", "now": "", "section": False, "n": 0, "badge": False, "warn": False} and r["unweaned"] == {"n": 1, "dob": "2026-11-12", "born": "6", "section": True, "badge": False}, (r["weaned"], r["unweaned"]))
        check("clearing the DOB while a number is still in the card (pups died early): the ⚠ offers ‘remove litter from cage’; it asks (red button) and deletes only that litter",
              r["cleared"] == {"dob": "", "born": "6", "btns": ["use cage data", "remove litter from cage"], "badge": True} and r["rmDlg"] == {"title": "Remove litter from cage", "danger": True} and r["removed"]["n"] == 0 and r["removed"]["dirty"] is True and r["removed"]["btns"] == [] and "Deleted the litter" in r["removed"]["status"], (r["cleared"], r["rmDlg"], r["removed"]))
        check("the cage is back to how it was after undoing all of that (no litter, same mice)", r["restored"]["n"] == 0, r["restored"])
        # --- S: the Notes tab = the Breeding page's STRAIN NOTES as a small HTML document (no cage lines, no purpose, no box): mouseline list on the left, print settings on the right;
        #        ✎ Edit notes writes the same strain notes the Breeding page shows; Print / Copy (with formatting) / Save .html / Export CSV; the picked mouseline and the search filter it
        r = run_js(window, """
            const S = MH.app.S, T = MH.tracker, sleep = ms => new Promise(r => setTimeout(r, ms)), br = T.ensureBreeding(S.colony);
            const tab = t => { document.querySelector('.tabs button[data-tab=' + t + ']').click(); return sleep(400); };
            S.strain = null; S.q = ''; document.getElementById('q').value = '';
            const orig = JSON.parse(JSON.stringify(br.strains)), names = S.colony.strains.map(s => s.name).sort((a, b) => a.localeCompare(b)), A = names[0], B = names[1], C = names[2];
            window.__notesOrig = orig;
            Object.keys(br.strains).forEach(n => { br.strains[n].notes = ''; });
            const meta = n => (br.strains[n] = br.strains[n] || { purpose: '', notes: '', collapsed: false }), TXT = '- first\\n\\n• second\\nthird  \\n<b>x</b> & y';
            meta(A).notes = TXT; meta(A).purpose = 'maintenance'; meta(B).notes = 'only one'; meta(B).purpose = 'cross';   // purposes are set: they must NOT appear on the Notes page
            const nm = MH.dates.nextMonday(MH.dates.todayISO()); br.weekOf = '2020-01-06'; S.weekOf = null;   // a stale week stored in an old file must be ignored: the week is the next Monday
            await tab('notes');
            const doc = () => document.querySelector('#main .ndoc'), h2s = () => [...doc().querySelectorAll('h2')].map(h => h.textContent), lis = () => [...doc().querySelectorAll('li')].map(l => l.textContent);
            const sideRows = () => [...document.querySelectorAll('#side .strain-item')].map(d => ({ name: d.firstChild.textContent, n: +d.querySelector('.n').textContent, on: d.classList.contains('on') }));
            const chks = () => [...document.querySelectorAll('#right .nopt input')], side = name => [...document.querySelectorAll('#side .strain-item')].find(d => d.firstChild.textContent === name);
            const tas = () => [...document.querySelectorAll('#main textarea.nedit')], editBtn = () => document.getElementById('btnNotesEdit');
            R.A = A; R.B = B; R.C = C; R.total = MH.notesUI.lines().rows.length;
            R.tabs = [...document.querySelectorAll('.tabs button')].map(b => b.dataset.tab);
            R.page = { h1: doc().querySelector('h1').textContent, h2: h2s(), li: lis(), moms: doc().querySelectorAll('.wline').length, cols: getComputedStyle(document.querySelector('.layout')).gridTemplateColumns.split(' ').length,
                       panel: [...document.querySelectorAll('#right h2.sec')].map(x => x.textContent), ph: document.getElementById('q').placeholder, bold: doc().querySelectorAll('b').length,
                       box: getComputedStyle(doc().querySelector('ul')).borderTopStyle, purpose: /maintenance|cross|purpose/i.test(doc().textContent + document.getElementById('right').textContent), edit: editBtn().textContent,
                       opts: [...document.querySelectorAll('#right .nopt')].map(l => l.textContent.trim()) };
            const rows = sideRows(); R.side = { all: rows[0], a: rows.find(x => x.name === A), b: rows.find(x => x.name === B), others: rows.slice(1).filter(x => x.name !== A && x.name !== B).every(x => x.n === 0), dim: !!side(C) && side(C).classList.contains('zero') };
            chks()[0].click(); await sleep(300); R.withEmpty = { h2: h2s().length, none: doc().querySelectorAll('p.none').length }; chks()[0].click(); await sleep(300); R.emptyOff = h2s().length;
            side(B).click(); await sleep(300); R.pickB = { h2: h2s(), strain: S.strain, on: sideRows().filter(x => x.on).map(x => x.name) }; side(B).click(); await sleep(300); R.pickOff = { n: h2s().length, strain: S.strain };
            S.q = 'second'; document.getElementById('q').value = 'second'; document.getElementById('q').dispatchEvent(new Event('input')); await sleep(300); R.search = { h2: h2s(), side: sideRows()[0].n };
            S.q = ''; document.getElementById('q').value = ''; document.getElementById('q').dispatchEvent(new Event('input')); await sleep(300);
            // "Week of": automatically the next Monday; a date picked by hand overrides it (not saved in the file), clearing the box goes back; the Breeding page shows the same box
            const wkIn = () => document.querySelector('#right input[type=date]'), setWk = v => { wkIn().value = v; wkIn().dispatchEvent(new Event('change')); return sleep(300); };
            R.week = { nm, fmt: MH.dates.fmtMDY(nm), dow: MH.dates.parseISO(nm).getDay(), input: wkIn().value, title: doc().querySelector('h1').textContent, stored: br.weekOf };
            const other = MH.dates.addDays(nm, 7); S.dirty = false; await setWk(other);
            R.week2 = { input: wkIn().value, title: doc().querySelector('h1').textContent, fmt: MH.dates.fmtMDY(other), dirty: S.dirty, stored: br.weekOf };
            await tab('breeding'); R.weekBr = document.querySelector('#main input[type=date]').value; await tab('notes');
            await setWk(''); R.week3 = { input: wkIn().value, title: doc().querySelector('h1').textContent };
            await tab('breeding'); R.weekBr3 = document.querySelector('#main input[type=date]').value; await tab('notes');
            // editing on the Notes page: every mouseline (also without notes) gets a box with the raw note text; typing writes the strain note itself
            editBtn().click(); await sleep(400);
            R.editOn = { n: tas().length, btn: editBtn().textContent, first: tas().find(t => t.dataset.strain === A).value, empty: tas().find(t => t.dataset.strain === C).value };
            const taA = tas().find(t => t.dataset.strain === A), taC = tas().find(t => t.dataset.strain === C); S.dirty = false;
            taA.value = 'line one\\nline two'; taA.dispatchEvent(new Event('input')); taC.value = 'added here'; taC.dispatchEvent(new Event('input')); await sleep(200);
            R.typed = { a: br.strains[A].notes, c: br.strains[C].notes, dirty: S.dirty, sideA: sideRows().find(x => x.name === A).n, sideC: sideRows().find(x => x.name === C).n, boxes: tas().length };
            editBtn().click(); await sleep(400);
            R.editOff = { boxes: tas().length, btn: editBtn().textContent, h2: h2s(), li: lis() };
            editBtn().click(); await sleep(300); await tab('breeding'); await tab('notes'); R.reopen = { boxes: tas().length, btn: editBtn().textContent };   // leaving the page ends edit mode
            // the same text on the Breeding page, and the other way round
            await tab('breeding'); S.strain = A; MH.app.renderAll(); await sleep(300);
            const bta = () => [...document.querySelectorAll('#main .strain-notes textarea')][0]; R.onBreeding = bta().value;
            bta().value = 'from breeding'; bta().dispatchEvent(new Event('input')); await tab('notes'); R.fromBreeding = lis(); S.strain = null;
            meta(A).notes = TXT; meta(C).notes = ''; MH.app.renderAll(); await sleep(300);
            // Print: the same document goes to the print area and window.print is called
            const op = window.print; let printed = 0; window.print = () => { printed++; }; document.getElementById('btnNotesPrint').click(); await sleep(200); window.print = op;
            const pr = document.getElementById('print'); R.print = { printed, h1: pr.querySelector('h1') && pr.querySelector('h1').textContent, h2: [...pr.querySelectorAll('h2')].map(h => h.textContent), buttons: pr.querySelectorAll('button,textarea').length, moms: pr.querySelectorAll('.wline').length, purpose: /maintenance|cross/i.test(pr.textContent), uls: pr.querySelectorAll('ul').length }; pr.innerHTML = '';
            // Copy: rich clipboard (stubbed) or the ordinary copy command on a selection (stubbed too: a hidden window has no focus)
            let captured = null, selText = null; const oc = document.execCommand;
            try { Object.defineProperty(navigator, 'clipboard', { value: { write: async items => { captured = items; } }, configurable: true }); } catch (e) { /* keep the real one */ }
            document.execCommand = c => { if (c === 'copy') { selText = String(window.getSelection()); return true; } return oc.call(document, c); };
            const cb = document.getElementById('btnNotesCopy'); cb.click(); await sleep(500); document.execCommand = oc; try { delete navigator.clipboard; } catch (e) { /* the stub is only for this test */ }
            let html = '', plain = ''; if (captured) { html = await (await captured[0].getType('text/html')).text(); plain = await (await captured[0].getType('text/plain')).text(); }
            R.copy = { label: cb.textContent, how: MH.notesUI.lastCopy && MH.notesUI.lastCopy.how, html: (MH.notesUI.lastCopy || {}).html, plain: (MH.notesUI.lastCopy || {}).text, clip: captured ? { html, plain } : null, sel: selText };""", timeout=90)
        A_, B_, C_ = r["A"], r["B"], r["C"]
        check("the Notes page is the 4th tab (Rack, Cages, Breeding, Notes, Archive) with the same three columns as the other pages: mouselines left, notes in the middle, print settings right (‘✎ Edit notes’ above them, and no purpose option)",
              r["tabs"] == ["rack", "cages", "breeding", "notes", "archive"] and r["page"]["cols"] == 3 and r["page"]["panel"] == ["Print settings"] and "notes" in r["page"]["ph"].lower() and r["page"]["edit"] == "✎ Edit notes" and r["page"]["opts"] == ["Also list mouselines without notes"], r["page"])
        check("the page shows only the strain notes: a title, one block per mouseline that has notes (its name only: the purpose is not printed), one plain list item per note line (blank lines and leading ‘-’ / ‘•’ dropped, markup shown as text), no box around the notes and no cage / mom lines",
              r["page"]["h1"].startswith("Strain Notes — Week of") and r["page"]["h2"] == [A_, B_] and r["page"]["li"] == ["first", "second", "third", "<b>x</b> & y", "only one"] and r["page"]["moms"] == 0 and r["page"]["bold"] == 0 and r["page"]["box"] == "none" and not r["page"]["purpose"], r["page"])
        check("the left list counts the notes of each mouseline (All = their sum; a mouseline without notes is 0 and dimmed)",
              r["side"]["all"]["name"] == "All mouselines" and r["side"]["all"]["n"] == 5 and r["side"]["a"]["n"] == 4 and r["side"]["b"]["n"] == 1 and r["side"]["others"] and r["side"]["dim"], r["side"])
        check("print setting: ‘also list mouselines without notes’ adds the empty ones as ‘(no notes)’ and takes them away again",
              r["withEmpty"] == {"h2": r["total"], "none": r["total"] - 2} and r["emptyOff"] == 2, (r["withEmpty"], r["emptyOff"]))
        check("picking a mouseline on the left shows only its notes (and again undoes it); the search box filters by words in a note",
              r["pickB"] == {"h2": [B_], "strain": B_, "on": [B_]} and r["pickOff"] == {"n": 2, "strain": None} and r["search"] == {"h2": [A_], "side": 4}, (r["pickB"], r["pickOff"], r["search"]))
        wk = r["week"]
        check("‘Week of’ is automatically the next Monday (a Monday; the week stored in an old file is ignored): in the title and the date box; a date picked by hand replaces it everywhere (Notes and Breeding) without touching the file, and clearing the box goes back to the next Monday",
              wk["dow"] == 1 and wk["input"] == wk["nm"] and wk["title"] == f"Strain Notes — Week of {wk['fmt']}" and wk["stored"] == "2020-01-06"
              and r["week2"]["input"] != wk["nm"] and r["week2"]["title"] == f"Strain Notes — Week of {r['week2']['fmt']}" and r["week2"]["dirty"] is False and r["week2"]["stored"] == "2020-01-06" and r["weekBr"] == r["week2"]["input"]
              and r["week3"] == {"input": wk["nm"], "title": wk["title"]} and r["weekBr3"] == wk["nm"], r)
        check("✎ Edit notes: every mouseline (also those without notes) gets a box with its notes, the button turns into ‘✓ Done editing’; typing writes the strain note at once (one note per line), marks the file unsaved and updates the counts on the left",
              r["editOn"] == {"n": r["total"], "btn": "✓ Done editing", "first": "- first\n\n• second\nthird  \n<b>x</b> & y", "empty": ""} and r["typed"]["a"] == "line one\nline two" and r["typed"]["c"] == "added here" and r["typed"]["dirty"] is True
              and r["typed"]["sideA"] == 2 and r["typed"]["sideC"] == 1 and r["typed"]["boxes"] == r["total"], (r["editOn"], r["typed"]))
        check("‘✓ Done editing’ returns to the page with the new notes (the mouseline that had none is now listed); leaving the page ends edit mode",
              r["editOff"] == {"boxes": 0, "btn": "✎ Edit notes", "h2": [A_, B_, C_], "li": ["line one", "line two", "only one", "added here"]} and r["reopen"] == {"boxes": 0, "btn": "✎ Edit notes"}, (r["editOff"], r["reopen"]))
        check("it is one text: what was written on the Notes page is in the Breeding page's ‘Strain notes’, and a note written there shows on the Notes page",
              r["onBreeding"] == "line one\nline two" and r["fromBreeding"] == ["from breeding"], (r["onBreeding"], r["fromBreeding"]))
        check("Print puts the same document (title, mouseline headings only, plain lists, no cage lines, no buttons or edit boxes) into the print area and calls the print dialog once",
              r["print"]["printed"] == 1 and r["print"]["h1"].startswith("Strain Notes") and r["print"]["h2"] == [A_, B_] and r["print"]["buttons"] == 0 and r["print"]["moms"] == 0 and not r["print"]["purpose"] and r["print"]["uls"] == 2, r["print"])
        cp = r["copy"]; got_html = (cp["clip"] or {}).get("html") or cp["html"] or ""; got_text = (cp["clip"] or {}).get("plain") or cp["plain"] or ""
        copied_ok = (cp["label"] == "Copied ✓" and cp["how"] in ("rich", "selection") and "<h2>" in got_html and "<ul><li>" in got_html and "&lt;b&gt;x&lt;/b&gt; &amp; y" in got_html and "maintenance" not in got_html
                     and got_text.startswith("Strain Notes — Week of") and "- first" in got_text and "- only one" in got_text and "maintenance" not in got_text and (cp["clip"] is not None or "first" in (cp["sel"] or "")))
        check("Copy gives a formatted copy (headings and a bullet list, special characters escaped, no purpose) plus a plain-text version; the button says Copied ✓", copied_ok, cp)
        html_file, csv_file = tmp / "notes.html", tmp / "notes.csv"; api._test["save"] = [str(html_file)]
        run_js(window, "document.getElementById('btnNotesSave').click(); await new Promise(r => setTimeout(r, 900)); R.x = 1;")
        txt = html_file.read_text(encoding="utf-8") if html_file.exists() else ""
        check("Save .html writes a stand-alone page (doctype, its own style without a box around the notes, title, the notes as headings and a list, no purpose, nothing from the program's buttons) through the native Save dialog",
              txt.startswith("<!doctype html>") and "<style>" in txt and "<title>Strain Notes — Week of" in txt and "<h2>" in txt and "<li>" in txt and "<button" not in txt and "<textarea" not in txt
              and "&lt;b&gt;x&lt;/b&gt;" in txt and "border-radius" not in txt and "maintenance" not in txt, txt[:300])
        api._test["save"] = [str(csv_file)]
        run_js(window, "document.getElementById('btnCsv').click(); await new Promise(r => setTimeout(r, 900)); R.x = 1;")
        import csv as _csv
        rows = []
        if csv_file.exists():
            with open(csv_file, encoding="utf-8-sig", newline="") as fh:
                rows = list(_csv.reader(fh))
        check("Export CSV on the Notes page lists mouseline and notes (one note per line inside the cell)", rows == [["Mouseline", "Notes"], [A_, "first\nsecond\nthird\n<b>x</b> & y"], [B_, "only one"]], rows)
        run_js(window, """
            const S = MH.app.S, T = MH.tracker, br = T.ensureBreeding(S.colony), o = window.__notesOrig;
            Object.keys(br.strains).forEach(n => { if (!(n in o)) delete br.strains[n]; }); Object.keys(o).forEach(n => { br.strains[n] = o[n]; });
            S.strain = null; S.q = ''; MH.app.renderAll(); R.x = 1;""")
        # --- T: mouseline actions live in the LEFT column only (new · edit = rename · delete the picked one; nothing in the middle) and a male / female cage takes only mice of its sex
        r = run_js(window, """
            const S = MH.app.S, O = MH.ops, T = MH.tracker, sleep = ms => new Promise(r => setTimeout(r, ms)), br = T.ensureBreeding(S.colony);
            const tab = t => { document.querySelector('.tabs button[data-tab=' + t + ']').click(); return sleep(400); };
            const top = () => [...document.querySelectorAll('.overlay')].pop(), btn = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent === t);
            const sideBtns = () => [...document.querySelectorAll('#side button')].map(b => b.textContent), side = name => [...document.querySelectorAll('#side .strain-item')].find(d => d.firstChild.textContent === name);
            S.strain = null; S.q = ''; document.getElementById('q').value = ''; S.types.clear(); await tab('cages');
            R.mid = { bar: [...document.querySelectorAll('#main .bar.top button')].map(b => b.textContent), danger: document.querySelectorAll('#main .strain-hd .danger').length, perStrain: [...document.querySelectorAll('#main .strain-hd button')].map(b => b.textContent).filter((t, i, a) => a.indexOf(t) === i) };
            R.left0 = { btns: sideBtns(), hint: !!document.getElementById('strainHint') };
            const X = S.colony.strains.map(s => s.name).sort((a, b) => a.localeCompare(b)).find(n => S.colony.cages.some(c => c.strain === n && c.mice.length)), other = S.colony.strains.map(s => s.name).find(n => n !== X);
            const prevMeta = br.strains[X]; br.strains[X] = { purpose: 'cross', notes: 'rename keeps this', collapsed: false };
            side(X).click(); await sleep(300); R.left1 = { btns: sideBtns(), hint: !!document.getElementById('strainHint') };
            await tab('breeding'); R.onBreeding = sideBtns(); await tab('cages');
            const nCages = S.colony.cages.filter(c => c.strain === X).length, nArch = S.colony.archive.filter(e => e.strain === X).length;
            document.getElementById('btnEditStrain').click(); await sleep(250);
            let ov = top(), inp = ov.querySelector('input'); R.dlg = { title: ov.querySelector('h3').textContent, value: inp.value === X };
            inp.value = other; btn(ov, 'Rename').click(); await sleep(250); R.dup = { err: ov.querySelector('.form-err').textContent, open: !!top() };
            inp.value = 'RenamedLine1'; S.dirty = false; btn(ov, 'Rename').click(); await sleep(400);
            R.renamed = { has: S.colony.strains.some(s => s.name === 'RenamedLine1'), old: S.colony.strains.some(s => s.name === X), cages: S.colony.cages.filter(c => c.strain === 'RenamedLine1').length, nCages, arch: S.colony.archive.filter(e => e.strain === 'RenamedLine1').length, nArch,
                          strain: S.strain, dirty: S.dirty, notes: (br.strains['RenamedLine1'] || {}).notes, oldMeta: X in br.strains, status: document.getElementById('status').textContent, row: [...document.querySelectorAll('#side .strain-item.on')].map(d => d.firstChild.textContent), open: !!top() };
            MH.app.undo(); await sleep(300);
            R.undone = { old: S.colony.strains.some(s => s.name === X), nw: S.colony.strains.some(s => s.name === 'RenamedLine1'), strain: S.strain, notes: (br.strains[X] || {}).notes, newMeta: 'RenamedLine1' in br.strains, cages: S.colony.cages.filter(c => c.strain === X).length };
            // delete from the left column
            O.addStrain(S.colony, 'ZZ temp line'); MH.app.after('temp'); await sleep(300); side('ZZ temp line').click(); await sleep(300);
            document.getElementById('btnDeleteStrain').click(); await sleep(250); ov = top(); R.delDlg = { title: ov.querySelector('h3').textContent, danger: !!ov.querySelector('.danger-btn') };
            btn(ov, 'Delete').click(); await sleep(400);
            R.deleted = { gone: !S.colony.strains.some(s => s.name === 'ZZ temp line'), strain: S.strain, hint: !!document.getElementById('strainHint'), open: !!top() };
            if (prevMeta === undefined) delete br.strains[X]; else br.strains[X] = prevMeta; S.strain = null; MH.app.renderAll(); await sleep(200);
            // sex rule: a female cage takes only females, a male (stud) cage only males, a breeding cage either
            const fc = S.colony.cages.find(c => c.type === 'female' && c.mice.some(m => m.sex === 'F')), mc = S.colony.cages.find(c => c.type === 'male' || c.type === 'stud'), bc = S.colony.cages.find(c => c.type === 'breeding');
            const field = (o, lab) => [...o.querySelectorAll('label.fld')].find(l => l.firstChild && l.firstChild.textContent.replace(/ \\*$/, '') === lab), inputOf = (o, lab) => field(o, lab).querySelector('input,select');
            const openNew = async cage => { MH.forms.newMouse(S, cage.id, MH.app.after); await sleep(250); return top(); };
            const tryAdd = async (cage, sex, tag) => { const o = await openNew(cage), n0 = cage.mice.length; inputOf(o, 'Sex').value = sex; inputOf(o, 'Mouse ID (ear tag)').value = tag; btn(o, 'Add mouse').click(); await sleep(300);
              return { n: cage.mice.length - n0, open: !!top(), err: o.querySelector('.form-err') ? o.querySelector('.form-err').textContent : '' }; };
            let o2 = await openNew(fc); R.fNew = { def: inputOf(o2, 'Sex').value, hint: (field(o2, 'Sex').querySelector('.hint') || { textContent: '' }).textContent }; btn(o2, 'Cancel').click(); await sleep(150);
            R.fMale = await tryAdd(fc, 'M', 'SXF1'); btn(top(), 'Cancel').click(); await sleep(150);
            R.fUnknown = await tryAdd(fc, 'U', 'SXF2'); btn(top(), 'Cancel').click(); await sleep(150);
            R.fFemale = await tryAdd(fc, 'F', 'SXF3');
            o2 = await openNew(mc); R.mNew = { def: inputOf(o2, 'Sex').value, hint: (field(o2, 'Sex').querySelector('.hint') || { textContent: '' }).textContent }; btn(o2, 'Cancel').click(); await sleep(150);
            R.mFemale = await tryAdd(mc, 'F', 'SXM1'); btn(top(), 'Cancel').click(); await sleep(150);
            R.mMale = await tryAdd(mc, 'M', 'SXM2');
            o2 = await openNew(bc); R.bNew = { def: inputOf(o2, 'Sex').value, hint: (field(o2, 'Sex').querySelector('.hint') || { textContent: '' }).textContent }; btn(o2, 'Cancel').click(); await sleep(150);
            R.bMale = await tryAdd(bc, 'M', 'SXB1');
            MH.app.undo(); MH.app.undo(); MH.app.undo(); await sleep(300);   // the three mice that were allowed go again
            // moving a mouse into a cage of the other sex, and into a NEW cage whose letters say so
            const fm = fc.mice.find(m => m.sex === 'F'); R.moveSetup = { ok: !!fm && !!mc };
            const openMove = async () => { MH.forms.moveMice(S, [fm.uid], MH.app.after); await sleep(250); return top(); };
            /* the destination is chosen in steps: the cages of the mouse's own mouseline (step 1), "Other mouselines ▸" (step 2), the cages of the one you pick (step 3) */
            const stepTxt = w => [...w.querySelectorAll('.dr-item')].map(b => b.firstChild.textContent), stepNo = w => (w.querySelector('.dr-step') || {}).textContent;
            const pickCage = async (o, id) => {
              const w = o.querySelector('.dr'), cgx = O.cageById(S.colony, id), st = {}; w.querySelector('.dr-btn').click(); await sleep(100);
              const items = () => [...w.querySelectorAll('.dr-item')], byText = t => items().find(b => b.firstChild.textContent === t), byId = () => items().find(b => b.firstChild.textContent.startsWith(id + ' — '));
              st.step1 = stepNo(w); st.fcId = fc.id; st.dest = id; st.ids1 = stepTxt(w).filter(t => t.includes(' — ')).map(t => t.split(' — ')[0]); st.has2 = !!byText('Other mouselines ▸'); st.none = stepTxt(w)[0];
              st.homeOnly = st.ids1.every(i => O.cageById(S.colony, i).strain === fc.strain);
              let it = byId();
              if (!it) { byText('Other mouselines ▸').click(); await sleep(80); st.step2 = stepNo(w); st.strains2 = stepTxt(w); byText(cgx.strain).click(); await sleep(80); st.step3 = stepNo(w); st.ids3 = stepTxt(w).filter(t => t.includes(' — ')).map(t => t.split(' — ')[0]); st.only3 = st.ids3.every(i => O.cageById(S.colony, i).strain === cgx.strain); it = byId(); }
              it.click(); await sleep(80); st.btn = w.querySelector('.dr-btn').textContent; return st;
            };
            let om = await openMove(); R.moveSteps = await pickCage(om, mc.id); btn(om, 'Move').click(); await sleep(250);
            R.moveBad = { err: om.querySelector('.form-err').textContent, stays: O.locate(S.colony, fm.uid).cage.id === fc.id, open: !!top() };
            inputOf(om, '…or a new cage ID').value = 'M_99999-99955'; btn(om, 'Move').click(); await sleep(250);
            R.moveNewBad = { err: om.querySelector('.form-err').textContent, made: !!O.cageById(S.colony, 'M_99999-99955'), stays: O.locate(S.colony, fm.uid).cage.id === fc.id };
            inputOf(om, '…or a new cage ID').value = 'F_99999-99955'; btn(om, 'Move').click(); await sleep(400);
            R.moveNewOk = { made: !!O.cageById(S.colony, 'F_99999-99955'), moved: O.locate(S.colony, fm.uid).cage.id === 'F_99999-99955', open: !!top() }; MH.app.undo(); await sleep(300);
            R.moveUndone = { gone: !O.cageById(S.colony, 'F_99999-99955'), back: O.locate(S.colony, fm.uid).cage.id === fc.id };
            // changing the sex of a mouse in a female cage to male
            MH.forms.editMice(S, [fm.uid], MH.app.after); await sleep(250); const oe = top(); inputOf(oe, 'Sex').value = 'M'; btn(oe, 'OK').click(); await sleep(250);
            R.editBad = { err: oe.querySelector('.form-err').textContent, sex: O.locate(S.colony, fm.uid).mouse.sex, open: !!top() }; btn(oe, 'Cancel').click(); await sleep(150);""", timeout=120)
        X_ = r["moveSetup"]
        check("mouseline actions are in the left column only: the middle column of the Cages page has no ‘+ New mouseline’ and no mouseline delete button (only ‘+ New cage’ and a ‘+ Cage’ per mouseline); the left column has ‘+ New mouseline’ and, with nothing picked, a hint",
              "+ New mouseline" not in r["mid"]["bar"] and "+ New cage" in r["mid"]["bar"] and r["mid"]["danger"] == 0 and r["mid"]["perStrain"] == ["+ Cage"] and r["left0"] == {"btns": ["+ New mouseline"], "hint": True}, (r["mid"], r["left0"]))
        check("picking a mouseline in the left column adds ‘✎ Edit mouseline’ and ‘🗑 Delete mouseline’ there (on every page that has the list, e.g. Breeding) and removes the hint",
              r["left1"] == {"btns": ["+ New mouseline", "✎ Edit mouseline", "🗑 Delete mouseline"], "hint": False} and r["onBreeding"] == ["+ New mouseline", "✎ Edit mouseline", "🗑 Delete mouseline"], (r["left1"], r["onBreeding"]))
        check("‘✎ Edit mouseline’ opens a rename window with the current name; an existing name is refused (the window stays open)",
              r["dlg"] == {"title": "Edit mouseline", "value": True} and "already exists" in r["dup"]["err"] and r["dup"]["open"], (r["dlg"], r["dup"]))
        rn = r["renamed"]
        check("renaming changes the mouseline everywhere: its cages and the sacrificed list carry the new name, the old name is gone, the picked mouseline follows, the strain notes of the Breeding page move along, the file is marked unsaved",
              rn["has"] and not rn["old"] and rn["cages"] == rn["nCages"] and rn["arch"] == rn["nArch"] and rn["strain"] == "RenamedLine1" and rn["notes"] == "rename keeps this" and not rn["oldMeta"] and rn["dirty"] is True and "Renamed mouseline" in rn["status"] and rn["row"] == ["RenamedLine1"] and not rn["open"], rn)
        ud = r["undone"]
        check("Ctrl+Z puts the old name back everywhere, including the strain notes, and unpicks the name that no longer exists", ud["old"] and not ud["nw"] and ud["strain"] is None and ud["notes"] == "rename keeps this" and not ud["newMeta"] and ud["cages"] == rn["nCages"], ud)
        check("‘🗑 Delete mouseline’ in the left column asks first (red button) and deletes the picked mouseline; nothing stays picked",
              r["delDlg"] == {"title": "Delete mouseline", "danger": True} and r["deleted"] == {"gone": True, "strain": None, "hint": True, "open": False}, (r["delDlg"], r["deleted"]))
        check("a female cage's New mouse window starts on Female and says only females are accepted; a male cage's on Male; a breeding cage's takes either",
              X_["ok"] and r["fNew"]["def"] == "F" and "only female mice" in r["fNew"]["hint"] and r["mNew"]["def"] == "M" and "only male mice" in r["mNew"]["hint"] and r["bNew"]["hint"] == "", (r["fNew"], r["mNew"], r["bNew"]))
        check("adding a male (or a mouse of unknown sex) to a female cage is refused with a warning naming the cage; a female is added",
              r["fMale"]["n"] == 0 and r["fMale"]["open"] and "female cage" in r["fMale"]["err"] and r["fMale"]["err"].startswith("⚠") and r["fUnknown"]["n"] == 0 and "female cage" in r["fUnknown"]["err"] and r["fFemale"] == {"n": 1, "open": False, "err": ""}, (r["fMale"], r["fUnknown"], r["fFemale"]))
        check("adding a female to a male cage is refused; a male is added; a breeding cage takes a male",
              r["mFemale"]["n"] == 0 and r["mFemale"]["open"] and "male cage" in r["mFemale"]["err"] and r["mMale"] == {"n": 1, "open": False, "err": ""} and r["bMale"] == {"n": 1, "open": False, "err": ""}, (r["mFemale"], r["mMale"], r["bMale"]))
        check("moving a female into a male cage is refused with the warning and the mouse names, and the mouse stays; the same for a NEW cage whose number starts with M (no cage is created); a new F cage works and one undo takes it back",
              "male cage" in r["moveBad"]["err"] and r["moveBad"]["stays"] and r["moveBad"]["open"] and "Not allowed" in r["moveBad"]["err"] and "male cage" in r["moveNewBad"]["err"] and not r["moveNewBad"]["made"] and r["moveNewBad"]["stays"]
              and r["moveNewOk"] == {"made": True, "moved": True, "open": False} and r["moveUndone"] == {"gone": True, "back": True}, (r["moveBad"], r["moveNewBad"], r["moveNewOk"], r["moveUndone"]))
        check("changing the sex of a mouse in a female cage to male is refused with the warning; the mouse keeps its sex", "female cage" in r["editBad"]["err"] and r["editBad"]["sex"] == "F" and r["editBad"]["open"], r["editBad"])
        ms = r["moveSteps"]
        check("Move: the destination is chosen in steps — step 1 lists only the cages of the mouse's own mouseline (not its own cage) with ‘— none —’ and ‘Other mouselines ▸’; step 2 the other mouselines; step 3 only the cages of the one picked; the choice shows on the button",
              ms["step1"] == "1" and ms["has2"] and ms["none"] == "— none —" and ms["homeOnly"] and ms["fcId"] not in ms["ids1"] and ms["btn"].startswith(ms["dest"] + " — ")
              and (ms["dest"] in ms["ids1"] or (ms.get("step2") == "2" and ms.get("step3") == "3" and ms["only3"] and ms["dest"] in ms["ids3"] and ms["fcId"] not in ms["ids3"] and "◂" in ms["strains2"][0])), ms)
        # --- U: Cages page — the ear tag in a mouse's Mother / Father column is a link to that parent's info card (a window: walk up the family tree, ← back, Open cage); a tag that matches nobody stays plain text
        r = run_js(window, """
            const S = MH.app.S, O = MH.ops, I = MH.info, sleep = ms => new Promise(r => setTimeout(r, ms));
            const tab = t => { document.querySelector('.tabs button[data-tab=' + t + ']').click(); return sleep(400); };
            const top = () => [...document.querySelectorAll('.overlay')].pop(), btn = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent === t);
            S.strain = null; S.q = ''; document.getElementById('q').value = ''; S.types.clear();
            const mice = S.colony.cages.flatMap(c => c.mice.map(m => ({ c, m })));
            const dam = mice.find(x => x.m.sex === 'F' && x.m.tag), gran = mice.find(x => x.m.sex === 'F' && x.m.tag && x.m !== dam.m && x.m.tag !== dam.m.tag), kid = mice.find(x => x.m.tag && x.m !== dam.m && x.m !== gran.m && x.c !== dam.c);
            R.setup = !!dam && !!gran && !!kid;
            const keep = { k: [kid.m.motherTag, kid.m.motherUid, kid.m.fatherTag, kid.m.fatherUid], d: [dam.m.motherTag, dam.m.motherUid] };
            kid.m.motherTag = dam.m.tag; kid.m.motherUid = dam.m.uid; kid.m.fatherTag = 'NOBODY99'; kid.m.fatherUid = ''; dam.m.motherTag = gran.m.tag; dam.m.motherUid = gran.m.uid;
            S.open.clear(); S.open.add(kid.c.id); await tab('cages');
            const cell = i => { const tr = [...document.querySelectorAll('[data-cage="' + CSS.escape(kid.c.id) + '"] .detail table.tbl tbody tr')].find(t => t.children[1].textContent === kid.m.tag && t.children[8].textContent.includes(dam.m.tag)); return tr ? tr.children[i] : null; };
            const mc = cell(8), fc = cell(9);
            R.cells = { mother: { btn: !!mc.querySelector('button.lnk'), text: mc.textContent }, father: { btn: !!fc.querySelector('button.lnk'), text: fc.textContent, title: fc.title } };
            mc.querySelector('button.lnk').click(); await sleep(300);
            let ov = top(); const tagOf = () => ov.querySelector('.mi-tag').textContent;
            R.card = { open: !!ov, tag: tagOf(), want: '#' + dam.m.tag, head: ov.querySelector('.minfo h2.sec').textContent, backBtn: !!btn(ov, '← back'), openCage: !!btn(ov, 'Open cage'), parents: ov.querySelector('.mi-sec').textContent.replace(/\\s+/g, ' ') };
            ov.querySelector('.mi-par button.lnk').click(); await sleep(300); R.up = { tag: tagOf(), want: '#' + gran.m.tag, back: [...ov.querySelectorAll('button')].some(b => b.textContent.startsWith('← back to #' + dam.m.tag)), stillOne: document.querySelectorAll('.overlay').length };
            [...ov.querySelectorAll('button')].find(b => b.textContent.startsWith('← back')).click(); await sleep(300); R.back = { tag: tagOf() };
            R.archiveCard = I.current();   // the Archive page's own card is not touched
            btn(ov, 'Open cage').click(); await sleep(400); R.opened = { closed: !top(), tab: S.tab, open: S.open.has(dam.c.id) };
            [kid.m.motherTag, kid.m.motherUid, kid.m.fatherTag, kid.m.fatherUid] = keep.k; [dam.m.motherTag, dam.m.motherUid] = keep.d; MH.app.renderAll(); await sleep(200);""", timeout=90)
        check("Cages page: in a mouse's Mother / Father columns the ear tag of a parent that exists is a link (button); a tag that matches nobody stays plain text with a tooltip",
              r["setup"] and r["cells"]["mother"]["btn"] and r["cells"]["father"] == {"btn": False, "text": "NOBODY99", "title": r["cells"]["father"]["title"]} and "not in the data" in r["cells"]["father"]["title"], r["cells"])
        check("clicking the mother's tag opens her info card in a window (her tag, her parents, Open cage); a link inside walks up to her own mother and ← back returns; the Archive page's own card is untouched",
              r["card"]["open"] and r["card"]["tag"] == r["card"]["want"] and r["card"]["head"] == "Mouse info" and not r["card"]["backBtn"] and r["card"]["openCage"] and r["up"]["tag"] == r["up"]["want"] and r["up"]["back"] and r["up"]["stillOne"] == 1 and r["back"]["tag"] == r["card"]["want"] and r["archiveCard"] == "", r)
        check("‘Open cage’ in that window closes it and opens the parent's cage on the Cages page", r["opened"] == {"closed": True, "tab": "cages", "open": True}, r["opened"])
        # --- V: 0.13 — the Breeding card's male (picked from a step-wise list, passed over to the plug) is written to the cage page's mating records; Mate takes its partners from the same lists
        r = run_js(window, """
            const S = MH.app.S, O = MH.ops, T = MH.tracker, D = MH.dates, sleep = ms => new Promise(r => setTimeout(r, ms));
            const tab = t => { document.querySelector('.tabs button[data-tab=' + t + ']').click(); return sleep(500); };
            const top = () => [...document.querySelectorAll('.overlay')].pop(), btn = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent === t);
            S.strain = null; S.q = ''; document.getElementById('q').value = ''; S.types.clear(); S.open.clear();
            const br = T.ensureBreeding(S.colony), ros = () => T.roster(S.colony), yr = D.todayISO().slice(0, 4);
            const e0 = ros().find(x => x.info && x.info.dam.uid && !x.rec.timed && !x.manual && x.info.cage.mice.some(m => m.sex === 'M' && m.tag));
            R.setup = !!e0;
            const uid = e0.info.dam.uid, key = e0.key, cur = () => ros().find(x => x.key === key), dam = () => O.locate(S.colony, uid).mouse;
            const male = e0.info.cage.mice.find(m => m.sex === 'M' && m.tag);
            const male2 = S.colony.cages.flatMap(c => c.mice.map(m => ({ c, m }))).find(x => x.m.sex === 'M' && x.m.tag && x.m.uid !== male.uid && x.c.strain === e0.strain);
            const keepRec = JSON.stringify(e0.rec), keepM = JSON.stringify(dam().matings), n0 = dam().matings.length;
            Object.assign(cur().rec, { sections: ['male', 'plug'], folded: false, maleIntroDate: '', maleUid: '', maleTag: '', plugDate: '', plugMaleUid: '', plugMaleTag: '' });
            await tab('breeding');
            const card = () => [...document.querySelectorAll('.card')].find(c => c.querySelector('.cageno') && c.querySelector('.cageno').firstChild.textContent === e0.short && c.textContent.includes('#' + e0.tag));
            const sec = k => [...card().querySelectorAll('.sec')].find(s => s.querySelector('h4') && s.querySelector('h4').textContent.toLowerCase().includes(k));
            const items = root => [...root.querySelectorAll('.dr-item')], itxt = root => items(root).map(b => b.firstChild.textContent);
            const typeDate = async (k, v) => { const i = sec(k).querySelector('input[placeholder="M/D"]'); i.value = v; i.dispatchEvent(new Event('change')); await sleep(500); };
            const line = k => (sec(k).querySelector('.mate-line') || { textContent: '' }).textContent, status = () => document.getElementById('status').textContent;
            const rI = d => dam().matings.find(r => !r.hasPlug && r.date === yr + '-' + d), rP = d => dam().matings.find(r => r.hasPlug && r.date === yr + '-' + d);
            // 1. the male: a step-wise list, his own cage first
            sec('male introduced').querySelector('.dr-btn').click(); await sleep(150);
            let p = sec('male introduced');
            R.list1 = { step: p.querySelector('.dr-step').textContent, secs: [...p.querySelectorAll('.dr-sec')].map(x => x.textContent), hasMale: itxt(p).some(t => t.startsWith(male.tag + ' — ')), none: itxt(p)[0], next: itxt(p).includes('Other mouselines ▸') };
            items(p).find(b => b.firstChild.textContent === 'Other mouselines ▸').click(); await sleep(100); R.list2 = p.querySelector('.dr-step').textContent;
            items(p).find(b => b.firstChild.textContent.startsWith('◂ ')).click(); await sleep(100);
            items(p).find(b => b.firstChild.textContent.startsWith(male.tag + ' — ')).click(); await sleep(400);
            R.picked = { uid: cur().rec.maleUid === male.uid, tag: cur().rec.maleTag === male.tag, btn: sec('male introduced').querySelector('.dr-btn').textContent.startsWith(male.tag + ' — '), noWrite: dam().matings.length === n0 };
            // 2. the day: the mating goes to the cage page
            await typeDate('male introduced', '12/01');
            R.intro = { rec: rI('12-01') ? { plug: rI('12-01').hasPlug, partners: rI('12-01').partners, uids: rI('12-01').partnerUids } : null, n: dam().matings.length - n0, status: status(), line: line('male introduced'), recorded: cur().rec.maleRecorded, undo: O.history.undoLabel() };
            // 3. the plug: the male is passed over; its date goes to the cage page as a plug record
            R.plugBefore = { label: sec('plug date').querySelector('label.pkf').firstChild.textContent, btn: sec('plug date').querySelector('.dr-btn').textContent.startsWith(male.tag + ' — ') };
            await typeDate('plug date', '12/03');
            R.plug = { uids: rP('12-03') ? rP('12-03').partnerUids : null, n: dam().matings.length - n0, line: line('plug date'), own: cur().rec.plugMaleUid, seen: cur().rec.plugSeen };
            // 4. another male for the plug: the cage's plug record follows, the male put in stays
            if (male2) {
              const pp = sec('plug date'); pp.querySelector('.dr-btn').click(); await sleep(150);
              items(pp).find(b => b.firstChild.textContent.startsWith(male2.m.tag + ' — ')).click(); await sleep(450);
              R.plug2 = { uids: rP('12-03').partnerUids, own: cur().rec.plugMaleUid === male2.m.uid, label: sec('plug date').querySelector('label.pkf').firstChild.textContent, introKept: rI('12-01').partnerUids };
            }
            // 5. a corrected date MOVES the cage's record
            const nb = dam().matings.length; await typeDate('male introduced', '12/02');
            R.moved = { n: dam().matings.length - nb, old: !!rI('12-01'), nw: !!rI('12-02'), uids: rI('12-02') ? rI('12-02').partnerUids : null };
            // 6. clearing the date asks about the cage's record: keep it → ‘use cage data’ brings it back → clear and remove
            await typeDate('male introduced', ''); let ov = top();
            R.ask = { title: ov ? ov.querySelector('h3').textContent : '', text: ov ? ov.querySelector('p').textContent : '' };
            btn(ov, 'Cancel').click(); await sleep(250);
            R.kept = { cage: !!rI('12-02'), card: cur().rec.maleIntroDate, line: line('male introduced') };
            const use = [...sec('male introduced').querySelectorAll('button')].find(b => b.textContent === 'use cage data'); R.useBtn = !!use;
            if (use) { use.click(); await sleep(300); }
            R.used = { card: cur().rec.maleIntroDate === yr + '-12-02', uid: cur().rec.maleUid === male.uid, line: line('male introduced'), cageN: dam().matings.length - nb };
            await typeDate('male introduced', ''); ov = top(); btn(ov, 'Remove from cage').click(); await sleep(400);
            R.removed = { cage: !!rI('12-02'), card: cur().rec.maleIntroDate, status: status(), top: !!top() };
            // 7. every write was one undo step: intro added, plug added, (plug male changed), date moved, record removed
            const steps = 4 + (male2 ? 1 : 0); for (let i = 0; i < steps; i++) { MH.app.undo(); await sleep(150); }
            R.undone = { same: JSON.stringify(dam().matings) === keepM, steps };
            br.dams[key] = JSON.parse(keepRec);
            // 8. Mate: the ticked female is filled in; the male comes from the same step-wise list
            await tab('cages');
            MH.forms.mate(S, [uid], MH.app.after); await sleep(300); const mo = top();
            R.mateOpen = { labels: [...mo.querySelectorAll('.fld')].map(l => l.firstChild.textContent).slice(0, 4), chips: [...mo.querySelectorAll('.pk-chips')].map(x => x.textContent) };
            btn(mo, 'Record mating').click(); await sleep(250); R.mateNoMale = mo.querySelector('.form-err').textContent;
            const mw = mo.querySelectorAll('.pk')[1]; mw.querySelector('.dr-btn').click(); await sleep(150);
            R.mateList = { step: mw.querySelector('.dr-step').textContent, secs: [...mw.querySelectorAll('.dr-sec')].map(x => x.textContent), next: itxt(mw).includes('Other mouselines ▸') };
            items(mw).find(b => b.firstChild.textContent.startsWith(male.tag + ' — ')).click(); await sleep(150);
            R.mateChip = mw.querySelector('.pk-chips').textContent;
            btn(mo, 'Record mating').click(); await sleep(450);
            const nm = dam().matings.find(r => r.date === D.todayISO() && !r.hasPlug && r.partnerUids.includes(male.uid));
            R.mateDone = { rec: !!nm, n: dam().matings.length - n0, closed: !top(), status: status() };
            MH.app.undo(); await sleep(250); R.mateUndone = JSON.stringify(dam().matings) === keepM;
            MH.app.renderAll(); await sleep(200);""", timeout=120)
        check("Breeding card: the male is picked from a step-wise list (step 1: the dam's cage first, then the rest of the mouseline; ‘Other mouselines ▸’ goes to step 2 and ‘◂’ back); nothing is written to the cage until there is a date as well",
              r["setup"] and r["list1"]["step"] == "1" and r["list1"]["hasMale"] and r["list1"]["none"] == "— none —" and r["list1"]["next"] and "In this cage" in r["list1"]["secs"] and r["list2"] == "2" and all(r["picked"].values()), (r["list1"], r["list2"], r["picked"]))
        check("typing the day the male was put in writes that mating to the cage page (no plug, the male as partner, tag + uid), ticks ‘recorded’, says so in the status line and shows ✓ under the date; one undo step",
              r["intro"]["rec"] is not None and r["intro"]["rec"]["plug"] is False and len(r["intro"]["rec"]["partners"]) == 1 and r["intro"]["n"] == 1 and "mating recorded" in r["intro"]["status"] and "✓" in r["intro"]["line"] and r["intro"]["recorded"] and r["intro"]["undo"] == "Record mating", r["intro"])
        check("Plug date: the male is passed over from ‘Male introduced’ (labelled as such); typing the plug day adds a plug record to the cage with that male, and stage plug+ is on",
              r["plugBefore"]["btn"] and "the one put in" in r["plugBefore"]["label"] and r["plug"]["uids"] is not None and len(r["plug"]["uids"]) == 1 and r["plug"]["n"] == 2 and "✓" in r["plug"]["line"] and r["plug"]["own"] == "" and r["plug"]["seen"], (r["plugBefore"], r["plug"]))
        if "plug2" in r:
            check("another male can be picked for the plug: the cage's plug record follows, the male put in stays, and the label no longer says ‘the one put in’", r["plug2"]["own"] and len(r["plug2"]["uids"]) == 1 and r["plug2"]["uids"] != r["plug2"]["introKept"] and r["plug2"]["label"] == "male", r["plug2"])
        check("a corrected date moves the cage's record (no second record); clearing the date asks whether to remove the cage's record too — Cancel keeps it and the card offers ‘use cage data’, which brings it back; ‘Remove from cage’ deletes it",
              r["moved"]["n"] == 0 and not r["moved"]["old"] and r["moved"]["nw"] and "Remove from the cage too" in r["ask"]["title"] and "mating records still have" in r["ask"]["text"] and r["kept"]["cage"] and r["kept"]["card"] == "" and r["useBtn"]
              and r["used"]["card"] and r["used"]["uid"] and r["used"]["cageN"] == 0 and not r["removed"]["cage"] and r["removed"]["card"] == "" and "removed" in r["removed"]["status"] and not r["removed"]["top"], (r["moved"], r["ask"], r["kept"], r["used"], r["removed"]))
        check("every write to the cage page was one undo step: undoing them puts the cage's mating records back exactly", r["undone"]["same"], r["undone"])
        check("Mate: the dialog has Female(s) and Male(s) (the ticked mouse is filled in), refuses a missing male, takes the male from the same step-wise list and records the mating (one undo step)",
              r["mateOpen"]["labels"][:2] == ["Female(s) *", "Male(s) *"] and "♀" in r["mateOpen"]["chips"][0] and r["mateOpen"]["chips"][1] == "none chosen" and "Male(s) is required" in r["mateNoMale"] and r["mateList"]["step"] == "1" and r["mateList"]["next"] and "In this cage" in r["mateList"]["secs"]
              and "♂" in r["mateChip"] and r["mateDone"]["rec"] and r["mateDone"]["n"] == 1 and r["mateDone"]["closed"] and r["mateUndone"], (r["mateOpen"], r["mateNoMale"], r["mateList"], r["mateChip"], r["mateDone"], r["mateUndone"]))
        # --- W: 0.14 — the father of new pups: pre-filled from the dam's latest mating record; a ⚠ when that record is more than 20 days from the DOB ("father is correct" turns it off); the Breeding card's "add litter to cage" has the same father list
        r = run_js(window, """
            const S = MH.app.S, O = MH.ops, T = MH.tracker, D = MH.dates, P = MH.pick, sleep = ms => new Promise(r => setTimeout(r, ms));
            const top = () => [...document.querySelectorAll('.overlay')].pop(), btn = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent === t);
            const items = root => [...root.querySelectorAll('.dr-item')], today = D.todayISO(), ago = n => D.addDays(today, -n);
            S.strain = null; S.q = ''; document.getElementById('q').value = ''; S.types.clear(); S.open.clear();
            const tagged = st => P.candidates(S.colony, { sex: 'M', strain: st }).filter(x => x.tag);
            const cg = S.colony.cages.find(c => c.type === 'breeding' && c.mice.filter(m => m.sex === 'F').length === 1 && c.mice.some(m => m.sex === 'M' && m.tag) && tagged(c.strain).length >= 2);
            R.setup = !!cg;
            const cage = () => O.cageById(S.colony, cg.id), duid = cg.mice.find(m => m.sex === 'F').uid, dam = () => O.locate(S.colony, duid).mouse;
            const male = cg.mice.find(m => m.sex === 'M' && m.tag), male2 = tagged(cg.strain).find(x => x.uid !== male.uid);
            const keepM = JSON.stringify(dam().matings), n0 = cage().litters.length, mk = (d, m, plug) => ({ date: d, hasPlug: !!plug, partners: [m.tag], partnerUids: [m.uid] });
            const open = async () => { MH.forms.newPups(S, cg.id, MH.app.after); await sleep(300); return top(); };
            const warnOf = ov => { const w = ov.querySelector('.father-warn'); return { shown: !!w && !w.hidden, text: w ? w.querySelector('.fw-txt').textContent : '', ok: !!w && w.classList.contains('ok') }; };
            const fatherBtn = ov => ov.querySelector('.dr-btn').textContent;
            const setDob = async (ov, iso) => { const i = ov.querySelector('input[type=date]'); i.value = iso; i.dispatchEvent(new Event('input')); await sleep(80); };
            const pick = async (ov, who) => { ov.querySelector('.dr-btn').click(); await sleep(120); items(ov).find(b => b.firstChild.textContent.startsWith(who.tag + ' — ')).click(); await sleep(150); };
            // 1. the Cages page: her only mating record is 30 days old
            dam().matings = [mk(ago(30), male)];
            let ov = await open();
            R.a1 = { btn: fatherBtn(ov).startsWith(male.tag + ' — '), w: warnOf(ov), md: D.fmtMD(ago(30)), hint: ov.textContent.includes('Taken from her latest mating') };
            const chk = ov.querySelector('.father-warn input[type=checkbox]'); chk.click(); await sleep(80); R.a2 = warnOf(ov); chk.click(); await sleep(80); R.a2b = warnOf(ov);
            await setDob(ov, D.addDays(ago(30), 20)); R.a3 = warnOf(ov).shown;
            await setDob(ov, D.addDays(ago(30), 21)); R.a4 = warnOf(ov).text;
            await setDob(ov, D.addDays(ago(30), -21)); R.a4b = warnOf(ov).text;
            await setDob(ov, today);
            await pick(ov, male2); R.a5 = { shown: warnOf(ov).shown, btn: fatherBtn(ov).startsWith(male2.tag + ' — ') };
            await pick(ov, male); R.a5b = warnOf(ov).shown;
            btn(ov, 'Cancel').click(); await sleep(200); R.a6 = { closed: !top(), same: cage().litters.length === n0 };
            // 2. the warning does not block: the litter is added with the suggested father (one undo step)
            ov = await open(); ov.querySelector('input[type=number]').value = '3'; btn(ov, 'Add pups').click(); await sleep(400);
            const L = cage().litters[cage().litters.length - 1];
            R.a7 = { closed: !top(), added: cage().litters.length - n0, father: !!L && L.fatherUid === male.uid && L.fatherTag === male.tag, undo: O.history.undoLabel() };
            MH.app.undo(); await sleep(250); R.a7u = cage().litters.length === n0;
            // 3. a recent latest record: no ⚠, and the LATEST record's male is the suggestion; no record at all: no father, no ⚠
            dam().matings = [mk(ago(30), male), mk(ago(5), male2, true)];
            ov = await open(); R.b = { btn: fatherBtn(ov).startsWith(male2.tag + ' — '), shown: warnOf(ov).shown }; btn(ov, 'Cancel').click(); await sleep(200);
            dam().matings = [];
            ov = await open(); R.b0 = { btn: fatherBtn(ov).includes('choose a male'), shown: warnOf(ov).shown, hint: ov.textContent.includes('Pick from the colony') }; btn(ov, 'Cancel').click(); await sleep(200);
            dam().matings = JSON.parse(keepM);
            // 4. the Breeding card: a DOB typed on a card whose cage has no litter → "add litter to cage" now asks WHICH father (pre-set, ⚠ when old)
            S.tab = 'breeding'; MH.app.renderAll(); await sleep(300);
            const ent = T.roster(S.colony).find(x => !x.gone && x.info && x.info.dam.uid && !x.manual && !x.rec.timed && !x.info.dam.litter && !x.info.cage.litters.length && x.tag && tagged(x.strain).length >= 2);
            R.cardSetup = !!ent;
            const euid = ent.info.dam.uid, edam = () => O.locate(S.colony, euid).mouse, keepE = JSON.stringify(edam().matings), brs = T.ensureBreeding(S.colony), keepRec = JSON.stringify(ent.rec);
            const mA = tagged(ent.strain)[0], mB = tagged(ent.strain)[1], ec = () => O.cageById(S.colony, ent.cageId);
            edam().matings = [mk(ago(30), mA)];
            const cardOf = e => [...document.querySelectorAll('#main .card')].find(c => c.querySelector('.cageno').firstChild.textContent === e.short && c.querySelector('.tag').textContent.startsWith('#' + e.tag));
            const warnBar = () => { const c = cardOf(ent); return c ? c.querySelector('.warn') : null; };
            const typeDob = async () => { const f = [...cardOf(ent).querySelectorAll('label.fld')].find(l => l.textContent.startsWith('DOB')).querySelector('input'), p = today.split('-'); f.value = (+p[1]) + '/' + (+p[2]) + '/' + p[0].slice(2); f.dispatchEvent(new Event('change')); await sleep(300); };
            const resetCard = async () => { Object.assign(ent.rec, { sections: ['pups'], folded: false, pupsDob: '', pupsBorn: '', pupsCurrent: '' }); ent.rec.src.pups = ''; S.tab = 'breeding'; MH.app.renderAll(); await sleep(400); };
            await resetCard(); await typeDob(); btn(warnBar(), 'add litter to cage').click(); await sleep(250); let o2 = top();
            R.c1 = { title: o2.querySelector('h3').textContent, intro: o2.querySelector('p').textContent, btn: fatherBtn(o2).startsWith(mA.tag + ' — '), w: warnOf(o2), md: D.fmtMD(ago(30)) };
            o2.querySelector('.father-warn input[type=checkbox]').click(); await sleep(80); R.c2 = warnOf(o2);
            await pick(o2, mB); R.c3 = { btn: fatherBtn(o2).startsWith(mB.tag + ' — '), shown: warnOf(o2).shown };
            btn(o2, 'Add litter').click(); await sleep(400);
            const EL = ec().litters[0];
            R.c4 = { n: ec().litters.length, father: !!EL && EL.fatherUid === mB.uid && EL.fatherTag === mB.tag, closed: !top(), undo: O.history.undoLabel() };
            MH.app.undo(); await sleep(250); await resetCard(); await typeDob();   // the undo made the card follow the cage (no litter there any more → pups cleared): type the DOB again
            btn(warnBar(), 'add litter to cage').click(); await sleep(250); o2 = top(); btn(o2, 'Add litter').click(); await sleep(400);
            const EL2 = ec().litters[0]; R.c5 = { n: ec().litters.length, father: !!EL2 && EL2.fatherUid === mA.uid };
            MH.app.undo(); await sleep(250);
            // put everything back
            edam().matings = JSON.parse(keepE); brs.dams[ent.key] = JSON.parse(keepRec); dam().matings = JSON.parse(keepM); MH.app.renderAll(); await sleep(300);
            R.back = { litters: cage().litters.length === n0 && ec().litters.length === 0 };""", timeout=120)
        check("New pups (Cages page): the father is pre-filled with the first male of her latest mating record (‘Taken from her latest mating’), and when that record is 30 days from the DOB a ⚠ names its date and says so",
              r["setup"] and r["a1"]["btn"] and r["a1"]["hint"] and r["a1"]["w"]["shown"] and r["a1"]["md"] in r["a1"]["w"]["text"] and "30 days before the DOB" in r["a1"]["w"]["text"] and r["a1"]["w"]["text"].startswith("⚠"), r["a1"])
        check("the ⚠ follows the DOB field (exactly 20 days: none; 21 days: shown; a record 21 days AFTER the DOB: shown, saying ‘after’); the ‘father is correct’ box turns it off (✓ Father confirmed) and unticking brings it back; choosing another male ends it, choosing the suggested one again brings it back",
              r["a2"]["ok"] and "✓" in r["a2"]["text"] and not r["a2b"]["ok"] and r["a2b"]["shown"] and r["a3"] is False and "21 days before the DOB" in r["a4"] and "21 days after the DOB" in r["a4b"] and r["a5"] == {"shown": False, "btn": True} and r["a5b"] is True,
              (r["a2"], r["a2b"], r["a3"], r["a4"], r["a4b"], r["a5"], r["a5b"]))
        check("the warning never blocks: Cancel adds nothing; ‘Add pups’ with the ⚠ showing creates the litter with the suggested father (tag and link), as one undo step",
              r["a6"] == {"closed": True, "same": True} and r["a7"] == {"closed": True, "added": 1, "father": True, "undo": "New pups"} and r["a7u"], (r["a6"], r["a7"], r["a7u"]))
        check("a recent latest record (5 days) gives no ⚠ and its male is the suggestion (the LATEST record, not the first); with no mating record there is no father, no ⚠ and the hint says to pick one",
              r["b"] == {"btn": True, "shown": False} and r["b0"] == {"btn": True, "shown": False, "hint": True}, (r["b"], r["b0"]))
        check("Breeding card: ‘add litter to cage’ is now a dialog with the Father list (pre-set to the first male of her latest mating, ⚠ when that is 30 days from the DOB, ‘father is correct’ turns it off); another male can be chosen, and the litter gets him (one undo step); untouched, it gets the suggested male",
              r["cardSetup"] and r["c1"]["title"] == "Add litter to cage" and r["c1"]["btn"] and r["c1"]["w"]["shown"] and r["c1"]["md"] in r["c1"]["w"]["text"] and "30 days before the DOB" in r["c1"]["w"]["text"]
              and "not entered" in r["c1"]["intro"] and "Ctrl+Z" in r["c1"]["intro"] and r["c2"]["ok"] and r["c3"] == {"btn": True, "shown": False}
              and r["c4"] == {"n": 1, "father": True, "closed": True, "undo": "New pups"} and r["c5"] == {"n": 1, "father": True} and r["back"]["litters"], (r["c1"], r["c2"], r["c3"], r["c4"], r["c5"], r["back"]))
        # --- N: the page order (Rack, Cages, Breeding, Archive); the Cages page's "Next 21 days" panel on / off (remembered per computer); the Export ET window for the sticker printer
        r = run_js(window, """
            const S = MH.app.S, sleep = ms => new Promise(r => setTimeout(r, ms)), shown = () => getComputedStyle(document.getElementById('right')).display !== 'none', ncols = () => getComputedStyle(document.querySelector('.layout')).gridTemplateColumns.split(' ').length;
            const tab = t => { document.querySelector('.tabs button[data-tab=' + t + ']').click(); return sleep(400); };
            R.tabs = [...document.querySelectorAll('.tabs button')].map(b => b.dataset.tab);
            const av = document.getElementById('appVer');
            const logo = document.querySelector('header h1 img.logo');
            R.ver = { text: av.textContent, shown: !av.hidden, tip: av.title, h1: document.querySelector('header h1').textContent.replace(/\\s+/g, ' ').trim(), doc: document.title, logo: !!logo && logo.complete && logo.naturalWidth > 0 };
            await tab('cages');
            R.on = { shown: shown(), cols: ncols(), panel: !!document.querySelector('#right .up-hd'), btn: document.getElementById('btnUp').classList.contains('on') };
            document.getElementById('btnUp').click(); await sleep(500);
            R.off = { shown: shown(), cols: ncols(), btn: document.getElementById('btnUp').classList.contains('on'), s: S.upcoming };
            await tab('breeding'); R.breeding = shown(); await tab('archive'); R.archive = shown(); await tab('cages'); R.stillOff = !shown();
            R.cfgOff = (await window.pywebview.api.info()).config.show_upcoming;
            document.getElementById('btnUp').click(); await sleep(500); R.backOn = { shown: shown(), cols: ncols() };
            document.getElementById('btnUpHide').click(); await sleep(500); R.hid = !shown();
            document.getElementById('btnUp').click(); await sleep(500); R.cfgOn = (await window.pywebview.api.info()).config.show_upcoming; R.final = shown();
            const c = S.colony.cages.find(x => x.mice.filter(m => m.tag).length >= 3 && x.mice.every(m => !m.tag || /^\\d+$/.test(m.tag.trim())));   // all-numeric ear tags: the order to expect is plain numeric
            R.cage = { id: c.id, mice: c.mice.map(m => ({ tag: m.tag, genotype: m.genotype })) };
            MH.app.goToCage(c.id); await sleep(400);
            document.querySelector(`[data-cage="${CSS.escape(c.id)}"] .et-btn`).click(); await sleep(300);
            const ov = document.querySelector('.overlay'), ta = ov.querySelector('textarea');
            R.title = ov.querySelector('h3').textContent; R.text = ta.value; R.ro = ta.readOnly; R.btns = [...ov.querySelectorAll('button')].map(b => b.textContent);
            const copy = [...ov.querySelectorAll('button')].find(b => b.textContent === 'Copy'); copy.click(); await sleep(400); R.copied = copy.textContent;""", timeout=90)
        check("page order is Rack, Cages, Breeding, Notes, Archive (Cages is still the page that opens first)", r["tabs"] == ["rack", "cages", "breeding", "notes", "archive"], r["tabs"])
        ver = g["VERSION"]
        check("the app is called mousePY: the header shows the mouse-on-a-trackpad logo (loaded) and the name with the version beside it (tooltip names version and system), the page title says mousePY and the window title carries name + version",
              r["ver"]["text"] == "v" + ver and r["ver"]["shown"] and ver in r["ver"]["tip"] and r["ver"]["h1"] == "mousePY v" + ver and r["ver"]["doc"] == "mousePY" and r["ver"]["logo"] and window.title == "mousePY " + ver, (r["ver"], window.title))
        check("Cages page: the ‘Next 21 days’ panel is on by default and the 📅 button switches it off (cages use the full width) and on again; its own Hide ✕ does the same; other pages keep their right-hand panel",
              r["on"] == {"shown": True, "cols": 3, "panel": True, "btn": True} and r["off"] == {"shown": False, "cols": 2, "btn": False, "s": False} and r["breeding"] and r["archive"] and r["stillOff"] and r["backOn"] == {"shown": True, "cols": 3} and r["hid"] and r["final"], r)
        check("the choice is stored in this computer's settings file (off -> false, on -> true)", r["cfgOff"] is False and r["cfgOn"] is True and api._cfg.data["show_upcoming"] is True, (r["cfgOff"], r["cfgOn"], api._cfg.data.get("show_upcoming")))
        mice = sorted([m for m in r["cage"]["mice"] if (m["tag"] or "").strip()], key=lambda m: [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", m["tag"].strip())])
        want = "\n".join([r["cage"]["id"]] + [(f"#{m['tag'].strip()}\t {m['genotype'].strip()}").rstrip() for m in mice])
        check("Export ET on an opened cage: a window with the cage number, then one '#tag<TAB> genotype' line per mouse, as read-only text with Copy / Save .txt / Close",
              r["text"] == want and r["ro"] and r["title"].startswith("Export ear tags") and r["btns"] == ["Close", "Save .txt…", "Copy"] and r["copied"] == "Copied ✓", (r["text"], want, r["btns"], r["copied"]))
        et_file = tmp / "et.txt"; api._test["save"] = [str(et_file)]
        r2 = run_js(window, """
            [...document.querySelectorAll('.overlay button')].find(b => b.textContent.startsWith('Save .txt')).click(); await new Promise(r => setTimeout(r, 900));
            R.name = (document.getElementById('status').textContent || ''); document.querySelectorAll('.overlay').forEach(o => o.remove()); R.x = 1;""")
        check("‘Save .txt…’ writes the same text (Windows line ends) through the native Save dialog", et_file.exists() and et_file.read_bytes().decode("utf-8") == want.replace("\n", "\r\n") + "\r\n", et_file.exists() and et_file.read_bytes()[:80])
        r3 = run_js(window, """
            const S = MH.app.S, sleep = ms => new Promise(r => setTimeout(r, ms)), q = document.getElementById('q');
            q.value = %s; q.dispatchEvent(new Event('input')); await sleep(400);
            const b = document.querySelector('#main .et-shown'); R.label = b.textContent; b.click(); await sleep(300);
            const ov = document.querySelector('.overlay'); R.text = ov.querySelector('textarea').value; R.title = ov.querySelector('h3').textContent; ov.remove();
            q.value = ''; q.dispatchEvent(new Event('input')); await sleep(300); R.all = document.querySelector('#main .et-shown').textContent; R.n = S.colony.cages.length;""" % json.dumps(r["cage"]["id"]))
        check("Export ET on the Cages page follows the search / filters: only the cage listed is exported; with no filter the button counts every cage", r3["label"] == "📋 Export ET · 1 cage" and r3["text"] == want and r3["all"] == f"📋 Export ET · {r3['n']} cages", r3)
        # --- O: weaning a litter takes its pups off the dam's Breeding card (Ctrl+Z puts them back); the wean window warns when a NEW cage's letters contradict the sex of the pups
        r = run_js(window, """
            const S = MH.app.S, T = MH.tracker, O = MH.ops, sleep = ms => new Promise(r => setTimeout(r, ms));
            const cardOf = e => [...document.querySelectorAll('#main .card')].find(c => c.querySelector('.cageno').firstChild.textContent === e.short && c.querySelector('.tag').textContent.startsWith('#' + e.tag));
            S.tab = 'breeding'; MH.app.renderAll(); await sleep(300);
            const ent = T.roster(S.colony).find(x => !x.gone && !x.manual && !x.rec.timed && x.info && x.info.dam.uid && x.info.dam.litter && x.info.cage.litters.length === 1 && x.tag);
            R.found = !!ent; const lit = ent.info.dam.litter, CG = ent.cageId; R.count = lit.count;
            ent.rec.folded = false; if (!ent.rec.sections.includes('pups')) ent.rec.sections.push('pups'); MH.app.renderAll(); await sleep(300);
            const showing = () => { const c = cardOf(ent); return c ? { section: /# born/.test(c.innerText), head: /wean\\s+\\d/.test(c.querySelector('.hd-mid').innerText) } : null; };
            R.before = showing();
            MH.forms.wean(S, CG, lit.uid, MH.app.after); await sleep(300);
            const ov = document.querySelector('.overlay'), row = ov.querySelector('.wn-row'), note = () => row.querySelector('.wn-note').textContent;
            const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input')); };
            const inputs = row.querySelectorAll('input'); set(inputs[0], String(lit.count)); set(inputs[1], 'F_99999-99901'); await sleep(100); R.noteWrong = note();
            set(inputs[1], 'M_99999-99901'); await sleep(100); R.noteRight = note();
            [...ov.querySelectorAll('button')].find(b => b.textContent === 'Wean').click(); await sleep(500);
            R.status = document.getElementById('status').textContent; const nc = O.cageById(S.colony, 'M_99999-99901'); R.newCage = nc ? nc.mice.length : -1;
            S.tab = 'breeding'; MH.app.renderAll(); await sleep(300); R.after = showing(); R.rec = [ent.rec.pupsDob, ent.rec.pupsBorn, ent.rec.sections.includes('pups')];
            MH.app.undo(); await sleep(400); S.tab = 'breeding'; MH.app.renderAll(); await sleep(300); R.undone = showing(); R.recUndone = ent.rec.pupsDob === lit.dob; R.cageGone = !O.cageById(S.colony, 'M_99999-99901');""", timeout=90)
        check("Breeding card with a litter in the cage shows the pups (Pups section + 'wean' date in the header)", r["found"] and r["before"] == {"section": True, "head": True}, r)
        check("Wean window: a NEW cage whose number starts with F for male pups is flagged (⚠ … female cage); M_ for males is not", "⚠" in r["noteWrong"] and "female cage" in r["noteWrong"] and "⚠" not in r["noteRight"] and r["noteRight"].startswith("New cage"), (r["noteWrong"], r["noteRight"]))
        check("after the wean the dam's card no longer shows pups (section, DOB, numbers, wean date all gone) and the pups are in the new cage", r["status"].startswith("Weaned") and r["newCage"] == r["count"] and r["after"] == {"section": False, "head": False} and r["rec"] == ["", "", False], r)
        check("Ctrl+Z on the wean: the litter is back in the cage, the new cage is gone, and the card shows the pups again", r["undone"] == {"section": True, "head": True} and r["recUndone"] and r["cageGone"], r)
        # --- Q: the Breeding page has the same three columns as the Cages page: mouseline list (left) · breeding cards (middle) · calendar (right); picking a mouseline shows only its cards
        r = run_js(window, """
            const S = MH.app.S, T = MH.tracker, sleep = ms => new Promise(r => setTimeout(r, ms)), q = document.getElementById('q');
            S.strain = null; S.q = ''; q.value = ''; document.querySelector('.tabs button[data-tab=breeding]').click(); await sleep(500);
            const rows = () => [...document.querySelectorAll('#side .strain-item')].map(d => ({ name: d.firstChild.textContent, n: +d.querySelector('.n').textContent, on: d.classList.contains('on'), zero: d.classList.contains('zero'), el: d }));
            const cardsBy = () => { const o = {}; document.querySelectorAll('#main .strain').forEach(s => { o[s.querySelector('h2').textContent] = s.querySelectorAll('.card').length; }); return o; };
            const sm = () => T.ensureBreeding(S.colony).strains, folded = n => !!(sm()[n] || {}).collapsed;
            const btn = t => [...document.querySelectorAll('#main .grp-view button')].find(b => b.textContent === t);
            R.cols = getComputedStyle(document.querySelector('.layout')).gridTemplateColumns.split(' ').length;
            R.side = { display: getComputedStyle(document.getElementById('side')).display, head: document.querySelector('#side h2.sec').textContent, newBtn: !!document.querySelector('#side .wide-btn'), cal: !!document.querySelector('#right .cal') };
            const r0 = rows(), all = r0[0], lines = r0.slice(1), by = cardsBy(), total = Object.values(by).reduce((a, x) => a + x, 0);
            R.all = { name: all.name, on: all.on, n: all.n, sum: lines.reduce((a, x) => a + x.n, 0), cards: total, roster: T.roster(S.colony).length, sorted: lines.every((x, i) => !i || lines[i - 1].name.localeCompare(x.name) <= 0) };
            R.same = Object.keys(by).every(n => lines.some(x => x.name === n && x.n === by[n])) && lines.filter(x => !(x.name in by)).every(x => x.n === 0);   // a mouseline without any cage is listed too (dimmed) but has no section in the "all" view
            R.zero = lines.every(x => x.zero === (x.n === 0));
            const pick = lines.find(x => x.n > 0), other = lines.find(x => x.name !== pick.name && x.n > 0); R.pick = pick.name; R.hasOther = !!other;
            const otherFolded = other ? folded(other.name) : null;
            pick.el.click(); await sleep(400);
            const one = cardsBy(); R.one = { sections: Object.keys(one), cards: one[pick.name], want: pick.n, strain: S.strain, on: rows().filter(x => x.on).map(x => x.name) };
            btn('Collapse all').click(); await sleep(300); R.collapsed = { pick: folded(pick.name), other: other ? folded(other.name) === otherFolded : true };
            btn('Expand all').click(); await sleep(300); R.expanded = { pick: folded(pick.name), other: other ? folded(other.name) === otherFolded : true };
            const ent = T.roster(S.colony).find(e => e.strain === pick.name && !e.gone);
            ent.rec.hidden = true; MH.app.rerenderBreeding(); await sleep(200); R.hid = { n: rows().find(x => x.name === pick.name).n, cards: Object.values(cardsBy())[0], total: rows()[0].n };
            ent.rec.hidden = false; MH.app.rerenderBreeding(); await sleep(200); R.unhid = rows().find(x => x.name === pick.name).n;
            S.q = 'zzz-no-such-text'; q.value = S.q; q.dispatchEvent(new Event('input')); await sleep(300);
            R.none = { msg: (document.querySelector('#main .empty') || {}).textContent || '', n: rows().find(x => x.name === pick.name).n, zero: rows().find(x => x.name === pick.name).zero };
            S.q = ''; q.value = ''; q.dispatchEvent(new Event('input')); await sleep(300);
            document.querySelector('.tabs button[data-tab=cages]').click(); await sleep(400); R.shared = S.strain;
            document.querySelector('.tabs button[data-tab=breeding]').click(); await sleep(400);
            rows().find(x => x.name === pick.name).el.click(); await sleep(400);
            R.back = { strain: S.strain, on: rows()[0].on, sections: Object.keys(cardsBy()).length, want: Object.keys(by).length };""", timeout=90)
        check("Breeding page: three columns like the Cages page — a ‘Mouseline’ list on the left (with + New mouseline), the breeding cards in the middle, the calendar on the right",
              r["cols"] == 3 and r["side"] == {"display": "block", "head": "Mouseline", "newBtn": True, "cal": True}, r)
        check("the list starts at ‘All mouselines’ (selected) with the number of breeding moms; the numbers add up and match the cards shown, one row per mouseline in alphabetical order, rows without a breeding cage are dimmed",
              r["all"]["name"] == "All mouselines" and r["all"]["on"] and r["all"]["n"] == r["all"]["sum"] == r["all"]["cards"] == r["all"]["roster"] and r["all"]["sorted"] and r["same"] and r["zero"], r)
        check("clicking a mouseline in the list shows only that mouseline's section (all its cards), highlights it and sets the shared mouseline filter",
              r["one"] == {"sections": [r["pick"]], "cards": r["one"]["want"], "want": r["one"]["want"], "strain": r["pick"], "on": [r["pick"]]} and r["one"]["cards"] > 0, r["one"])
        check("with a mouseline picked, the View buttons (Collapse all / Expand all) act on that mouseline only", r["collapsed"] == {"pick": True, "other": True} and r["expanded"] == {"pick": False, "other": True}, (r["collapsed"], r["expanded"], r["hasOther"]))
        check("hiding a card lowers its mouseline's number in the list at once (and the total); showing it brings the number back",
              r["hid"] == {"n": r["one"]["want"] - 1, "cards": r["one"]["want"] - 1, "total": r["all"]["n"] - 1} and r["unhid"] == r["one"]["want"], (r["hid"], r["unhid"]))
        check("search + mouseline: nothing matching says so (naming both) and the list counts follow the search; the filter is shared with the other pages and clicking the picked mouseline again shows everything",
              "mouseline" in r["none"]["msg"] and "search" in r["none"]["msg"] and r["none"]["n"] == 0 and r["shared"] == r["pick"] and r["back"] == {"strain": None, "on": True, "sections": r["back"]["want"], "want": r["back"]["want"]}, r)
        # --- I: the Rack tab (1st page): size in ⚙ Settings and in the tab, auto-place, move / swap, take out, undo, double-click, saved in the file
        r = run_js(window, """
            const S = MH.app.S, O = MH.ops, sleep = ms => new Promise(r => setTimeout(r, ms)), sz = () => { const g = O.rackConfig(S.colony); return { racks: g.racks, rows: g.rows, cols: g.cols }; };
            const fld = txt => [...document.querySelectorAll('.overlay label.fld')].find(l => l.textContent.startsWith(txt)).querySelector('input'), okBtn = () => document.querySelector('.overlay .form-btns button.primary');
            R.tabs = [...document.querySelectorAll('.tabs button')].map(b => b.textContent);
            document.querySelector('.tabs button[data-tab=rack]').click(); await sleep(300);
            R.racks0 = document.querySelectorAll('#main .rack').length; R.cells0 = document.querySelectorAll('#main .rcell').length; R.cfg0 = sz();
            MH.files.settings(); await sleep(300);
            R.setVals = [fld('Rack tab: number of racks').value, fld('Rack tab: rows').value, fld('Rack tab: columns').value];
            fld('Rack tab: number of racks').value = '0'; okBtn().click(); await sleep(250);
            R.badErr = document.querySelector('.overlay .form-err').textContent; R.stillOpen = !!document.querySelector('.overlay');
            fld('Rack tab: number of racks').value = '2'; fld('Rack tab: rows').value = '5'; fld('Rack tab: columns').value = '4'; okBtn().click(); await sleep(700);
            R.cfg1 = sz(); R.cells1 = document.querySelectorAll('#main .rcell').length; R.racks1 = document.querySelectorAll('#main .rack').length; R.undoLabel = O.history.undoLabel(); R.closed1 = !document.querySelector('.overlay');
            [...document.querySelectorAll('#main .bar button')].find(b => /Rack size/.test(b.textContent)).click(); await sleep(300);
            fld('Number of racks').value = '3'; fld('Rows per rack').value = '8'; fld('Columns per rack').value = '7'; okBtn().click(); await sleep(400);
            R.cfg2 = sz(); R.cells2 = document.querySelectorAll('#main .rcell').length; R.closed2 = !document.querySelector('.overlay');""", timeout=90)
        check("the 'Rack' tab exists (it is the first tab); the default is 3 racks of 8 x 7 = 168 places", r["tabs"] == ["Rack", "Cages", "Breeding", "Notes", "Archive"] and r["racks0"] == 3 and r["cells0"] == 168 and r["cfg0"] == {"racks": 3, "rows": 8, "cols": 7}, r)
        check("⚙ Settings has the rack size (shows 3 / 8 / 7); a bad number is refused in the dialog, which stays open", r["setVals"] == ["3", "8", "7"] and "Number of racks must be a whole number" in r["badErr"] and r["stillOpen"], r)
        check("saving Settings with 2 racks of 5 x 4 redraws the Rack tab (2 racks, 40 places) and is one undo step", r["cfg1"] == {"racks": 2, "rows": 5, "cols": 4} and r["racks1"] == 2 and r["cells1"] == 40 and r["undoLabel"] == "Rack size" and r["closed1"], r)
        check("the same size can be set on the Rack tab itself (‘Rack size…’)", r["cfg2"] == {"racks": 3, "rows": 8, "cols": 7} and r["cells2"] == 168 and r["closed2"], r)
        r = run_js(window, """
            const S = MH.app.S, O = MH.ops, sleep = ms => new Promise(r => setTimeout(r, ms)), lay = () => O.rackLayout(S.colony), status = () => document.getElementById('status').textContent;
            const cellAt = (a, y, x) => document.querySelector(`#main .rcell[data-slot="${a},${y},${x}"]`);
            R.n = S.colony.cages.length; const ab = [...document.querySelectorAll('#main .bar button')].find(b => /Auto-place/.test(b.textContent)); R.autoLabel = ab.textContent; ab.click(); await sleep(500);
            R.placed = lay().at.size; R.cageCells = document.querySelectorAll('#main .rcell[data-cage]').length; R.statusAuto = status(); R.noAutoBtn = ![...document.querySelectorAll('#main .bar button')].some(b => /Auto-place/.test(b.textContent));
            const c1 = lay().cageAt(1, 1, 1), c2 = lay().cageAt(1, 1, 2); let empty = null;
            for (let a = 3; a >= 1 && !empty; a--) for (let y = 8; y >= 1 && !empty; y--) for (let x = 7; x >= 1 && !empty; x--) if (!lay().cageAt(a, y, x)) empty = [a, y, x];
            R.c1 = c1.id; R.empty = empty; R.sameStrainOrder = c1.strain <= c2.strain;
            cellAt(1, 1, 1).click(); await sleep(200); R.selText = document.querySelector('#right').innerText; R.selClass = cellAt(1, 1, 1).classList.contains('sel');
            cellAt(...empty).click(); await sleep(400);
            R.moved = !!lay().cageAt(...empty) && lay().cageAt(...empty).id === c1.id && lay().cageAt(1, 1, 1) === null; R.statusMove = status();
            cellAt(1, 1, 2).click(); await sleep(200); cellAt(...empty).click(); await sleep(400);
            R.swapped = lay().cageAt(...empty).id === c2.id && lay().cageAt(1, 1, 2).id === c1.id; R.statusSwap = status();
            MH.app.undo(); await sleep(300); R.undone = lay().cageAt(...empty).id === c1.id && lay().cageAt(1, 1, 2).id === c2.id;
            cellAt(...empty).click(); await sleep(200); [...document.querySelectorAll('#right button')].find(b => b.textContent === 'Take out of rack').click(); await sleep(400);
            R.unplaced = lay().unplaced.map(c => c.id); R.rightText = document.querySelector('#right').innerText; R.cellGone = !cellAt(...empty).dataset.cage;
            R.stillSel = !!document.querySelector('#right .rk-card');                                   // the cage stays selected after it was taken out
            document.querySelector('#right .rk-chip').click(); await sleep(250); R.deselected = !document.querySelector('#right .rk-card');          // its chip toggles the selection
            document.querySelector('#right .rk-chip').click(); await sleep(250); R.selAfterChip = !!document.querySelector('#right .rk-card') && document.querySelector('#right .rk-card').innerText.includes(c1.id);
            cellAt(...empty).click(); await sleep(400);
            R.replaced = lay().cageAt(...empty).id === c1.id && lay().unplaced.length === 0;
            S.q = 'zzzz-nothing'; MH.app.renderAll(); R.dimmed = document.querySelectorAll('#main .rcell.dim').length; S.q = ''; MH.app.renderAll();
            const target = lay().cageAt(1, 1, 3); cellAt(1, 1, 3).dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await sleep(400); R.tabAfter = S.tab; R.openCage = S.open.has(target.id);
            document.querySelector('.tabs button[data-tab=rack]').click(); await sleep(300);
            await MH.files.save(); await sleep(500); R.dirtyAfterSave = S.dirty;""", timeout=120)
        check("Auto-place fills the racks with every cage (one place each) and the button goes away", r["placed"] == r["n"] and r["cageCells"] == r["n"] and r["noAutoBtn"] and "Auto-place" in r["autoLabel"] and "Placed" in r["statusAuto"], r)
        check("click a cage -> it is selected (and shown on the right); click an empty place -> it moves there", r["selClass"] and r["c1"] in r["selText"] and r["moved"] and "→ Rack" in r["statusMove"], r)
        check("click a cage, then another cage -> they swap; Ctrl+Z undoes the swap", r["swapped"] and "swapped" in r["statusSwap"] and r["undone"], r)
        check("‘Take out of rack’ lists the cage under ‘Not placed’; clicking its chip and then an empty place puts it back", r["unplaced"] == [r["c1"]] and "NOT PLACED (1)" in r["rightText"].upper() and r["cellGone"] and r["stillSel"] and r["deselected"] and r["selAfterChip"] and r["replaced"], r)
        check("search text fades the cages that do not match; double-click opens the cage in the Cages tab", r["dimmed"] == r["n"] and r["tabAfter"] == "cages" and r["openCage"], (r["dimmed"], r["n"], r["tabAfter"], r["openCage"]))
        saved = json.loads(f2.read_text(encoding="utf-8"))
        slots = {c["id"]: c.get("slot") for c in saved["cages"]}
        check("Save writes the rack size and every cage's place into the shared file (and the file is clean again)",
              [(x["name"], x["rows"], x["cols"]) for x in saved["settings"]["racks"]] == [("Rack 1", 8, 7), ("Rack 2", 8, 7), ("Rack 3", 8, 7)] and sum(1 for s in slots.values() if s) == r["n"] and slots[r["c1"]] == {"rack": r["empty"][0], "row": r["empty"][1], "col": r["empty"][2]} and r["dirtyAfterSave"] is False,
              (saved.get("settings"), sum(1 for s in slots.values() if s), slots.get(r["c1"]), r["empty"]))

        # --- K: each rack has its own name and labels (letters from any start, counted from either end); the cage shows where it stands
        r = run_js(window, """
            const S = MH.app.S, O = MH.ops, sleep = ms => new Promise(r => setTimeout(r, ms)), fire = el => { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
            const top = () => [...document.querySelectorAll('.overlay')].pop(), btn = (root, t) => [...root.querySelectorAll('button')].find(b => b.textContent === t);
            document.querySelector('.tabs button[data-tab=rack]').click(); await sleep(300);
            R.editBtns = document.querySelectorAll('#main .rack-hd button').length; document.querySelectorAll('#main .rack-hd button')[1].click(); await sleep(300);
            let ov = top(); R.title = ov.querySelector('h3').textContent; const selects = [...ov.querySelectorAll('select')], inputs = [...ov.querySelectorAll('input')];
            const starts = [...ov.querySelectorAll('label')].filter(l => l.textContent.startsWith('starts at')).map(l => l.querySelector('input'));
            R.preview0 = ov.querySelector('.rk-prev').innerText;
            inputs[0].value = 'Cold room'; fire(inputs[0]); selects[0].value = 'letters'; fire(selects[0]); starts[0].value = 'N'; fire(starts[0]); selects[3].value = 'rev'; fire(selects[3]);
            R.preview = ov.querySelector('.rk-prev').innerText;
            starts[0].value = '9'; fire(starts[0]); R.badErr = ov.querySelector('.form-err').textContent; btn(ov, 'Save').click(); await sleep(250); R.stillOpen = !!document.querySelector('.overlay');
            starts[0].value = 'N'; fire(starts[0]); btn(ov, 'Save').click(); await sleep(500);
            R.closed = !document.querySelector('.overlay'); const rack2 = document.querySelectorAll('#main .rack')[1];
            R.rackName = rack2.querySelector('.rack-hd b').textContent; R.heads = [...rack2.querySelectorAll('.rh')].map(x => x.textContent); R.undoLabel = O.history.undoLabel();
            const cage = O.rackLayout(S.colony).cageAt(2, 1, 7); R.cageId = cage.id; R.loc = O.rackLayout(S.colony).locationOf(cage).text;
            R.cellTitle = document.querySelector(`#main .rcell[data-cage="${CSS.escape(cage.id)}"]`).title; R.rightText = (document.querySelector(`#main .rcell[data-cage="${CSS.escape(cage.id)}"]`).click(), await sleep(250), document.querySelector('#right').innerText);
            MH.app.goToCage(cage.id); await sleep(400);
            const el = document.querySelector(`[data-cage="${CSS.escape(cage.id)}"]`); R.chip = el.querySelector('.chip.loc').textContent; R.bar = [...el.querySelectorAll('.detail .bar button')].map(b => b.textContent).find(t => t.includes('📍'));
            el.querySelector('.chip.loc').click(); await sleep(500); R.tabAfter = S.tab; R.selected = !!document.querySelector(`#main .rcell.sel[data-cage="${CSS.escape(cage.id)}"]`);
            document.querySelector('.tabs button[data-tab=cages]').click(); S.q = 'cold room, slot 1n'; MH.app.renderAll(); R.found = [...document.querySelectorAll('.cage[data-cage]')].map(e => e.dataset.cage); S.q = ''; MH.app.renderAll();
            const other = O.rackLayout(S.colony).cageAt(1, 1, 3); R.otherChip = document.querySelector(`[data-cage="${CSS.escape(other.id)}"] .chip.loc`).textContent;
            document.querySelector('.tabs button[data-tab=rack]').click(); await sleep(200); await MH.files.save(); await sleep(500); R.dirty = S.dirty;""", timeout=120)
        check("Rack ✎ Edit opens that rack's editor with a live preview of the names (numbers 1… by default)", r["editBtns"] == 3 and "Rack 2" in r["title"] and "Rows, top → bottom: 1 2 3 4 5 6 7 8" in r["preview0"], r)
        check("typing only where the names start fills in the rest: letters from N, columns counted from the right (7 6 5 …); the preview says so",
              "N O P Q R S T U" in r["preview"] and "Columns, left → right: 7 6 5 4 3 2 1" in r["preview"] and "Cold room, slot 7N" in r["preview"], r["preview"])
        check("a bad start (letters starting at 9) is explained in the dialog and the dialog stays open", "start with a letter" in r["badErr"] and r["stillOpen"], r)
        check("saving renames the rack and relabels its grid (rows N–U, columns 7→1); it is one undo step", r["closed"] and r["rackName"] == "Cold room" and r["heads"] == ["7", "6", "5", "4", "3", "2", "1", "N", "O", "P", "Q", "R", "S", "T", "U"] and r["undoLabel"] == "Edit rack", r)
        check("the rightmost column of the top row is slot 1N — shown on the rack cell and in the selected-cage panel as 'Cold room, slot 1N'", r["loc"] == "Cold room, slot 1N" and "Cold room, slot 1N" in r["cellTitle"] and "Cold room, slot 1N" in r["rightText"], r)
        check("the Cages page shows it: a 📍 chip on the cage row and a 📍 button in the opened cage; the chip opens the Rack page with the cage selected",
              r["chip"] == "📍 Cold room · 1N" and r["bar"] == "📍 Cold room, slot 1N" and r["tabAfter"] == "rack" and r["selected"], r)
        check("searching the Cages page for 'cold room, slot 1n' finds exactly that cage; a cage in Rack 1 shows 'Rack 1 · 1-1'-style names", r["found"] == [r["cageId"]] and r["otherChip"].startswith("📍 Rack 1 · "), (r["found"], r["cageId"], r["otherChip"]))
        saved = json.loads(f2.read_text(encoding="utf-8")); rk = saved["settings"]["racks"][1]
        check("Save writes the rack setup (name, label kinds, direction) into the shared file", r["dirty"] is False and rk["name"] == "Cold room" and rk["rowNames"]["kind"] == "letters" and rk["rowNames"]["start"] == "N" and rk["colNames"]["reverse"] is True, rk)

        # --- J: the Archive tab: click a row -> mouse info (MouseJ's mouse info panel) with mother / father as links; follow the family tree
        r = run_js(window, """
            const S = MH.app.S, I = MH.info, sleep = ms => new Promise(r => setTimeout(r, ms)), txt = () => document.querySelector('#right').innerText;
            document.querySelector('.tabs button[data-tab=archive]').click(); await sleep(500);
            R.rightShown = getComputedStyle(document.querySelector('#right')).display !== 'none'; R.placeholder = txt(); R.heads = [...document.querySelectorAll('#main .tbl.arch th')].map(t => t.textContent);
            const find = () => [...document.querySelectorAll('#main tr[data-uid]')].find(r => { const p = I.profile(S.colony, r.dataset.uid); return p && p.rec.m.tag && p.mother && p.mother.via === 'uid' && p.mother.m.sex === 'F' && p.mother.m.tag; });
            let tr = find(); const uid = tr.dataset.uid, prof = I.profile(S.colony, uid); R.child = prof.rec.m.tag; R.mother = prof.mother.m.tag; R.motherUid = prof.mother.m.uid; R.uid = uid;
            tr.querySelector('input[type=checkbox]').click(); await sleep(200);
            R.afterTick = !document.querySelector('#main tr.viewing') && /Click a row/.test(txt()); R.selected = S.asel.has(uid);
            tr = document.querySelector(`#main tr[data-uid="${uid}"]`); tr.querySelector('input[type=checkbox]').click(); await sleep(150);
            tr = document.querySelector(`#main tr[data-uid="${uid}"]`); tr.click(); await sleep(300);
            R.viewing = document.querySelector(`#main tr[data-uid="${uid}"]`).classList.contains('viewing'); R.panel1 = txt();
            const mlink = [...document.querySelectorAll('#right .mi-par .lnk')].find(b => b.textContent.startsWith('#' + R.mother)); R.hasMotherLink = !!mlink; mlink.click(); await sleep(300);
            R.panel2 = txt(); R.top2 = document.querySelector('#right .mi-tag').textContent; const back = [...document.querySelectorAll('#right button')].find(b => /back/.test(b.textContent)); R.hasBack = !!back; R.backText = back && back.textContent;
            back.click(); await sleep(300); R.top3 = document.querySelector('#right .mi-tag').textContent; R.viewing3 = document.querySelector(`#main tr[data-uid="${uid}"]`).classList.contains('viewing');
            const row = document.querySelector(`#main tr[data-uid="${uid}"]`), tl = [...row.querySelectorAll('td .lnk')]; R.tableLinks = tl.length;
            tl[0].click(); await sleep(300); R.top4 = document.querySelector('#right .mi-tag').textContent; R.hasBack4 = !![...document.querySelectorAll('#right button')].find(b => /back to/.test(b.textContent));""", timeout=90)
        check("Archive: the list has Mother / Father columns, and the info panel is on the right (hint shown until you click a row)", r["rightShown"] and "Click a row" in r["placeholder"] and "Mother" in r["heads"] and "Father" in r["heads"], r)
        check("ticking a row's checkbox does not open the info (it is only for Restore / Edit)", r["afterTick"] and r["selected"], r)
        check("clicking a row shows that mouse's info: ID, 'Sacrificed <date>', parents with the mother as a link", r["viewing"] and f"#{r['child']}" in r["panel1"] and "Sacrificed" in r["panel1"] and "PARENTS" in r["panel1"].upper() and r["hasMotherLink"], r["panel1"][:300])
        check("clicking the mother opens her card (with ← back to the child); back returns", r["top2"] == f"#{r['mother']}" and r["hasBack"] and f"#{r['child']}" in r["backText"] and r["top3"] == f"#{r['child']}" and r["viewing3"], (r["top2"], r["backText"], r["top3"]))
        check("the Mother / Father links in the list open that parent's card, with a way back to the child", r["tableLinks"] >= 1 and r["top4"].startswith("#") and r["top4"] != f"#{r['child']}" and r["hasBack4"], r)
        run_js(window, "document.querySelector('.tabs button[data-tab=cages]').click(); R.x = 1;")

        # without a trackpad the window explains instead of failing silently
        api._tp_obj._available, api._tp_obj._reason = False, "No trackpad was found on this Mac."
        r = run_js(window, """
            MH.forms.weighMice(MH.app.S, %s, null, MH.app.after); await new Promise(r => setTimeout(r, 900));
            const ov = document.querySelector('.overlay'); R.text = ov ? ov.innerText : ''; if (ov) ov.remove(); R.x = 1;""" % json.dumps(cid))
        check("no trackpad: the window says so (and why) instead of staying blank", "not available" in r["text"] and "No trackpad was found" in r["text"], r["text"][:300])
        api._tp_obj._available = True

        run_js(window, "await window.pywebview.api.close_file();")
        check("closing the file releases the lock", not Path(str(f2) + ".lock").exists())

        # --- P: a data file written before the program was renamed (format "mousehub", ending .mousehub.json) still opens, takes the lock, and is written back as "mousepy"
        old = share / "from_before_the_rename.mousehub.json"
        data = json.loads(f1.read_text(encoding="utf-8")); data["format"] = "mousehub"
        old.write_text(json.dumps(data), encoding="utf-8")
        r = run_js(window, f"""
            await MH.files.openPath({json.dumps(str(old))}); await new Promise(r => setTimeout(r, 500));
            const S = MH.app.S; R.fmt = S.colony && S.colony.format; R.path = S.path; R.ro = S.readOnly; R.cages = S.colony ? S.colony.cages.length : 0;
            MH.ops.addMouse(S.colony, S.colony.cages.find(c => c.type === 'female').id, {{tag: 'OLD1', sex: 'F', dob: '2026-09-01'}}); MH.app.after('old format');
            await MH.files.save(); await new Promise(r => setTimeout(r, 400)); R.dirty = S.dirty;""")
        now = json.loads(old.read_text(encoding="utf-8"))
        check("an old data file (format \"mousehub\") still opens as a mousePY file with its lock, and the next Save writes it as format \"mousepy\"",
              r["path"] == str(old) and r["ro"] is False and r["cages"] == len(data["cages"]) and r["fmt"] == "mousepy" and r["dirty"] is False and now["format"] == "mousepy" and any(m["tag"] == "OLD1" for c in now["cages"] for m in c["mice"]), (r, now["format"]))
        run_js(window, "await window.pywebview.api.close_file();")
    except SystemExit:
        pass
    except Exception as e:  # noqa: BLE001
        results.append((f"CRASH: {type(e).__name__}", False, f"  <-- {e}"))
    finally:
        try:
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")   # check names contain symbols (⚖ ✓); a Windows console would choke on them
        except Exception:
            pass
        bad = [r for r in results if not r[1]]
        lines = [("PASS  " if ok else "FAIL  ") + name + detail for name, ok, detail in results]
        lines += ["", f"SELFTEST {'OK' if not bad else 'FAILED'}: {len(results) - len(bad)} passed, {len(bad)} failed"]
        print("\n".join(lines))
        if os.environ.get("MOUSEPY_SELFTEST_OUT"):   # the packaged app has no console: the report goes to this file instead (packaging/build.py --test)
            try:
                Path(os.environ["MOUSEPY_SELFTEST_OUT"]).write_text("\n".join(lines) + "\n", encoding="utf-8")
            except OSError:
                pass
        EXIT_CODE = 0 if not bad else 1
        api._dirty = False   # the window's "unsaved changes - quit anyway?" prompt would wait for a person; nobody is there
        api.shutdown()
        shutil.rmtree(tmp, ignore_errors=True)
        window.destroy()
