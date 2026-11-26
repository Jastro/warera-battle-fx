"""Genera los iconos de la extensión y la imagen promocional de la Chrome Web Store.

    .venv/bin/python tools/build_store_images.py

    icons/icon16.png, icon32.png   ← icons/icon-small.svg (versión simplificada)
    icons/icon48.png, icon128.png  ← icons/icon.svg
    store/promo-440x280.png        ← icono + nombre

Necesita `rsvg-convert` y Pillow.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "icons"
STORE = ROOT / "store"
FONT_BOLD = "/usr/share/fonts/noto/NotoSans-Bold.ttf"
FONT_REGULAR = "/usr/share/fonts/noto/NotoSans-Regular.ttf"


def rasterize(svg: Path, size: int, out: Path) -> None:
    subprocess.run(["rsvg-convert", "-w", str(size), "-h", str(size), "-o", str(out), str(svg)], check=True)


def promo() -> None:
    w, h = 440, 280
    img = Image.new("RGB", (w, h), "#0f191c")
    d = ImageDraw.Draw(img)
    # degradado vertical suave
    for y in range(h):
        k = y / h
        d.line([(0, y), (w, y)], fill=(int(27 - 12 * k), int(42 - 17 * k), int(48 - 19 * k)))
    icon_path = STORE / ".icon-160.png"
    rasterize(ICONS / "icon.svg", 160, icon_path)
    icon = Image.open(icon_path).convert("RGBA")
    img.paste(icon, (28, (h - 160) // 2), icon)
    icon_path.unlink()
    big = ImageFont.truetype(FONT_BOLD, 64)
    small = ImageFont.truetype(FONT_REGULAR, 19)
    d.text((212, 78), "WBV", font=big, fill="#f0c25a")
    d.text((214, 158), "Battle Visualizer", font=small, fill="#e6ecee")
    d.text((214, 184), "for WarEra", font=small, fill="#e6ecee")
    img.save(STORE / "promo-440x280.png")


def main() -> int:
    for size in (16, 32):
        rasterize(ICONS / "icon-small.svg", size, ICONS / f"icon{size}.png")
    for size in (48, 128):
        rasterize(ICONS / "icon.svg", size, ICONS / f"icon{size}.png")
    STORE.mkdir(exist_ok=True)
    promo()
    print("iconos y store/promo-440x280.png listos")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
