/* =========================================================
   NAMIB-OS — Défi 3 (Capgemini) : « Brise-Tempête »
   Casse-briques revisité, intégré à l'écran Cockpit.

   Principe
   - Les briques sont les menaces du Namib : Chaleur, Orage, Serpent, Soif.
   - La balle est l'impulsion du drone CH2019, la raquette est le QrX16.
   - La solidité des briques vient des données du Cockpit, en direct
     (indice de coup de chaleur, vent, hydratation, alerte CH2019).
   - Si une alerte réelle (serpent, orage) se déclenche pendant la partie,
     par exemple depuis le mode Démo, la rangée correspondante se renforce
     et rapporte le double de points.

   Le jeu ne modifie jamais l'état de la simulation : il le lit seulement.
   ========================================================= */
(function initBriseTempete() {
  "use strict";

  const KEY = "namib_os_brise_tempete_v1";

  // Repère logique du canvas (mis à l'échelle par le CSS)
  const W = 360;
  const H = 480;
  const COLS = 7;
  const GAP = 4;
  const MARGIN = 12;
  const TOP = 56;
  const BRICK_H = 22;
  const PADDLE_Y = H - 36;
  const PADDLE_H = 12;
  const PADDLE_BASE_W = 76;
  const PADDLE_WIDE_W = 116;
  const BALL_R = 6;
  const START_LIVES = 3;
  const MAX_LIVES = 5;
  const MAX_HP = 5;

  const ORDER = ["heat", "storm", "snake", "thirst"];
  const THREATS = {
    heat: { label: "Chaleur", icon: "🔥", cssVar: "--danger" },
    storm: { label: "Orage", icon: "⛈️", cssVar: "--cyan" },
    snake: { label: "Serpent", icon: "🐍", cssVar: "--ok" },
    thirst: { label: "Soif", icon: "💧", cssVar: "--warn" }
  };
  const DROPS = {
    water: { icon: "💧", label: "Gourde : +1 vie" },
    battery: { icon: "🔋", label: "Batterie : raquette élargie 10 s" },
    beacon: { icon: "📡", label: "Balise : balle ralentie 8 s" }
  };

  const $ = (id) => document.getElementById(id);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const prefersReducedMotion = () =>
    Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  // ---------- Lecture des données du Cockpit (lecture seule) ----------
  function readLive() {
    const hp = { heat: 2, storm: 2, snake: 2, thirst: 2 };
    const info = {
      heat: "Données du Cockpit indisponibles",
      storm: "Données du Cockpit indisponibles",
      snake: "Données du Cockpit indisponibles",
      thirst: "Données du Cockpit indisponibles"
    };
    const sim = window.NamibSim;
    if (!sim) return { hp, info, alert: null };

    let alert = null;
    try {
      const score = sim.computeHeatstrokeRisk().score;
      hp.heat = score >= 70 ? 3 : score >= 40 ? 2 : 1;
      info.heat = `Indice coup de chaleur ${score}/100`;

      const wind = sim.weather.windSpeed;
      hp.storm = wind >= 60 ? 3 : wind >= 30 ? 2 : 1;
      info.storm = `Vent ${Math.round(wind)} km/h`;

      const hydration = sim.physio.hydration;
      hp.thirst = hydration < 40 ? 3 : hydration < 65 ? 2 : 1;
      info.thirst = `Hydratation ${Math.round(hydration)} %`;

      const active = sim.robots && sim.robots.activeAlert;
      alert = active && (active.type === "snake" || active.type === "storm") ? active.type : null;
      info.snake = alert === "snake" ? "CH2019 : serpent détecté" : "CH2019 : périmètre calme";
      if (alert) hp[alert] = Math.min(MAX_HP, hp[alert] + 1);
    } catch {
      /* simulation incomplète : on garde les valeurs par défaut */
    }
    return { hp, info, alert };
  }

  // ---------- État de la partie ----------
  let best = 0;
  try { best = Number(JSON.parse(localStorage.getItem(KEY) || "{}").best) || 0; } catch { /* stockage indisponible */ }
  const saveBest = () => { try { localStorage.setItem(KEY, JSON.stringify({ best })); } catch { /* ignoré */ } };

  let canvas = null;
  let ctx = null;
  let colors = {};
  let state = "ready"; // ready | playing | paused | over
  let raf = 0;
  let lastTs = 0;
  let visible = false;
  let clock = 0;
  let score = 0;
  let lives = START_LIVES;
  let level = 1;
  let combo = 0;
  let bricks = [];
  let caps = [];
  let parts = [];
  let trail = [];
  let ball = null;
  let paddle = null;
  let fx = { wideUntil: 0, slowUntil: 0 };
  let lastAlert = null;
  let legendHtml = "";
  const keys = { left: false, right: false };

  // ---------- Construction d'un niveau ----------
  function buildBricks() {
    const live = readLive();
    const rows = Math.min(3 + level, 6);
    const bw = (W - 2 * MARGIN - GAP * (COLS - 1)) / COLS;
    bricks = [];
    for (let r = 0; r < rows; r += 1) {
      const type = ORDER[r % ORDER.length];
      const hp = Math.min(MAX_HP, live.hp[type] + Math.floor((level - 1) / 2));
      for (let c = 0; c < COLS; c += 1) {
        bricks.push({
          x: MARGIN + c * (bw + GAP),
          y: TOP + r * (BRICK_H + GAP),
          w: bw,
          h: BRICK_H,
          type,
          hp,
          maxHp: hp,
          alive: true
        });
      }
    }
    lastAlert = live.alert;
  }

  function stickBall() {
    ball = { x: paddle.x + paddle.w / 2, y: PADDLE_Y - BALL_R - 1, vx: 0, vy: 0, stuck: true };
    trail = [];
  }

  function reset() {
    score = 0;
    lives = START_LIVES;
    level = 1;
    combo = 0;
    caps = [];
    parts = [];
    fx = { wideUntil: 0, slowUntil: 0 };
    paddle = { x: (W - PADDLE_BASE_W) / 2, w: PADDLE_BASE_W };
    buildBricks();
    stickBall();
    state = "ready";
    setStatus("Partie prête. Touchez l'écran ou appuyez sur Espace pour lancer l'impulsion.");
    syncUi();
    ensureLoop();
    draw();
  }

  // ---------- Vitesse et balle ----------
  function speed() {
    const base = Math.min(470, 250 + 22 * (level - 1));
    return clock < fx.slowUntil ? base * 0.72 : base;
  }

  function normalizeVelocity() {
    const sp = speed();
    const m = Math.hypot(ball.vx, ball.vy) || 1;
    ball.vx = (ball.vx / m) * sp;
    ball.vy = (ball.vy / m) * sp;
    // Évite une trajectoire presque horizontale qui ne finit jamais
    const minVy = sp * 0.28;
    if (Math.abs(ball.vy) < minVy) {
      ball.vy = (ball.vy < 0 ? -1 : 1) * minVy;
      ball.vx = (ball.vx < 0 ? -1 : 1) * Math.sqrt(sp * sp - ball.vy * ball.vy);
    }
  }

  function launch() {
    const angle = (Math.random() - 0.5) * 0.7;
    const sp = speed();
    ball.vx = sp * Math.sin(angle);
    ball.vy = -sp * Math.cos(angle);
    ball.stuck = false;
    state = "playing";
    syncUi();
  }

  // ---------- Mise à jour ----------
  function update(dt) {
    clock += dt;

    // La raquette garde son centre quand elle s'élargit ou rétrécit
    const wantW = clock < fx.wideUntil ? PADDLE_WIDE_W : PADDLE_BASE_W;
    const center = paddle.x + paddle.w / 2;
    paddle.w += (wantW - paddle.w) * Math.min(1, dt * 10);
    paddle.x = center - paddle.w / 2;

    const dir = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    if (dir) paddle.x += dir * 430 * dt;
    paddle.x = clamp(paddle.x, 0, W - paddle.w);

    if (ball.stuck) {
      ball.x = paddle.x + paddle.w / 2;
      ball.y = PADDLE_Y - BALL_R - 1;
    } else {
      moveBall(dt);
    }
    updateCaps(dt);
    updateParts(dt);
  }

  function moveBall(dt) {
    normalizeVelocity();
    const steps = Math.max(1, Math.ceil((speed() * dt) / 3));
    const sdt = dt / steps;
    for (let i = 0; i < steps && !ball.stuck; i += 1) {
      ball.x += ball.vx * sdt;
      ball.y += ball.vy * sdt;
      collideWalls();
      collidePaddle();
      collideBricks();
      if (ball.y - BALL_R > H) {
        loseLife();
        return;
      }
    }
    if (!prefersReducedMotion()) {
      trail.push({ x: ball.x, y: ball.y });
      if (trail.length > 7) trail.shift();
    }
  }

  function collideWalls() {
    if (ball.x < BALL_R) { ball.x = BALL_R; ball.vx = Math.abs(ball.vx); }
    else if (ball.x > W - BALL_R) { ball.x = W - BALL_R; ball.vx = -Math.abs(ball.vx); }
    if (ball.y < BALL_R) { ball.y = BALL_R; ball.vy = Math.abs(ball.vy); }
  }

  function collidePaddle() {
    const overlaps =
      ball.vy > 0 &&
      ball.y + BALL_R >= PADDLE_Y &&
      ball.y - BALL_R <= PADDLE_Y + PADDLE_H &&
      ball.x >= paddle.x - BALL_R &&
      ball.x <= paddle.x + paddle.w + BALL_R;
    if (!overlaps) return;
    const hit = clamp((ball.x - (paddle.x + paddle.w / 2)) / (paddle.w / 2), -1, 1);
    const angle = hit * 1.05; // environ 60° au bord de la raquette
    const sp = speed();
    ball.vx = sp * Math.sin(angle);
    ball.vy = -sp * Math.cos(angle);
    ball.y = PADDLE_Y - BALL_R;
    combo = 0;
    sound("paddle");
    syncUi();
  }

  function collideBricks() {
    for (const b of bricks) {
      if (!b.alive) continue;
      const cx = clamp(ball.x, b.x, b.x + b.w);
      const cy = clamp(ball.y, b.y, b.y + b.h);
      const dx = ball.x - cx;
      const dy = ball.y - cy;
      if (dx * dx + dy * dy > BALL_R * BALL_R) continue;

      if (dx === 0 && dy === 0) {
        ball.vy = -ball.vy;
      } else if (Math.abs(dx) > Math.abs(dy)) {
        ball.vx = dx > 0 ? Math.abs(ball.vx) : -Math.abs(ball.vx);
        ball.x = cx + Math.sign(dx) * BALL_R;
      } else {
        ball.vy = dy > 0 ? Math.abs(ball.vy) : -Math.abs(ball.vy);
        ball.y = cy + Math.sign(dy) * BALL_R;
      }
      hitBrick(b);
      return;
    }
  }

  function hitBrick(b) {
    b.hp -= 1;
    combo += 1;
    if (b.hp > 0) {
      score += 2;
      sound("hit", b.hp);
      syncUi();
      return;
    }
    b.alive = false;
    const multiplier = (1 + Math.min(combo, 5) * 0.2) * (lastAlert === b.type ? 2 : 1);
    score += Math.round(10 * b.maxHp * multiplier);
    spawnParts(b);
    sound("break");
    if (Math.random() < 0.16) {
      const kinds = Object.keys(DROPS);
      caps.push({ x: b.x + b.w / 2, y: b.y + b.h / 2, kind: kinds[Math.floor(Math.random() * kinds.length)] });
    }
    if (!bricks.some((o) => o.alive && o.type === b.type) && bricks.some((o) => o.alive)) {
      setStatus(`Menace ${THREATS[b.type].label} neutralisée.`);
    }
    if (best < score) best = score;
    if (!bricks.some((o) => o.alive)) levelUp();
    syncUi();
  }

  function levelUp() {
    level += 1;
    score += 100 * (level - 1);
    caps = [];
    buildBricks();
    stickBall();
    state = "ready";
    if (best < score) best = score;
    saveBest();
    sound("level");
    setStatus(`Tempête n°${level - 1} franchie. Les briques se régénèrent avec les données du Cockpit.`);
    if (typeof showToast === "function") showToast(`🌪️ Tempête n°${level - 1} franchie`);
    syncUi();
  }

  function loseLife() {
    lives -= 1;
    combo = 0;
    caps = [];
    sound("lose");
    if (navigator.vibrate) navigator.vibrate(40);
    if (lives <= 0) {
      gameOver();
      return;
    }
    stickBall();
    state = "ready";
    setStatus(`Impulsion perdue. Il reste ${lives} vie${lives > 1 ? "s" : ""}.`);
    syncUi();
  }

  function gameOver() {
    state = "over";
    if (best < score) best = score;
    saveBest();
    stopLoop();
    setStatus(`Partie terminée : ${score} points, tempête n°${level}. Touchez l'écran pour rejouer.`);
    syncUi();
    draw();
  }

  // ---------- Bonus qui tombent ----------
  function updateCaps(dt) {
    caps = caps.filter((c) => {
      c.y += 120 * dt;
      const caught =
        c.y + 10 >= PADDLE_Y && c.y - 10 <= PADDLE_Y + PADDLE_H &&
        c.x >= paddle.x - 10 && c.x <= paddle.x + paddle.w + 10;
      if (caught) {
        applyDrop(c.kind);
        return false;
      }
      return c.y < H + 20;
    });
  }

  function applyDrop(kind) {
    if (kind === "water") {
      if (lives < MAX_LIVES) lives += 1; else score += 50;
    } else if (kind === "battery") {
      fx.wideUntil = clock + 10;
    } else {
      fx.slowUntil = clock + 8;
    }
    sound("power");
    setStatus(DROPS[kind].label);
    syncUi();
  }

  // ---------- Particules de sable ----------
  function spawnParts(b) {
    if (prefersReducedMotion()) return;
    for (let i = 0; i < 8; i += 1) {
      parts.push({
        x: b.x + b.w / 2,
        y: b.y + b.h / 2,
        vx: (Math.random() - 0.5) * 140,
        vy: (Math.random() - 0.7) * 120,
        life: 0.5 + Math.random() * 0.3,
        type: b.type
      });
    }
    if (parts.length > 120) parts.splice(0, parts.length - 120);
  }

  function updateParts(dt) {
    parts = parts.filter((p) => {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 260 * dt;
      return p.life > 0;
    });
  }

  // ---------- Sons (Web Audio de l'application, coupés par le bouton son) ----------
  function sound(kind, n = 1) {
    if (typeof NamibAudio === "undefined") return;
    const t = (f, o, d, type = "triangle", v = 0.09) => NamibAudio.tone(f, o, d, type, v);
    if (kind === "paddle") t(300, 0, 0.05, "square", 0.07);
    else if (kind === "hit") t(430 + n * 60, 0, 0.05);
    else if (kind === "break") { t(700, 0, 0.06); t(940, 0.05, 0.07); }
    else if (kind === "lose") { t(220, 0, 0.2, "sawtooth", 0.1); t(160, 0.12, 0.25, "sawtooth", 0.1); }
    else if (kind === "power") { t(880, 0, 0.08); t(1320, 0.08, 0.1); }
    else if (kind === "level") [520, 660, 880, 1100].forEach((f, i) => t(f, i * 0.09, 0.12));
  }

  // ---------- Dessin ----------
  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
    colors = {
      bg: v("--radar-bg", "#080c12"),
      grid: v("--radar-grid", "rgba(56,189,248,0.22)"),
      dune: v("--bg-elevated", "#1f2630"),
      text: v("--text-primary", "#f3f6fa"),
      muted: v("--text-secondary", "#9aa6b8"),
      surface: v("--bg-surface", "#161b22"),
      accent: v("--accent", "#ff7a1a"),
      cyan: v("--cyan", "#38bdf8"),
      heat: v("--danger", "#ef4444"),
      storm: v("--cyan", "#38bdf8"),
      snake: v("--ok", "#22c55e"),
      thirst: v("--warn", "#f59e0b")
    };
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

  const EMOJI_FONT = "system-ui, 'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', sans-serif";

  function draw() {
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = colors.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 40) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let y = 0; y <= H; y += 40) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();

    // Dune au fond
    ctx.fillStyle = colors.dune;
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 10) ctx.lineTo(x, H - 14 + Math.sin(x / 38) * 6);
    ctx.lineTo(W, H);
    ctx.fill();

    drawBricks();

    for (const p of parts) {
      ctx.globalAlpha = clamp(p.life * 2, 0, 1);
      ctx.fillStyle = colors[p.type];
      ctx.fillRect(p.x - 1.5, p.y - 1.5, 3, 3);
    }
    ctx.globalAlpha = 1;

    drawCaps();
    drawPaddle();
    drawBall();
    drawOverlay();
  }

  function drawBricks() {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const b of bricks) {
      if (!b.alive) continue;
      const col = colors[b.type];
      const isAlert = lastAlert === b.type;
      ctx.globalAlpha = 0.4 + 0.6 * (b.hp / b.maxHp);
      ctx.fillStyle = col;
      roundRect(b.x, b.y, b.w, b.h, 5);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.lineWidth = isAlert ? 3 : 1.5;
      ctx.strokeStyle = isAlert ? colors.text : col;
      ctx.stroke();

      ctx.font = `13px ${EMOJI_FONT}`;
      ctx.fillStyle = colors.text;
      ctx.fillText(THREATS[b.type].icon, b.x + b.w / 2, b.y + 9);

      ctx.fillStyle = colors.text;
      const pipsW = b.hp * 5 - 2;
      for (let i = 0; i < b.hp; i += 1) {
        ctx.fillRect(b.x + b.w / 2 - pipsW / 2 + i * 5, b.y + b.h - 6, 3, 3);
      }
    }
  }

  function drawCaps() {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const c of caps) {
      ctx.fillStyle = colors.surface;
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(c.x, c.y, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.font = `12px ${EMOJI_FONT}`;
      ctx.fillStyle = colors.text;
      ctx.fillText(DROPS[c.kind].icon, c.x, c.y + 1);
    }
  }

  function drawPaddle() {
    ctx.fillStyle = colors.accent;
    roundRect(paddle.x, PADDLE_Y, paddle.w, PADDLE_H, 5);
    ctx.fill();
    ctx.fillStyle = colors.text;
    ctx.beginPath();
    ctx.arc(paddle.x + 10, PADDLE_Y + PADDLE_H, 4, 0, Math.PI * 2);
    ctx.arc(paddle.x + paddle.w - 10, PADDLE_Y + PADDLE_H, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = colors.cyan;
    ctx.beginPath();
    ctx.arc(paddle.x + paddle.w / 2, PADDLE_Y - 1, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawBall() {
    if (!ball) return;
    trail.forEach((p, i) => {
      ctx.globalAlpha = (i / trail.length) * 0.35;
      ctx.fillStyle = colors.cyan;
      ctx.beginPath();
      ctx.arc(p.x, p.y, BALL_R * (i / trail.length), 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    ctx.shadowColor = colors.cyan;
    ctx.shadowBlur = 10;
    ctx.fillStyle = colors.cyan;
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, BALL_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  function pill(text, y) {
    ctx.font = `700 14px ${EMOJI_FONT}`;
    const w = ctx.measureText(text).width + 24;
    ctx.fillStyle = colors.surface;
    ctx.globalAlpha = 0.9;
    roundRect(W / 2 - w / 2, y - 15, w, 30, 15);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = colors.text;
    ctx.fillText(text, W / 2, y);
  }

  function drawOverlay() {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (state === "ready") {
      pill("Touchez ou Espace : lancer", H - 84);
    } else if (state === "paused" || state === "over") {
      ctx.fillStyle = colors.bg;
      ctx.globalAlpha = 0.75;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
      ctx.fillStyle = colors.text;
      ctx.font = `800 30px ${EMOJI_FONT}`;
      ctx.fillText(state === "paused" ? "Pause" : "Partie terminée", W / 2, H / 2 - 22);
      ctx.font = `700 16px ${EMOJI_FONT}`;
      ctx.fillStyle = colors.muted;
      ctx.fillText(
        state === "paused" ? "Touchez ou Espace pour reprendre" : `${score} points · tempête n°${level}`,
        W / 2,
        H / 2 + 12
      );
      if (state === "over") ctx.fillText("Touchez pour rejouer", W / 2, H / 2 + 38);
    }
  }

  // ---------- Boucle ----------
  function ensureLoop() {
    if (raf || !visible || document.hidden) return;
    if (state !== "ready" && state !== "playing") return;
    raf = requestAnimationFrame(frame);
  }

  function stopLoop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    lastTs = 0;
  }

  function frame(ts) {
    raf = 0;
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.033, (ts - lastTs) / 1000);
    lastTs = ts;

    // Alerte vitale « homme mort » ouverte : le jeu s'efface devant elle
    const dm = $("deadman-modal");
    if (state === "playing" && dm && !dm.hidden) {
      pause();
      return;
    }
    update(dt);
    draw();
    ensureLoop();
  }

  function pause() {
    if (state !== "playing") return;
    state = "paused";
    if (best < score) best = score;
    saveBest();
    stopLoop();
    setStatus("Partie en pause.");
    syncUi();
    draw();
  }

  function resume() {
    if (state !== "paused") return;
    state = ball.stuck ? "ready" : "playing";
    setStatus("");
    syncUi();
    ensureLoop();
    draw();
  }

  function primaryAction() {
    if (state === "over") reset();
    else if (state === "paused") resume();
    else if (state === "ready") launch();
  }

  // ---------- Interface ----------
  function setStatus(msg) {
    const el = $("bt-status");
    if (el) el.textContent = msg;
  }

  function syncUi() {
    if (!canvas) return;
    $("bt-score").textContent = String(score);
    $("bt-best").textContent = String(Math.max(best, score));
    $("bt-lives").textContent = `♥ ${lives}`;
    $("bt-level").textContent = String(level);
    $("bt-combo").textContent = combo > 1 ? `×${combo}` : "-";

    const labels = {
      ready: ["PRÊT", "▶ Lancer"],
      playing: ["EN JEU", "⏸ Pause"],
      paused: ["PAUSE", "▶ Reprendre"],
      over: ["TERMINÉ", "↻ Rejouer"]
    };
    $("bt-badge").textContent = labels[state][0];
    $("bt-toggle").textContent = labels[state][1];
    canvas.classList.toggle("is-playing", state === "playing");
  }

  function refreshLegend(live) {
    const ul = $("bt-legend");
    if (!ul) return;
    const html = ORDER.map((t) => {
      const hp = Math.min(MAX_HP, live.hp[t] + Math.floor((level - 1) / 2));
      return `<li class="bt-leg${live.alert === t ? " is-alert" : ""}" style="--c: var(${THREATS[t].cssVar})">
        <span class="bt-leg-ico" aria-hidden="true">${THREATS[t].icon}</span>
        <span class="bt-leg-txt"><b>${THREATS[t].label}</b><small>${live.info[t]}</small></span>
        <span class="bt-leg-hp" aria-label="Solidité ${hp} sur ${MAX_HP}">${"■".repeat(hp)}${"□".repeat(MAX_HP - hp)}</span>
      </li>`;
    }).join("");
    if (html !== legendHtml) {
      legendHtml = html;
      ul.innerHTML = html;
    }
    const liveLine = $("bt-live");
    liveLine.textContent = live.alert
      ? `Alerte en cours : ${THREATS[live.alert].label.toLowerCase()}. Les briques ${THREATS[live.alert].label} sont renforcées et rapportent le double.`
      : "Aucune alerte en cours. Lancez un scénario du mode Démo (serpent, orage) pendant la partie : la rangée correspondante se renforce en direct.";
  }

  function reinforce(type) {
    for (const b of bricks) {
      if (b.alive && b.type === type) {
        b.hp = Math.min(MAX_HP, b.hp + 1);
        b.maxHp = Math.max(b.maxHp, b.hp);
      }
    }
    setStatus(`Alerte réelle : ${THREATS[type].label.toLowerCase()}. Les briques ${THREATS[type].label} se renforcent.`);
  }

  // Resynchronisation avec la simulation, une fois par seconde
  function syncLive() {
    const live = readLive();
    if (live.alert !== lastAlert) {
      if (live.alert) reinforce(live.alert);
      lastAlert = live.alert;
      if (state !== "playing") draw();
    }
    refreshLegend(live);
  }

  function inject() {
    const screen = $("screen-cockpit");
    if (!screen) return false;

    const card = document.createElement("article");
    card.className = "card bt-card";
    card.id = "brise-card";
    card.setAttribute("aria-labelledby", "bt-title");
    card.innerHTML = `
      <div class="card-top">
        <div><span class="mini-kicker">MINI-JEU · DÉFI CAPGEMINI</span><h3 id="bt-title">🧱 Brise-Tempête</h3></div>
        <span class="badge" id="bt-badge">PRÊT</span>
      </div>
      <p class="card-desc">Le CH2019 envoie une impulsion, le QrX16 la renvoie. Cassez les menaces du Namib avant qu'elles ne vous rattrapent. Leur solidité vient des données du Cockpit en direct.</p>
      <div class="bt-layout">
        <div class="bt-stage">
          <canvas id="bt-canvas" class="bt-canvas" tabindex="0" role="application"
            aria-label="Zone de jeu Brise-Tempête. Flèches gauche et droite, ou glissez le doigt, pour déplacer le QrX16. Espace pour lancer ou mettre en pause."></canvas>
        </div>
        <div class="bt-side">
          <div class="bt-hud">
            <div class="mini-stat"><span class="mini-stat-label">SCORE</span><strong class="mini-stat-val" id="bt-score">0</strong></div>
            <div class="mini-stat"><span class="mini-stat-label">MEILLEUR</span><strong class="mini-stat-val" id="bt-best">0</strong></div>
            <div class="mini-stat"><span class="mini-stat-label">VIES</span><strong class="mini-stat-val" id="bt-lives">♥ 3</strong></div>
            <div class="mini-stat"><span class="mini-stat-label">TEMPÊTE</span><strong class="mini-stat-val" id="bt-level">1</strong></div>
            <div class="mini-stat"><span class="mini-stat-label">SÉRIE</span><strong class="mini-stat-val" id="bt-combo">-</strong></div>
          </div>
          <div class="quick-actions-row">
            <button type="button" class="btn-tactical btn-primary" id="bt-toggle">▶ Lancer</button>
            <button type="button" class="btn-tactical" id="bt-restart">↺ Nouvelle partie</button>
          </div>
          <p class="bt-status" id="bt-status" role="status" aria-live="polite"></p>
          <ul class="bt-legend" id="bt-legend" aria-label="Solidité des briques selon les données du Cockpit"></ul>
          <p class="bt-live" id="bt-live"></p>
          <details class="bt-help">
            <summary>Commandes et bonus</summary>
            <p>Souris ou doigt : glissez sur la zone de jeu. Clavier : flèches ou Q / D, Espace pour lancer ou pause.</p>
            <p>Bonus qui tombent : 💧 une vie en plus, 🔋 raquette élargie, 📡 balle ralentie. Enchaînez les briques sans toucher la raquette pour augmenter votre série.</p>
          </details>
        </div>
      </div>`;
    screen.appendChild(card);

    // Raccourci depuis l'en-tête du Cockpit
    const header = screen.querySelector(".screen-header");
    if (header) {
      const jump = document.createElement("button");
      jump.type = "button";
      jump.className = "btn-tactical bt-jump";
      jump.textContent = "🎮 Jouer à Brise-Tempête";
      jump.addEventListener("click", () => {
        card.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
        $("bt-canvas").focus({ preventScroll: true });
      });
      header.appendChild(jump);
    }
    return true;
  }

  function bindEvents() {
    const pointerX = (e) => {
      const r = canvas.getBoundingClientRect();
      return (e.clientX - r.left) * (W / r.width);
    };
    const movePaddle = (x) => {
      paddle.x = clamp(x - paddle.w / 2, 0, W - paddle.w);
      if (state !== "playing" && state !== "ready") draw();
    };

    canvas.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse" || e.buttons) movePaddle(pointerX(e));
    });
    canvas.addEventListener("pointerdown", (e) => {
      canvas.focus({ preventScroll: true });
      movePaddle(pointerX(e));
      primaryAction();
      try { canvas.setPointerCapture(e.pointerId); } catch { /* ignoré */ }
    });

    canvas.addEventListener("keydown", (e) => {
      const k = e.key.toLowerCase();
      if (k === "arrowleft" || k === "q" || k === "a") keys.left = true;
      else if (k === "arrowright" || k === "d") keys.right = true;
      else if (k === " " || k === "enter") {
        if (state === "playing") pause(); else primaryAction();
      } else if (k === "p" || k === "escape") pause();
      else return;
      e.preventDefault();
    });
    canvas.addEventListener("keyup", (e) => {
      const k = e.key.toLowerCase();
      if (k === "arrowleft" || k === "q" || k === "a") keys.left = false;
      else if (k === "arrowright" || k === "d") keys.right = false;
    });
    canvas.addEventListener("blur", () => { keys.left = false; keys.right = false; });

    $("bt-toggle").addEventListener("click", () => { if (state === "playing") pause(); else primaryAction(); });
    $("bt-restart").addEventListener("click", reset);

    // Le jeu se met en pause dès qu'il n'est plus visible
    if ("IntersectionObserver" in window) {
      new IntersectionObserver((entries) => {
        visible = entries[0].isIntersecting;
        if (visible) { ensureLoop(); draw(); } else { pause(); stopLoop(); }
      }).observe(canvas);
    } else {
      visible = true;
    }
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { pause(); stopLoop(); } else { ensureLoop(); }
    });

    // Couleurs synchronisées avec le thème Nuit / Soleil
    new MutationObserver(() => { readColors(); draw(); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }

  function start() {
    if (!inject()) return;
    canvas = $("bt-canvas");
    ctx = canvas.getContext("2d");
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    readColors();
    bindEvents();
    reset();
    syncLive();
    setInterval(syncLive, 1000);
  }

  // Petit accès pour les tests et la démo
  window.NamibBrickBreaker = {
    get state() { return state; },
    pause,
    restart: reset
  };

  document.addEventListener("DOMContentLoaded", start);
})();
