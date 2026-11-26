# WBV — WarEra Battle Visualizer

Extensión de navegador (Chrome, Brave, Edge y Firefox) que dibuja la batalla en vivo encima del terreno de la página de batalla de WarEra. Es una herramienta no oficial, hecha por jugadores.

Código: https://github.com/Jastro/warera-battle-fx

Qué hace:

- Cada jugador que pega aparece en su lado como soldado (cuchillo, pistola, fusil o francotirador), tanque o avión, según el arma del golpe. Lleva su avatar de cabeza, la bandera de su país y el uniforme con los colores de esa bandera.
- Tanques y aviones, lo más caro del juego, salen más grandes. Los aviones hacen pasadas sobre el frente y, encima del enemigo, cada golpe es una bomba que cae y estalla; desde su lado lanzan misiles.
- Dispara en cada golpe. Los críticos llevan fogonazo y número; los fallos se ven como tiros que no dan.
- Si deja de pegar 45 s, se va del campo.
- El frente se mueve con los puntos de la ronda (gana quien llega a 300).
- Al ganar una ronda, el bando perdedor se retira y el que más daño ha hecho del ganador planta la bandera de su país en el centro.
- Al terminar la batalla, los cinco que más daño hicieron del bando ganador (los que quepan) forman junto a la bandera, firmes y saludando, con su nombre y su daño.

Solo lee: escucha los golpes que ya recibe la página (Centrifugo, canal `battleLastHits:<id>`) y consulta la misma API que usa la web con tu sesión. No envía nada al juego.

## Instalar (modo desarrollador)

1. Abre `chrome://extensions`.
2. Activa **Modo de desarrollador** (arriba a la derecha).
3. Pulsa **Cargar descomprimida** y elige esta carpeta (`warera-battle-fx`).
4. Abre o recarga una batalla en `app.warera.io`.

Tras cambiar el código, pulsa el botón de recargar de la extensión en `chrome://extensions` y recarga la pestaña.

## Uso

- Botón **WBV ON / OFF** bajo el contador de espectadores (en una batalla terminada, bajo «Iniciado»), o **Alt+B**, para encender y apagar.
- Botón **Calidad** al lado: pulsa para pasar de Ultra a Alta, Media y Baja (se recuerda). Cuando no caben en una fila, se abre una segunda fila detrás. Para ordenadores justos:
  - **Ultra**: 36 por bando, 700 partículas.
  - **Alta** (por defecto): 22 por bando, todo el humo, resolución completa, 60 fps.
  - **Media**: 12 por bando, dos tercios del humo, resolución hasta 1,5×.
  - **Baja**: 6 por bando, poco humo, sin disparos de relleno entre golpes, resolución 1× y 30 fps.
- En la consola de la página:
  - `__battleFx.simulate()` mete 30 s de golpes de prueba (útil en batallas con poca actividad).
  - `__battleFx.celebrate("attacker")` o `("defender")` enseña la celebración de victoria.
  - `__battleFx.state()` muestra lo que sabe de la batalla.

## Idioma

Español o inglés: los botones y los textos de la escena siguen el idioma del navegador (español si empieza por `es`, inglés en cualquier otro caso). El de la página no sirve: WarEra pone siempre `lang="en"`. El nombre y la descripción en `brave://extensions` salen de `_locales/`.

## Publicar en las tiendas

Todo lo que piden las tiendas está en `store/`: textos de las fichas en inglés y español, respuestas del formulario de privacidad y notas para el revisor de Firefox (`store/listing.md`), la política de privacidad (`store/privacy.html`) y la imagen promocional.

1. Sube `version` en `manifest.json` (cada envío necesita una versión nueva).
2. Genera los paquetes:
   ```bash
   python3 tools/package.py
   ```
   Salen `dist/wbv-chrome-<versión>.zip` y `dist/wbv-firefox-<versión>.zip`. Son el mismo código; el de Firefox lleva además su bloque `browser_specific_settings` (identificador `wbv@warera-battle-visualizer`, Firefox 140 o posterior y «no recoge datos»).
3. Comprueba el de Firefox con el validador de Mozilla (el mismo que pasa la tienda):
   ```bash
   mkdir -p /tmp/wbv-ff && unzip -o dist/wbv-firefox-*.zip -d /tmp/wbv-ff && npx web-ext lint -s /tmp/wbv-ff
   ```
4. Publica `store/privacy.html` en una dirección pública (GitHub Pages, por ejemplo) y usa esa URL en las dos fichas.
5. **Chrome Web Store** (https://chrome.google.com/webstore/devconsole, pago único de 5 $): «Nuevo elemento», sube el zip de Chrome y rellena la ficha y la pestaña de privacidad con `store/listing.md`.
6. **Firefox** (https://addons.mozilla.org/developers/, gratis): «Submit a New Add-on», «On this site», sube el zip de Firefox, pega las notas para el revisor y rellena la ficha.

Capturas: las dos tiendas quieren al menos una. Haz una captura de una batalla con WBV y pásala a 1280×800 con `.venv/bin/python tools/store_screenshot.py captura.png store/screenshot-1.png`.

Los iconos y la imagen promocional salen de `icons/icon.svg` e `icons/icon-small.svg` con `.venv/bin/python tools/build_store_images.py`.

## Ajustes

Al principio de `src/battlefx.js`, en `CFG`: tiempo hasta que un soldado se va, máximo por bando, tamaño (`scale`), alto del lienzo, etc.

## Colores de las banderas

Las banderas del juego no permiten leer sus píxeles desde la página (no llevan CORS), así que los colores se sacan aparte y van en `src/flagColors.js`. Para regenerarlos (por ejemplo, si salen países nuevos en `tools/country-codes.txt`):

```bash
python3 -m venv .venv && .venv/bin/pip install pillow==11.0.0
.venv/bin/python tools/build_flag_colors.py
```

Necesita `rsvg-convert` para pasar los SVG a PNG.

## Banco de pruebas

`tools/harness/battle/0123456789abcdef01234567.html` imita el terreno del juego y lanza golpes simulados. Sirve la raíz del proyecto (`python3 -m http.server`) y ábrelo en el navegador.
