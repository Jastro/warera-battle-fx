# WarEra Battle FX

Extensión de Chrome que dibuja la batalla en vivo encima del terreno de la página de batalla de WarEra:

- Cada jugador que pega aparece en su lado como soldado (cuchillo, pistola, fusil o francotirador), tanque o avión, según el arma del golpe. Lleva su avatar de cabeza y la bandera de su país.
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
