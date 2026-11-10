# MouseHub

Cage management + breeding tracker in one app, for a team sharing one data file on a network drive.

## Install (no Python needed)

Download from this repository's **Releases** page (GitHub → right-hand side → *Releases*):

| | Download | Then |
|---|---|---|
| **Windows** | `MouseHub-<version>-windows-x64-setup.exe` | Run it (installs just for you, no administrator rights; Start menu + optional desktop icon; uninstall in *Settings → Apps*). Or take the `.zip`: **if it came by download, e-mail or chat, first right-click the `.zip` → Properties → tick *Unblock* → OK**, then unpack it anywhere and run `MouseHub.exe` (without that step Windows blocks the program's files and MouseHub says it could not open its window; the message shows the one-line PowerShell fix, `Get-ChildItem -Recurse '<folder>' | Unblock-File`). Windows may say *"Windows protected your PC"* because the app is not code-signed: **More info → Run anyway**. Needs Microsoft's *WebView2 runtime*, which Windows 11 and up-to-date Windows 10 already have. |
| **macOS** (Apple Silicon: M1 or newer) | `MouseHub-<version>-macos-arm64.dmg` | Open it and drag **MouseHub** onto *Applications*. The first time, macOS says it cannot check the app (not notarised): **right-click the app → Open → Open** (macOS 15: *System Settings → Privacy & Security → Open Anyway*). |

To update, install the new version over the old one; your settings and data are not touched (they live in `%APPDATA%\MouseHub` / `~/Library/Application Support/MouseHub` and on the share). How these downloads are made: [packaging/README.md](packaging/README.md).

## Run it from the source code (developers, or when there is no download for your computer)

| | First time | Every time |
|---|---|---|
| **Windows** | double-click `run_mousehub.bat` (needs Python 3.9+ from python.org with "Add to PATH"; sets itself up once, needs internet once) | same file |
| **macOS** | in Terminal once: `chmod +x run_mousehub.command`, then double-click it (needs Python 3 from python.org) | same file |

It opens a native window. (Opening `index.html` in a browser also works, but it can only download files, not save in place or lock them.)

**On a MacBook** — step-by-step set-up (Terminal, first start, macOS prompts) and everything about the trackpad scale (nothing extra to install, a 2-minute test, calibration, troubleshooting): see **[MAC_TRACKPAD.md](MAC_TRACKPAD.md)**.

## First-time setup (each computer)
1. **⚙ Settings** — enter your name (teammates see it when you have the file open). **Mac only:** enter the `smb://server/share` address of the shared drive; MouseHub will connect it for you when it is not mounted.
2. **Open…** your old `.msj` once to migrate (read only — it is never overwritten), check it, then **Save** → choose the shared folder, e.g. `Z:\MouseHub\2026-11.mousehub.json` (Mac: `/Volumes/<share>/MouseHub/…`). That `.json` is now the team's master file.
3. Optionally **Open…** your old `breeding_*.json` to attach your breeding records.
4. On every kind of computer, once, run the share check (see below).

## At a glance
* **Ctrl+S** (Cmd+S on a Mac) saves, even while you are typing in a box; **Ctrl+Shift+S** = Save as…; Ctrl+Z / Ctrl+Y = undo / redo.
* **Cages page:** each row shows the full cage number (the last 3 digits in bold) and is coloured by type — **breeding (B, E) yellow, male (M, SM) blue, female (F) red**.
* **Rack page (4th tab):** an overview of the animal room — racks as grids (rows × columns), every cage shown with its **cage number, mouseline and category** (yellow breeding, red female, blue male; the coloured bar on top and the dot in the left list = mouseline). Quick setup: **⚙ Settings** (*Rack tab: number of racks / rows / columns*) or **⚙ Rack size…** on the page, e.g. 3 racks of 8 × 7. Then **✎ Edit** on a rack: its **name** (e.g. *Cold room*), its own size, and how its **rows and columns are named** — numbers or letters that **fill in by themselves from where you start** (type only `A`, or `N`: rows A–G on one rack, N–T on another), counted from the left or the right / the top or the bottom, or your own list of names; a slot is written column-then-row (`4A`) or row-then-column (`A4`). A live preview shows the result. A cage never moves when you rename — only its label changes. Names, sizes and every cage's place are saved in the shared data file, so the whole team sees the same racks. *Auto-place* puts all cages without a place into the free places, grouped by mouseline, in the order the labels run (a rack counted from the right is filled from the right); to rearrange, **click a cage, then click an empty place** (or another cage to swap); **double-click** a cage to open it; *Take out of rack* / *Empty the racks…*; everything is undoable (Ctrl+Z). The type buttons, mouseline list and search box fade the cages that do not match. *Export CSV* on this page lists rack / slot / row / column / cage / mouseline / type.
* **Where is this cage?** On the Cages page every placed cage shows a **📍 chip** (e.g. *📍 Cold room · 1N*) and, once opened, a **📍 Cold room, slot 1N** button; click either to see the cage in its rack. You can also search the Cages page for the location (`cold room`, `slot 1n`), and *Export CSV* has a *Rack location* column.
* **Breeding cards:** between the card's sections and the weights there is a **Stage** row — **no plug/preg · plug+ · preg · kids+** — one click each. *plug+*, *preg* and *kids+* can be on together (a plugged female is usually pregnant too); *no plug/preg* is lit when none of them is on, and clicking it switches all three off. Typing a plug date in the Plug section lights *plug+* for you. Card colours follow the same rule as before: **yellow = ★ follow, purple = preg, green = kids, blue = timed** (with two or more, the first is the corner and the last is the card; plug+ has no colour of its own). The top-right corner keeps only the general buttons: *male in / no male*, **☆ follow** and **⏳ plug f/u**. The **Weight (g)** log shows the last **7 days**; only today's box is editable and it has no ▲▼ arrows — scrolling past it (the mouse wheel too) cannot change a weight. The pups DOB / number on a card are the tracker's own copy: they are filled once from the cage's litter, and editing them does **not** change the cage by itself. When they differ from the cage a ⚠ appears (in the corner and in the Pups section, which the corner ⚠ reopens if you removed it) with two buttons: **use cage data** (cage → card) and **Update cage** (card → the cage's litter: it asks first, shows the old and new litter, and one Ctrl+Z undoes it). If the card has no pup DOB or number at all, the second button reads **remove litter from cage** and deletes only that litter, again after asking and undoable.
* **Archive page:** click a sacrificed mouse (a row) to see its **mouse info** on the right, as in MouseJ — ID, sex, mouseline, genotype, fur, DOB and age at sacrifice, cage, reason, notes — with **Mother and Father as links**: click one to see that parent's card (alive in a cage, or sacrificed when), then *← back*. It also lists the **offspring** and the mouse's mating / weight / injection records. The Mother / Father columns of the list are links too. (Ticking the box on a row is only for *Restore* / *Edit*.) Weights and injections now stay with a mouse when it is sacrificed and come back on *Restore*.
* **Age** is shown as months + weeks, e.g. `3M3W` (`3M` = exactly 3 months, `2W` = two weeks, `5d` = under a week); a cage shows youngest–oldest.
* **Theme:** the ☀ / ☾ / ◐ button cycles Light, Dark, and "match the system" (light is the default; remembered per computer).
* **Wean:** on a litter press *Wean*, enter how many males and how many females and the cage for each (type a cage number or pick one; a new number creates the cage). Need more than two cages? *+ another cage*. Leave one number empty to mean "all the rest". The pups appear with no ear tag and no genotype — add them later with *Edit*.
* **Weigh on the Mac trackpad (Mac only):** open a cage and press **⚖ Weigh** (or tick some mice first to weigh only those). Rest one finger lightly on the trackpad and keep it there (it is zeroed), then put the mouse — in a small cup if you like — on the pad. When the number has been steady for 3 s it is **recorded straight into that mouse's Weight records with today's date and the time**, and the window moves on to the next mouse; lift one off, put the next on. *Record now* takes the reading without waiting (restless mouse), *Zero* re-zeroes (e.g. an empty cup), *Undo last* takes the last one back. Inside a mouse's **Records** window the *⚖ from trackpad* button adds one reading as a new row. On the **Breeding** tab each dam card has a **⚖** next to today's box of its *Weight (g)* log: the reading fills today's box **and** is recorded in the dam's own Weight records (date + time); *Undo last* takes both back (a dam that is only a record, not a mouse in the colony, gets the weight log only). How steady / how long, and a correction factor, are in **⚙ Settings**. The idea and the pressure-in-grams trick are from [TrackWeight](https://github.com/KrishKrosh/TrackWeight) (MIT); the trackpad reports grams, but **check it once against a real scale** before trusting it for experiments. Mac set-up, a 2-minute test and calibration: [MAC_TRACKPAD.md](MAC_TRACKPAD.md).
* **Choosing parents / mating partners:** wherever a father, mother or partner is asked for (Records → mating, New pups, Edit mouse, Edit litter) you pick **mouseline → ear tag** from the living colony (tick *incl. sacrificed* for dead parents; *Not in the colony…* for a bought-in mouse). The choice is stored with the mouse's internal ID, so the **family tree** (mother / father of every mouse, litter and weaned pup) is kept even if a mouse is re-tagged, moved or sacrificed.

## Working as a team
* Only **one person at a time** can edit a file. Everyone else opens it read-only and sees *who* has it. **Retry**, or tick **notify me when it's free**; **Take over** appears only if the other session has shown no sign of life for 3 minutes (crash / sleep / network drop).
* **Save** writes in place, safely (temp file + rename + verify). Each version it overwrites is copied to a `backups/` folder next to the file — at most one copy per 10 minutes, and always one at the first save after opening. **Settings → "Old versions to keep"** is how many of those copies are kept (default 40); beyond that the oldest are deleted. To go back in time, copy a file from `backups/` over the data file.
* If the file changed behind your back you are asked: save as a new file / overwrite (their version is kept in `backups/`) / reload.
* Unsaved work is mirrored every 30 s to a **local** recovery copy and offered after a crash or a dropped drive.
* New month? **Save as…** a new file name (or copy the file in Explorer/Finder).

## Checks you can run
```
.venv\Scripts\python host\test_storage.py          (macOS: .venv/bin/python …)   storage layer + dialog filters, 30 tests
.venv\Scripts\python host\test_trackpad.py         (macOS: .venv/bin/python …)   trackpad layer with Apple's library stood in for (+ the check script below), 18 tests
.venv\Scripts\python host\test_startup.py          (macOS: .venv/bin/python …)   the plain-language message when the window cannot start (e.g. files blocked after a downloaded .zip), 7 tests
.venv\Scripts\python host\app.py --selftest                                       real window + JS + Python end to end (incl. the Open and Save buttons and a weighing with a SIMULATED trackpad, in the cage, the Records window, the Breeding tab with the stage selector / 7-day weights / Update cage, the Rack tab with per-rack names / letters / direction and the cage location, and the Archive info panel), 93 checks
.venv\Scripts\python host\check_share.py  Z:\MouseHub                             is YOUR network share well-behaved? (writes+deletes a hidden temp folder)
.venv/bin/python host/check_trackpad.py [--known 20]                              (Mac) live trackpad readout; with a known weight it prints the correction factor. Nothing is saved.
```
`tests.html` (serve the parent folder, e.g. `python -m http.server`, and open `/mousePY/tests.html`) runs the 193 interface/logic checks (a few of them are snapshots of the current data file, e.g. "131 cages"; update those numbers when you replace the data).
On a computer without a Mac trackpad the ⚖ buttons are hidden; to see and try the weighing window anyway: `.venv\Scripts\python host\app.py --fake-trackpad` (the window then has a simulator panel and everything it records is marked *simulated*).

## Files
* `index.html`, `src/` — interface and logic · `host/` — window + file layer · `DESIGN.md` — decisions · `MOUSEJ_FEATURES.md` — MouseJ parity list
* Per computer (not on the share): `%APPDATA%\MouseHub` (Windows) / `~/Library/Application Support/MouseHub` (macOS): settings + recovery copies.

## Known limits
Tested on Windows only; **the real trackpad reading has never been run on a Mac** (only with Apple's library stood in for, and with a simulated trackpad in the real window); the macOS window, `open smb://…` mounting and `/Volumes` paths are unit-tested with stand-ins but not yet run on a Mac. The packaged Windows app (PyInstaller) and its **setup.exe** (Inno Setup) were built here and passed the whole self-test; the installer was tested in its silent mode (install, update over it, uninstall) but not clicked through by hand, and the **Mac .dmg and the GitHub build workflow have not been run yet** (they need a Mac / GitHub). The apps are not code-signed (see packaging/README.md).
