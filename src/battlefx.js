/*
 * WBV (WarEra Battle Visualizer) — dibuja la batalla en vivo encima del terreno de la página de batalla.
 *
 * De dónde salen los datos:
 *   - Golpes: el juego los recibe por Centrifugo (canal `battleLastHits:<battleId>`) y los
 *     pasa por JSON.parse. Lo envolvemos para leerlos; no se envía nada al juego.
 *   - Jugadores (avatar, país) y estado de la batalla (países, rondas, puntos): la misma
 *     API tRPC que usa la página, con su sesión.
 *
 * Escena: cada jugador que pega es un soldado (o tanque, o avión) en su lado. Dispara en
 * cada golpe; si deja de pegar un rato, se va. El frente se mueve con los puntos de la
 * ronda (gana quien llega a 300) y, al ganar una ronda, el mejor del bando ganador planta
 * la bandera en el centro.
 *
 * Probar a mano en la consola: __battleFx.simulate() y __battleFx.celebrate("attacker").
 */
(() => {
  "use strict";
  if (window.__battleFx) window.__battleFx.destroy();

  const CFG = {
    idleLeaveMs: 45_000, // sin pegar este tiempo → se va
    pollMs: 12_000,
    extraHeight: 130, // alto del lienzo por encima del terreno
    pointsToWin: 300,
    celebrateMs: 16_000,
    scale: 1.5, // tamaño de soldados, tanques y aviones
    maxTexts: 10,
  };

  // Textos en español o inglés según el idioma del navegador. El de la página no sirve:
  // la web pone siempre lang="en" aunque el juego esté en español.
  const LANG = /^es\b/i.test(navigator.languages?.[0] || navigator.language || "") ? "es" : "en";
  const TEXT = {
    es: {
      quality: "Calidad",
      qualityTitle: "Calidad de WBV: pulsa para cambiar (ultra → alta → media → baja)",
      toggleTitle: "WBV: encender o apagar (Alt+B)",
      miss: "fallo",
      winners: "Vencedores",
      levels: { baja: "Baja", media: "Media", alta: "Alta", ultra: "Ultra" },
    },
    en: {
      quality: "Quality",
      qualityTitle: "WBV quality: click to change (ultra → high → medium → low)",
      toggleTitle: "WBV: turn on or off (Alt+B)",
      miss: "miss",
      winners: "Winners",
      levels: { baja: "Low", media: "Medium", alta: "High", ultra: "Ultra" },
    },
  };
  const tr = (key) => (TEXT[LANG][key] ?? TEXT.en[key]);

  // Calidad según el ordenador: cuántos soldados por bando, cuánto humo y partículas,
  // resolución del lienzo y fotogramas por segundo. Se elige con el botón junto a FX.
  const QUALITY = {
    baja: { maxPerSide: 6, particles: 120, smoke: 0.3, ambient: false, dpr: 1, slices: 3, fps: 30 },
    media: { maxPerSide: 12, particles: 250, smoke: 0.65, ambient: true, dpr: 1.5, slices: 5, fps: 60 },
    alta: { maxPerSide: 22, particles: 450, smoke: 1, ambient: true, dpr: 3, slices: 8, fps: 60 },
    ultra: { maxPerSide: 36, particles: 700, smoke: 1, ambient: true, dpr: 3, slices: 8, fps: 60 },
  };
  const QUALITY_ORDER = ["ultra", "alta", "media", "baja"];

  const COLORS = {
    defender: { body: "#8fa9b2", dark: "#5f7880", text: "#cfe3ea", shadow: "rgba(143,169,178,0.32)" },
    attacker: { body: "#d58a62", dark: "#9c5a3b", text: "#ffd2b8", shadow: "rgba(213,138,98,0.32)" },
    crit: "#ffb24a",
    miss: "#8b9599",
  };

  const INFANTRY = new Set(["knife", "gun", "rifle", "sniper", "fist", "none"]);

  // ───────────────────────── utilidades ─────────────────────────
  const now = () => performance.now();
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const fmt = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${Math.round(n)}`);
  const battleIdFromUrl = () => location.pathname.match(/\/battle\/([a-f0-9]{24})/i)?.[1] ?? null;
  const store = {
    get(k, d) {
      try {
        const v = localStorage.getItem(k);
        return v == null ? d : JSON.parse(v);
      } catch {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch {}
    },
  };

  // ───────────────────────── colores ─────────────────────────
  const FLAG_COLORS = globalThis.__battleFxFlagColors ?? {};
  // Los caros (tanque y avión) se ven más grandes.
  const UNIT_SCALE = { tank: 1.35, jet: 1.7 };
  const WEAPON = {
    knife: { blade: "#e4e9ee", grip: "#7a4f2c" },
    gun: { metal: "#aab2b9" },
    rifle: { wood: "#9a6434", metal: "#c3c9ce" },
    sniper: { body: "#7d8c4c", scope: "#1d2224", glint: "#9fe0ff" },
  };
  const TANK = { hull: "#66744a", turret: "#76855a", dark: "#454f33" };
  const TRACER = { gun: "rgba(255,214,120,0.95)", rifle: "rgba(255,238,190,0.9)", sniper: "rgba(185,235,255,0.95)" };

  const hexRgb = (h) => {
    const n = parseInt(h.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const rgbHex = (r, g, b) => `#${[r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("")}`;
  /** f > 0 aclara hacia blanco, f < 0 oscurece hacia negro. */
  function shade(h, f) {
    const [r, g, b] = hexRgb(h);
    const to = f < 0 ? 0 : 255;
    const k = Math.abs(f);
    return rgbHex(r + (to - r) * k, g + (to - g) * k, b + (to - b) * k);
  }
  const lum = (h) => {
    const [r, g, b] = hexRgb(h);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  };
  // Sobre el fondo oscuro del terreno, los colores muy oscuros no se verían.
  const visible = (h) => (lum(h) < 0.2 ? shade(h, 0.4) : h);

  // ───────────────────────── API del juego ─────────────────────────
  function apiBase() {
    const hit = performance
      .getEntriesByType("resource")
      .map((r) => r.name)
      .find((n) => /^https:\/\/api\d*\.warera\.io\/trpc\//.test(n));
    return hit ? hit.slice(0, hit.indexOf("/trpc/") + 5) : "https://api5.warera.io/trpc";
  }

  let inflight = 0;
  const waiting = [];
  async function api(proc, input) {
    if (inflight >= 4) await new Promise((r) => waiting.push(r));
    inflight++;
    try {
      const url = `${apiBase()}/${proc}?input=${encodeURIComponent(JSON.stringify(input))}`;
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error(`${proc} HTTP ${res.status}`);
      return (await res.json())?.result?.data;
    } finally {
      inflight--;
      waiting.shift()?.();
    }
  }

  const images = new Map();
  function image(url) {
    if (!url) return null;
    let img = images.get(url);
    if (!img) {
      img = new Image();
      img.decoding = "async";
      img.src = url;
      images.set(url, img);
    }
    return img;
  }
  const ready = (img) => img && img.complete && img.naturalWidth !== 0;

  // Las banderas son SVG sin tamaño propio: se pasan una vez a un lienzo de 90×60.
  const flagRasters = new Map();
  function flag(code) {
    if (!code) return null;
    const cached = flagRasters.get(code);
    if (cached) return cached.done ? cached.canvas : null;
    const entry = { done: false, canvas: document.createElement("canvas") };
    entry.canvas.width = 90;
    entry.canvas.height = 60;
    flagRasters.set(code, entry);
    const img = new Image();
    img.onload = () => {
      entry.canvas.getContext("2d").drawImage(img, 0, 0, 90, 60);
      entry.done = true;
    };
    img.src = `https://media.warera.io/images/flags/${code}.svg?v=20`;
    return null;
  }

  const countries = new Map(); // countryId → Promise<code>
  function countryCode(countryId) {
    if (!countryId) return Promise.resolve(null);
    if (!countries.has(countryId)) {
      countries.set(
        countryId,
        api("country.getCountryById", { countryId })
          .then((c) => c?.code ?? null)
          .catch(() => null),
      );
    }
    return countries.get(countryId);
  }

  const users = new Map(); // userId → Promise<{username, avatar, code}>
  function userInfo(userId) {
    if (!users.has(userId)) {
      users.set(
        userId,
        api("user.getUserLite", { userId })
          .then(async (u) => ({
            username: u?.username ?? "?",
            avatar: image(u?.avatarUrl),
            code: await countryCode(u?.country),
          }))
          .catch(() => ({ username: "?", avatar: null, code: null })),
      );
    }
    return users.get(userId);
  }

  // ───────────────────────── estado de la batalla ─────────────────────────
  const battle = {
    id: null,
    active: true,
    roundId: null,
    roundsToWin: 2,
    sides: {
      defender: { countryId: null, code: null, won: 0, points: 0 },
      attacker: { countryId: null, code: null, won: 0, points: 0 },
    },
  };

  let pollTimer = 0;
  let pollSoonTimer = 0;
  async function poll() {
    const id = battle.id;
    if (!id) return;
    try {
      const b = await api("battle.getById", { battleId: id });
      if (!b || battle.id !== id) return;
      const prevRound = battle.roundId;
      const prevWon = { defender: battle.sides.defender.won, attacker: battle.sides.attacker.won };
      for (const side of ["defender", "attacker"]) {
        const s = battle.sides[side];
        s.countryId = b[side]?.country ?? s.countryId;
        s.won = b[side]?.wonRoundsCount ?? s.won;
        s.code = await countryCode(s.countryId);
      }
      battle.roundsToWin = b.roundsToWin ?? battle.roundsToWin;
      battle.roundId = b.currentRound ?? null;
      const wasActive = battle.active;
      battle.active = b.isActive !== false;

      const winner = ["defender", "attacker"].find((s) => battle.sides[s].won > prevWon[s]);
      if (prevRound && winner && (prevRound !== battle.roundId || !battle.active)) {
        scene.celebrate(winner, !battle.active);
      } else if (wasActive && !battle.active) {
        const s = battle.sides;
        scene.celebrate(s.attacker.won > s.defender.won ? "attacker" : "defender", true);
      }

      if (battle.roundId && battle.active) {
        const r = await api("round.getById", { roundId: battle.roundId });
        if (r && battle.id === id) {
          battle.sides.defender.points = r.defender?.points ?? 0;
          battle.sides.attacker.points = r.attacker?.points ?? 0;
        }
      }
    } catch (e) {
      console.debug("[battlefx] poll", e);
    }
  }
  function pollSoon(ms = 1500) {
    clearTimeout(pollSoonTimer);
    pollSoonTimer = setTimeout(poll, ms);
  }

  // ───────────────────────── escucha de golpes ─────────────────────────
  const origParse = JSON.parse;
  function hookedParse(text, reviver) {
    const value = origParse.call(this, text, reviver);
    // Barato: solo miramos los mensajes de Centrifugo, que empiezan por {"push"
    if (typeof text === "string" && text.charCodeAt(0) === 123 && text.startsWith('{"push"')) {
      try {
        onPush(value);
      } catch (e) {
        console.debug("[battlefx] push", e);
      }
    }
    return value;
  }
  JSON.parse = hookedParse;

  function onPush(msg) {
    const channel = msg?.push?.channel;
    const data = msg?.push?.pub?.data;
    if (!channel || !data || !battle.id || !enabled) return;
    if (channel === `battleLastHits:${battle.id}`) {
      if (data.type === "new_hit" && data.lastHit) scene.hit(data.side, data.lastHit);
    } else if (channel === `battle:${battle.id}` && data.type !== "new_hit") {
      console.debug("[battlefx] evento de batalla", data);
      pollSoon();
    }
  }

  // ───────────────────────── lienzo y terreno ─────────────────────────
  const canvas = document.createElement("canvas");
  canvas.id = "battlefx-canvas";
  Object.assign(canvas.style, { position: "fixed", pointerEvents: "none", zIndex: "40", display: "none" });
  const ctx = canvas.getContext("2d");

  const toggle = document.createElement("button");
  toggle.id = "battlefx-toggle";
  toggle.type = "button";
  toggle.title = tr("toggleTitle");
  Object.assign(toggle.style, {
    position: "fixed",
    zIndex: "41",
    display: "none",
    font: "700 11px/1 system-ui, sans-serif",
    letterSpacing: "0.06em",
    padding: "5px 9px",
    borderRadius: "999px",
    borderWidth: "1px",
    borderStyle: "solid",
    cursor: "pointer",
    transition: "background 0.15s, box-shadow 0.15s, color 0.15s",
  });

  let enabled = store.get("battlefx:on", true);
  function setEnabled(v) {
    enabled = v;
    store.set("battlefx:on", v);
    // Encendido: verde con brillo; apagado: gris apagado.
    toggle.textContent = v ? "● WBV ON" : "○ WBV OFF";
    Object.assign(
      toggle.style,
      v
        ? { background: "#17603b", borderColor: "#3fdc8a", color: "#eafff3", boxShadow: "0 0 8px rgba(63,220,138,0.55)" }
        : { background: "#151b1dee", borderColor: "#3a4649", color: "#7d8b8f", boxShadow: "none" },
    );
    toggle.setAttribute("aria-pressed", String(v));
    if (!v) scene.clear();
  }
  toggle.addEventListener("click", () => setEnabled(!enabled));

  const qualityBtn = document.createElement("button");
  qualityBtn.id = "battlefx-quality";
  qualityBtn.type = "button";
  qualityBtn.title = tr("qualityTitle");
  Object.assign(qualityBtn.style, {
    position: "fixed",
    zIndex: "41",
    display: "none",
    font: "700 11px/1 system-ui, sans-serif",
    letterSpacing: "0.04em",
    padding: "5px 9px",
    borderRadius: "999px",
    border: "1px solid #3a5a66",
    background: "#122027ee",
    color: "#a9d4e2",
    cursor: "pointer",
  });
  let qualityName = QUALITY[store.get("battlefx:quality", "alta")] ? store.get("battlefx:quality", "alta") : "alta";
  let Q = QUALITY[qualityName];
  function setQuality(name) {
    if (!QUALITY[name]) return;
    qualityName = name;
    Q = QUALITY[name];
    store.set("battlefx:quality", name);
    qualityBtn.textContent = `${tr("quality")}: ${tr("levels")[name]}`;
    scene.trim();
  }
  qualityBtn.addEventListener("click", () => {
    setQuality(QUALITY_ORDER[(QUALITY_ORDER.indexOf(qualityName) + 1) % QUALITY_ORDER.length]);
  });
  const onKey = (e) => {
    if (e.altKey && (e.key === "b" || e.key === "B")) setEnabled(!enabled);
  };
  window.addEventListener("keydown", onKey);

  function mount() {
    if (!document.body) return;
    if (!canvas.isConnected) document.body.appendChild(canvas);
    if (!toggle.isConnected) document.body.appendChild(toggle);
    if (!qualityBtn.isConnected) document.body.appendChild(qualityBtn);
  }

  let terrainSvg = null;
  function findTerrain() {
    if (terrainSvg?.isConnected && terrainSvg.getBoundingClientRect().width > 0) return terrainSvg;
    terrainSvg =
      [...document.querySelectorAll('svg[viewBox="0 0 600 100"]')].find((s) => s.getBoundingClientRect().width > 200) ?? null;
    return terrainSvg;
  }

  // Altura del suelo a lo largo del lienzo, sacada de la cresta del terreno del juego.
  let ground = { key: "", xs: [], ys: [] };
  function buildGround(svg, left, top) {
    const r = svg.getBoundingClientRect();
    const key = `${r.left}|${r.top}|${r.width}|${r.height}`;
    if (ground.key === key) return;
    const paths = [...svg.querySelectorAll("path")];
    const ridge = paths.find((p) => getComputedStyle(p).fill === "none") ?? paths[0];
    const xs = [];
    const ys = [];
    if (ridge) {
      const m = ridge.getScreenCTM();
      const len = ridge.getTotalLength();
      const pt = svg.createSVGPoint();
      for (let i = 0; i <= 160; i++) {
        const p = ridge.getPointAtLength((len * i) / 160);
        pt.x = p.x;
        pt.y = p.y;
        const s = pt.matrixTransform(m);
        xs.push(s.x - left);
        ys.push(s.y - top);
      }
    }
    // La cresta puede ir de derecha a izquierda; se ordena por x.
    const idx = xs.map((_, i) => i).sort((a, b) => xs[a] - xs[b]);
    ground = { key, xs: idx.map((i) => xs[i]), ys: idx.map((i) => ys[i]) };
  }
  function groundY(x) {
    const { xs, ys } = ground;
    if (!xs.length) return canvas.clientHeight - 20;
    if (x <= xs[0]) return ys[0];
    if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
    let lo = 0;
    let hi = xs.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (xs[mid] <= x) lo = mid;
      else hi = mid;
    }
    const t = (x - xs[lo]) / (xs[hi] - xs[lo] || 1);
    return lerp(ys[lo], ys[hi], t) + 1;
  }

  // Contador de espectadores (el ojo con el número) de la columna central de la batalla:
  // los botones van justo debajo, en el hueco que hay antes del marcador de rondas. Se busca
  // por forma, no por texto ni clases (cambian con el idioma y con cada versión de la web):
  // una columna cuyo primer hijo es la fila de 3 botones y el tercero es solo un número.
  // En una batalla terminada no hay contador: entonces se usa el estado («Iniciado 1d»),
  // que es el segundo hijo de esa misma columna.
  let viewersEl = null;
  let viewersCheckedAt = -Infinity;
  function findViewers() {
    if (viewersEl?.isConnected && viewersEl.getBoundingClientRect().width > 0) return viewersEl;
    if (now() - viewersCheckedAt < 1000) return null;
    viewersCheckedAt = now();
    viewersEl = null;
    for (const row of document.querySelectorAll("div")) {
      if (row.children.length !== 3 || row.querySelectorAll("button").length !== 3) continue;
      const col = row.parentElement;
      if (!col || col.firstElementChild !== row || col.children.length < 3) continue;
      const chip = col.children[2];
      const status = col.children[1];
      if (/^\d+$/.test(chip.textContent.trim()) && chip.getBoundingClientRect().width > 0) {
        viewersEl = chip;
        break;
      }
      if (status.getBoundingClientRect().width > 0) {
        viewersEl = status;
        break;
      }
    }
    return viewersEl;
  }

  function placeButtons(r) {
    const gap = 6;
    const qw = enabled ? qualityBtn.offsetWidth : 0;
    const total = toggle.offsetWidth + (qw ? gap + qw : 0);
    const chip = findViewers();
    let left;
    let top;
    if (chip) {
      const c = chip.getBoundingClientRect();
      left = c.left + c.width / 2 - total / 2;
      top = c.bottom + 6;
    } else {
      left = r.left + 34;
      top = r.bottom - 24;
    }
    toggle.style.left = `${left}px`;
    toggle.style.top = `${top}px`;
    qualityBtn.style.left = `${left + toggle.offsetWidth + gap}px`;
    qualityBtn.style.top = `${top}px`;
  }

  let W = 0;
  let H = 0;
  function layout() {
    const svg = findTerrain();
    const show = enabled !== null && !!battle.id && !!svg;
    if (!show) {
      canvas.style.display = "none";
      toggle.style.display = "none";
      qualityBtn.style.display = "none";
      return false;
    }
    const r = svg.getBoundingClientRect();
    const height = r.height + CFG.extraHeight;
    const top = r.bottom - height;
    canvas.style.display = enabled ? "block" : "none";
    canvas.style.left = `${r.left}px`;
    canvas.style.top = `${top}px`;
    canvas.style.width = `${r.width}px`;
    canvas.style.height = `${height}px`;
    toggle.style.display = "block";
    qualityBtn.style.display = enabled ? "block" : "none";
    placeButtons(r);
    const dpr = Math.min(window.devicePixelRatio || 1, Q.dpr);
    if (canvas.width !== Math.round(r.width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    W = r.width;
    H = height;
    buildGround(svg, r.left, top);
    return enabled;
  }

  // ───────────────────────── escena ─────────────────────────
  const SIDE_DIR = { defender: 1, attacker: -1 }; // defensor a la izquierda mirando a la derecha

  const scene = (() => {
    const units = new Map(); // userId → unidad
    let shots = [];
    let particles = [];
    let texts = [];
    let frontX = null;
    let celebration = null;

    const sideOf = (side) => (side === "attacker" ? "attacker" : "defender");
    const enemy = (side) => (side === "attacker" ? "defender" : "attacker");

    // El frente se mueve con los puntos de la ronda: el que va ganando empuja hacia el otro lado.
    function updateFront(step) {
      const s = battle.sides;
      const diff = (s.attacker.points - s.defender.points) / CFG.pointsToWin;
      const target = W / 2 - clamp(diff, -1, 1) * W * 0.32;
      frontX = frontX == null ? target : lerp(frontX, target, clamp(0.03 * step, 0, 1));
    }
    const front = () => frontX ?? W / 2;

    function depthFor(kind) {
      if (kind === "tank") return rand(0.45, 0.85);
      if (kind === "sniper") return rand(0.55, 1);
      if (kind === "rifle") return rand(0.2, 0.65);
      return rand(0, 0.3); // cuchillo, pistola, puños
    }

    // Sitio de cada uno en el suelo. Cada unidad quiere estar a cierta distancia del frente
    // según su arma (desiredX); aquí se reparten en fila desde el frente hacia atrás para que
    // nadie se monte encima de otro. Si no caben, se aprietan todos por igual.
    const unitWidth = (u) => (u.kind === "tank" ? 52 : u.kind === "sniper" ? 22 : 17);
    const twoRows = { defender: false, attacker: false };
    function arrange() {
      const f = front();
      const margin = 18;
      for (const side of ["defender", "attacker"]) {
        const away = side === "defender" ? -1 : 1;
        const items = [...units.values()]
          .filter((u) => u.side === side && u.kind !== "jet" && (u.state === "fight" || u.state === "enter"))
          .map((u) => ({ u, d: Math.abs(desiredX(u) - f), w: unitWidth(u) }))
          .sort((a, b) => a.d - b.d || (a.u.id < b.u.id ? -1 : 1));
        const room = side === "defender" ? f - margin : W - margin - f;
        // Si en una fila no caben sin apretarse, se abre una fila de atrás (más arriba y algo
        // más pequeña, como si estuviera más lejos). Cada uno se queda en su fila y los nuevos
        // van a la que tenga menos gente; se vuelve a una fila cuando sobra bastante sitio.
        const need = items.reduce((sum, it) => sum + it.w, 0);
        if (need > room * 0.9) twoRows[side] = true;
        else if (need < room * 0.65) twoRows[side] = false;
        let rows = [items];
        if (twoRows[side]) {
          const load = [0, 0];
          for (const it of items) if (it.u.row === 0 || it.u.row === 1) load[it.u.row] += it.w;
          for (const it of items) {
            if (it.u.row !== 0 && it.u.row !== 1) {
              it.u.row = load[1] < load[0] ? 1 : 0;
              load[it.u.row] += it.w;
            }
          }
          rows = [items.filter((it) => it.u.row === 0), items.filter((it) => it.u.row === 1)];
        } else {
          for (const it of items) it.u.row = 0;
        }
        rows.forEach((row) => {
          for (let i = 1; i < row.length; i++) {
            const prev = row[i - 1];
            row[i].d = Math.max(row[i].d, prev.d + (prev.w + row[i].w) / 2);
          }
          const last = row[row.length - 1];
          const k = last && last.d > room ? room / last.d : 1;
          for (const it of row) it.u.slotX = f + away * it.d * k;
        });
      }
    }
    // Fila de atrás: cuánto sube y cuánto encoge.
    const ROW_LIFT = 8;
    const ROW_SCALE = 0.8;
    const rowLift = (u) => (u.rowT ?? 0) * ROW_LIFT;
    const rowScale = (u) => 1 - (u.rowT ?? 0) * (1 - ROW_SCALE);
    const targetX = (u) => u.slotX ?? desiredX(u);

    function desiredX(u) {
      const f = front();
      const gap = u.kind === "knife" || u.kind === "fist" ? 9 : 26; // el cuerpo a cuerpo, pegado al frente
      const margin = 18;
      if (u.side === "defender") return lerp(f - gap, margin, u.depth);
      return lerp(f + gap, W - margin, u.depth);
    }

    function spawn(userId, side, kind) {
      const u = {
        id: userId,
        side,
        kind,
        depth: depthFor(kind),
        x: side === "defender" ? -30 : W + 30,
        y: 0,
        state: "enter",
        lastHitAt: now(),
        recoil: 0,
        lunge: 0,
        phase: Math.random() * 10,
        damage: 0,
        info: null,
        alpha: 1,
        // aviones: carril de vuelo (se asigna al dibujar) y velocidad propia
        lane: null,
        heading: SIDE_DIR[side],
        speed: rand(0.85, 1.15),
      };
      units.set(userId, u);
      userInfo(userId).then((info) => (u.info = info));
      trim();
      return u;
    }

    // Si un bando pasa del máximo, se van los que lleven más tiempo sin pegar.
    function trim() {
      for (const side of ["defender", "attacker"]) {
        const mine = [...units.values()].filter((v) => v.side === side && v.state !== "leave" && v.state !== "hero" && v.state !== "honor");
        mine.sort((a, b) => a.lastHitAt - b.lastHitAt);
        for (let i = 0; i < mine.length - Q.maxPerSide; i++) mine[i].state = "leave";
      }
    }

    // El humo es lo que más pesa: en calidad baja y media se suelta solo una parte.
    function smoke(p) {
      if (Math.random() < Q.smoke) particles.push(p);
    }

    // Carriles de vuelo: el cielo se reparte en franjas y los bandos se alternan (defensor en
    // las pares, atacante en las impares), así los aviones de uno y otro nunca van a la misma
    // altura. Dentro de un bando, cada avión nuevo va al carril con menos aviones.
    const LANE_GAP = 22;
    function jetLanes() {
      const top = 46;
      const lowest = ground.ys.length ? Math.min(...ground.ys) : H - 20;
      const bottom = Math.max(top + LANE_GAP, lowest - 50); // que no baje hasta las cabezas
      const n = Math.max(2, Math.floor((bottom - top) / LANE_GAP) + 1);
      return Array.from({ length: n }, (_, i) => top + i * LANE_GAP);
    }
    function jetLaneY(u) {
      const lanes = jetLanes();
      const mine = lanes.map((_, i) => i).filter((i) => i % 2 === (u.side === "defender" ? 0 : 1));
      if (u.lane == null || !mine.includes(u.lane)) {
        const used = (i) => [...units.values()].filter((v) => v !== u && v.kind === "jet" && v.lane === i).length;
        u.lane = mine.reduce((best, i) => (used(i) < used(best) ? i : best), mine[0]);
      }
      return lanes[u.lane];
    }

    // Boca del arma en coordenadas del lienzo; mismas medidas que drawArms/drawTank/drawJet.
    function muzzle(u) {
      const dir = SIDE_DIR[u.side];
      const S = CFG.scale * (UNIT_SCALE[u.kind] ?? 1);
      if (u.kind === "jet") return { x: u.x - (u.heading ?? dir) * 1 * S, y: u.y + 3 * S };
      const gy = groundY(u.x) - rowLift(u);
      const R = S * rowScale(u);
      if (u.kind === "tank") return { x: u.x + dir * 20 * R, y: gy - 13.6 * R };
      const shY = -18 + (u.kneel ? 3.5 : 0);
      const tip = { rifle: [10.5, 3], sniper: [14.5, 2.9], gun: [9, 1.9], knife: [11, 2.9] }[u.kind] ?? [7, 2.4];
      return { x: u.x + dir * tip[0] * R, y: gy + (shY + tip[1]) * R };
    }

    function pickTarget(side) {
      const foes = [...units.values()].filter((v) => v.side === enemy(side) && v.state === "fight" && v.kind !== "jet");
      if (foes.length && Math.random() < 0.7) {
        const f = foes[(Math.random() * foes.length) | 0];
        return { x: f.x + rand(-3, 3), y: groundY(f.x) - rand(6, 16), unit: f };
      }
      const f = front();
      const x = side === "defender" ? rand(f + 10, Math.min(W - 10, f + W * 0.3)) : rand(Math.max(10, f - W * 0.3), f - 10);
      return { x, y: groundY(x) - rand(0, 4), unit: null };
    }

    function hit(side, h) {
      if (!W) return;
      side = sideOf(side);
      const kind = h.weapon?.code ?? "fist";
      let u = units.get(h.user);
      if (!u || u.side !== side) u = spawn(h.user, side, kind);
      u.kind = kind;
      u.lastHitAt = now();
      u.damage += h.damages ?? 0;
      if (u.state === "leave") u.state = "fight";
      u.nextAmbient = now() + ambientDelay(u);
      const missed = !!h.isMissed;
      const crit = !!h.isCriticalHit;
      fire(u, crit, missed);
      // Solo los críticos y los fallos llevan número: con 20 golpes por segundo, todos juntos no se leen.
      if (crit || missed || kind === "jet") {
        texts.push({
          x: u.x + rand(-6, 6),
          y: (u.kind === "jet" ? u.y : groundY(u.x)) - 34 * CFG.scale,
          text: missed ? tr("miss") : `${fmt(h.damages ?? 0)}${crit ? "!" : ""}`,
          color: missed ? COLORS.miss : crit ? COLORS.crit : "#ffe2b0",
          size: missed ? 9 : 11,
          t: 0,
        });
        if (texts.length > CFG.maxTexts) texts.shift();
      }
    }

    // Entre golpe y golpe de verdad, el que está en el frente sigue disparando de vez en
    // cuando (sin número) para que no se quede plantado.
    function ambientDelay(u) {
      return u.kind === "jet" ? rand(3500, 6000) : u.kind === "tank" ? rand(2200, 4000) : u.kind === "knife" || u.kind === "fist" ? rand(2000, 4000) : rand(900, 2600);
    }

    function fire(u, crit, missed) {
      const side = u.side;
      const kind = u.kind;
      const from = muzzle(u);
      const to = pickTarget(side);
      if (kind === "jet") to.y = groundY(to.x) - 2;

      if (kind === "knife" || kind === "fist") {
        if (u.lunge < 0.35) u.lunge = 1; // no corta una estocada a medias
        sparks(from.x, from.y, crit ? 10 : 4, crit ? COLORS.crit : "#e8e2d0");
      } else if (kind === "jet") {
        // Encima del enemigo suelta una bomba; desde su lado, un misil.
        const f = front();
        const overEnemy = side === "defender" ? u.x > f + 10 : u.x < f - 10;
        u.lastDropAt = now();
        if (overEnemy) {
          shots.push({ kind: "bomb", x: from.x, y: from.y, vx: (u.heading ?? 1) * 1.4, vy: 0.3, crit, missed, side, t: 0 });
        } else {
          shots.push({ kind: "missile", x0: from.x, y0: from.y, x1: to.x, y1: groundY(to.x) - 1, t: 0, dur: 520, crit, missed, side });
        }
      } else {
        u.recoil = 1;
        const tank = kind === "tank";
        flash(from.x, from.y, tank ? 10 : kind === "sniper" ? 5 : 4);
        if (tank) smoke({ type: "smoke", x: from.x, y: from.y, vx: SIDE_DIR[side] * 0.2, vy: -0.2, r: 3, life: 700, t: 0 });
        shots.push({
          kind: tank ? "shell" : "bullet",
          color: TRACER[kind] ?? TRACER.rifle,
          x0: from.x,
          y0: from.y,
          x1: missed ? to.x + SIDE_DIR[side] * rand(20, 50) : to.x,
          y1: missed ? to.y - rand(10, 30) : to.y,
          t: 0,
          dur: tank ? 560 : kind === "sniper" ? 110 : 160 + Math.random() * 100,
          crit,
          missed,
          side,
        });
      }
    }

    function flash(x, y, r) {
      particles.push({ type: "flash", x, y, r, life: 90, t: 0 });
    }
    function sparks(x, y, n, color) {
      for (let i = 0; i < n; i++) {
        particles.push({ type: "spark", x, y, vx: rand(-1.4, 1.4), vy: rand(-2, -0.3), color, life: rand(250, 500), t: 0 });
      }
    }
    // Bomba de avión: lo más gordo de la escena.
    function megaBoom(x, y, crit, missed) {
      if (missed) {
        particles.push({ type: "dust", x, y, life: 700, t: 0, big: true });
        boom(x, y, false);
        return;
      }
      particles.push({ type: "flash", x, y: y - 4, r: crit ? 34 : 26, life: 160, t: 0 });
      particles.push({ type: "boom", x, y: y - 3, r: crit ? 26 : 20, life: 700, t: 0 });
      particles.push({ type: "ring", x, y: y - 2, r: crit ? 46 : 34, life: 520, t: 0 });
      for (let i = 0; i < 8; i++) {
        smoke({ type: "smoke", x: x + rand(-8, 8), y: y - rand(2, 10), vx: rand(-0.2, 0.2), vy: rand(-0.6, -0.25), r: rand(5, 9), life: rand(1400, 2400), t: 0 });
      }
      sparks(x, y - 3, crit ? 22 : 14, crit ? COLORS.crit : "#ffcf80");
    }
    function boom(x, y, big) {
      particles.push({ type: "boom", x, y, r: big ? 15 : 8, life: big ? 560 : 360, t: 0 });
      if (big) particles.push({ type: "ring", x, y, r: 22, life: 380, t: 0 });
      for (let i = 0; i < (big ? 6 : 3); i++) {
        smoke({ type: "smoke", x: x + rand(-4, 4), y: y - rand(0, 4), vx: rand(-0.15, 0.15), vy: rand(-0.35, -0.1), r: rand(3, 6), life: rand(900, 1600), t: 0 });
      }
      sparks(x, y, big ? 8 : 4, big ? COLORS.crit : "#f0c27a");
    }

    function celebrate(side, final = false) {
      side = sideOf(side);
      const loser = enemy(side);
      for (const u of units.values()) if (u.side === loser) u.state = "leave";
      let hero = [...units.values()]
        .filter((u) => u.side === side && u.state !== "leave" && INFANTRY.has(u.kind))
        .sort((a, b) => b.damage - a.damage)[0];
      if (!hero) {
        hero = spawn(`hero-${side}`, side, "rifle");
        hero.info = { username: "", avatar: null, code: battle.sides[side].code };
      }
      hero.state = "hero";
      hero.row = 0; // el que planta la bandera, en primera fila
      hero.honorRank = 0;
      celebration = { side, at: now(), final, hero, pole: 0, honor: [] };
      if (final) loadHonorGuard(side, celebration);
    }

    // Batalla ganada: los que más daño hicieron del bando ganador forman en fila junto a la
    // bandera, firmes y saludando, con su nombre encima. El primero es el que la planta.
    const HONOR_SIZE = 5;
    const honorLabel = (u) => `${u.honorRank === 0 ? "★ " : ""}${u.info?.username ?? ""}`;
    const honorFont = (u) => `700 ${u.honorRank === 0 ? 11 : 10}px system-ui, sans-serif`;
    async function loadHonorGuard(side, c) {
      let items = [];
      try {
        const r = await api("battleRanking.getRanking", { battleId: battle.id, dataType: "damage", type: "user", side, limit: HONOR_SIZE });
        items = (r?.items ?? []).filter((it) => typeof it?.user === "string");
      } catch (e) {
        console.debug("[battlefx] ranking", e);
      }
      if (celebration !== c || !items.length) return;
      const guard = items.slice(0, HONOR_SIZE).map((it, i) => {
        let u = units.get(it.user);
        if (!u || u.side !== side) u = spawn(it.user, side, "rifle");
        u.kind = "rifle"; // sin armas al saludar; si venía en tanque o avión, se baja
        u.state = i === 0 ? "hero" : "honor";
        u.row = 0;
        u.honorRank = i;
        u.honorDamage = it.value ?? 0;
        return u;
      });
      await Promise.all(guard.map((u) => userInfo(u.id).then((info) => (u.info = u.info ?? info))));
      if (celebration !== c) return;
      for (const u of guard) {
        ctx.font = honorFont(u);
        u.honorWidth = Math.max(ctx.measureText(honorLabel(u)).width, 20);
      }
      // El número 1 pasa a ser quien planta la bandera; el provisional se va.
      if (c.hero !== guard[0]) {
        if (c.hero.state === "hero") c.hero.state = "leave";
        c.hero = guard[0];
      }
      c.honor = guard;
    }

    const isHonor = (u) => (u.state === "hero" || u.state === "honor") && !!celebration;
    // Separación según lo que mide cada nombre, para que se lean. Se recalcula en cada fotograma
    // porque al abrir una batalla ya terminada el campo aún no tiene su ancho real; los que no
    // quepan entre la bandera y el borde se ocultan hasta que haya sitio.
    function layoutHonor(c) {
      const room = W / 2 - 12;
      let off = 0;
      c.honor.forEach((u, i) => {
        const w = u.honorWidth ?? 20;
        off = i === 0 ? w / 2 + 10 : off + ((c.honor[i - 1].honorWidth ?? 20) + w) / 2 + 18;
        u.honorOffset = off;
        u.honorHidden = i > 0 && off + w / 2 > room;
      });
    }
    const hiddenHonor = (u) => u.honorHidden && isHonor(u);
    // Adónde va cada uno: fuera, a su sitio junto a la bandera o a su hueco en el frente.
    function goalX(u) {
      if (u.state === "leave") return u.side === "defender" ? -40 : W + 40;
      if (isHonor(u)) return W / 2 - SIDE_DIR[u.side] * (u.honorOffset ?? 8);
      return targetX(u);
    }

    function clear() {
      units.clear();
      shots = [];
      particles = [];
      texts = [];
      celebration = null;
      frontX = null;
    }

    // ── dibujo ──
    // Uniforme con los colores de la bandera del jugador (tabla de src/flagColors.js).
    function palette(u) {
      const code = u.info?.code ?? "";
      if (u.pal && u.palCode === code) return u.pal;
      const c = FLAG_COLORS[code] ?? [];
      const torso = visible(c[0] ?? COLORS[u.side].body);
      const pants = visible(c[1] ?? shade(torso, -0.3));
      const accent = visible(c[2] ?? c[1] ?? torso);
      u.pal = { torso, pants, accent, helmet: shade(torso, -0.45) };
      u.palCode = code;
      return u.pal;
    }

    function blob(x, y, rx, ry) {
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    function poly(...p) {
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
      ctx.closePath();
      ctx.fill();
    }
    function line(x0, y0, x1, y1, w, color) {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    function limb(x0, y0, x1, y1, x2, y2, w, color) {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    function roundRect(x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }

    function drawHead(u, x, y, r, helmet) {
      const av = u.info?.avatar;
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      if (ready(av)) {
        ctx.clip();
        ctx.drawImage(av, x - r, y - r, r * 2, r * 2);
      } else {
        ctx.fillStyle = "#c9b79c";
        ctx.fill();
      }
      ctx.restore();
      ctx.strokeStyle = "rgba(0,0,0,0.55)";
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
      if (helmet) {
        // casco: cúpula sobre la frente y un ala fina
        ctx.fillStyle = helmet;
        ctx.beginPath();
        ctx.arc(x, y - 0.2, r + 0.7, Math.PI * 1.08, Math.PI * 1.92);
        ctx.closePath();
        ctx.fill();
        ctx.fillRect(x - r - 1, y - r * 0.42, (r + 1) * 2, 0.9);
      }
    }

    function drawSmallFlag(code, x, y, dir, t, size = 1) {
      const f = flag(code);
      const poleH = 12 * size;
      line(x, y, x, y - poleH, 0.8 * Math.sqrt(size), "#cfc6b2");
      if (!f) return;
      // Ondea hacia atrás: la tela sale del mástil en sentido contrario a donde mira.
      const w = 9 * size;
      const h = 6 * size;
      const slices = Q.slices;
      const x0 = dir === 1 ? x - w : x;
      for (let i = 0; i < slices; i++) {
        const away = dir === 1 ? 1 - i / slices : i / slices;
        const off = Math.sin(t * 0.008 + i * 0.9) * 0.9 * size * away;
        ctx.drawImage(f, (i * 90) / slices, 0, 90 / slices, 60, x0 + (i * w) / slices, y - poleH + off, w / slices + 0.3, h);
      }
      ctx.strokeStyle = "rgba(0,0,0,0.35)";
      ctx.lineWidth = 0.4;
      ctx.strokeRect(x0, y - poleH, w, h);
    }

    function boot(x, y, dir) {
      ctx.fillStyle = "#24201c";
      roundRect(dir === 1 ? x - 1 : x - 2.6, y - 1.3, 3.6, 1.5, 0.6);
      ctx.fill();
    }

    // Brazos y arma; devuelve nada: la boca del cañón la calcula muzzle() con las mismas medidas.
    function drawArms(u, x, shY, dir, pal) {
      const r = u.recoil * 1.6 * dir;
      const gy = shY + 3.2;
      const sleeve = shade(pal.torso, -0.1);
      const sleeveBack = shade(pal.torso, -0.32);
      const glove = "#2a2622";
      const k = u.kind;
      if (k === "rifle" || k === "sniper") {
        const x0 = x - dir * 1.5 - r;
        limb(x - dir * 0.6, shY + 1.6, x - dir * 0.2, shY + 4.8, x0 + dir * 2.6, gy + 0.7, 1.7, sleeveBack);
        if (k === "rifle") {
          const w = WEAPON.rifle;
          line(x0, gy + 0.9, x0 + dir * 4, gy + 0.2, 2.3, w.wood);
          line(x0 + dir * 3, gy, x0 + dir * 12, gy - 0.2, 1.3, w.metal);
          line(x0 + dir * 5.6, gy + 0.6, x0 + dir * 5.1, gy + 2.8, 1.3, "#3a3d3f");
          line(x0 + dir * 6.8, gy + 0.3, x0 + dir * 9.2, gy + 0.2, 1.9, w.wood);
        } else {
          const w = WEAPON.sniper;
          line(x0, gy + 0.6, x0 + dir * 10, gy, 2.1, w.body);
          line(x0 + dir * 9, gy - 0.1, x0 + dir * 16, gy - 0.3, 1.1, shade(w.body, -0.25));
          line(x0 + dir * 4, gy - 1.7, x0 + dir * 8, gy - 1.7, 1.7, w.scope);
          ctx.fillStyle = w.glint;
          ctx.fillRect(x0 + dir * 8 - 0.4, gy - 2.2, 0.9, 0.9);
          if (u.kneel) {
            line(x0 + dir * 12, gy, x0 + dir * 11, gy + 4.6, 0.6, "#5a5f60");
            line(x0 + dir * 12, gy, x0 + dir * 13.2, gy + 4.6, 0.6, "#5a5f60");
          }
        }
        const hx = x0 + dir * (k === "sniper" ? 8.5 : 7.8);
        limb(x + dir * 0.8, shY + 1.6, x + dir * 3.4, shY + 4.6, hx, gy + 0.7, 1.7, sleeve);
        ctx.fillStyle = glove;
        blob(hx, gy + 0.8, 0.9, 0.9);
        blob(x0 + dir * 2.6, gy + 0.8, 0.9, 0.9);
      } else if (k === "gun") {
        limb(x - dir * 0.6, shY + 1.6, x - dir * 1, shY + 5, x - dir * 0.6, shY + 7.6, 1.6, sleeveBack);
        const hx = x + dir * 6 - r;
        limb(x + dir * 0.8, shY + 1.6, x + dir * 3.4, shY + 2.4, hx, shY + 2.6, 1.7, sleeve);
        line(hx - dir * 0.4, shY + 1.9, hx + dir * 3, shY + 1.9, 1.5, WEAPON.gun.metal);
        line(hx, shY + 2.2, hx - dir * 0.3, shY + 3.8, 1.1, "#3a3d3f");
        ctx.fillStyle = glove;
        blob(hx, shY + 2.6, 0.9, 0.9);
      } else if (k === "knife") {
        limb(x - dir * 0.6, shY + 1.6, x - dir * 1.4, shY + 4.6, x - dir * 0.4, shY + 6.4, 1.6, sleeveBack);
        const hx = x + dir * 6;
        limb(x + dir * 0.8, shY + 1.6, x + dir * 3.2, shY + 3.6, hx, shY + 3, 1.7, sleeve);
        ctx.fillStyle = WEAPON.knife.blade;
        poly(hx + dir * 0.8, shY + 2.3, hx + dir * 5.2, shY + 2.9, hx + dir * 0.8, shY + 3.6);
        line(hx - dir * 0.6, shY + 3, hx + dir * 0.8, shY + 3, 1.3, WEAPON.knife.grip);
        ctx.fillStyle = glove;
        blob(hx, shY + 3, 0.9, 0.9);
      } else {
        // puños
        limb(x - dir * 0.6, shY + 1.6, x + dir * 1.6, shY + 4.6, x + dir * 4, shY + 3, 1.7, sleeveBack);
        limb(x + dir * 0.8, shY + 1.6, x + dir * 3.6, shY + 4.2, x + dir * 6.4 + Math.sin(u.lunge * Math.PI) * dir * 2, shY + 2.4, 1.7, sleeve);
        ctx.fillStyle = glove;
        blob(x + dir * 4, shY + 3, 1, 1);
        blob(x + dir * 6.4 + Math.sin(u.lunge * Math.PI) * dir * 2, shY + 2.4, 1, 1);
      }
    }

    function drawInfantry(u, t) {
      const dir = SIDE_DIR[u.side];
      const pal = palette(u);
      const walking = u.state === "enter" || u.state === "leave" || Math.abs(goalX(u) - u.x) > 1.5;
      const gy = groundY(u.x);
      // Firme y saludando: ya junto a la bandera, quieto, sin arma.
      const saluting = isHonor(u) && !walking;
      u.kneel = u.kind === "sniper" && !walking && !saluting;
      const cyc = t * 0.018 + u.phase;
      const sw = walking ? Math.sin(cyc) : 0;
      const bob = walking ? Math.abs(Math.cos(cyc)) * 0.8 : saluting ? 0 : Math.sin(t * 0.004 + u.phase) * 0.3;
      const x = u.x + Math.sin(u.lunge * Math.PI) * 3 * dir; // estocada: avanza y vuelve sin saltos
      const hipY = gy - 10 + (u.kneel ? 3.5 : 0) - bob;
      const shY = hipY - 8;

      ctx.fillStyle = COLORS[u.side].shadow;
      blob(x, gy + 0.6, 6.5, 1.5);

      // piernas (la de atrás, más oscura)
      const legBack = shade(pal.pants, -0.28);
      if (u.kneel) {
        limb(x - 0.6, hipY, x - dir * 3.4, gy - 0.9, x - dir * 7, gy - 0.5, 2.4, legBack);
        limb(x + 0.6, hipY, x + dir * 4.4, hipY + 1.4, x + dir * 4.8, gy, 2.4, pal.pants);
        boot(x - dir * 7, gy, dir);
        boot(x + dir * 4.8, gy, dir);
      } else {
        for (const [s, col] of [
          [-1, legBack],
          [1, pal.pants],
        ]) {
          const fx = x + dir * s * sw * 3.4;
          const lift = walking ? Math.max(0, Math.sin(cyc + (s > 0 ? 0 : Math.PI))) * 1.2 : 0;
          limb(x, hipY, (x + fx) / 2 + dir * 0.9, (hipY + gy) / 2 - lift * 0.5, fx, gy - lift, 2.4, col);
          boot(fx, gy - lift, dir);
        }
      }

      // mochila con el mástil de la bandera
      drawSmallFlag(u.info?.code, x - dir * 3.6, shY + 1.5, dir, t);
      ctx.fillStyle = shade(pal.pants, -0.4);
      roundRect(x - dir * 3.4 - 1.4, shY + 1, 2.8, 5.6, 0.8);
      ctx.fill();

      // cuerpo
      ctx.fillStyle = pal.torso;
      ctx.beginPath();
      ctx.moveTo(x - 2.4, hipY + 0.6);
      ctx.lineTo(x + 2.4, hipY + 0.6);
      ctx.lineTo(x + 3, shY + 1.4);
      ctx.quadraticCurveTo(x, shY - 0.6, x - 3, shY + 1.4);
      ctx.closePath();
      ctx.fill();
      line(x - 2.5, hipY - 0.5, x + 2.5, hipY - 0.5, 0.9, shade(pal.torso, -0.5));
      line(x - dir * 2.3, shY + 1.4, x + dir * 2, hipY - 0.9, 0.7, shade(pal.torso, -0.4));
      line(x - 1.4, shY + 0.6, x + 1.4, shY + 0.6, 0.8, pal.accent);

      if (saluting) {
        // brazo de atrás pegado al cuerpo
        limb(x - dir * 0.6, shY + 1.6, x - dir * 0.9, shY + 5, x - dir * 0.6, shY + 8.2, 1.6, shade(pal.torso, -0.32));
        ctx.fillStyle = "#2a2622";
        blob(x - dir * 0.6, shY + 8.4, 0.9, 0.9);
      } else {
        drawArms(u, x, shY, dir, pal);
      }
      line(x + dir * 0.3, shY, x + dir * 0.4, shY - 1, 1.4, "#c9b79c");
      drawHead(u, x + dir * 0.4, shY - 3.6, 3.9, pal.helmet);
      if (saluting) {
        // saludo: codo hacia fuera y la mano en el ala del casco
        limb(x + dir * 0.8, shY + 1.6, x + dir * 4.2, shY - 0.4, x + dir * 2.6, shY - 5.4, 1.7, shade(pal.torso, -0.1));
        ctx.fillStyle = "#2a2622";
        blob(x + dir * 2.6, shY - 5.5, 1, 0.8);
      }
    }

    function drawTank(u, t) {
      const dir = SIDE_DIR[u.side];
      const pal = palette(u);
      const gy = groundY(u.x);
      const x = u.x;
      const moving = u.state !== "fight" || Math.abs(targetX(u) - u.x) > 1.5;
      const shake = moving ? Math.sin(t * 0.05) * 0.35 : 0;
      const T = TANK;
      ctx.fillStyle = COLORS[u.side].shadow;
      blob(x, gy + 0.8, 15, 2);
      ctx.save();
      ctx.translate(x, gy + shake);
      ctx.scale(dir, 1);
      // orugas
      ctx.fillStyle = "#2b2f2a";
      roundRect(-13.5, -6, 27, 6, 3);
      ctx.fill();
      const roll = moving ? (t * 0.01) % 4.2 : 0;
      for (let i = -10.5; i <= 10.6; i += 4.2) {
        ctx.fillStyle = "#596052";
        blob(i, -2.8, 1.8, 1.8);
        ctx.fillStyle = "#2b2f2a";
        blob(i + Math.cos(roll) * 0.6, -2.8 + Math.sin(roll) * 0.6, 0.55, 0.55);
      }
      // casco
      ctx.fillStyle = T.hull;
      poly(-13, -6, -13, -9.2, -7, -11, 9, -11, 14.2, -7.4, 14.2, -6);
      ctx.fillStyle = T.dark;
      ctx.fillRect(-13, -6.9, 27, 0.9);
      // franja con los colores del país
      ctx.fillStyle = pal.torso;
      ctx.fillRect(-9, -9.7, 7, 1.5);
      ctx.fillStyle = pal.pants;
      ctx.fillRect(-2, -9.7, 7, 1.5);
      ctx.fillStyle = pal.accent;
      ctx.fillRect(5, -9.7, 3.5, 1.5);
      // torreta y cañón
      const rc = u.recoil * 2.2;
      ctx.fillStyle = T.turret;
      poly(-6.5, -11, -5.4, -15.2, 3, -15.8, 7.4, -12.9, 7.4, -11);
      line(6.5 - rc, -13.4, 19 - rc, -13.7, 1.9, T.dark);
      ctx.fillStyle = T.dark;
      ctx.fillRect(18.2 - rc, -14.8, 2.4, 2.3);
      ctx.fillRect(-3.8, -16.2, 4.2, 1);
      ctx.restore();
      // Antena en la trasera de la torreta con la bandera grande, que se vea de lejos.
      drawSmallFlag(u.info?.code, x - dir * 5.2, gy - 15 + shake, dir, t, 1.35);
      drawHead(u, x - dir * 1.7, gy - 18.8 + shake, 2.9, pal.helmet);
    }

    function drawJet(u, t) {
      const dir = u.heading ?? SIDE_DIR[u.side];
      // Pintado entero con los colores del país, como el uniforme: fuselaje del primer color,
      // alas del segundo y la cola del tercero. Un borde oscuro lo separa del cielo.
      const pal = palette(u);
      const edge = "rgba(0,0,0,0.6)";
      ctx.save();
      ctx.translate(u.x, u.y);
      ctx.scale(dir, 1);
      ctx.rotate(u.bank ?? 0);
      // postcombustión
      const fl = 3 + Math.random() * 3;
      ctx.fillStyle = "rgba(255,150,50,0.85)";
      poly(-13, -1.1, -13 - fl, 0, -13, 1.1);
      ctx.fillStyle = "rgba(255,235,150,0.9)";
      poly(-13, -0.5, -13 - fl * 0.5, 0, -13, 0.5);
      // ala del fondo
      ctx.fillStyle = shade(pal.pants, -0.3);
      poly(2, -0.6, -6, -5.2, -8.6, -5.2, -5, -0.6);
      // fuselaje
      ctx.fillStyle = pal.torso;
      ctx.beginPath();
      ctx.moveTo(15.5, 0.4);
      ctx.quadraticCurveTo(10, -2.6, 4, -2.3);
      ctx.lineTo(-11, -1.9);
      ctx.lineTo(-13.2, -1.1);
      ctx.lineTo(-13.2, 1.2);
      ctx.lineTo(-10, 2);
      ctx.lineTo(8, 2);
      ctx.quadraticCurveTo(12.5, 1.7, 15.5, 0.4);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = edge;
      ctx.lineWidth = 0.5;
      ctx.stroke();
      line(-11, 0.3, 9, 0.3, 0.5, shade(pal.torso, -0.35));
      // deriva
      ctx.fillStyle = pal.accent;
      poly(-8, -1.9, -12.4, -7.8, -14.3, -7.8, -12.8, -1.5);
      ctx.strokeStyle = edge;
      ctx.stroke();
      line(-10.3, -4.4, -13.4, -4.4, 1.1, pal.torso);
      // cabina
      ctx.fillStyle = "#24475f";
      blob(6.6, -2.2, 3.3, 1.4);
      ctx.fillStyle = "rgba(200,240,255,0.7)";
      blob(7.6, -2.8, 1, 0.35);
      // bomba colgada
      if (now() - (u.lastDropAt ?? 0) > 700) {
        ctx.fillStyle = "#30353a";
        blob(-1, 3, 2.6, 0.95);
      }
      // ala de delante con escarapela
      ctx.fillStyle = pal.pants;
      poly(3, 0.9, -6, 6.8, -9.2, 6.8, -5.6, 1.1);
      ctx.strokeStyle = edge;
      ctx.stroke();
      ctx.fillStyle = pal.accent;
      blob(-5, 3.7, 1.7, 1.7);
      ctx.fillStyle = pal.torso;
      blob(-5, 3.7, 0.85, 0.85);
      ctx.restore();
      drawHead(u, u.x + dir * 6.4, u.y - 3.3, 1.9, null);
      // Bandera encima del avión, que se sepa de un vistazo de quién es.
      const f = flag(u.info?.code);
      if (f) {
        const fw = 8.4;
        const fh = 5.6;
        const fx = u.x - dir * 2 - fw / 2;
        const fy = u.y - 16.5;
        ctx.drawImage(f, fx, fy, fw, fh);
        ctx.strokeStyle = "rgba(0,0,0,0.55)";
        ctx.lineWidth = 0.4;
        ctx.strokeRect(fx, fy, fw, fh);
      }
    }

    function drawHonorNames(c) {
      const guard = c.honor.filter((u) => units.get(u.id) === u && !u.honorHidden && Math.abs(u.x - goalX(u)) < 2);
      if (!guard.length) return;
      const S = CFG.scale;
      ctx.textAlign = "center";
      for (const u of guard) {
        if (!u.info?.username) continue;
        // Por encima de la banderita de la mochila (que llega a ~29 unidades sobre el suelo).
        const y = groundY(u.x) - 31 * S - 14;
        const label = honorLabel(u);
        // Fondo oscuro detrás del nombre y el daño, para leerlo sobre cualquier cosa.
        ctx.font = honorFont(u);
        const bw = Math.max(ctx.measureText(label).width, 24) + 8;
        ctx.fillStyle = "rgba(8,12,14,0.72)";
        roundRect(u.x - bw / 2, y - 11, bw, 23, 4);
        ctx.fill();
        ctx.fillStyle = "rgba(0,0,0,0.6)";
        ctx.fillText(label, u.x + 0.6, y + 0.6);
        ctx.fillStyle = u.honorRank === 0 ? COLORS.crit : COLORS[u.side].text;
        ctx.fillText(label, u.x, y);
        ctx.font = "600 8px system-ui, sans-serif";
        ctx.fillStyle = "rgba(230,230,220,0.75)";
        ctx.fillText(fmt(u.honorDamage ?? 0), u.x, y + 9);
      }
      // Título sobre la fila
      const last = guard.reduce((a, b) => ((b.honorRank ?? 0) > (a.honorRank ?? 0) ? b : a));
      const mid = (W / 2 + last.x) / 2;
      ctx.font = "800 10px system-ui, sans-serif";
      ctx.fillStyle = "rgba(0,0,0,0.6)";
      ctx.fillText(tr("winners").toUpperCase(), mid + 0.6, groundY(mid) - 31 * S - 38 + 0.6);
      ctx.fillStyle = "#f4e7c4";
      ctx.fillText(tr("winners").toUpperCase(), mid, groundY(mid) - 31 * S - 38);
    }

    function drawCelebration(t) {
      const c = celebration;
      if (!c) return;
      const age = now() - c.at;
      if (!c.final && age > CFG.celebrateMs) {
        celebration = null;
        for (const u of [c.hero, ...c.honor]) if (u.state === "hero" || u.state === "honor") u.state = "fight";
        return;
      }
      const cx = W / 2;
      const hero = c.hero;
      const arrived = Math.abs(hero.x - goalX(hero)) < 2;
      layoutHonor(c);
      drawHonorNames(c);
      if (arrived) c.pole = Math.min(1, c.pole + 0.012);
      if (c.pole <= 0) return;
      const gy = groundY(cx);
      const poleH = 80 * c.pole;
      ctx.strokeStyle = "#d8d0bc";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, gy);
      ctx.lineTo(cx, gy - poleH);
      ctx.stroke();
      const f = flag(battle.sides[c.side].code);
      if (f && c.pole > 0.6) {
        const w = 42;
        const h = 28;
        const slices = 18;
        const raise = clamp((c.pole - 0.6) / 0.4, 0, 1);
        const top = gy - poleH + 1;
        // Ondea hacia el lado contrario a la fila de honor, para no taparla.
        const left = c.side === "attacker";
        const x0 = left ? cx - 1 - w : cx + 1;
        for (let i = 0; i < slices; i++) {
          const k = i / slices;
          const away = left ? 1 - k : k; // la tela se mueve más cuanto más lejos del mástil
          const wave = Math.sin(t * 0.006 - (left ? slices - i : i) * 0.55) * 2.2 * away;
          ctx.globalAlpha = raise;
          ctx.drawImage(f, (90 * i) / slices, 0, 90 / slices, 60, x0 + k * w, top + wave, w / slices + 0.5, h);
        }
        ctx.globalAlpha = 1;
        if (raise >= 1 && Math.random() < 0.18) {
          const x = rand(cx - 70, cx + 70);
          sparks(x, gy - rand(50, 90), 6, [COLORS[c.side].text, COLORS.crit, "#ffffff"][(Math.random() * 3) | 0]);
        }
      }
    }

    function frame(t, dt) {
      const step = dt / 16.7;
      updateFront(step);
      arrange();
      const f = front();

      // unidades
      for (const u of [...units.values()]) {
        if (u.state === "fight" && now() - u.lastHitAt > CFG.idleLeaveMs) u.state = "leave";
        const tx = goalX(u);
        if (u.state === "enter" && Math.abs(tx - u.x) < 2) u.state = "fight";
        if (Q.ambient && u.state === "fight" && !celebration && now() >= (u.nextAmbient ?? 0)) {
          u.nextAmbient = now() + ambientDelay(u);
          if (u.kind !== "jet" || Math.random() < 0.5) fire(u, false, Math.random() < 0.15);
        }

        if (u.kind === "jet") {
          // Pasadas de bombardeo: cruza el frente, se mete en el lado enemigo y da la vuelta.
          const own = u.side === "defender" ? -1 : 1;
          const lo = u.side === "defender" ? 30 : Math.max(30, f - W * 0.35);
          const hi = u.side === "defender" ? Math.min(W - 30, f + W * 0.35) : W - 30;
          if (u.state === "leave") u.heading = own;
          else if (u.state === "enter") {
            u.heading = -own;
            if (u.x > lo && u.x < hi) u.state = "fight";
          } else if (u.x <= lo) u.heading = 1;
          else if (u.x >= hi) u.heading = -1;
          u.x += u.heading * (u.state === "leave" ? 2.4 : 1.5 * u.speed) * step;
          u.y = jetLaneY(u) + Math.sin(t * 0.003 + u.phase) * 1.5;
        } else {
          const speed = (u.state === "leave" ? 0.9 : u.kind === "tank" ? 0.45 : 0.7) * step;
          u.x += clamp(tx - u.x, -speed, speed);
        }
        u.rowT = lerp(u.rowT ?? 0, u.row ?? 0, clamp(0.06 * step, 0, 1)); // cambio de fila suave
        u.recoil = Math.max(0, u.recoil - 0.12 * step);
        u.lunge = Math.max(0, u.lunge - 0.05 * step);
        if (u.state === "leave" && (u.x < -45 || u.x > W + 45)) units.delete(u.id);
      }

      // orden: los de atrás primero
      const list = [...units.values()].sort(
        (a, b) => (a.kind === "jet") - (b.kind === "jet") || (b.rowT ?? 0) - (a.rowT ?? 0) || b.depth - a.depth,
      );
      const S = CFG.scale;
      for (const u of list) {
        if (hiddenHonor(u)) continue;
        // Se escala alrededor de los pies (o del centro del avión); la fila de atrás, más arriba.
        const jet = u.kind === "jet";
        const ay = jet ? u.y : groundY(u.x);
        const us = S * (UNIT_SCALE[u.kind] ?? 1) * (jet ? 1 : rowScale(u));
        ctx.save();
        ctx.translate(u.x, ay - (jet ? 0 : rowLift(u)));
        ctx.scale(us, us);
        ctx.translate(-u.x, -ay);
        if (u.kind === "tank") drawTank(u, t);
        else if (u.kind === "jet") drawJet(u, t);
        else drawInfantry(u, t);
        ctx.restore();
      }

      drawCelebration(t);

      // disparos
      shots = shots.filter((s) => {
        s.t += dt;
        if (s.kind === "bomb") {
          s.vy += 0.09 * step;
          s.x += s.vx * step;
          s.y += s.vy * step;
          ctx.save();
          ctx.translate(s.x, s.y);
          ctx.rotate(Math.atan2(s.vy, s.vx));
          ctx.fillStyle = "#2d3236";
          blob(0, 0, 3.4, 1.3);
          ctx.fillStyle = "#555d63";
          poly(-2.6, 0, -4.6, -1.7, -4.6, 1.7);
          ctx.restore();
          const gy = groundY(s.x);
          if (s.y >= gy - 1) {
            megaBoom(s.x, gy, s.crit, s.missed);
            return false;
          }
          return s.x > -20 && s.x < W + 20;
        }
        const k = clamp(s.t / s.dur, 0, 1);
        const arc = s.kind === "shell" ? -Math.sin(k * Math.PI) * 24 : s.kind === "missile" ? -Math.sin(k * Math.PI) * 6 : 0;
        const x = lerp(s.x0, s.x1, k);
        const y = lerp(s.y0, s.y1, k) + arc;
        if (s.kind === "bullet") {
          const k0 = Math.max(0, k - (s.color === TRACER.sniper ? 0.45 : 0.25));
          ctx.strokeStyle = s.crit ? COLORS.crit : s.color;
          ctx.lineWidth = s.crit ? 1.6 : 1;
          ctx.beginPath();
          ctx.moveTo(lerp(s.x0, s.x1, k0), lerp(s.y0, s.y1, k0));
          ctx.lineTo(x, y);
          ctx.stroke();
        } else if (s.kind === "shell") {
          ctx.fillStyle = "rgba(255,170,70,0.35)";
          blob(x, y, 3.6, 3.6);
          ctx.fillStyle = "#ffd690";
          blob(x, y, 1.8, 1.8);
          if (Math.random() < 0.5) smoke({ type: "smoke", x, y, vx: 0, vy: -0.05, r: 1.4, life: 420, t: 0 });
        } else {
          ctx.fillStyle = "#e9e4d6";
          blob(x, y, 2, 0.9);
          ctx.fillStyle = "#d34b3c";
          blob(x + Math.sign(s.x1 - s.x0) * 1.6, y, 0.8, 0.8);
          smoke({ type: "smoke", x, y, vx: 0, vy: -0.05, r: 1.6, life: 500, t: 0 });
        }
        if (k >= 1) {
          if (s.missed) particles.push({ type: "dust", x: s.x1, y: groundY(s.x1), life: 400, t: 0 });
          else if (s.kind === "bullet") sparks(s.x1, s.y1, s.crit ? 6 : 2, s.crit ? COLORS.crit : "#f2e6c8");
          else boom(s.x1, s.y1, s.crit || s.kind === "shell");
          return false;
        }
        return true;
      });

      // partículas
      if (particles.length > Q.particles) particles.splice(0, particles.length - Q.particles);
      particles = particles.filter((p) => {
        p.t += dt;
        const k = p.t / p.life;
        if (k >= 1) return false;
        if (p.type === "flash") {
          ctx.fillStyle = `rgba(255,220,140,${1 - k})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * (1 - k * 0.5), 0, Math.PI * 2);
          ctx.fill();
        } else if (p.type === "spark") {
          p.x += p.vx * step;
          p.y += p.vy * step;
          p.vy += 0.08 * step;
          ctx.fillStyle = p.color;
          ctx.globalAlpha = 1 - k;
          ctx.fillRect(p.x, p.y, 1.5, 1.5);
          ctx.globalAlpha = 1;
        } else if (p.type === "boom") {
          ctx.fillStyle = `rgba(255,${Math.round(200 - 120 * k)},80,${0.9 * (1 - k)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * (0.4 + k), 0, Math.PI * 2);
          ctx.fill();
        } else if (p.type === "smoke") {
          p.x += p.vx * step;
          p.y += p.vy * step;
          ctx.fillStyle = `rgba(120,125,120,${0.35 * (1 - k)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * (1 + k), 0, Math.PI * 2);
          ctx.fill();
        } else if (p.type === "dust") {
          const g = p.big ? 3 : 1;
          ctx.fillStyle = `rgba(150,140,120,${0.5 * (1 - k)})`;
          ctx.beginPath();
          ctx.ellipse(p.x, p.y - 1, (2 + 5 * k) * g, (1 + 2 * k) * g, 0, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.type === "ring") {
          ctx.strokeStyle = `rgba(255,225,170,${0.6 * (1 - k)})`;
          ctx.lineWidth = 1.5 * (1 - k) + 0.3;
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, p.r * k, p.r * k * 0.45, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        return true;
      });

      // números de daño
      ctx.textAlign = "center";
      texts = texts.filter((m) => {
        m.t += dt;
        const k = m.t / 1100;
        if (k >= 1) return false;
        ctx.globalAlpha = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
        ctx.font = `700 ${m.size}px system-ui, sans-serif`;
        ctx.fillStyle = "rgba(0,0,0,0.55)";
        ctx.fillText(m.text, m.x + 0.6, m.y - k * 16 + 0.6);
        ctx.fillStyle = m.color;
        ctx.fillText(m.text, m.x, m.y - k * 16);
        ctx.globalAlpha = 1;
        return true;
      });
    }

    return { hit, celebrate, clear, frame, trim, units: () => units };
  })();

  // ───────────────────────── bucle ─────────────────────────
  let raf = 0;
  let last = now();
  function loop(t) {
    raf = requestAnimationFrame(loop);
    if (t - last < 1000 / Q.fps - 2) return; // calidad baja: 30 fotogramas por segundo
    const dt = Math.min(50, t - last);
    last = t;
    mount();
    if (!layout()) return;
    ctx.clearRect(0, 0, W, H);
    scene.frame(t, dt);
  }
  raf = requestAnimationFrame(loop);

  // Cambio de batalla (la web es una SPA).
  const urlTimer = setInterval(() => {
    const id = battleIdFromUrl();
    if (id === battle.id) return;
    battle.id = id;
    battle.roundId = null;
    battle.active = true;
    for (const s of Object.values(battle.sides)) Object.assign(s, { countryId: null, code: null, won: 0, points: 0 });
    scene.clear();
    clearInterval(pollTimer);
    if (id) {
      poll();
      pollTimer = setInterval(poll, CFG.pollMs);
    }
  }, 1000);

  setEnabled(enabled);
  setQuality(qualityName);

  // ───────────────────────── pruebas ─────────────────────────
  let simTimer = 0;
  function simulate(seconds = 30, rate = 6) {
    clearInterval(simTimer);
    const weapons = ["rifle", "sniper", "sniper", "tank", "gun", "knife", "jet"];
    const codes = { defender: ["pt", "es", "br", "ad"], attacker: ["ng", "fr", "de", "us"] };
    const fake = Array.from({ length: 16 }, (_, i) => {
      const side = i % 2 ? "attacker" : "defender";
      const code = codes[side][i % 4];
      // Jugadores inventados: país variado para ver los uniformes, sin pedir nada a la API.
      users.set(`sim-${i}`, Promise.resolve({ username: `sim-${i}`, avatar: null, code }));
      return { user: `sim-${i}`, side, weapon: weapons[i % weapons.length] };
    });
    const end = Date.now() + seconds * 1000;
    simTimer = setInterval(() => {
      if (Date.now() > end) return clearInterval(simTimer);
      const p = fake[(Math.random() * fake.length) | 0];
      const crit = Math.random() < 0.35;
      scene.hit(p.side, {
        user: p.user,
        damages: Math.round(rand(2000, 9000) * (crit ? 2.5 : 1)),
        isCriticalHit: crit,
        isMissed: Math.random() < 0.08,
        weapon: { code: p.weapon },
      });
    }, 1000 / rate);
  }

  window.__battleFx = {
    simulate,
    celebrate: (side = "attacker", final = false) => scene.celebrate(side, final),
    state: () => ({ battle, units: scene.units().size, quality: qualityName }),
    quality: (name) => setQuality(name),
    toggle: () => setEnabled(!enabled),
    destroy() {
      cancelAnimationFrame(raf);
      clearInterval(urlTimer);
      clearInterval(pollTimer);
      clearInterval(simTimer);
      clearTimeout(pollSoonTimer);
      window.removeEventListener("keydown", onKey);
      if (JSON.parse === hookedParse) JSON.parse = origParse;
      canvas.remove();
      toggle.remove();
      qualityBtn.remove();
      delete window.__battleFx;
    },
  };
})();
