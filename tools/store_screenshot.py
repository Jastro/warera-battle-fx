"""Pasa una captura de pantalla al tamaño que piden las tiendas (1280×800) sin deformarla:
la escala para que quepa y rellena el resto con el fondo oscuro del juego.

    .venv/bin/python tools/store_screenshot.py captura.png store/screenshot-1.png
"""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image

W, H = 1280, 800
BG = "#0f191c"


def main() -> int:
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    src, dst = Path(sys.argv[1]), Path(sys.argv[2])
    shot = Image.open(src).convert("RGB")
    k = min(W / shot.width, H / shot.height)
    shot = shot.resize((round(shot.width * k), round(shot.height * k)), Image.LANCZOS)
    out = Image.new("RGB", (W, H), BG)
    out.paste(shot, ((W - shot.width) // 2, (H - shot.height) // 2))
    out.save(dst)
    print(f"{dst}  {W}×{H}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
