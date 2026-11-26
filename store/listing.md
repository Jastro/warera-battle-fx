# Fichas de las tiendas — WBV

Textos para copiar y pegar en la Chrome Web Store y en addons.mozilla.org (AMO). Cada bloque está en inglés (idioma por defecto) y en español.

## Nombre

- **Chrome / Firefox:** `WBV` (sale de `_locales/*/messages.json`).

## Descripción corta (≤132 caracteres)

Ya va en el manifest; la tienda la toma de ahí.

- **EN:** Unofficial fan-made add-on for WarEra: soldiers, tanks and jets for every hit, in country colours, and the winners raising the flag.
- **ES:** Extensión no oficial para WarEra, hecha por jugadores: soldados, tanques y aviones por cada golpe, y los vencedores con la bandera.

## Descripción larga

### EN

WBV turns the battle screen of WarEra into a living battlefield, drawn right on top of the game's own terrain.

• Every player who hits shows up on their side as a soldier, tank or jet, depending on the weapon used, with their avatar as the head and a uniform in their country's colours.
• Tanks fire shells, snipers leave long tracers, and jets fly bombing runs, dropping bombs over enemy ground.
• Critical hits and misses show their damage numbers.
• Players who stop hitting walk off the field.
• The front line moves with the round points.
• When a round is won, the winner's best player plants the country's flag in the middle. When the battle is over, the top five damage dealers line up by the flag and salute, with their names and damage.

Quality settings (Ultra, High, Medium, Low) let it run smoothly on any computer. Turn it on or off with the button under the viewer count or with Alt+B.

Privacy: WBV only reads what the battle page already receives. It does not collect, store or send any data, and it does not play the game for you or act on your account.

WBV is a fan-made tool and is not affiliated with or endorsed by WarEra.

Source code: https://github.com/Jastro/warera-battle-fx

### ES

WBV convierte la pantalla de batalla de WarEra en un campo de batalla vivo, dibujado encima del propio terreno del juego.

• Cada jugador que pega aparece en su lado como soldado, tanque o avión según el arma que usa, con su avatar de cabeza y un uniforme con los colores de su país.
• Los tanques disparan obuses, los francotiradores dejan una estela larga y los aviones hacen pasadas soltando bombas sobre el enemigo.
• Los críticos y los fallos muestran su daño.
• El que deja de pegar se marcha del campo.
• El frente se mueve con los puntos de la ronda.
• Al ganar una ronda, el mejor del bando ganador planta la bandera de su país en el centro. Al terminar la batalla, los cinco que más daño hicieron forman junto a la bandera y saludan, con su nombre y su daño.

Tiene niveles de calidad (Ultra, Alta, Media y Baja) para que vaya fluido en cualquier ordenador. Se enciende y apaga con el botón que hay bajo el contador de espectadores o con Alt+B.

Privacidad: WBV solo lee lo que la página de batalla ya recibe. No recoge, guarda ni envía ningún dato, y no juega por ti ni hace nada con tu cuenta.

WBV es una herramienta hecha por jugadores y no está afiliada a WarEra ni respaldada por ella.

Código fuente: https://github.com/Jastro/warera-battle-fx

## Enlaces

- **Código fuente:** https://github.com/Jastro/warera-battle-fx
- **Chrome:** campo «Homepage URL» de la ficha. **Firefox:** campo «Homepage» en Edit Product Page.

## Categoría

- **Chrome:** Entertainment (Entretenimiento).
- **Firefox:** Games & Entertainment.

## Chrome Web Store: pestaña «Privacidad»

**Propósito único (single purpose):**

> Draws an animated visualisation of WarEra battles (soldiers, vehicles, flags) on top of the battle page of app.warera.io.

**Justificación de permisos:** la extensión no pide permisos. Solo tiene un content script en `https://app.warera.io/*`:

> The content script runs only on app.warera.io to draw the battle animation over the game's terrain. It reads the hit messages the page already receives and the same public game data the page shows (players' avatars and countries, battle score). Nothing is sent anywhere else.

**¿Usa código remoto?** No.

> All code is included in the package. The only network requests are to the game's own API and image servers (api*.warera.io, media.warera.io), the same ones the page uses, to load avatars, flags and battle data.

**Uso de datos:** no se marca ninguna casilla (no recoge ningún tipo de dato). Marcar las tres certificaciones:
- No vendo ni transfiero datos de usuarios a terceros fuera de los casos permitidos.
- No uso ni transfiero datos de usuarios para fines ajenos al propósito único.
- No uso ni transfiero datos de usuarios para determinar solvencia ni para préstamos.

**URL de la política de privacidad:** https://jastro.github.io/wbv-privacy/ (repo público Jastro/wbv-privacy; si cambias `store/privacy.html`, cópiala allí como `index.html`).

## Firefox (AMO): notas para el revisor

> WBV draws an animation over the battle page of app.warera.io. The content script runs in the MAIN world because it needs to see the battle's realtime hit messages: it wraps `JSON.parse` and only inspects strings that start with `{"push"` (Centrifugo messages); it always returns the original parsed value unchanged. Other data comes from the game's own tRPC API with the page's session (read-only `get` procedures: battle, round, user, country, battle ranking). No data is collected or sent anywhere else. The code is not minified or bundled; `src/flagColors.js` is a generated table of flag colours (see `tools/build_flag_colors.py`). Source code: https://github.com/Jastro/warera-battle-fx Test page: any battle at https://app.warera.io/battle/<id> (requires a free WarEra account).

**Licencia:** la que elijas (por ejemplo, «All Rights Reserved» o MIT).

## Imágenes

| Tienda | Qué | Tamaño |
|---|---|---|
| Chrome | Icono | 128×128 (`icons/icon128.png`) |
| Chrome | Capturas (1–5) | 1280×800 o 640×400 |
| Chrome | Imagen promocional pequeña (opcional) | 440×280 (`store/promo-440x280.png`) |
| Firefox | Icono | sale del paquete |
| Firefox | Capturas | cualquier tamaño; mejor 1280×800 |

Para pasar una captura de pantalla a 1280×800 sin deformarla:

```bash
.venv/bin/python tools/store_screenshot.py captura.png store/screenshot-1.png
```
