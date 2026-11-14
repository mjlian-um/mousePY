# Packaging mousePY as a normal app (no Python for the users)

Goal: a teammate downloads one file, installs it like any program, and never sees Python. This folder holds the "installer settings".

## What I looked at (ilastik) and what I chose

| | ilastik | mousePY |
|---|---|---|
| Python bundled inside | a whole **conda environment** is copied into the install | **PyInstaller** collects exactly the Python parts mousePY uses (about 26 MB unpacked, 12 MB zipped; ilastik is far larger because it carries a scientific-computing stack) |
| Windows installer | **Inno Setup** wizard (`.iss`) | **Inno Setup** wizard: `packaging/installer.iss` |
| macOS | an `.app` made with **py2app** by a script (they note it needs workarounds), shipped as `.tar.bz2` | an `.app` made with **PyInstaller**, shipped as a `.dmg` (drag to Applications) |
| Built | by hand, per release | by **GitHub Actions** on a Windows and a Mac computer: `.github/workflows/build.yml` |

I used PyInstaller for both systems (one recipe, `mousehub.spec`) instead of py2app on the Mac, because the app is small and pure Python plus pywebview, and one tool means one thing to maintain. pywebview's own guide recommends py2app for the Mac, so if the Mac build misbehaves that is the fallback. Conda-constructor (the usual "bundle a conda env" tool) was not needed: mousePY has no heavy libraries.

