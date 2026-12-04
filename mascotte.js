/* =========================================================
   NAMIB-OS — Défi 4 (CESI Arras) : « Mirage », mascotte d'interface
   Un visage pixel 1-bit (menthe sur noir) qui lit l'état réel de l'app
   (NamibSim, alertes, navigation) et ne parle que quand ça sert.

   - Contrôle : niveau d'intrusion 1-3, mode Clippy, silence, réduction.
     Tout est mémorisé dans localStorage (clé namib_mascotte_v1).
   - Accessibilité : clavier (Alt+M, Échap), texte seul (aucun son),
     prefers-reduced-motion respecté (pas de clignement ni de glitch).
   - Aucune IA, aucune API : règles contextuelles locales.
   ========================================================= */
(function initMascotte() {
  "use strict";

  const KEY = "namib_mascotte_v1";
  const W = 48;
  const H = 24;
  const INK = "#c9ffe8";

  const LEVELS = {
    1: { label: "Discrète", cooldown: 60000, idle: 60000, tips: "never" },
    2: { label: "Normale", cooldown: 25000, idle: 30000, tips: "first" },
    3: { label: "Bavarde", cooldown: 10000, idle: 20000, tips: "always" }
  };
  const CLIPPY = { cooldown: 4000, idle: 8000, repeat: 15000 };
  const BLOCKING_IDS = ["deadman-modal", "scanner-modal", "crisis-modal", "demo-drawer"];

  // ---------- Réglages persistants ----------
  const defaults = { level: 2, clippy: false, muted: false, minimized: false, introSeen: false };
  let cfg = { ...defaults };
  try { cfg = { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { /* stockage indisponible */ }
  cfg.level = LEVELS[cfg.level] ? Number(cfg.level) : 2;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch { /* ignoré */ } };

  const mql = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  const reduced = () => Boolean(mql.matches);
  const sim = () => window.NamibSim;
  const $ = (id) => document.getElementById(id);

  // =========================================================
  // 1. Visage pixel
  // =========================================================
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext("2d");
  const buf = document.createElement("canvas");
  buf.width = W;
  buf.height = H;
  const bctx = buf.getContext("2d");

  const EXPR = {
    neutral: { l: { open: 1 }, r: { open: 1 }, mouth: "zig" },
    happy: { l: { open: 1, bottom: 2 }, r: { open: 1, bottom: 2 }, mouth: "tri" },
    laugh: { l: { open: 0.8, bottom: 3 }, r: { open: 0.8, bottom: 3 }, mouth: "tri" },
    alert: { l: { open: 0.85, slant: 3 }, r: { open: 0.85, slant: 3 }, mouth: "zig" },
    surprised: { l: { open: 1, wide: true }, r: { open: 1, wide: true }, mouth: "small" },
    sleepy: { l: { open: 0.3 }, r: { open: 0.3 }, mouth: "wave" },
    suspicious: { l: { open: 0.55, dx: -1 }, r: { open: 1, dx: -1 }, mouth: "wave" },
    wink: { l: { open: 1 }, r: { wink: true }, mouth: "skew" },
    glitch: { l: { open: 1 }, r: { open: 1 }, mouth: "zig", glitch: 0.6 }
  };

  let expr = "neutral";
  let blink = false;
  let animating = false;
  let exprTimer = null;

  const px = (x, y) => ctx.fillRect(Math.round(x), Math.round(y), 1, 1);

  function ellipse(cx, cy, rx, ry, fn) {
    for (let y = -ry; y <= ry; y++) {
      for (let x = -rx; x <= rx; x++) {
        if ((x * x) / (rx * rx) + (y * y) / (ry * ry) <= 1.05) fn(cx + x, cy + y, x, y);
      }
    }
  }

  function drawEye(cx, cy, p, innerDir) {
    const rx = p.wide ? 7 : 6;
    const ry = p.wide ? 5 : 4;

    ctx.fillStyle = "#000";
    ellipse(cx, cy, rx, ry, px);

    if (p.wink) {
      ctx.fillStyle = INK;
      ellipse(cx, cy, rx, ry, px);
      ctx.fillStyle = "#000";
      for (let x = -rx; x <= rx; x++) if (x % 3 !== 0) px(cx + x, cy);
      return;
    }

    // Pupille tramée + fente
    const ox = cx + (p.dx || 0);
    const oy = cy + (p.dy || 0);
    ctx.fillStyle = INK;
    ellipse(ox, oy, p.wide ? 3 : 4, p.wide ? 2 : 3, (x, y) => { if ((x + y) % 2 === 0) px(x, y); });
    ctx.fillStyle = "#000";
    const slit = p.wide ? 1 : 2;
    for (let y = -slit; y <= slit; y++) px(ox, oy + y);

    // Paupières : haut (ouverture + inclinaison) et bas
    const open = p.open === undefined ? 1 : p.open;
    ctx.fillStyle = INK;
    for (let x = -rx; x <= rx; x++) {
      const inner = (x * innerDir + rx) / (2 * rx);
      const topRows = Math.round((1 - open) * (2 * ry + 1) + (p.slant || 0) * inner);
      for (let y = 0; y < topRows; y++) px(cx + x, cy - ry + y);
      for (let y = 0; y < (p.bottom || 0); y++) px(cx + x, cy + ry - y);
    }
  }

  function drawMouth(kind) {
    ctx.fillStyle = INK;
    if (kind === "zig") {
      for (let i = 0; i < 15; i++) px(17 + i, 19 + (Math.floor(i / 2) % 2));
    } else if (kind === "wave") {
      for (let i = 0; i < 9; i++) px(20 + i, 20 + (Math.floor(i / 2) % 2));
    } else if (kind === "tri") {
      for (let r = 0; r < 5; r++) ctx.fillRect(24 - (5 - r) + 1, 18 + r, (5 - r) * 2 - 1, 1);
    } else if (kind === "small") {
      for (let r = 0; r < 3; r++) ctx.fillRect(24 - (3 - r) + 1, 18 + r, (3 - r) * 2 - 1, 1);
    } else if (kind === "skew") {
      for (let i = 0; i < 13; i++) px(19 + i, 19 + Math.floor(i / 5));
    }
  }

  function glitchFx(k) {
    bctx.clearRect(0, 0, W, H);
    bctx.drawImage(cv, 0, 0);
    const bands = Math.round(2 + k * 6);
    for (let i = 0; i < bands; i++) {
      const y = Math.floor(Math.random() * H);
      const h = 1 + Math.floor(Math.random() * 3);
      const dx = Math.round((Math.random() - 0.5) * 12 * k);
      ctx.fillStyle = "#000";
      ctx.fillRect(0, y, W, h);
      ctx.drawImage(buf, 0, y, W, h, dx, y, W, h);
    }
    ctx.fillStyle = INK;
    for (let i = 0; i < k * 14; i++) px(Math.random() * W, Math.random() * H);
  }

  function drawFace() {
    const e = EXPR[expr] || EXPR.neutral;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);

    // Masque trapézoïdal avec encoche en V
    ctx.fillStyle = INK;
    for (let y = 2; y <= 15; y++) {
      const k = Math.floor((y - 2) * 0.25);
      ctx.fillRect(2 + k, y, W - 4 - 2 * k, 1);
    }
    ctx.fillStyle = "#000";
    for (let y = 2; y <= 9; y++) {
      const hw = Math.round(4 - (y - 2) * 0.5);
      ctx.fillRect(24 - hw, y, hw * 2, 1);
    }

    const closed = (p) => (blink && !p.wink ? { ...p, open: 0.1 } : p);
    drawEye(14, 10, closed(e.l), 1);
    drawEye(34, 10, closed(e.r), -1);
    drawMouth(e.mouth);
    if (e.glitch) glitchFx(e.glitch);
  }

  function collapse(p) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = INK;
    const len = Math.max(1, Math.round(H * (1 - p)));
    const y0 = Math.floor((H - len) / 2);
    let x = 24;
    for (let y = y0; y < y0 + len; y++) {
      if (Math.random() < 0.3) x += Math.random() < 0.5 ? -1 : 1;
      px(x, y);
    }
    for (let i = 0; i < 6; i++) px(Math.random() * W, Math.random() * H);
  }

  // Disparition / apparition façon signal qui se brouille puis s'éteint
  function animate(direction, done) {
    if (reduced()) { done && done(); return; }
    animating = true;
    const start = performance.now();
    const D = 700;
    (function frame(now) {
      const k = Math.min(1, (now - start) / D);
      const t = direction === "out" ? k : 1 - k;
      if (t < 0.5) { drawFace(); glitchFx(t * 2); }
      else if (t < 0.92) collapse((t - 0.5) / 0.42);
      else { ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H); }
      if (k < 1) requestAnimationFrame(frame);
      else { animating = false; drawFace(); done && done(); }
    })(start);
  }

  function setExpr(name, revertMs) {
    expr = EXPR[name] ? name : "neutral";
    clearTimeout(exprTimer);
    if (revertMs) exprTimer = setTimeout(() => setExpr("neutral"), revertMs);
    if (!animating) drawFace();
  }

  let blinkTimer = null;
  function scheduleBlink() {
    clearTimeout(blinkTimer);
    if (reduced()) return;
    blinkTimer = setTimeout(() => {
      if (!animating && !document.hidden) {
        blink = true;
        drawFace();
        setTimeout(() => { blink = false; if (!animating) drawFace(); }, 130);
      }
      scheduleBlink();
    }, 2500 + Math.random() * 3500);
  }

  // =========================================================
  // 2. Interface (bulle, réglages, visage)
  // =========================================================
  let root = null;
  const ui = {};
  let lastSpoke = 0;
  let lastMsg = null;
  let pending = null;
  let hideTimer = null;
  const visited = new Set();

  function build() {
    root = document.createElement("section");
    root.id = "mascotte";
    root.className = "mq";
    root.setAttribute("aria-label", "Mirage, assistante d'interface");
    root.innerHTML = `
      <p class="mq-sr" id="mq-sr" role="status" aria-live="polite"></p>
      <div class="mq-bubble" id="mq-bubble" hidden>
        <p class="mq-title" id="mq-title"></p>
        <p class="mq-text" id="mq-text"></p>
        <div class="mq-actions">
          <button type="button" class="btn-tactical btn-primary" id="mq-action" hidden></button>
          <button type="button" class="btn-tactical" id="mq-dismiss">Compris</button>
        </div>
      </div>
      <div class="mq-panel" id="mq-panel" role="group" aria-labelledby="mq-panel-title" hidden>
        <h3 class="mq-title" id="mq-panel-title">Mirage · réglages</h3>
        <label class="mq-lbl" for="mq-level">Niveau d'intrusion : <output id="mq-level-out"></output></label>
        <input type="range" id="mq-level" min="1" max="3" step="1" />
        <div class="mq-scale" aria-hidden="true"><span>discrète</span><span>bavarde</span></div>
        <label class="mq-check"><input type="checkbox" id="mq-clippy" /> Mode Clippy (volontairement insistant)</label>
        <label class="mq-check"><input type="checkbox" id="mq-mute" /> Silence (aucune bulle automatique)</label>
        <p class="mq-note">Même en silence, un point orange signale une alerte critique. Raccourci : Alt+M. Échap ferme la bulle.</p>
        <div class="mq-actions">
          <button type="button" class="btn-tactical" id="mq-min">Réduire</button>
          <button type="button" class="btn-tactical" id="mq-close-panel">Fermer</button>
        </div>
      </div>
      <div class="mq-dock">
        <button type="button" class="mq-gear" id="mq-gear" aria-expanded="false" aria-controls="mq-panel" aria-label="Réglages de Mirage">⚙</button>
        <button type="button" class="mq-face" id="mq-face"></button>
      </div>`;
    document.body.appendChild(root);

    [
      "sr", "bubble", "title", "text", "action", "dismiss", "panel", "level", "level-out",
      "clippy", "mute", "min", "close-panel", "gear", "face"
    ].forEach((id) => { ui[id] = $("mq-" + id); });
    ui.face.appendChild(cv);
  }

  function applyLayout() {
    root.classList.toggle("is-min", cfg.minimized);
    root.classList.toggle("is-muted", cfg.muted);
    root.classList.toggle("is-clippy", cfg.clippy);
    ui.face.setAttribute(
      "aria-label",
      cfg.minimized
        ? "Mirage est réduite. Activer pour la rappeler"
        : "Mirage : obtenir de l'aide sur cet écran"
    );
    ui.gear.hidden = cfg.minimized;
    ui.level.value = String(cfg.level);
    ui.level.setAttribute("aria-valuetext", LEVELS[cfg.level].label);
    ui["level-out"].textContent = LEVELS[cfg.level].label;
    ui.clippy.checked = cfg.clippy;
    ui.mute.checked = cfg.muted;
  }

  const blockingOpen = () => BLOCKING_IDS.some((id) => { const el = $(id); return el && !el.hidden; });
  const cooldown = () => (cfg.clippy ? CLIPPY.cooldown : LEVELS[cfg.level].cooldown);
  const setBadge = (on) => root.classList.toggle("has-alert", on);

  function hideBubble() {
    clearTimeout(hideTimer);
    ui.bubble.hidden = true;
    setExpr("neutral");
  }

  function armHide(ms) {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideBubble, ms);
  }

  function show(msg, sticky) {
    ui.title.textContent = msg.title || "Mirage";
    ui.text.textContent = msg.text;
    ui.bubble.classList.toggle("is-critical", Boolean(sticky));
    if (msg.action) {
      ui.action.hidden = false;
      ui.action.textContent = msg.action.label;
      ui.action.onclick = () => { try { msg.action.run(); } catch { /* cible absente */ } hideBubble(); };
    } else {
      ui.action.hidden = true;
      ui.action.onclick = null;
    }
    ui.bubble.hidden = false;
    ui.sr.textContent = "";
    setTimeout(() => { ui.sr.textContent = `${msg.title || "Mirage"}. ${msg.text}`; }, 30);
    setExpr(msg.expr || "neutral");
    lastSpoke = Date.now();
    lastMsg = msg;
    pending = null;
    setBadge(false);
    if (sticky) clearTimeout(hideTimer);
    else armHide(cfg.clippy ? 22000 : 16000);
  }

  // priority : "critical" | "error" | "tip" | "idle" | "event"
  function say(msg, { priority = "event", manual = false } = {}) {
    if (!msg || !root) return;
    if (!manual) {
      if (blockingOpen()) return;
      if (cfg.muted || cfg.minimized) {
        if (priority === "critical") { pending = msg; lastMsg = msg; setBadge(true); }
        return;
      }
      if (priority === "event" && Date.now() - lastSpoke < cooldown()) return;
    }
    show(msg, priority === "critical");
  }

  // =========================================================
  // 3. Contenu contextuel
  // =========================================================
  const currentScreen = () => {
    const s = document.querySelector(".screen.is-active");
    return s ? s.id.replace("screen-", "") : "cockpit";
  };
  const click = (id) => { const el = $(id); if (el) el.click(); };
  const goTo = (screen) => () => { if (typeof window.navigateTo === "function") window.navigateTo(screen); };
  const drinkAction = { label: "Boire maintenant", run: () => click("btn-drink-water") };
  const capitalise = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  function tipFor(screen) {
    const s = sim();
    if (screen === "cockpit" && s) {
      const r = s.computeHeatstrokeRisk();
      const hydro = Math.round(s.physio.hydration);
      const decision = capitalise(r.decision.toLowerCase());
      if (r.level === "danger") {
        return {
          expr: "alert",
          title: `Chaleur : ${r.score}/100`,
          text: `${decision}. ` + (hydro < 70 ? `Ton hydratation est à ${hydro} % : bois d'abord.` : "Reste à l'abri et réévalue à l'aube."),
          action: hydro < 70 ? drinkAction : null
        };
      }
      if (r.level === "warn") {
        return {
          expr: "suspicious",
          title: `Vigilance : ${r.score}/100`,
          text: "Départ possible avant 9 h 30 seulement, avec une pause à l'ombre toutes les 30 min.",
          action: hydro < 70 ? drinkAction : null
        };
      }
      return { expr: "happy", title: `Conditions favorables : ${r.score}/100`, text: "Fenêtre thermique ouverte. Je surveille les constantes pour toi." };
    }
    if (screen === "checklist") {
      const ko = Number((($("raid-stat-ko") || {}).textContent || "").trim());
      if (ko > 0) {
        return {
          expr: "suspicious",
          title: "Paquetage incomplet",
          text: `${ko} point${ko > 1 ? "s" : ""} bloque${ko > 1 ? "nt" : ""} le départ. Je t'emmène à la liste du matériel.`,
          action: { label: "Voir lesquels", run: () => { const el = $("raid-gear-list"); if (el) el.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" }); } }
        };
      }
      return { expr: "happy", title: "Check-list", text: "Coche les protocoles du camp, puis vérifie le paquetage avant la sortie." };
    }
    if (screen === "robots") {
      return { expr: "neutral", title: "Flotte robotique", text: "QrX16 porte ton matériel et peut t'extraire vers le camp. CH2019 surveille le périmètre. En cas d'alerte, je te propose l'action adaptée." };
    }
    if (screen === "starcommand") {
      return { expr: "neutral", title: "Star Command", text: "Sans activité de ta part, une vérification de conscience se lance, puis une alerte vitale. Touche l'écran pour répondre." };
    }
    if (screen === "dispatcher") {
      return { expr: "neutral", title: "Poste Standardiste", text: "Ici le QG suit l'incident, son protocole et la messagerie avec l'explorateur." };
    }
    return null;
  }

  function alertMessage(a) {
    const go = { label: "Voir l'alerte", run: () => click("btn-alert-action") };
    if (a.type === "snake") {
      return { expr: "surprised", title: "Serpent détecté", text: "Ne bouge pas, recule lentement. Je peux lancer la dissuasion du CH2019.", action: { label: "Dissuasion CH2019", run: go.run } };
    }
    if (a.type === "storm") {
      return { expr: "surprised", title: "Orage imminent", text: "Évite les arbres isolés et les crêtes. Repli vers le camp recommandé.", action: { label: "Repli vers le camp", run: go.run } };
    }
    return { expr: "alert", title: a.title || "Alerte", text: a.detail || "Une alerte critique est active.", action: go };
  }

  const QUIPS = [
    "On dirait que vous essayez de survivre dans le Namib. Besoin d'aide ?",
    "Astuce : l'ombre existe, et elle est gratuite.",
    "Vous avez pensé à boire ? Je dis ça, je dis rien.",
    "Je peux vous expliquer cet écran. Ou rester là, très fort, en silence.",
    "Rappel : 47 °C dans l'air, +70 °C au sol. Le sable ne fait pas de cadeau."
  ];
  let quipIdx = 0;
  const nextQuip = () => ({ expr: quipIdx % 2 ? "wink" : "happy", title: "Mirage (mode Clippy)", text: QUIPS[quipIdx++ % QUIPS.length] });

  // =========================================================
  // 4. Détection des situations
  // =========================================================
  function onNavigate(screen, opts) {
    if (opts && opts.silent) return;
    resetIdle();
    if (!ui.bubble.hidden && !ui.bubble.classList.contains("is-critical")) hideBubble();
    if (cfg.clippy) { say(nextQuip(), { priority: "tip" }); return; }
    const mode = LEVELS[cfg.level].tips;
    if (mode === "never") return;
    if (mode === "first" && visited.has(screen)) return;
    visited.add(screen);
    setTimeout(() => say(tipFor(screen), { priority: "tip" }), 350);
  }

  function onToast(message, variant) {
    const s = sim();
    const active = s && s.robots && s.robots.activeAlert;
    if (variant === "danger") {
      if (active && message === active.title) return;
      if (/eau/i.test(message)) {
        say({
          expr: "alert",
          title: "Plus d'eau",
          text: "Réserve épuisée : cherche de l'ombre, limite l'effort et préviens le QG.",
          action: { label: "Prévenir Star Command", run: goTo("starcommand") }
        }, { priority: "error" });
      } else if (cfg.level >= 3 || cfg.clippy) {
        say({ expr: "surprised", title: "Un souci", text: message }, { priority: "error" });
      }
      return;
    }
    if (cfg.level < 2 && !cfg.clippy) return;
    if (/valid[ée]+ à 100/i.test(message)) {
      say({ expr: "laugh", title: "Camp à 100 %", text: "Protocoles validés. Tu peux souffler… trente secondes." }, { priority: "event" });
    } else if (/Hydratation \+/i.test(message) && s) {
      say({ expr: "happy", title: "Bien joué", text: `Hydratation à ${Math.round(s.physio.hydration)} %. Continue par petites quantités.` }, { priority: "event" });
    }
  }

  let lastAlertKey = "";
  let lastHeat;
  let lastKo;

  function poll() {
    const s = sim();
    if (!s || !root) return;

    const a = s.robots && s.robots.activeAlert;
    const key = a ? `${a.type}|${a.title}` : "";
    if (key && key !== lastAlertKey) say(alertMessage(a), { priority: "critical" });
    if (!key && lastAlertKey) setBadge(false);
    lastAlertKey = key;

    const heat = s.computeHeatstrokeRisk();
    if (lastHeat !== undefined && lastHeat !== "danger" && heat.level === "danger") {
      say({
        expr: "alert",
        title: "Seuil de chaleur franchi",
        text: `Ton indice passe à ${heat.score}/100 : ${heat.decision.toLowerCase()}.`,
        action: currentScreen() === "cockpit" ? (s.physio.hydration < 70 ? drinkAction : null) : { label: "Ouvrir le Cockpit", run: goTo("cockpit") }
      }, { priority: "error" });
    }
    lastHeat = heat.level;

    // Se place au-dessus des bandeaux de crise / messages du QG quand ils sont affichés
    const banner = (id) => { const el = $(id); return Boolean(el && !el.hidden); };
    root.classList.toggle("is-raised", banner("crisis-banner") || banner("dispatch-msg-banner"));

    const koEl = $("raid-stat-ko");
    if (koEl && currentScreen() === "checklist") {
      const ko = Number((koEl.textContent || "").trim());
      if (lastKo !== undefined && lastKo === 0 && ko > 0) say(tipFor("checklist"), { priority: "error" });
      lastKo = ko;
    }
  }

  // ---------- Inactivité ----------
  let idleTimer = null;
  let clippyTimer = null;
  // Le détecteur « Homme mort » de Star Command ouvre une modale par-dessus tout :
  // Mirage parle donc avant lui (6 s de marge) au lieu de se faire couper la parole.
  const deadMan = () => {
    const sc = window.StarCommand;
    const dm = sc && sc.state && sc.state.deadMan;
    return dm && dm.enabled ? dm : null;
  };
  const idleDelay = () => {
    const base = cfg.clippy ? CLIPPY.idle : LEVELS[cfg.level].idle;
    const dm = deadMan();
    return dm ? Math.min(base, Math.max(5000, (dm.timeoutSec - 6) * 1000)) : base;
  };

  function onIdle() {
    const s = sim();
    const hydro = s ? Math.round(s.physio.hydration) : 100;
    const secs = Math.round(idleDelay() / 1000);
    const thirsty = hydro < 70;
    const dm = deadMan();
    say({
      expr: thirsty ? "suspicious" : "sleepy",
      title: "Toujours là ?",
      text: `Plus de nouvelles depuis ${secs} s. ` +
        (dm ? `Star Command lance une vérification de conscience dans ${Math.max(0, Math.round(dm.remainingSec))} s : touche l'écran pour l'éviter. ` : "") +
        (thirsty ? `Ton hydratation est à ${hydro} % : une gorgée ?` : dm ? "" : "Tout va bien de mon côté, je garde un œil sur les capteurs."),
      action: thirsty ? drinkAction : null
    }, { priority: "idle" });
  }

  function resetIdle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(onIdle, idleDelay());
  }

  function setClippyTimer() {
    clearInterval(clippyTimer);
    if (cfg.clippy) clippyTimer = setInterval(() => say(nextQuip(), { priority: "idle" }), CLIPPY.repeat);
  }

  // ---------- Branchements sur l'application existante ----------
  function wrap(name, after) {
    const original = window[name];
    if (typeof original !== "function") return;
    window[name] = function wrapped(...args) {
      const result = original.apply(this, args);
      try { after(...args); } catch { /* la mascotte ne doit jamais casser l'app */ }
      return result;
    };
  }

  // =========================================================
  // 5. Contrôles utilisateur
  // =========================================================
  function openPanel(open) {
    ui.panel.hidden = !open;
    ui.gear.setAttribute("aria-expanded", String(open));
    if (open) { hideBubble(); ui.level.focus(); }
  }

  function minimize() {
    openPanel(false);
    hideBubble();
    animate("out", () => {
      cfg.minimized = true;
      save();
      applyLayout();
      animate("in");
      ui.face.focus();
    });
  }

  function restore() {
    cfg.minimized = false;
    save();
    applyLayout();
    animate("in", () => {
      say({ expr: "wink", title: "Me revoilà", text: "Dis-moi si je deviens trop bavarde : le bouton ⚙ règle tout." }, { manual: true });
    });
    ui.face.focus();
  }

  function onFaceClick() {
    if (cfg.minimized) { restore(); return; }
    if (!ui.bubble.hidden) { hideBubble(); return; }
    const msg = pending || tipFor(currentScreen()) || lastMsg || { expr: "happy", title: "Mirage", text: "Je suis là. Je ne parle que si ça sert." };
    say(msg, { manual: true });
  }

  function bindControls() {
    ui.face.addEventListener("click", onFaceClick);
    ui.dismiss.addEventListener("click", hideBubble);
    ui.gear.addEventListener("click", () => openPanel(ui.panel.hidden));
    ui["close-panel"].addEventListener("click", () => { openPanel(false); ui.gear.focus(); });
    ui.min.addEventListener("click", minimize);

    ui.level.addEventListener("input", () => {
      cfg.level = Number(ui.level.value);
      save();
      applyLayout();
      resetIdle();
    });
    ui.level.addEventListener("change", () => {
      say({ expr: "wink", title: `Niveau ${LEVELS[cfg.level].label.toLowerCase()}`, text: ["Je ne parlerai que pour les alertes et les blocages.", "Alertes, blocages et un conseil par écran.", "Conseils à chaque écran et relances plus fréquentes."][cfg.level - 1] }, { manual: true });
    });

    ui.clippy.addEventListener("change", () => {
      cfg.clippy = ui.clippy.checked;
      save();
      applyLayout();
      resetIdle();
      setClippyTimer();
      say(cfg.clippy
        ? { expr: "wink", title: "Mode Clippy activé", text: "On dirait que vous voulez survivre dans le désert. Besoin d'aide ?" }
        : { expr: "sleepy", title: "Mode sobre", text: "Retour au réglage sobre. Merci, j'avais un peu honte." }, { manual: true });
    });

    ui.mute.addEventListener("change", () => {
      cfg.muted = ui.mute.checked;
      save();
      applyLayout();
      if (cfg.muted) { hideBubble(); setExpr("sleepy"); ui.sr.textContent = "Mirage est en silence."; }
      else say({ expr: "happy", title: "Je reprends la parole", text: "Les bulles automatiques sont réactivées." }, { manual: true });
    });

    ["pointerdown", "keydown", "touchstart", "wheel"].forEach((evt) =>
      document.addEventListener(evt, resetIdle, { passive: true }));

    ui.bubble.addEventListener("pointerenter", () => clearTimeout(hideTimer));
    ui.bubble.addEventListener("focusin", () => clearTimeout(hideTimer));
    ui.bubble.addEventListener("pointerleave", () => { if (!ui.bubble.classList.contains("is-critical")) armHide(6000); });

    document.addEventListener("keydown", (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test((e.target.tagName || "")) && !root.contains(e.target)) return;
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        if (cfg.minimized) restore(); else ui.face.focus();
      } else if (e.key === "Escape") {
        if (!ui.panel.hidden) { openPanel(false); ui.gear.focus(); }
        else if (!ui.bubble.hidden) hideBubble();
      }
    });

    if (mql.addEventListener) mql.addEventListener("change", scheduleBlink);
  }

  // =========================================================
  // 6. Démarrage
  // =========================================================
  function start() {
    build();
    applyLayout();
    setExpr(cfg.muted ? "sleepy" : "neutral");
    bindControls();
    scheduleBlink();
    resetIdle();
    setClippyTimer();

    wrap("navigateTo", onNavigate);
    wrap("showToast", onToast);
    setInterval(poll, 1000);

    const first = currentScreen();
    visited.add(first);
    setTimeout(() => {
      if (!cfg.introSeen) {
        cfg.introSeen = true;
        save();
        say({
          expr: "wink",
          title: "Je suis Mirage",
          text: "Je lis tes capteurs et je ne parle que quand ça sert. Le bouton ⚙ règle mon niveau, me coupe ou me réduit."
        }, { priority: "tip" });
      } else if (LEVELS[cfg.level].tips !== "never" || cfg.clippy) {
        say(tipFor(first), { priority: "tip" });
      }
    }, 1500);

    window.Mirage = { say: (m) => say(m, { manual: true }), settings: cfg };
  }

  document.addEventListener("DOMContentLoaded", start);
})();
