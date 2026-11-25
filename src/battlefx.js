/*
 * WarEra Battle FX — dibuja la batalla en vivo encima del terreno de la página de batalla.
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
    maxPerSide: 14,
    pollMs: 12_000,
    extraHeight: 130, // alto del lienzo por encima del terreno
    pointsToWin: 300,
    celebrateMs: 16_000,
    scale: 1.5, // tamaño de soldados, tanques y aviones
    maxTexts: 10,
  };

  const COLORS = {
    defender: { body: "#8fa9b2", dark: "#5f7880", text: "#cfe3ea" },
    attacker: { body: "#d58a62", dark: "#9c5a3b", text: "#ffd2b8" },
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
  toggle.title = "Battle FX (Alt+B)";
  Object.assign(toggle.style, {
    position: "fixed",
    zIndex: "41",
    display: "none",
    font: "600 10px/1 system-ui, sans-serif",
    letterSpacing: "0.04em",
    padding: "3px 6px",
    borderRadius: "4px",
    border: "1px solid #2c4044",
    background: "#0d1416cc",
    color: "#9fb6bc",
    cursor: "pointer",
  });

  let enabled = store.get("battlefx:on", true);
  function setEnabled(v) {
    enabled = v;
    store.set("battlefx:on", v);
    toggle.textContent = v ? "FX ●" : "FX ○";
    if (!v) scene.clear();
  }
  toggle.addEventListener("click", () => setEnabled(!enabled));
  const onKey = (e) => {
    if (e.altKey && (e.key === "b" || e.key === "B")) setEnabled(!enabled);
  };
  window.addEventListener("keydown", onKey);

  function mount() {
    if (!document.body) return;
    if (!canvas.isConnected) document.body.appendChild(canvas);
    if (!toggle.isConnected) document.body.appendChild(toggle);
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

  let W = 0;
  let H = 0;
  function layout() {
    const svg = findTerrain();
    const show = enabled !== null && !!battle.id && !!svg;
    if (!show) {
      canvas.style.display = "none";
      toggle.style.display = "none";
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
    toggle.style.left = `${r.left + 34}px`;
    toggle.style.top = `${r.bottom - 18}px`;
    const dpr = window.devicePixelRatio || 1;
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

    function targetX(u) {
      const f = front();
      const gap = 26;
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
        // aviones: altura y vaivén propios
        skyY: rand(18, 56),
        sway: rand(0.4, 0.8),
      };
      units.set(userId, u);
      userInfo(userId).then((info) => (u.info = info));
      // Si un bando pasa del máximo, se va el que lleve más tiempo sin pegar.
      const mine = [...units.values()].filter((v) => v.side === side && v.state !== "leave");
      if (mine.length > CFG.maxPerSide) {
        mine.sort((a, b) => a.lastHitAt - b.lastHitAt)[0].state = "leave";
      }
      return u;
    }

    function muzzle(u) {
      const dir = SIDE_DIR[u.side];
      const S = CFG.scale;
      if (u.kind === "jet") return { x: u.x + dir * 10 * S, y: u.y + 2 * S };
      const gy = groundY(u.x);
      if (u.kind === "tank") return { x: u.x + dir * 16 * S, y: gy - 10 * S };
      const kneel = u.kind === "sniper" ? 4 : 0;
      const len = { knife: 4, gun: 6, rifle: 11, sniper: 14 }[u.kind] ?? 3;
      return { x: u.x + dir * (4 + len) * S, y: gy + (-15 + kneel) * S };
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

      const from = muzzle(u);
      const to = pickTarget(side);
      if (u.kind === "jet") to.y = groundY(to.x) - 2;
      const missed = !!h.isMissed;
      const crit = !!h.isCriticalHit;

      if (kind === "knife" || kind === "fist") {
        u.lunge = 1;
        sparks(from.x + SIDE_DIR[side] * 6, from.y, crit ? 10 : 4, crit ? COLORS.crit : "#e8e2d0");
      } else {
        u.recoil = 1;
        flash(from.x, from.y, kind === "tank" ? 7 : 4);
        shots.push({
          kind: kind === "tank" ? "shell" : kind === "jet" ? "missile" : "bullet",
          x0: from.x,
          y0: from.y,
          x1: missed ? to.x + SIDE_DIR[side] * rand(20, 50) : to.x,
          y1: missed ? to.y - rand(10, 30) : to.y,
          t: 0,
          dur: kind === "tank" ? 520 : kind === "jet" ? 420 : 160 + Math.random() * 120,
          crit,
          missed,
          side,
        });
      }
      // Solo los críticos y los fallos llevan número: con 20 golpes por segundo, todos juntos no se leen.
      if (crit || missed) {
        texts.push({
          x: u.x + rand(-6, 6),
          y: (u.kind === "jet" ? u.y : groundY(u.x)) - 34 * CFG.scale,
          text: missed ? "fallo" : `${fmt(h.damages ?? 0)}!`,
          color: missed ? COLORS.miss : COLORS.crit,
          size: missed ? 9 : 11,
          t: 0,
        });
        if (texts.length > CFG.maxTexts) texts.shift();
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
    function boom(x, y, big) {
      particles.push({ type: "boom", x, y, r: big ? 14 : 8, life: big ? 520 : 360, t: 0 });
      for (let i = 0; i < (big ? 6 : 3); i++) {
        particles.push({ type: "smoke", x: x + rand(-4, 4), y: y - rand(0, 4), vx: rand(-0.15, 0.15), vy: rand(-0.35, -0.1), r: rand(3, 6), life: rand(900, 1600), t: 0 });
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
      celebration = { side, at: now(), final, hero, pole: 0 };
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
    function drawHead(u, x, y, r) {
      const av = u.info?.avatar;
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      if (ready(av)) {
        ctx.clip();
        ctx.drawImage(av, x - r, y - r, r * 2, r * 2);
      } else {
        ctx.fillStyle = COLORS[u.side].body;
        ctx.fill();
      }
      ctx.restore();
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.strokeStyle = COLORS[u.side].dark;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    function drawSmallFlag(code, x, y, dir, t) {
      const f = flag(code);
      ctx.strokeStyle = "#c9c2b0";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y - 12);
      ctx.stroke();
      if (!f) return;
      // Ondea hacia atrás: la tela sale del mástil en sentido contrario a donde mira.
      const w = 9;
      const h = 6;
      const slices = 6;
      const x0 = dir === 1 ? x - w : x;
      for (let i = 0; i < slices; i++) {
        const away = dir === 1 ? 1 - i / slices : i / slices;
        const off = Math.sin(t * 0.008 + i * 0.9) * 0.9 * away;
        ctx.drawImage(f, (i * 90) / slices, 0, 90 / slices, 60, x0 + (i * w) / slices, y - 12 + off, w / slices + 0.3, h);
      }
    }

    function drawInfantry(u, t) {
      const dir = SIDE_DIR[u.side];
      const c = COLORS[u.side];
      const walking = u.state === "enter" || u.state === "leave" || Math.abs(targetX(u) - u.x) > 1.5;
      const gy = groundY(u.x);
      const kneel = u.kind === "sniper" && !walking ? 4 : 0;
      const stride = walking ? Math.sin(t * 0.018 + u.phase) * 3 : 0;
      const bob = walking ? Math.abs(Math.sin(t * 0.018 + u.phase)) * 1 : Math.sin(t * 0.004 + u.phase) * 0.4;
      const lunge = u.lunge * 5 * dir;
      const x = u.x + lunge;
      const hipY = gy - 9 + kneel - bob;
      const neckY = hipY - 8;

      ctx.strokeStyle = c.body;
      ctx.lineCap = "round";
      ctx.lineWidth = 2;
      // piernas
      ctx.beginPath();
      if (kneel) {
        ctx.moveTo(x, hipY);
        ctx.lineTo(x + dir * 4, gy - 4);
        ctx.lineTo(x + dir * 5, gy);
        ctx.moveTo(x, hipY);
        ctx.lineTo(x - dir * 4, gy);
      } else {
        ctx.moveTo(x, hipY);
        ctx.lineTo(x + stride, gy);
        ctx.moveTo(x, hipY);
        ctx.lineTo(x - stride, gy);
      }
      ctx.stroke();
      // cuerpo
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x, hipY);
      ctx.lineTo(x, neckY);
      ctx.stroke();
      // arma
      const recoil = u.recoil * 2 * dir;
      const armY = neckY + 2;
      const len = { knife: 4, gun: 6, rifle: 11, sniper: 14 }[u.kind] ?? 0;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, armY);
      ctx.lineTo(x + dir * 4 - recoil, armY);
      ctx.stroke();
      if (len) {
        ctx.strokeStyle = "#d9d2c0";
        ctx.lineWidth = u.kind === "sniper" || u.kind === "rifle" ? 1.6 : 1.3;
        ctx.beginPath();
        ctx.moveTo(x + dir * 1 - recoil, armY + 0.5);
        ctx.lineTo(x + dir * (4 + len) - recoil, armY - (u.kind === "knife" ? 1 : 0));
        ctx.stroke();
      }
      drawHead(u, x, neckY - 4, 4.2);
      drawSmallFlag(u.info?.code, x - dir * 3, neckY - 1, dir, t);
    }

    function drawTank(u, t) {
      const dir = SIDE_DIR[u.side];
      const c = COLORS[u.side];
      const x = u.x - u.recoil * 2 * dir;
      const gy = groundY(u.x);
      const moving = u.state !== "fight" || Math.abs(targetX(u) - u.x) > 1.5;
      const shake = moving ? Math.sin(t * 0.05) * 0.4 : 0;
      ctx.save();
      ctx.translate(x, gy + shake);
      ctx.scale(dir, 1);
      // orugas
      ctx.fillStyle = c.dark;
      roundRect(-12, -5, 24, 5, 2.5);
      ctx.fill();
      ctx.fillStyle = "#2a3335";
      for (let i = -9; i <= 9; i += 4.5) {
        ctx.beginPath();
        ctx.arc(i, -2.5, 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
      // casco y torreta
      ctx.fillStyle = c.body;
      roundRect(-11, -9, 21, 5, 1.5);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(-1, -9, 6, 3.6, 0, Math.PI, 0);
      ctx.fill();
      ctx.strokeStyle = c.body;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(3, -10);
      ctx.lineTo(16, -10.5);
      ctx.stroke();
      ctx.restore();
      drawHead(u, x - dir * 1, gy - 15, 3.6);
      drawSmallFlag(u.info?.code, x - dir * 8, gy - 9, dir, t);
    }

    function drawJet(u, t) {
      const dir = SIDE_DIR[u.side];
      const c = COLORS[u.side];
      ctx.save();
      ctx.translate(u.x, u.y);
      ctx.scale(dir * (u.vdir ?? 1), 1);
      ctx.fillStyle = c.body;
      ctx.beginPath();
      ctx.moveTo(12, 0);
      ctx.lineTo(-9, -2.2);
      ctx.lineTo(-12, -6);
      ctx.lineTo(-13, 1.6);
      ctx.lineTo(-9, 2.2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = c.dark;
      ctx.beginPath();
      ctx.moveTo(2, 0.5);
      ctx.lineTo(-5, 6);
      ctx.lineTo(-7, 6);
      ctx.lineTo(-4, 0.5);
      ctx.closePath();
      ctx.fill();
      // estela
      ctx.strokeStyle = "rgba(200,200,190,0.25)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-13, 0);
      ctx.lineTo(-30, 0);
      ctx.stroke();
      ctx.restore();
      drawHead(u, u.x + dir * 3 * (u.vdir ?? 1), u.y - 3.5, 3.2);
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

    function drawCelebration(t) {
      const c = celebration;
      if (!c) return;
      const age = now() - c.at;
      if (!c.final && age > CFG.celebrateMs) {
        celebration = null;
        if (c.hero.state === "hero") c.hero.state = "fight";
        return;
      }
      const cx = W / 2;
      const hero = c.hero;
      const arrived = Math.abs(hero.x - (cx - SIDE_DIR[c.side] * 8)) < 2;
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
        for (let i = 0; i < slices; i++) {
          const k = i / slices;
          const wave = Math.sin(t * 0.006 - i * 0.55) * 2.2 * k;
          ctx.globalAlpha = raise;
          ctx.drawImage(f, (90 * i) / slices, 0, 90 / slices, 60, cx + 1 + k * w, top + wave, w / slices + 0.5, h);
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
      const f = front();

      // unidades
      for (const u of [...units.values()]) {
        if (u.state === "fight" && now() - u.lastHitAt > CFG.idleLeaveMs) u.state = "leave";
        let tx;
        if (u.state === "leave") tx = u.side === "defender" ? -40 : W + 40;
        else if (u.state === "hero" && celebration) tx = W / 2 - SIDE_DIR[u.side] * 8;
        else tx = targetX(u);
        if (u.state === "enter" && Math.abs(tx - u.x) < 2) u.state = "fight";

        if (u.kind === "jet") {
          // patrulla en su mitad del cielo
          const half = u.side === "defender" ? [20, f - 20] : [f + 20, W - 20];
          if (u.state === "leave") {
            u.x += SIDE_DIR[u.side] * -2.2 * step;
            u.vdir = -1;
          } else {
            u.pt = (u.pt ?? Math.random() * 6) + 0.004 * dt * u.sway;
            const nx = lerp(half[0], half[1], (Math.sin(u.pt) + 1) / 2);
            u.vdir = Math.sign((nx - u.x) * SIDE_DIR[u.side]) || 1;
            u.x = u.state === "enter" ? lerp(u.x, nx, 0.04 * step) : nx;
            if (u.state === "enter" && Math.abs(nx - u.x) < 3) u.state = "fight";
          }
          u.y = u.skyY + Math.sin(t * 0.003 + u.phase) * 3;
        } else {
          const speed = (u.state === "leave" ? 0.9 : u.kind === "tank" ? 0.45 : 0.7) * step;
          u.x += clamp(tx - u.x, -speed, speed);
        }
        u.recoil = Math.max(0, u.recoil - 0.12 * step);
        u.lunge = Math.max(0, u.lunge - 0.08 * step);
        if (u.state === "leave" && (u.x < -35 || u.x > W + 35)) units.delete(u.id);
      }

      // orden: los de atrás primero
      const list = [...units.values()].sort((a, b) => (a.kind === "jet") - (b.kind === "jet") || b.depth - a.depth);
      const S = CFG.scale;
      for (const u of list) {
        // Se escala alrededor de los pies (o del centro del avión).
        const ay = u.kind === "jet" ? u.y : groundY(u.x);
        ctx.save();
        ctx.translate(u.x, ay);
        ctx.scale(S, S);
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
        const k = clamp(s.t / s.dur, 0, 1);
        const arc = s.kind === "shell" ? -Math.sin(k * Math.PI) * 22 : 0;
        const x = lerp(s.x0, s.x1, k);
        const y = lerp(s.y0, s.y1, k) + arc;
        if (s.kind === "bullet") {
          const k0 = Math.max(0, k - 0.25);
          ctx.strokeStyle = s.crit ? COLORS.crit : "rgba(255,236,190,0.85)";
          ctx.lineWidth = s.crit ? 1.6 : 1;
          ctx.beginPath();
          ctx.moveTo(lerp(s.x0, s.x1, k0), lerp(s.y0, s.y1, k0));
          ctx.lineTo(x, y);
          ctx.stroke();
        } else {
          ctx.fillStyle = s.kind === "missile" ? "#e6e0cf" : "#f3d9a0";
          ctx.beginPath();
          ctx.arc(x, y, s.kind === "missile" ? 1.6 : 1.8, 0, Math.PI * 2);
          ctx.fill();
          if (s.kind === "missile") particles.push({ type: "smoke", x, y, vx: 0, vy: -0.05, r: 1.5, life: 380, t: 0 });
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
      if (particles.length > 400) particles.splice(0, particles.length - 400);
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
          ctx.fillStyle = `rgba(150,140,120,${0.5 * (1 - k)})`;
          ctx.beginPath();
          ctx.ellipse(p.x, p.y - 1, 2 + 5 * k, 1 + 2 * k, 0, 0, Math.PI * 2);
          ctx.fill();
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

    return { hit, celebrate, clear, frame, units: () => units };
  })();

  // ───────────────────────── bucle ─────────────────────────
  let raf = 0;
  let last = now();
  function loop(t) {
    raf = requestAnimationFrame(loop);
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

  // ───────────────────────── pruebas ─────────────────────────
  let simTimer = 0;
  function simulate(seconds = 30, rate = 6) {
    clearInterval(simTimer);
    const weapons = ["rifle", "sniper", "sniper", "tank", "gun", "knife", "jet"];
    const fake = Array.from({ length: 16 }, (_, i) => ({
      user: `sim-${i}`,
      side: i % 2 ? "attacker" : "defender",
      weapon: weapons[i % weapons.length],
    }));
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
    state: () => ({ battle, units: scene.units().size }),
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
      delete window.__battleFx;
    },
  };
})();