## Files
* `mousehub.spec` — what goes in (the page files, pywebview's window code), what is left out, the Mac `.app` description (name, id, the sentences macOS shows when asking for folder access).
* `build.py` — one command for everything below.
* `installer.iss` — the Windows setup wizard.
* `../.github/workflows/build.yml` — builds both systems on GitHub.
* `../host/requirements-build.txt` — pywebview + PyInstaller.

## Build on your own computer
```bash
python -m pip install -r host/requirements-build.txt
python packaging/build.py --test --package
```
* Windows: `dist\mousePY\mousePY.exe`, then in `release\`: `mousePY-<ver>-windows-x64.zip`, and `...-setup.exe` if **Inno Setup 6** is installed (jrsoftware.org; the 6.x line, not 7). It installs for your user only with `innosetup-6.7.4.exe /VERYSILENT /CURRENTUSER`, and `build.py` finds it under `%LOCALAPPDATA%\Programs\Inno Setup 6`.
* Mac: `dist/mousePY.app`, then `release/mousePY-<ver>-macos-<arch>.dmg`. (A Mac app can only be built on a Mac.)
* `--test` starts the built app's hidden-window self-test. With `MOUSEHUB_TEST_MSJ=<path to your .msj>` it is the full 104-check test; without it, a short check that the page and Python bridge come up.
* `--console` makes a build that keeps a text window, for when a build will not start.

## The installer in the repository (`installer/`)
Every local `python packaging/build.py --package` (Windows, Inno Setup installed) also copies the new setup.exe to **`installer/mousePY-windows-x64-setup.exe`** (fixed name = always the newest; the version is shown in the installer and in *Settings → Apps*). That folder is deliberately **not** git-ignored (see `.gitignore`: `release/` and every other `*.exe` still are), so after a build you commit + push it like any file. GitHub's own build skips this copy (it runs with `CI` set, and publishes `release/` as a draft Release instead).
* Cost: git keeps every committed version for ever, so each update adds about 12 MB to the repository's history (GitHub refuses single files over 100 MB, which is far away). If that grows uncomfortable, stop committing `installer/` and hand out the installer through Releases only (the next section).
* The build contains only the program: no colony data, no settings, no user name (checked by scanning `dist/` for the data file types and for the author's name / paths).

## Renamed from MouseHub to mousePY
The program, its window, the installer, the Start-menu / desktop shortcuts, the `.zip`, the `.dmg` and the `installer/` copy are all called **mousePY** now (`mousePY.exe`, `mousePY-<ver>-windows-x64-setup.exe`, `installer/mousePY-windows-x64-setup.exe`). Kept on purpose, so nothing that already exists breaks: the installer's internal `AppId` (a new setup.exe therefore **updates** an old MouseHub install in the same folder instead of installing a second program; `installer.iss` has an `[InstallDelete]` part that removes the old `MouseHub.exe` and the old shortcuts), the Mac bundle id, the per-computer settings folder (`%APPDATA%\MouseHub`), and `mousehub.spec`. The old `installer/MouseHub-windows-x64-setup.exe` is no longer produced: delete it from the repository when you commit the new one.

## Making a release (what the lab downloads)
1. Raise `VERSION` in `host/app.py`, commit, push.
2. `git tag v0.4` then `git push origin v0.4`.
3. GitHub → *Actions* → *Build apps* builds both systems (a few minutes). The files appear as a **draft** release (visible only to you); read the notes, then **Publish release**.
4. You can also run it without a tag: *Actions → Build apps → Run workflow*; the files are then under *Artifacts* of that run.

## What is and is not verified
* Verified on Windows: the PyInstaller build, the whole self-test (93 checks when this was run; 99 now) inside the built app (windowed and console builds), starting it from a fresh folder with no Python on the PATH, and the `.zip`.
* Verified on Windows (Inno Setup 6.7.4): `installer.iss` compiles (`mousePY-<ver>-windows-x64-setup.exe`, 11.8 MB); a **silent per-user install** (no administrator rights) puts the app in `%LOCALAPPDATA%\Programs\mousePY` with a Start-menu shortcut and an *Apps & features* entry; the installed app opens its window; **installing again over it (an update)** works; the full self-test (93 checks at the time; 99 now) passes from the installed copy; the **uninstaller** removes the folder, the shortcut and the entry. The files the installer writes carry no "from the internet" mark.
* **Not run yet:** clicking through the wizard pages by hand (the test used the installer's silent mode), the setup.exe when *it* has been downloaded (Windows then shows its SmartScreen prompt first, which cannot be answered in an unattended test), the Mac build and `.dmg`, and the GitHub workflow itself (it installs Inno Setup 6.7.1 with Chocolatey, pinned to the 6.x line). Expect to fix small things on the first run of each; send the log.

## Warnings your users will see (no code signing yet)
* **Windows SmartScreen**: *"Windows protected your PC"* → *More info → Run anyway*. A purchased code-signing certificate (or a free open-source programme such as SignPath) removes it; not set up.
* **A `.zip` that was downloaded or sent by e-mail / chat**: Windows marks every unpacked file "from the internet", and then the app fails at start with `RuntimeError: Failed to resolve Python.Runtime.Loader.Initialize from …\_internal\pythonnet\runtime\Python.Runtime.dll` (the .NET part that opens the window refuses blocked files). Reproduced here by marking a good build the same way (`Set-Content <dll> -Stream Zone.Identifier "[ZoneTransfer]`r`nZoneId=3"`) and fixed by unblocking it. The app now shows a plain message with the ready-to-paste command instead of the traceback. Fix for the user: **right-click the `.zip` → Properties → tick *Unblock* → OK, then unpack it** (or, for an already unpacked folder, PowerShell: `Get-ChildItem -Recurse 'C:\path\to\mousePY' | Unblock-File`). The `setup.exe` installer does not have this problem (files an installer writes carry no mark), so prefer it for the team.
* **macOS Gatekeeper**: not notarised, so right-click → Open the first time. Removing it needs an Apple Developer account (99 USD/year) and notarisation in the workflow; not set up. PyInstaller signs the app "ad hoc", which Apple Silicon needs before it will start any program (not checked here, no Mac).
* **Intel Macs**: only an Apple Silicon (arm64) build is made. An Intel one needs a second matrix line with an Intel runner, or run from source.
* The packaged app is the program only. Data, settings and recovery copies stay where they always were.

## Trackpad scale in the packaged Mac app
Same as before, but macOS asks about **mousePY** itself (not Terminal): *System Settings → Privacy & Security → Input Monitoring → allow mousePY*, if the weighing window says it gets no data. See `../MAC_TRACKPAD.md`.
