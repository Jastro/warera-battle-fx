"""Saca los colores principales de cada bandera de WarEra y escribe src/flagColors.js.

Las banderas (media.warera.io/images/flags/<code>.svg) no llevan cabeceras CORS, así que la
extensión no puede leer sus píxeles en el navegador. Aquí se descargan, se rasterizan con
rsvg-convert y Pillow cuenta qué colores ocupan más superficie.

    .venv/bin/python tools/build_flag_colors.py

Lista de países: tools/country-codes.txt (códigos de country.getAllCountries).
"""

from __future__ import annotations

import json
import subprocess
import sys
import urllib.request
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "tools" / ".cache" / "flags"
OUT = ROOT / "src" / "flagColors.js"
URL = "https://media.warera.io/images/flags/{code}.svg?v=20"


def download(code: str) -> Path:
    svg = CACHE / f"{code}.svg"
    if not svg.exists():
        req = urllib.request.Request(URL.format(code=code), headers={"User-Agent": "Mozilla/5.0 battlefx-tools"})
        with urllib.request.urlopen(req, timeout=20) as res:
            svg.write_bytes(res.read())
    return svg


def rasterize(svg: Path) -> Path:
    png = svg.with_suffix(".png")
    if not png.exists():
        subprocess.run(["rsvg-convert", "-w", "96", "-h", "72", "-o", str(png), str(svg)], check=True)
    return png


def distance(a: tuple[int, int, int], b: tuple[int, int, int]) -> float:
    return sum((x - y) ** 2 for x, y in zip(a, b)) ** 0.5


def main_colors(png: Path, n: int = 3) -> list[str]:
    img = Image.open(png).convert("RGBA")
    # Los píxeles casi transparentes (bordes) no cuentan.
    rgb = Image.new("RGB", img.size)
    rgb.paste(img, mask=img.getchannel("A"))
    quant = rgb.quantize(colors=8, method=Image.Quantize.MEDIANCUT)
    palette = quant.getpalette()
    counts = sorted(quant.getcolors(), reverse=True)
    picked: list[tuple[tuple[int, int, int], int]] = []
    for count, idx in counts:
        color = tuple(palette[idx * 3 : idx * 3 + 3])
        # Los tonos parecidos (antialias entre franjas) se suman al que ya está.
        for i, (c, k) in enumerate(picked):
            if distance(c, color) < 48:
                picked[i] = (c, k + count)
                break
        else:
            picked.append((color, count))
    picked.sort(key=lambda p: p[1], reverse=True)
    return ["#%02x%02x%02x" % c for c, _ in picked[:n]]


def main() -> int:
    CACHE.mkdir(parents=True, exist_ok=True)
    codes = [c.strip() for c in (ROOT / "tools" / "country-codes.txt").read_text().split() if c.strip()]
    table: dict[str, list[str]] = {}
    for code in codes:
        try:
            table[code] = main_colors(rasterize(download(code)))
        except Exception as e:  # noqa: BLE001 — una bandera rota no para el resto
            print(f"! {code}: {e}", file=sys.stderr)
    body = json.dumps(table, separators=(",", ":"), sort_keys=True)
    OUT.write_text(
        "// Generado por tools/build_flag_colors.py: colores principales de cada bandera, de más a menos superficie.\n"
        f"globalThis.__battleFxFlagColors = {body};\n"
    )
    print(f"{len(table)} banderas → {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
