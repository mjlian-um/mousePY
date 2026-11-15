"""Make the app icon files from the two drawings in assets/ (a flat mouse standing on a laptop trackpad).

    python packaging/make_icon.py

    assets/icon.svg        the full drawing      -> icon.png (512 px), the large sizes of icon.ico (64-256 px), icon.icns (Mac)
    assets/icon_small.svg  bigger mouse, simpler -> the small sizes of icon.ico (16, 24, 32, 48 px: taskbar, title bar, file lists)

Writes next to the SVGs:  icon.png, icon.ico (Windows: 16-256 px) and icon.icns (macOS).
You only need to run this after you change a drawing; the generated files are committed, so building the app needs neither Pillow nor a browser.
Needs:  pip install pillow   and a Chromium-based browser (Microsoft Edge ships with Windows; Chrome works too) to draw the SVGs.
"""
from __future__ import annotations

import io
import os
import shutil
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
BIG = 1024
SMALL_SIZES = (16, 24, 32, 48)          # drawn from icon_small.svg
LARGE_SIZES = (64, 128, 256)            # drawn from icon.svg


def find_browser() -> str:
    cands = [shutil.which(n) for n in ("msedge", "chrome", "google-chrome", "chromium")]
    for base in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles"), os.environ.get("LOCALAPPDATA")):
        if base:
            cands += [str(Path(base) / "Microsoft/Edge/Application/msedge.exe"), str(Path(base) / "Google/Chrome/Application/chrome.exe")]
    cands += ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
    for c in cands:
        if c and Path(c).exists():
            return c
    raise SystemExit("No Edge / Chrome found to draw the SVG with.")


def render(browser: str, svg: Path, background: str, out: Path, work: Path) -> Image.Image:
    """The SVG at BIG x BIG pixels on a plain background colour (a headless browser screenshot cannot be made transparent)."""
    page = work / f"page_{svg.stem}_{background.strip('#')}.html"
    page.write_text(f'<!doctype html><body style="margin:0;background:{background};overflow:hidden"><img src="{svg.as_uri()}" style="display:block;width:{BIG}px;height:{BIG}px"></body>', encoding="utf-8")
    subprocess.run([browser, "--headless=new", "--disable-gpu", f"--user-data-dir={work / 'profile'}", "--hide-scrollbars", f"--window-size={BIG},{BIG}", f"--screenshot={out}", page.as_uri()],
                   check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)
    if not out.exists():
        raise SystemExit(f"The browser made no screenshot ({browser}).")
    return Image.open(out).convert("RGB").crop((0, 0, BIG, BIG))


def transparent(on_white: Image.Image, on_black: Image.Image) -> Image.Image:
    """Recover the real transparency from the same picture drawn on white and on black:  white = a*c + (1-a)*255,  black = a*c."""
    w, k = on_white.tobytes(), on_black.tobytes()                      # R,G,B,R,G,B...
    out = bytearray(BIG * BIG * 4)
    for i in range(BIG * BIG):
        j = 3 * i
        a = 255 - ((w[j] - k[j]) + (w[j + 1] - k[j + 1]) + (w[j + 2] - k[j + 2])) / 3     # 0..255
        a = max(0.0, min(255.0, a))
        if a >= 1:
            f = 255.0 / a
            out[4 * i: 4 * i + 4] = bytes((min(255, round(k[j] * f)), min(255, round(k[j + 1] * f)), min(255, round(k[j + 2] * f)), round(a)))
    return Image.frombytes("RGBA", (BIG, BIG), bytes(out))


def master(browser: str, svg: Path, work: Path) -> Image.Image:
    return transparent(render(browser, svg, "#ffffff", work / f"{svg.stem}_w.png", work), render(browser, svg, "#000000", work / f"{svg.stem}_k.png", work))


def write_ico(path: Path, frames: list[tuple[int, Image.Image]]) -> None:
    """An .ico with one PNG-compressed frame per size (Windows Vista and later), each drawn on purpose for its size (Pillow would resize one picture)."""
    frames = sorted(frames, key=lambda f: f[0])
    parts, offset = [struct.pack("<HHH", 0, 1, len(frames))], 6 + 16 * len(frames)
    blobs = []
    for size, img in frames:
        buf = io.BytesIO()
        img.save(buf, "PNG", optimize=True)
        data = buf.getvalue()
        b = size if size < 256 else 0
        parts.append(struct.pack("<BBBBHHII", b, b, 0, 0, 1, 32, len(data), offset))
        offset += len(data)
        blobs.append(data)
    path.write_bytes(b"".join(parts + blobs))


def main() -> int:
    for n in ("icon.svg", "icon_small.svg"):
        if not (ASSETS / n).exists():
            raise SystemExit(f"{ASSETS / n} is missing")
    browser = find_browser()
    work = Path(tempfile.mkdtemp(prefix="mousepy_icon_"))
    try:
        big = master(browser, ASSETS / "icon.svg", work)
        small = master(browser, ASSETS / "icon_small.svg", work)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    scaled = lambda img, n: img.resize((n, n), Image.LANCZOS)
    scaled(big, 512).save(ASSETS / "icon.png", optimize=True)
    write_ico(ASSETS / "icon.ico", [(n, scaled(small, n)) for n in SMALL_SIZES] + [(n, scaled(big, n)) for n in LARGE_SIZES])
    big.save(ASSETS / "icon.icns")
    for n in ("icon.png", "icon.ico", "icon.icns"):
        print(f"{ASSETS / n}  {(ASSETS / n).stat().st_size:,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
