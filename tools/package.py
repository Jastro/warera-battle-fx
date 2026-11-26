"""Genera los paquetes para subir a las tiendas:

    python3 tools/package.py

    dist/wbv-chrome-<versión>.zip   → Chrome Web Store (sirve también para Brave, Edge y Opera)
    dist/wbv-firefox-<versión>.zip  → addons.mozilla.org

Los dos llevan el mismo código. Firefox necesita además su bloque `browser_specific_settings`
(identificador, versión mínima y declaración de datos), que Chrome no reconoce y marca como
aviso; por eso se añade solo a su paquete.
"""

from __future__ import annotations

import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"

# Lo que entra en el paquete; nada de tools/, docs/ ni .venv.
INCLUDE = ["src/flagColors.js", "src/battlefx.js", "icons/icon16.png", "icons/icon32.png", "icons/icon48.png", "icons/icon128.png"]
INCLUDE_DIRS = ["_locales"]

FIREFOX = {
    "gecko": {
        "id": "wbv@warera-battle-visualizer",
        # 128 trae `world: "MAIN"` en content_scripts; 140 trae data_collection_permissions.
        "strict_min_version": "140.0",
        "data_collection_permissions": {"required": ["none"]},
    }
}

# Límites de la Chrome Web Store para los textos del manifest.
MAX_NAME = 75
MAX_DESCRIPTION = 132


def files() -> list[Path]:
    out = [ROOT / f for f in INCLUDE]
    for d in INCLUDE_DIRS:
        out += sorted(p for p in (ROOT / d).rglob("*") if p.is_file())
    missing = [p for p in out if not p.exists()]
    if missing:
        sys.exit(f"faltan ficheros: {', '.join(str(p.relative_to(ROOT)) for p in missing)}")
    return out


def check_locales() -> None:
    for msgs in sorted((ROOT / "_locales").glob("*/messages.json")):
        data = json.loads(msgs.read_text())
        lang = msgs.parent.name
        if len(data["name"]["message"]) > MAX_NAME:
            sys.exit(f"{lang}: el nombre pasa de {MAX_NAME} caracteres")
        if len(data["description"]["message"]) > MAX_DESCRIPTION:
            sys.exit(f"{lang}: la descripción pasa de {MAX_DESCRIPTION} caracteres ({len(data['description']['message'])})")


def write_zip(path: Path, manifest: dict, items: list[Path]) -> None:
    # Fecha fija: el mismo código da el mismo zip.
    stamp = (2026, 1, 1, 0, 0, 0)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        info = zipfile.ZipInfo("manifest.json", stamp)
        info.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(info, json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
        for f in items:
            info = zipfile.ZipInfo(f.relative_to(ROOT).as_posix(), stamp)
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, f.read_bytes())


def main() -> int:
    check_locales()
    manifest = json.loads((ROOT / "manifest.json").read_text())
    version = manifest["version"]
    items = files()
    DIST.mkdir(exist_ok=True)

    chrome = DIST / f"wbv-chrome-{version}.zip"
    write_zip(chrome, manifest, items)

    firefox = DIST / f"wbv-firefox-{version}.zip"
    write_zip(firefox, {**manifest, "browser_specific_settings": FIREFOX}, items)

    for p in (chrome, firefox):
        print(f"{p.relative_to(ROOT)}  {p.stat().st_size / 1024:.1f} KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
