# MouseJ → mousePY feature parity

Source: static inspection of the installed **MouseJ 1.0.7.1** (`C:\Program Files (x86)\MouseJ`, built 2016, .NET WinForms) —
type/method names via reflection-only load (nothing executed), UI captions from its string tables, and numeric thresholds from your own
`user.config`. Nothing was run or modified. The behaviour notes marked *(assumed)* are my reading of method names and captions, not observed
behaviour — please correct them.

Status: ✅ built · ⏳ planned · ❌ deliberately dropped

## Data model (MouseJ)
Colony file → **Mouseline/Project** → **Cage** → **Mouse** or **PupLitter**; plus a **sacrificed list** (and colony-level injection colors, last-modified, user).
Mouse: ID, gender (M/F/Unknown), DOB, genotype, fur (Albino/Agouti/Black), mother, father, notes, pregnant flag, newly-weaned flag,
mating records (date, partners, plug), weight records (date, weight), injection records (date, name), age reminders (Embryonic/Postnatal day N).
Litter: DOB, count, mother, father, notes.

## File
| MouseJ | mousePY |
|---|---|
| New / Open / Open Recent / Save / Save As `.msj` | ✅ Open `.msj`/`.json`, Save `.json` · ⏳ recent files, `.msj` export |
| Export to Excel (`.xlsx`, configurable columns, active + sacrificed sheets) | ⏳ (CSV first; `.xlsx` needs a library) |
| Import wizard from Excel / paste (7 steps) | ⏳ |
| Undo / Redo (Ctrl+Z / Ctrl+Y, limited stack) | ✅ |
| Multi-user file lock ("file is being used by …", read-only / notify), user name | ✅ desktop app: lock file + heartbeat, read-only mode with Retry / notify / take-over-when-stale, user name in Settings · ❌ user action logs |
| Check for updates (mousej.org) | ❌ |

