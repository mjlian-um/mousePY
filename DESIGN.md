# mousePY — design notes (working title)

Merges **MouseJ** (cage management) with **breeding-tracker.html** (breeding control) in one app that runs on Mac and Windows.

## 1. Platform decision: desktop app = Python window around the HTML interface

**Decided with you:** the team shares one data file on a network drive (Windows: mapped `Z:`; Mac: an `smb://` link that mounts for the session), everyone moves to mousePY, and you prefer a non-browser app because saving is easier.

Why the interface stays HTML: it is built and tested (cages, breeding, archive, undo, 74 browser checks). What a browser cannot do is the part that matters on a shared drive — save in place on a chosen path (Chrome/Edge only), lock the file between people, write safely (temp file + rename), keep backups, notice that someone else changed the file, reconnect an `smb://` share. So:

| Layer | Technology | Does |
|---|---|---|
| Interface | the existing HTML/JS (`src/`) | cages, breeding, archive, calendar, undo |
| Window | **pywebview** (WebView2 on Windows, WKWebView on macOS) | native window, native Open / Save dialogs |
| Files | **Python** (`host/storage.py`, `host/app.py`) | lock, atomic save, backups, conflict check, recovery copy, share reconnect |

The same `index.html` still opens in a plain browser (old download/upload behaviour) — useful for a quick look and for the browser test suite.

Rejected: Qt rewrite (redo everything built so far), Tauri/Electron (needs Node/Rust toolchains this machine lacks; same Mac-build constraint), browser-only (Safari/Firefox cannot save to the drive).

### How the shared file is protected (all of it tested — see README)
* **One writer.** `<file>.lock` next to the data file, created exclusively (atomic on SMB), refreshed every 30 s; anyone else opens the file **read-only** and sees who has it, with *Retry*, *notify me when free*, and *Take over* only when the lock is stale (no heartbeat for 3 min). MouseJ's "in use → read-only / notify" behaviour.
* **Atomic saves.** Write temp file in the same folder, fsync, rename over the original (retried if antivirus/preview briefly holds the file), then read back and verify.
* **Change detection.** The file's signature (time + size + hash) is compared before overwriting; if it changed behind your back you get *Save as new / Overwrite / Reload* — and the other version is always kept in `backups/`.
* **Backups.** `backups/<file>_<time>_<user>.json` next to the data file, at most one per 10 min, newest 40 kept.
* **Local recovery copy** every 30 s while there are unsaved changes (on *this* computer, never on the share); offered on next start, and refused as an overwrite if the drive file has changed since.
* **Reaching the drive.** Windows: clear message naming the drive letter. Mac: per-computer `smb://` address (Settings) is "clicked" for you (`open smb://…`) and mousePY waits for the folder to appear.
* `host/check_share.py <folder>` checks the real share (exclusive create under contention, atomic replace, timestamps/clock skew, busy-file behaviour) — run it once on Windows and once on the Mac.

Not covered: two people editing the *same* file without the lock (e.g. a copy made by hand) — handled by the change check, not merged. A merge of simultaneous edits would be possible later because every record has a stable id.

## 2. Data model

One cage-centric colony object (see header of `src/msj.js`). Cage is the unit; mice are rows inside it.

```
colony { strains[], cages[], archive[] }
cage   { id, short, prefix, type, strain, notes, mice[], litters[] }
mouse  { uid, tag, sex, dob, genotype, fur, motherTag, motherUid, fatherTag, fatherUid, isPregnant, isNewlyWeaned, matings[{date,hasPlug,partners[],partnerUids[]}], ... }   // *Uid = family tree
litter { dob, count, motherTag, motherUid, fatherTag, fatherUid }   // exists only until weaned (MouseJ drops it at weaning)
```

