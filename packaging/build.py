"""Build mousePY as an ordinary app that needs no Python on the computer it is installed on (Windows and macOS).

    python packaging/build.py                    build the app:  dist/mousePY/  (Windows)  or  dist/mousePY.app  (Mac)
    python packaging/build.py --test             ...and run the packaged app's own self-test on it (MOUSEPY_TEST_MSJ=<your .msj> makes it the full one)
    python packaging/build.py --package          ...and make the download files in release/:
                                                    Windows: mousePY-<ver>-windows-x64-setup.exe (needs Inno Setup 6) and a .zip
                                                             (+ a copy of the setup.exe in installer/, which git does NOT ignore, unless CI is set;
                                                              the older installers there are deleted, so it always holds just the newest, version in its name)
                                                    Mac:     mousePY-<ver>-macos-<arch>.dmg
    python packaging/build.py --console          a debugging build that keeps a text window (Windows), for when the app will not start

A Mac app can only be built ON a Mac, and a Windows app only on Windows - that is why GitHub builds both (.github/workflows/build.yml).
Needs:  pip install -r host/requirements-build.txt   (pywebview + PyInstaller).  dist/, build/ and release/ are git-ignored; only installer/ (the copy of the newest Windows setup.exe) is tracked.
"""
from __future__ import annotations

import argparse
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST, WORK, RELEASE = ROOT / "dist", ROOT / "build", ROOT / "release"
INSTALLER_DIR = ROOT / "installer"      # the newest Windows setup.exe, kept where git tracks it (see package()); release/ stays ignored
MAC, WIN = sys.platform == "darwin", sys.platform == "win32"
VERSION = re.search(r'^VERSION\s*=\s*"([^"]+)"', (ROOT / "host" / "app.py").read_text(encoding="utf-8"), re.M).group(1)
_m = platform.machine().lower()
ARCH = ("arm64" if _m in ("arm64", "aarch64") else "intel" if MAC else "x64")
APP_EXE = DIST / "mousePY.app" / "Contents" / "MacOS" / "mousePY" if MAC else DIST / "mousePY" / ("mousePY.exe" if WIN else "mousePY")


def say(msg: str):
    print(f"[build] {msg}", flush=True)


