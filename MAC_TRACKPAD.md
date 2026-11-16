# mousePY on a MacBook — set-up and the trackpad scale

**There is nothing extra to install for the scale.** Weighing on the trackpad is built into mousePY and uses the trackpad driver that is already part of macOS. You install mousePY on the Mac once; on a Mac the **⚖** buttons then appear by themselves (on Windows they are hidden).

> The idea comes from [TrackWeight](https://github.com/KrishKrosh/TrackWeight): a Force Touch trackpad reports how hard something presses on it, in grams — but only while a finger is touching it. So you rest one finger on the pad, the app zeroes on it, then you put the mouse (in a small cup) on the pad.
> It is a convenient bench scale, not a lab balance. **Check it once against a real weight (step 6) before you trust it for an experiment.**

## Two ways to get mousePY on the Mac
* **A · The app (recommended — no Python, no Terminal).** Download `mousePY-<version>-macos-arm64.dmg` from the repository's *Releases* page (Apple Silicon Macs: M1 or newer), open it, drag **mousePY** onto *Applications*. First start: **right-click the app → Open → Open** (macOS 15: *System Settings → Privacy & Security → Open Anyway*), because the app is not notarised. Then go straight to **step 2** below. *(Releases appear once the build in `packaging/README.md` has been run.)*
* **B · From the source code** (Intel Macs, or no Release yet): steps 1–5 as written below; this needs Python.

With A, the "app that needs permission" in the troubleshooting table is **mousePY**, not Terminal, and the test script of step 3 is not included — use the weighing window itself, it shows the live reading.

## What you need (way B; with A only the first point)
* A MacBook with a **Force Touch trackpad** (the pad does not really move down: it "clicks" with a vibration, the same everywhere on the pad — almost every MacBook of the last years). A Magic Trackpad plugged into a Mac also works. A Magic Mouse or the Touch Bar does not.
* **Python 3.9 or newer** from [python.org/downloads](https://www.python.org/downloads/) (the macOS installer).
* Internet, the first time only (mousePY fetches its one component, *pywebview*).
* The mousePY folder (from GitHub: green **Code** button → **Download ZIP**, then double-click the ZIP; the folder may be called `mousePY-main`). Put it somewhere permanent, e.g. in *Documents*.

## 1 · Install and start mousePY
1. Open **Terminal** (Spotlight → "Terminal"). Go to the folder; type `cd ` (with a space), drag the mousePY folder from Finder onto the Terminal window, press Return.
2. Make the launcher runnable (once):
```bash
chmod +x run_mousepy.command
```
3. If the folder came from a ZIP, macOS puts a "downloaded from the internet" mark on it and may later refuse to open the launcher ("cannot be opened because it is from an unidentified developer"). Remove the mark once:
```bash
xattr -dr com.apple.quarantine .
```
4. Double-click **`run_mousepy.command`** in Finder. The **first start takes a minute or two** (it builds a private Python environment in a hidden `.venv` folder and installs *pywebview*); a Terminal window opens and stays open while mousePY runs — leave it. Every later start is instant.
   * If macOS asks whether Terminal may access files in *Documents* or on a *network volume*, choose **Allow**.
   * "Python 3 was not found" → install Python from python.org (above), then double-click the launcher again.
5. In mousePY: **⚙ Settings** → your name and the `smb://server/share` address of the lab drive, then **Open…** the shared file (see `README.md` → *First-time setup*).

## 2 · Check that the Mac sees the scale
Open any cage that has mice. A **⚖ Weigh** button should be there (the Breeding tab has a small **⚖** next to today's weight box, and a mouse's *Records* window has **⚖ from trackpad**). No ⚖ → see *Troubleshooting*.

## 3 · Test the trackpad on its own (2 minutes, recommended the first time)
mousePY can stay open (it only uses the trackpad while a weighing window is open). Open a second Terminal tab (⌘T), `cd` to the same folder, and run:
```bash
.venv/bin/python host/check_trackpad.py
```
It should print `Trackpad found: MacBook trackpad …`. Then, following what it prints:
1. rest **one finger** lightly on the pad and keep it there → it prints `zeroed at … g`;
2. put a small empty cup on the pad next to your finger, then the load → the **net** number follows the load.

Press Ctrl+C to stop. If it prints `No trackpad scale here: …` or `the trackpad sent nothing`, copy the whole Terminal text to the person who maintains mousePY.

## 4 · Weigh mice
1. Put the Mac on a **flat, hard, steady table** (not on your lap), charger cable not pulling on it, trackpad clean and dry. Use a small cup or dish between mouse and pad, and wipe it between animals as you do for any scale.
2. Open the cage → **⚖ Weigh** (tick some mice first to weigh only those).
3. **① Rest one finger** on the pad and keep it there until it says *Zeroed*. (To zero with the empty cup on the pad instead, put the cup on and press **Zero**.)
4. **② Put the mouse (in the cup) on the pad** — keep the finger on the pad. **③ Hold still:** when the number has been steady for 3 seconds it is recorded straight into that mouse's *Weight records* with today's date, the time and the source "trackpad", and the window moves to the next mouse. Lift it off, put the next one on.
5. Restless mouse? **Record now** takes the number without waiting. Wrong one? **Undo last**. Finished → **Done**, then **Save** (⌘S) as usual so the team sees it.

## 5 · Settings you may want (⚙ Settings → *Trackpad scale*)
* *Record by itself after the reading is steady for … seconds* (default 3) and *steady means it moves less than ± … grams* (default 2): shorten the time or widen the ± for a restless mouse.
* *Correction factor* (default 1): see below.

## 6 · Calibrate once, and re-check now and then
1. Take a weight you know (e.g. a 20 g calibration weight, or anything you have weighed on a lab balance).
2. Run `.venv/bin/python host/check_trackpad.py --known 20` (use your weight's grams), rest a finger, wait for *zeroed*, put the weight on the pad. After 3 steady seconds it prints `correction factor = …`.
3. Enter that number in **⚙ Settings → Trackpad scale → correction factor** (it replaces the old value: the script always measures without the factor). Repeat with a second weight near a mouse's weight (about 20–40 g) — the factors should agree; if they differ much, the trackpad is not linear enough for your needs and a real scale should be used for experiments.

## Troubleshooting
| What you see | What to do |
|---|---|
| No ⚖ buttons anywhere | They only show in the mousePY **window** on a Mac (not in a web browser, not on Windows). Start it with `run_mousepy.command`. |
| *"The trackpad scale is not available"* + a reason | `No trackpad was found on this Mac` → a Mac mini/iMac has none: plug in a Magic Trackpad. `Could not load Apple's MultitouchSupport…` → a macOS update may have changed Apple's private library; send a screenshot to the maintainer. |
| *"No data from the trackpad yet"* in the weighing window | macOS may be blocking it: **System Settings → Privacy & Security → Input Monitoring** → allow **Terminal** (the app that started mousePY), then quit mousePY and start it again. |
| Number stays at 0 when the mouse is on | The pad only reports while a **finger touches it** — keep one finger resting on the pad the whole time. A load under 3 g is ignored. |
| Number never gets steady | Raise *steady means … ±* or lower the seconds in Settings; or use **Record now**. Check the table and cable. |
| Always a bit too high/low | Calibrate (step 6). |
| Weights recorded as "simulated" | Someone started it with `--fake-trackpad`; those are test values, delete them. |

## Updating mousePY later
Copy the new files over the old folder (or `git pull`); the hidden `.venv` stays, so it starts instantly. In a brand-new folder the first start simply builds `.venv` again. Your settings and recovery copies live in `~/Library/Application Support/mousePY`, not in the folder.

*Status: confirmed on real hardware — a MacBook Air (M4, macOS 26), trackpad family 110: the pad streams pressure frames and the live net weight tracks a load after zeroing on a finger. Earlier builds found the trackpad but received no frames, because the Force Touch frames are delivered on a CoreFoundation run loop that nothing was running; mousePY now runs that loop on its own thread while a weighing window is open. Also confirmed on a 2021 MacBook Pro (MacBookPro18,1, M1 Pro, macOS 27): its trackpad reports family 105, the id the Touch Bar uses, so versions up to 0.9 said "No trackpad was found on this Mac" there; family 105 is now told apart by the shape of the sensor surface. If a different Mac still shows "No data from the trackpad yet", send what step 3 prints.*