`weightRecords[]` is `{date, weight, time?, source?}` — `time` is local "HH:MM", `source` is `"trackpad"` / `"simulated"` (absent for MouseJ's own records, which are read and written back unchanged).

**Trackpad scale (Mac).** `host/trackpad.py` talks to Apple's private MultitouchSupport library through ctypes (the same calls TrackWeight's OpenMultitouchSupport wraps): it registers a frame callback and keeps the latest `touches[0].pressure`, which the library reports in grams. The page polls it ~20×/s through the bridge (`scale_read`); the weighing logic is a pure JS state machine (`src/scale.js`: finger → zero → load → steady for N s within ±T g → result, or *Record now*) so it is unit-tested with made-up readings. `src/weigh.js` is the window; the recording itself is `ops.addWeights` (one undo step per reading). On the Breeding tab (`weighDam` in `src/breeding_ui.js`) a reading also sets `weightLog[today]` of the dam's tracker record — breeding records are outside the undo snapshots, so the undo function restores the previous log value itself and calls `history.undo` for the mouse record. Nothing loads Apple's library until a weighing window is opened; there is a hand-driven `FakeTrackpad` (`--fake-trackpad`, always used by the self-test). Known limits, from TrackWeight: the pad only reports pressure while a finger (conductive) touches it, so the finger's own pressure is zeroed out; metal objects can read as a finger; accuracy for a live, moving mouse is unproven.

Phase 1 adds, on a **dam** in a B/E cage only, the breeding record your tracker keeps today
(`matings[] {male, maleGeno, in, out, plug, confirmed, notPreg}`, pups born/now, flags follow/plugSeen/preg/kids/plug-follow, weight log, notes).
The **stage** row on the card (*no plug/preg · plug+ · preg · kids+*) edits `plugSeen / preg / kids`, which are independent flags (`tracker.STAGES / stageOn / setStage`; *no plug/preg* = all three off, clicking it clears all three). Colours still come from `cardColorSpec` only: follow yellow, preg purple, kids green, timed blue — `plugSeen` has none. The pups DOB / number fields of the record are a separate copy: `supplement()` fills them from the cage's litter only while empty and new, and nothing writes them back to the cage automatically. The one way back is the explicit **Update cage** button in the Pups section's mismatch warning: `tracker.pupsToCage(rec, info)` computes `{uid, edit:{dob?,count?}, was}` (record has a DOB), `{uid, remove:true, was}` (record has no pup data at all) or `null` (only a number without a DOB, a timed record, no litter); the UI confirms and then calls `ops.editLitter` / `ops.deleteLitter`, so it is validated, read-only-aware and one undo step. `litterInfo` carries the litter `uid` for this. Importing an old tracker `.json` (`importTrackerJson`) also keeps the old tracker's `msjPupsDob` as the record's `src.pups` (the litter it had already seen), so pups you cleared in the old tracker are not refilled from the cage; only a litter with a different DOB fills them. The other direction of "stay in step with the cage" is `tracker.reconcilePups(rec, info, colony)` (called by `recordFor` before `supplement`, so every render applies it; it mutates the record like `supplement` does, is idempotent and is not part of the undo snapshots): a record's pups are cleared (pups DOB / born / now, `src.pups`, the Pups section) when the cage has **no litter with that DOB** and the pups are known to be gone rather than changed — they exist as weaned mice (`motherUid` = the dam, `dob` = the record's pups DOB), or the record had them from the cage (`src.pups === pupsDob`) and the cage has no litter at all. A cage that still has a litter of another DOB and no weaned mice for the record's DOB is a *changed* litter (e.g. Ctrl+Z on Update cage): the record keeps what was typed and the ⚠ shows. Notes, plug dates and the stage flags (`kids` …) are never touched; `src.pups` is reset, so Ctrl+Z on the wean refills the record from the returning litter and a new litter fills it as usual. `supplement` also sets `src.pups` when a typed DOB equals the cage's litter (the card remembers that the cage had it). Pups typed by hand that the cage never had are left alone. The same import links a mom by **cage + ear tag first**; one whose cage + tag found nothing (she was moved to another cage after the tracker was saved, e.g. a plugged female separated into a new cage) gets a second chance: same ear tag **and** same mouseline, and only when exactly one dam fits, no exact match already owns her, and no other unmatched record claims the same tag (otherwise she stays a 'gone' card). The result carries `moved` (how many were re-linked). `carryBreeding` (re-opening an .msj) already did the same.

