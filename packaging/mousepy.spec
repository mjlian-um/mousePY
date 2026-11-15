# -*- mode: python ; coding: utf-8 -*-
# PyInstaller recipe for mousePY (Windows + macOS). Run it through  python packaging/build.py  (see that file); it is plain Python, so it is
# also the "installer settings" file: what goes into the app, what is left out, and how the macOS .app is described.
import os
import re
import sys
from pathlib import Path

ROOT = Path(SPECPATH).resolve().parent                      # the repository folder (SPECPATH = the folder of this file)
VERSION = re.search(r'^VERSION\s*=\s*"([^"]+)"', (ROOT / "host" / "app.py").read_text(encoding="utf-8"), re.M).group(1)
CONSOLE = os.environ.get("MOUSEPY_CONSOLE") == "1"          # a debugging build that keeps a text window (packaging/build.py --console)
MAC, WIN = sys.platform == "darwin", sys.platform == "win32"

# the interface: index.html opens styles.css, breeding.css and src/*.js next to itself, so they sit side by side at the top of the bundle
datas = [(str(ROOT / "index.html"), "."), (str(ROOT / "styles.css"), "."), (str(ROOT / "breeding.css"), "."), (str(ROOT / "src"), "src"), (str(ROOT / "assets" / "icon.svg"), "assets"), (str(ROOT / "assets" / "icon.ico"), "assets")]   # (the header's logo; the window's icon in every size)
ICON = str(ROOT / "assets" / ("icon.icns" if MAC else "icon.ico"))   # the program's icon (assets/icon.svg drawn by packaging/make_icon.py): the .exe / the Mac .app

# pywebview picks its window system at run time, so PyInstaller cannot see which one is needed: name it
hidden = ["storage", "trackpad", "selftest"]
if WIN:
    hidden += ["webview.platforms.edgechromium", "webview.platforms.winforms"]      # WebView2 (Edge) through pythonnet
if MAC:
    hidden += ["webview.platforms.cocoa"]                                           # WKWebView through pyobjc

# leave the other window systems and big libraries out (PyInstaller would bundle every one it finds on the build computer)
excludes = ["tkinter", "PyQt5", "PyQt6", "PySide2", "PySide6", "qtpy", "gi", "cefpython3", "wx", "matplotlib", "numpy", "scipy", "pandas", "PIL", "IPython", "pytest"]

a = Analysis([str(ROOT / "host" / "app.py")], pathex=[str(ROOT / "host")], datas=datas, hiddenimports=hidden, excludes=excludes, noarchive=False)
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="mousePY", console=CONSOLE, upx=False, icon=ICON if WIN else None)   # upx=False: compressed exes upset virus scanners
coll = COLLECT(exe, a.binaries, a.datas, upx=False, name="mousePY")

if MAC:
    app = BUNDLE(
        coll, name="mousePY.app", icon=ICON, bundle_identifier="io.github.mjlian-um.mousepy", version=VERSION,
        info_plist={
            "CFBundleName": "mousePY", "CFBundleDisplayName": "mousePY", "CFBundleShortVersionString": VERSION,
            "NSHighResolutionCapable": True, "LSMinimumSystemVersion": "11.0",
            # the sentences macOS shows when the app first touches these places
            "NSNetworkVolumesUsageDescription": "mousePY opens and saves the lab's shared colony file on the network drive.",
            "NSDocumentsFolderUsageDescription": "mousePY opens and saves colony files.",
            "NSDesktopFolderUsageDescription": "mousePY opens and saves colony files.",
            "NSDownloadsFolderUsageDescription": "mousePY opens and saves colony files.",
        },
    )
