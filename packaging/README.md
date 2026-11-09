# Packaging MouseHub as a normal app (no Python for the users)

Goal: a teammate downloads one file, installs it like any program, and never sees Python. This folder holds the "installer settings".

## What I looked at (ilastik) and what I chose

| | ilastik | MouseHub |
|---|---|---|
| Python bundled inside | a whole **conda environment** is copied into the install | **PyInstaller** collects exactly the Python parts MouseHub uses (about 26 MB unpacked, 12 MB zipped; ilastik is far larger because it carries a scientific-computing stack) |
| Windows installer | **Inno Setup** wizard (`.iss`) | **Inno Setup** wizard: `packaging/installer.iss` |
| macOS | an `.app` made with **py2app** by a script (they note it needs workarounds), shipped as `.tar.bz2` | an `.app` made with **PyInstaller**, shipped as a `.dmg` (drag to Applications) |
| Built | by hand, per release | by **GitHub Actions** on a Windows and a Mac computer: `.github/workflows/build.yml` |

I used PyInstaller for both systems (one recipe, `mousehub.spec`) instead of py2app on the Mac, because the app is small and pure Python plus pywebview, and one tool means one thing to maintain. pywebview's own guide recommends py2app for the Mac, so if the Mac build misbehaves that is the fallback. Conda-constructor (the usual "bundle a conda env" tool) was not needed: MouseHub has no heavy libraries.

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
* Windows: `dist\MouseHub\MouseHub.exe`, then in `release\`: `MouseHub-<ver>-windows-x64.zip`, and `...-setup.exe` if **Inno Setup 6** is installed (jrsoftware.org).
* Mac: `dist/MouseHub.app`, then `release/MouseHub-<ver>-macos-<arch>.dmg`. (A Mac app can only be built on a Mac.)
* `--test` starts the built app's hidden-window self-test. With `MOUSEHUB_TEST_MSJ=<path to your .msj>` it is the full 93-check test; without it, a short check that the page and Python bridge come up.
* `--console` makes a build that keeps a text window, for when a build will not start.

## Making a release (what the lab downloads)
1. Raise `VERSION` in `host/app.py`, commit, push.
2. `git tag v0.4` then `git push origin v0.4`.
3. GitHub → *Actions* → *Build apps* builds both systems (a few minutes). The files appear as a **draft** release (visible only to you); read the notes, then **Publish release**.
4. You can also run it without a tag: *Actions → Build apps → Run workflow*; the files are then under *Artifacts* of that run.

## What is and is not verified
* Verified on Windows: the PyInstaller build, the whole 93-check self-test inside the built app (windowed and console builds), starting it from a fresh folder with no Python on the PATH, and the `.zip`.
* **Not run yet:** `installer.iss` (Inno Setup is not installed on the build computer), the Mac build and `.dmg`, and the GitHub workflow itself. Expect to fix small things on the first run of each; send the log.

## Warnings your users will see (no code signing yet)
* **Windows SmartScreen**: *"Windows protected your PC"* → *More info → Run anyway*. A purchased code-signing certificate (or a free open-source programme such as SignPath) removes it; not set up.
* **macOS Gatekeeper**: not notarised, so right-click → Open the first time. Removing it needs an Apple Developer account (99 USD/year) and notarisation in the workflow; not set up. PyInstaller signs the app "ad hoc", which Apple Silicon needs before it will start any program (not checked here, no Mac).
* **Intel Macs**: only an Apple Silicon (arm64) build is made. An Intel one needs a second matrix line with an Intel runner, or run from source.
* The packaged app is the program only. Data, settings and recovery copies stay where they always were.

## Trackpad scale in the packaged Mac app
Same as before, but macOS asks about **MouseHub** itself (not Terminal): *System Settings → Privacy & Security → Input Monitoring → allow MouseHub*, if the weighing window says it gets no data. See `../MAC_TRACKPAD.md`.
