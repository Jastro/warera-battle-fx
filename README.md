# WarEra Battle FX

Extensión de Chrome que dibuja la batalla en vivo encima del terreno de la página de batalla de WarEra:

- Cada jugador que pega aparece en su lado como soldado (cuchillo, pistola, fusil o francotirador), tanque o avión, según el arma del golpe. Lleva su avatar de cabeza, la bandera de su país y el uniforme con los colores de esa bandera.
- Tanques y aviones, lo más caro del juego, salen más grandes. Los aviones hacen pasadas sobre el frente y, encima del enemigo, cada golpe es una bomba que cae y estalla; desde su lado lanzan misiles.
- Dispara en cada golpe. Los críticos llevan fogonazo y número; los fallos se ven como tiros que no dan.
- Si deja de pegar 45 s, se va del campo.
- El frente se mueve con los puntos de la ronda (gana quien llega a 300).
- Al ganar una ronda, el bando perdedor se retira y el que más daño ha hecho del ganador planta la bandera de su país en el centro.

Solo lee: escucha los golpes que ya recibe la página (Centrifugo, canal `battleLastHits:<id>`) y consulta la misma API que usa la web con tu sesión. No envía nada al juego.

## Instalar (modo desarrollador)

1. Abre `chrome://extensions`.
2. Activa **Modo de desarrollador** (arriba a la derecha).
3. Pulsa **Cargar descomprimida** y elige esta carpeta (`warera-battle-fx`).
4. Abre o recarga una batalla en `app.warera.io`.

Tras cambiar el código, pulsa el botón de recargar de la extensión en `chrome://extensions` y recarga la pestaña.

## Uso

- Botón **FX** abajo a la izquierda del terreno, o **Alt+B**, para encender y apagar.
- En la consola de la página:
  - `__battleFx.simulate()` mete 30 s de golpes de prueba (útil en batallas con poca actividad).
  - `__battleFx.celebrate("attacker")` o `("defender")` enseña la celebración de victoria.
  - `__battleFx.state()` muestra lo que sabe de la batalla.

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