**Packaging.** `packaging/` turns the app into a stand-alone program with PyInstaller (`mousehub.spec`, driven by `build.py`; `installer.iss` for the Windows wizard; `.github/workflows/build.yml` builds both systems on GitHub). In the packaged app `host/app.py` finds the page files inside the bundle (`sys._MEIPASS`, the `FROZEN` / `ROOT` constants) instead of next to `host/`; everything else (settings, lock, backups, recovery) is unchanged. The packaged app runs the same `--selftest`; `MOUSEHUB_TEST_MSJ` points it at the data file and `MOUSEHUB_SELFTEST_OUT` at a report file (a windowed app has no console).
That is how "no card per mouse in a normal cage, full detail when breeding" is achieved: breeding detail attaches to the dam, not to every mouse.

**Native save file = one human-readable `.json`** (replaces both `.msj` and `breeding_*.json`). `.msj` stays importable; `.msj` *export*
(for going back to MouseJ) is Phase 2 and needs a faithful re-write of the DataContract XML references.

## 3. What exists now

- **Reader** (`src/msj.js`) — all of the `.msj`: every cage type, mice, litters, mating / weight / injection records, age reminders, 2,022 sacrificed mice, with `z:Id/z:Ref` links resolved and stable mouse ids.
- **Pages** — tab order Rack · Cages · Breeding · Archive (`index.html`; the active tab at start is still `S.tab = "cages"`). The Cages page's right-hand **Next 21 days** panel has an on/off switch (`S.upcoming`, `MH.app.setUpcoming`; button `#btnUp` in the bar above the cages and `Hide ✕` in the panel; CSS class `hide-upcoming` on `<body>`, which only affects the Cages tab). Remembered per computer: `show_upcoming` in the per-computer settings file (`CONFIG_DEFAULTS`, `MH.files.setConfig`), `localStorage` when run in a plain browser. With the panel off the button shows `⚠ N overdue` when a wean is overdue.
- **Export ET** (`src/labels.js`, `MH.labels.format / show`) — ear tags + genotypes as plain text for the sticker printer: per cage the full cage id, then `#<tag>\t <genotype>` per mouse (sorted by ear tag as numbers; trailing blanks trimmed; mice without a tag are left out and counted; cages separated by a blank line). A window with read-only text, **Copy** and **Save .txt…** (CRLF). Buttons: `📋 Export ET` in an opened cage, and `📋 Export ET · N cages` in the bar above the list (= the cages the search / type / mouseline filters show). The genotype is printed exactly as stored.
- **Cages tab** — compact cage rows; open a cage to **add / edit (batch) / sacrifice / delete / move** mice, **mate**, add **pups**, **wean** (males / females → cage numbers, any number of cages), edit **records**, edit / merge / delete cages, add / delete mouselines; flags for overcrowding, litters, male fights; **Undo / Redo** (Ctrl+Z / Ctrl+Y).
- **Archive tab** — the sacrificed list: search, **restore**, edit, **clean up** old records; click a row for the **mouse info** panel (`src/mouseinfo.js`, after MouseJ's mouse-info panel): parents are looked up by the family-tree uid, and only if that is missing by ear tag when exactly one mouse (same sex; or one in the same mouseline) matches — never guessed; offspring = everybody (living or sacrificed) who lists the mouse as mother or father. Archive entries carry `weightRecords` / `injectionRecords` (copied, never shared with a live mouse — the archive array is shared with undo snapshots).
- **Rack tab** (`src/rack.js`) — an overview, not a MouseJ feature. Setup = `settings.racks[]`, one entry per rack: `{name, rows, cols, rowNames, colNames, slotOrder}` with `rowNames/colNames = {kind:"numbers"|"letters"|"custom", start, list, reverse}` (type only the start and the rest fills in; `reverse` = counted from the bottom / right) — default 3 racks of 8 × 7, numbered. Files from the first Rack version (`rackCount / rackRows / rackCols`) are read as that many equal racks. A cage's place = `cage.slot {rack,row,col}`: 1-based **positions** (1 = left / top), never labels, so renaming or reversing the labels cannot move a cage; labels are derived (`ops.rackLabels`, display never throws: bad stored data falls back to 1…n). A slot is written `4A` (column then row) or `A4`; two numbers get a dash (`4-3`). Both live in the colony JSON, so the team shares them, and both are in the undo snapshots (`ops.setRackSize` = the quick form, `setRack` = one rack, `placeCage / unplaceCage / autoPlaceCages / clearRack`; moving onto an occupied place swaps; auto-place fills in label order). `rackLayout().locationOf(cage)` gives the cage's "Rack 2, slot 4A" for the Cages page (chip, button, search, CSV). `ops.rackLayout` is the single source of truth: a cage whose slot is outside the racks or already taken counts as *not placed* but keeps its slot, so enlarging the racks brings it back. Re-reading an old `.msj` carries size and places over by cage id.
- **Breeding tab** — your tracker, merged (see MOUSEJ_FEATURES.md): cards, timed matings, calendar, `.ics`, print, tracker-JSON import.
- **Files** — open `.msj` / `.json` (+ your old breeding `.json`), save `.json`, export CSV of the current tab.
- **Tests** — `tests.html`, 79 checks: `.msj` counts vs an independent Python pass, every action incl. undo / rollback, breeding parity vs your old tracker (102 events), `.ics` correctness, record follow-the-mouse behaviours.

Verified in the in-app Chromium browser over `http://127.0.0.1`, including real clicks for sacrifice → archive → restore, wean + auto-tag, undo, selecting calendar events and toggling flags. **Not verified:** Safari / Firefox, opening from `file://`, drag-and-drop of a file onto the page, the Save / CSV download buttons, the system print dialog (the worksheet content is checked, `window.print()` is stubbed), and `.xlsx`-free CSV in Excel.

Data model note: breeding follow-up lives in `colony.breeding`, keyed by the dam's mouse id (see the header of `src/tracker.js`), so it survives moves, cage renames and sacrifice → restore. Because you can now edit here, **the mousePY `.json` is the master copy**; re-opening an old `.msj` replaces cages and asks first (breeding records are carried over).

## 4. Roadmap

1. **Round out MouseJ parity** — Excel/CSV import wizard, Inject window, age reminders, drag-and-drop between cages, richer search, options dialog, remaining icons.
2. **Safe saving** — auto-save to a chosen folder (File System Access API where available), recent files, `.msj` export so you can always go back to MouseJ.
3. **Calendar** — beyond the Breeding calendar: a colony-wide calendar (weans, genotyping, ear-tag, custom reminders) and Google sync **without a Google login inside the app** (none of this is tested against a real account yet):
   - *Import* the `.ics` into Google Calendar by hand — always works; deletions in mousePY do not propagate (could emit `STATUS:CANCELLED`).
   - *Subscribe by URL* ("Other calendars → From URL") — automatic but Google polls slowly (hours), is read-only, and the `.ics` must be on a public URL (Google cannot reach localhost / local files); anyone with the link sees cage + strain names, so offer generic event titles.
   - *Apps Script relay* — user pastes a ~20-line script into their own Google account (web app + secret token); mousePY POSTs events to it. Automatic push, no OAuth code in mousePY, but a one-time consent in Google's editor; managed (e.g. university) accounts may block it.
   - Direct writes through the Google Calendar API need OAuth/API credentials — deliberately avoided. Apple Calendar / Outlook: subscribe to / import the same `.ics`.
4. **Optional desktop wrapper** (Tauri/Electron) — installer, native file association, auto-save, background reminders.

## 5. Assumptions to confirm

- Cage prefixes: **B** breeding, **E** timed-pregnancy, **F** female stock, **M** male stock, **SM** = stud male (my guess — SM cages in your file hold 0–1 male).
- Adult male = ≥ 42 days; wean = DOB + 21 days (both from your tracker).
- A litter still present in a cage means "not weaned yet" (MouseJ removes it when you wean). Cage 708 is flagged overdue on that basis.