## Mouseline / cage / mouse actions
| MouseJ | mousePY |
|---|---|
| New / delete mouseline (deletes all its cages & mice) | ✅ in the left column only; **✎ Edit mouseline** renames it everywhere (cages, mice, sacrificed list, strain notes; one undo) |
| *(new)* a **male cage (M, SM) takes only males, a female cage (F) only females** — adding, moving into it and changing the sex are refused with a warning | ✅ |
| New cage (ID must be unique), edit cage (ID, mouseline, notes; rename onto existing ID offers **merge**), delete cage | ✅ |
| "Done post-weanling" cage checkbox | ✅ |
| **New mouse**, **Edit mouse** (multi-select batch edit, only changed fields applied) | ✅ |
| **Delete mouse** (permanent) | ✅ |
| **Sac** (date + reason → sacrificed list; a litter sacrificed becomes N "Unknown"-gender entries) | ✅ |
| Sacrificed list: edit, **restore** a row, **clean up** records before a date | ✅ (Archive tab) |
| Mouse info panel (ID, gender, mouseline, DOB, genotype, fur, cage, **Mother / Father links**, notes) — for a sacrificed mouse too | ✅ Archive tab: click a row; parents are links (follow the family tree, ← back), plus offspring and mating / weight / injection records. MouseJ's list also shows Weight / Injection / Recent mating columns: they are in the panel, not as columns |
| *(new, not in MouseJ)* **Rack** page: racks × rows × columns (Settings), each rack with its own name, size and row / column names (numbers or letters filled in from a start, either direction, or a list); every cage with its strain, number and category; the cage page shows its location (*Rack 2, slot 4A*) | ✅ shared in the data file; cage places are undoable |
| Drag mouse between cages (confirm when changing mouseline) | ✅ as "Move to cage…": the destination is chosen in **steps** (cages of the same mouseline → *Other mouselines ▸* → that mouseline's cages); drag-and-drop ⏳ |
| **Mate** (select male(s)+female(s); warns "multiple males → father unclear"; adds a mating record) | ✅ the ticked mice are filled in; either side can be completed from step-wise lists (same mouseline first, the dam's own cage first), so a male in another cage need not be ticked |
| Pregnant checkbox | ✅ |
| **Pups** (new litter: mother, father from her partners or none, count) | ✅ the father is pre-set to the first male of her latest mating record, with a ⚠ ("father is correct" box) when that record is more than 20 days from the DOB; the Breeding card's "add litter to cage" asks the same way |
| **Wean** (litter → individual mice) | ✅ **simplified for your routine:** number of males / females + the cage for each (any number of cages, new cage names are created); no ID / genotype applied, added later with Edit |
| **Record** window (mating / weight / injection grids, add & delete rows) | ✅ (weights now also carry a time and how they were measured) |
| *(new, not in MouseJ)* **⚖ Weigh on the Mac trackpad**: weigh a cage's mice one after the other, each reading goes into the mouse's weight records with date + time; also from a dam's weight log on the Breeding tab | ✅ code + simulated tests · ⏳ not yet tried on a real Mac |
| **Inject** (name + color, "wean pups before injecting") | ⏳ (records editable in Record window now) |
| **Reminder** per mouse (embryonic/postnatal day N, add to calendar) | ⏳ |
| Mother / father links, mouse detail window | ✅ columns, and the ear tags are clickable links (Cages page: opens the parent's info card in a window; Archive page: the card on the right) |

## Views / flags / reminders
| MouseJ | mousePY |
|---|---|
| Panels for colony / mouseline / cage / mouse, sort by ID / date / count / genotype / age… | ✅ compact cage list · ⏳ more sort options |
| Icons: weanling, post-weanling, **overcrowded**, delivery, plug, pregnancy, recent mating, **breeding cage**, **male fight**, **infertile**, injection colors | ✅ overcrowded, litter/weanling, male-fight and "male in cage" chips · ⏳ infertile / delivery / plug icons, injection colors |
| Today's reminders (weanling, pregnant/delivery, injection, overcrowded, age) | ✅ wean/E12.5/DOB panel · ⏳ full list |
| Calendar window (colored tags, patterns, timescale) | ✅ 4-week breeding calendar with .ics export (Breeding tab) · ⏳ MouseJ-style colour tags / timescale / free-text reminders |
| Search (Ctrl+F): text, sex, adult/pups, pregnant, plug, recently mated, injection | ✅ text/type/strain · ⏳ the rest |
| List of current mice / sacrificed mice | ✅ cage list · ✅ Archive tab |
| Options (thresholds, icons, Excel columns) | ✅ thresholds stored in the file (defaults = your values) · ⏳ options dialog |

## Your thresholds (from `user.config`) — used as defaults
Weanling age **21 d** · max adults per cage **5** · max adults with pups **2** · max litters per cage **1** · female mating age **42 d** ·
male mating age **56 d** · infertile age **6 mo** · post-weanling time **7 d** · mating icon shown **18 d** after mating · injection display 20 d / 10 colors.

Note: your breeding tracker treats a male as "adult/stud-capable" at **42 d**, MouseJ at **56 d**. Phase 0 uses 42 (tracker). Tell me which you want.

## Rules assumed from method names *(please verify)*
- Wean (your routine, not MouseJ's per-pup form): you give how many males / females go into which cage(s); the pups are created **without ear tag or genotype**, keep DOB, fur, mother and father, and are flagged newly weaned until "Done post-weanling".
- New Pups clears the mother's pregnant flag.
- Overcrowded = adults > max adults, or adults > max-with-pups while a litter is present, or litters > max litters; "adults" = mice not flagged newly weaned.
- Mouseline change on move updates the mouse's mouseline.
- Source of truth: once you add/sac/delete here, **mousePY's file is the master**; re-opening an old `.msj` would overwrite your edits (it will ask).

## Breeding tracker (`breeding-tracker.html`) — Breeding tab
| Your tracker | mousePY |
|---|---|
| Strain sections, dam cards, ★ follow / plug-f/u buttons in the corner, **Stage row (no plug/preg · plug+ · preg · kids+)** above the weights with the preg / kids colours, notes, folding, Summaries / Follow-ups views | ✅ |
| Regular breeding: male set-up, plug date (+ unsure), pregnancy status, pups / DOB / counts, E12.5 · target DOB · wean P21 | ✅ the **male is picked from the colony** (step-wise list) in *Male introduced*, and passed over to *Plug date* (changeable); card and cage page share **one mating record** (a date + male on the card is written to the cage page; a mating recorded on the cage page comes into an empty card) |
| Timed matings: several chances per dam, in / out / plug, confirm at E12.5, not-pregnant, stage table, male-usage table | ✅ the male of each chance is picked from the colony (replaces *male #* / *male genotype*; ear tag and genotype follow the mouse); in / plug go to the cage page's mating records too |
| Weight log (today editable, last 7 days, no ▲▼ arrows on the box) | ✅ |
| Breeding pups ⚠ cage-vs-record warning with **use cage data** and **Update cage** / remove litter (asks first, undoable) | ✅ new |
| 4-week calendar, legend filters, select events → `.ics`; per-cage / per-strain `.ics` | ✅ (same event IDs as before, so re-importing updates rather than duplicates) |
| Print worksheet | ✅ (Breeding tab: strain notes + cage lines) |
| *(new)* **Notes tab**: only the strain notes of every mouseline (no cage lines, no purpose), editable right there, as an HTML page to **print**, **copy with formatting** or **save as .html**; print settings: week of, include mouselines without notes | ✅ |
| Open your `breeding_*.json` | ✅ via **Open…** (needs the colony open first) |
| Re-import a newer `.msj` keeping your breeding records | ✅ records are carried over by cage + ear tag |
| Save to a chosen folder (Chrome/Edge), `.md` save | ⏳ (Save .json downloads; folder auto-save planned) |

Parity check (your real files): all **102** calendar events, the 47 cards, 11 timed cages and the single "gone" card match the old tracker.
Deliberate differences: every B/E dam gets a card automatically (✕ hides it; "show hidden" brings it back) instead of the opt-in import dialog; "# born" is filled from the cage's litter
(your old code meant to, but missed on a technicality — 2 cards differ by that); the `.ics` text is properly escaped/folded; strain-level `.ics` now includes timed stages;
breeding records follow the mouse (not cage + tag) and are not part of Undo.

## Still to build
Excel/CSV **import wizard**, **.msj export** (to go back to MouseJ), **Inject** window + injection colors, per-mouse **age reminders**, drag-and-drop of mice between cages,
MouseJ's richer **Search** filters (sex / adult / pups / pregnant / plug / recently mated), an **Options** dialog, post-weanling / infertile / delivery icons, auto-save to a folder,
Google/Apple calendar sync (see DESIGN.md).