def build(console: bool):
    for d in (DIST, WORK):
        shutil.rmtree(d, ignore_errors=True)
    env = dict(os.environ, MOUSEPY_CONSOLE="1" if console else "0")
    conda_bin = Path(sys.base_prefix) / "Library" / "bin"      # a conda/miniforge Python keeps libffi, OpenSSL... here; PyInstaller only finds them if this is on PATH
    if WIN and conda_bin.is_dir():
        env["PATH"] = str(conda_bin) + os.pathsep + env.get("PATH", "")
    say(f"PyInstaller: mousePY {VERSION} for {sys.platform} / {ARCH}")
    subprocess.run([sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--distpath", str(DIST), "--workpath", str(WORK), str(ROOT / "packaging" / "mousepy.spec")], check=True, cwd=ROOT, env=env)
    if not APP_EXE.exists():
        raise SystemExit(f"The build finished but {APP_EXE} is not there.")
    say(f"built: {DIST / ('mousePY.app' if MAC else 'mousePY')}")


def test() -> bool:
    """Start the packaged app with --selftest (a hidden real window; uses a temporary folder; touches none of your settings)."""
    out = Path(tempfile.mkdtemp(prefix="mousepy_pkgtest_")) / "report.txt"
    full = bool(os.environ.get("MOUSEPY_TEST_MSJ"))
    say("running the packaged app's self-test" + ("" if full else " (short version: set MOUSEPY_TEST_MSJ=<a .msj file> for the full one)"))
    try:
        r = subprocess.run([str(APP_EXE), "--selftest"], env=dict(os.environ, MOUSEPY_SELFTEST_OUT=str(out)), timeout=900, cwd=tempfile.gettempdir())
        code = r.returncode
    except subprocess.TimeoutExpired:
        code = -1
        say("the self-test did not finish within 15 minutes")
    report = out.read_text(encoding="utf-8") if out.exists() else "(the app wrote no report - it probably did not start)"
    print(report)
    ok = code == 0 and "SELFTEST OK" in report
    say("self-test " + ("PASSED" if ok else f"FAILED (exit code {code})"))
    return ok


def find_iscc() -> str | None:
    found = shutil.which("iscc") or shutil.which("ISCC")
    if found:
        return found
    for base in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles"), os.environ.get("LOCALAPPDATA") and os.path.join(os.environ["LOCALAPPDATA"], "Programs")):
        if base and (Path(base) / "Inno Setup 6" / "ISCC.exe").exists():
            return str(Path(base) / "Inno Setup 6" / "ISCC.exe")
    return None


def package(require_installer: bool):
    RELEASE.mkdir(exist_ok=True)
    if WIN:
        name = f"mousePY-{VERSION}-windows-{ARCH}"
        z = shutil.make_archive(str(RELEASE / name), "zip", root_dir=DIST, base_dir="mousePY")
        say(f"zip (unpack anywhere, run mousePY.exe): {z}")
        iscc = find_iscc()
        if not iscc:
            msg = "Inno Setup 6 was not found, so no setup.exe was made (install it from jrsoftware.org, or use the .zip)."
            if require_installer:
                raise SystemExit(msg)
            say(msg)
            return
        subprocess.run([iscc, f"/DAppVersion={VERSION}", f"/DSourceDir={DIST / 'mousePY'}", f"/DOutputDir={RELEASE}", f"/DOutputName={name}-setup", str(ROOT / "packaging" / "installer.iss")], check=True, cwd=ROOT)
        say(f"installer: {RELEASE / (name + '-setup.exe')}")
        if not os.environ.get("CI"):
            # On your own computer also keep the newest installer in installer/ under a fixed name: that folder is NOT git-ignored, so a normal
            # commit + push puts it on GitHub. (GitHub's own build must not do this: it publishes release/ as a draft release, and this is only a copy.)
            INSTALLER_DIR.mkdir(exist_ok=True)
            kept = INSTALLER_DIR / f"{name}-setup.exe"                      # mousePY-<ver>-windows-x64-setup.exe: the version is in the file name
            for pattern in (f"mousePY-*-windows-{ARCH}-setup.exe", f"mousePY-windows-{ARCH}-setup.exe", f"MouseHub-windows-{ARCH}-setup.exe"):   # only the newest stays here (the older ones, and the two earlier fixed names, are removed; git keeps them in its history)
                for old in INSTALLER_DIR.glob(pattern):
                    if old != kept:
                        old.unlink()
                        say(f"removed the older installer {old.name} from installer/ (commit that deletion too)")
            shutil.copy2(RELEASE / f"{name}-setup.exe", kept)
            say(f"kept for git: {kept}  (version {VERSION})")
    elif MAC:
        name = f"mousePY-{VERSION}-macos-{ARCH}"
        stage = WORK / "dmg"
        shutil.rmtree(stage, ignore_errors=True)
        stage.mkdir(parents=True)
        subprocess.run(["ditto", str(DIST / "mousePY.app"), str(stage / "mousePY.app")], check=True)   # ditto keeps the app's links and attributes intact
        os.symlink("/Applications", stage / "Applications")                                              # the "drag it here" shortcut in the disk image
        dmg = RELEASE / f"{name}.dmg"
        dmg.unlink(missing_ok=True)
        subprocess.run(["hdiutil", "create", "-volname", "mousePY", "-srcfolder", str(stage), "-ov", "-format", "UDZO", str(dmg)], check=True)
        say(f"disk image: {dmg}")
    else:
        say("packaging is only set up for Windows and macOS")


def main() -> int:
    ap = argparse.ArgumentParser(description="Build mousePY as a stand-alone app.")
    ap.add_argument("--test", action="store_true", help="run the packaged app's self-test after building")
    ap.add_argument("--package", action="store_true", help="make the download files in release/ (setup.exe + zip, or dmg)")
    ap.add_argument("--require-installer", action="store_true", help="with --package on Windows: fail if Inno Setup is missing (used by GitHub)")
    ap.add_argument("--console", action="store_true", help="debugging build that keeps a text window")
    ap.add_argument("--skip-build", action="store_true", help="reuse dist/ from the last build")
    a = ap.parse_args()
    if not a.skip_build:
        build(a.console)
    if a.test and not test():
        return 1
    if a.package:
        package(a.require_installer)
    return 0


if __name__ == "__main__":
    sys.exit(main())
