/* =========================================================
   NAMIB-OS — Défi 1 : myDiL Lille · Jumeau numérique IoT
   ORYX-1 : gourde connectée de l'explorateur.

   - Moteur de simulation (niveau, température, gorgées, débit)
     couplé à la météo du Namib et à la marche simulée.
   - Affichage en direct : jauge, tuiles, courbe commutable.
   - Seuils avec hystérésis : niveau, température, rythme.
   - Réaction : carte, toast, vibration, son, journal Robots,
     paquet Star Command + bouton « Simuler un dépassement ».
   Module autonome, compatible avec les Étapes 1 à 8.
   ========================================================= */

(function initOryxModule() {
  "use strict";

  // --- Paramètres du jumeau numérique ---
  const TIME_SCALE = 15;        // 1 s réelle = 15 s simulées
  const TICK_MS = 1000;
  const HISTORY_POINTS = 120;   // 120 s réelles = 30 min simulées
  const WARMUP_TICKS = 90;      // historique pré-calculé (≈ 22 min simulées)
  const CAPACITY = 1500;        // mL
  const NOMINAL_SIP = 50;       // mL : sert à planifier la gorgée suivante
  const REFILL_TEMP = 20;       // °C : eau de la cuve du camp
  const METRICS = ["level", "temp", "gap"];

  // Seuils (level : plus bas = pire ; temp et gap : plus haut = pire)
  const THRESHOLDS = {
    level: { warn: 300, danger: 150, exitWarn: 350, exitDanger: 200 }, // mL
    temp: { warn: 38, danger: 45, exitWarn: 37, exitDanger: 43.5 }     // °C
  };

  // Retard maximal sans gorgée (minutes simulées) : plus strict par forte chaleur
  function gapThresholds(hot) {
    return {
      warn: hot ? 20 : 60,
      danger: hot ? 40 : 120,
      exitWarn: 1,
      exitDanger: 1
    };
  }

  const SCENARIOS = ["temp", "level", "gap"];
  const SCENARIO_HINT = {
    temp: "eau trop chaude (≥ 45 °C)",
    level: "niveau critique (< 150 mL)",
    gap: "aucune gorgée depuis trop longtemps"
  };
  const STATE_LABEL = ["ok", "warn", "danger"];
  const BADGE_LABEL = ["NOMINAL", "VIGILANCE", "ALERTE"];

  // --- État interne ---
  const s = {
    simTime: 0,
    volume: CAPACITY,
    temp: REFILL_TEMP,
    readTemp: REFILL_TEMP,
    readLevel: CAPACITY,
    flow: 0,
    lastSipAt: -120,
    lastSipMl: 50,
    nextSipAt: 60,
    exposure: 0,
    nextExposureAt: 900,
    holdTemp: 0,
    sipBlock: 0,
    sips: [],
    states: { level: 0, temp: 0, gap: 0 },
    history: { temp: [], level: [], flow: [] },
    chart: "temp",
    simStep: 0,
    lastReaction: "",
    cache: { factors: "" }
  };

  let lastTs = performance.now();

  // --- Utilitaires ---
  const $ = (id) => document.getElementById(id);
  const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const fmtInt = (n) => Math.round(n).toLocaleString("fr-FR");

  function gauss() {
    let u = 0;
    let v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  function getSim() {
    return window.NamibSim || null;
  }

  function getAir() {
    const sim = getSim();
    return sim && sim.weather && Number.isFinite(sim.weather.airTemp) ? sim.weather.airTemp : 40;
  }

  function isMoving() {
    const sim = getSim();
    return Boolean(sim && sim.gps && sim.gps.moving);
  }

  function toast(msg, variant = "default") {
    if (typeof showToast === "function") showToast(msg, variant);
  }

  function haptic(pattern) {
    if (typeof triggerHaptic === "function") triggerHaptic(pattern);
  }

  function beep(kind) {
    if (typeof NamibAudio === "undefined" || typeof NamibAudio.tone !== "function") return;
    try {
      if (kind === "danger") {
        NamibAudio.tone(1000, 0.0, 0.14, "square", 0.13);
        NamibAudio.tone(1000, 0.2, 0.14, "square", 0.13);
        NamibAudio.tone(1250, 0.4, 0.22, "square", 0.15);
      } else {
        NamibAudio.tone(720, 0.0, 0.12, "triangle", 0.13);
        NamibAudio.tone(720, 0.18, 0.12, "triangle", 0.13);
      }
    } catch (e) {
      /* audio indisponible : on ignore */
    }
  }

  // --- Modèle du comportement de l'explorateur ---
  // Débit de boisson visé (mL/h) : augmente avec la chaleur et la marche
  function desiredRate(air, moving) {
    const base = Math.max(200, 150 + 20 * (air - 25));
    return base * (moving ? 1.8 : 1);
  }

  function planNextSip(ml) {
    const intensity = 1 + 0.4 * Math.sin((2 * Math.PI * s.simTime) / 1500); // cycle 25 min
    const rate = (desiredRate(getAir(), isMoving()) * intensity) / 3600;    // mL/s
    s.nextSipAt = s.simTime + (ml / rate) * rand(0.7, 1.3);
  }

  function doSip() {
    const gulp = Math.random() < 0.08; // pic : grande rasade
    let ml = gulp ? rand(150, 250) : rand(30, 70);
    ml = Math.min(ml, s.volume);
    s.volume = Math.max(0, s.volume - ml);
    s.lastSipAt = s.simTime;
    s.lastSipMl = ml;
    s.sips.push({ t: s.simTime, ml });
    planNextSip(NOMINAL_SIP);
  }

  // --- Moteur de simulation (un pas = dt secondes simulées) ---
  function advance(dt) {
    s.simTime += dt;
    const air = getAir();

    // 1. Température : relaxation vers l'ambiance + cycle ombre/soleil + pics d'exposition
    const sunCycle = 0.5 + 0.5 * Math.sin((2 * Math.PI * s.simTime) / 1800 + 1.1);
    const target = air * 0.78 + 6 * sunCycle + s.exposure;
    const massFactor = 0.45 + 0.55 * (s.volume / CAPACITY); // peu d'eau = chauffe plus vite
    const tau = 2700 * massFactor;

    if (s.holdTemp > 0) {
      s.holdTemp -= 1;
    } else {
      s.temp += (target - s.temp) * (1 - Math.exp(-dt / tau));
    }

    s.exposure *= Math.exp(-dt / 300);
    if (s.simTime >= s.nextExposureAt) {
      s.exposure = rand(4, 8);
      s.nextExposureAt = s.simTime + rand(1200, 3000);
    }

    // 2. Gorgées
    if (s.sipBlock > 0) {
      s.sipBlock -= 1;
    } else if (s.volume > 0 && s.simTime >= s.nextSipAt) {
      doSip();
    }

    // 3. Débit lissé (fenêtre glissante de 20 min simulées)
    s.sips = s.sips.filter((x) => s.simTime - x.t <= 1200);
    const sum = s.sips.reduce((acc, x) => acc + x.ml, 0);
    s.flow += 0.12 * (sum * 3 - s.flow);

    // 4. Lecture capteurs : bruit + filtre passe-bas (comme un vrai firmware)
    const rawTemp = s.temp + gauss() * 0.12;
    s.readTemp += 0.45 * (rawTemp - s.readTemp);
    const rawLevel = s.volume <= 0 ? 0 : s.volume + gauss() * 4;
    s.readLevel += 0.5 * (rawLevel - s.readLevel);
    s.readLevel = clamp(s.readLevel, 0, CAPACITY);

    // 5. Historique pour la courbe
    pushHistory("temp", s.readTemp);
    pushHistory("level", Math.round(s.readLevel / 5) * 5);
    pushHistory("flow", s.flow);
  }

  function pushHistory(key, value) {
    const arr = s.history[key];
    arr.push(value);
    if (arr.length > HISTORY_POINTS) arr.shift();
  }

  // --- Seuils avec hystérésis ---
  // dir = +1 : plus la valeur est haute, pire c'est ; dir = -1 : l'inverse
  function stepState(prev, value, t, dir) {
    const worse = (v, th) => (dir > 0 ? v >= th : v <= th);
    const raw = worse(value, t.danger) ? 2 : worse(value, t.warn) ? 1 : 0;
    if (raw >= prev) return raw;

    let st = prev;
    while (st > raw) {
      const exit = st === 2 ? t.exitDanger : t.exitWarn;
      if (worse(value, exit)) break;
      st -= 1;
    }
    return st;
  }

  function gapMinutes() {
    return s.volume > 0 ? Math.max(0, (s.simTime - s.lastSipAt) / 60) : 0;
  }

  function levelRounded() {
    return Math.round(s.readLevel / 5) * 5;
  }

  function evaluate({ silent = false, force = null } = {}) {
    const hot = getAir() >= 35;
    const next = {
      level: stepState(s.states.level, s.readLevel, THRESHOLDS.level, -1),
      temp: stepState(s.states.temp, s.readTemp, THRESHOLDS.temp, +1),
      gap: stepState(s.states.gap, gapMinutes(), gapThresholds(hot), +1)
    };

    const events = [];
    METRICS.forEach((m) => {
      const worsened = next[m] > s.states[m];
      const forced = force === m && next[m] > 0;
      if (!silent && (worsened || forced)) events.push({ metric: m, state: next[m] });
    });

    s.states = next;
    if (events.length) react(events);
    if (worstState() === 0) s.lastReaction = "";
  }

  function worstState() {
    return Math.max(s.states.level, s.states.temp, s.states.gap);
  }

  // --- Réaction au dépassement de seuil ---
  function describe(metric, state) {
    const ml = fmtInt(levelRounded());
    const t = s.readTemp.toFixed(1).replace(".", ",");
    const gap = Math.max(1, Math.round(gapMinutes()));

    if (metric === "level") {
      return state === 2
        ? {
            title: `Eau presque épuisée (${ml} mL)`,
            toast: `ORYX-1 : eau presque épuisée (${ml} mL) — remplir immédiatement`,
            detail: "Moins de 150 mL restants dans la gourde."
          }
        : {
            title: `Niveau bas (${ml} mL)`,
            toast: `ORYX-1 : niveau bas (${ml} mL) — prévoir un remplissage`,
            detail: `Autonomie estimée : ${autonomyText()}.`
          };
    }

    if (metric === "temp") {
      return state === 2
        ? {
            title: `Eau trop chaude (${t} °C)`,
            toast: `ORYX-1 : eau trop chaude (${t} °C) — protéger la gourde du soleil`,
            detail: "Eau à 45 °C ou plus : peu désaltérante, boire reste indispensable."
          }
        : {
            title: `Eau tiède (${t} °C)`,
            toast: `ORYX-1 : eau tiède (${t} °C) — garder la gourde à l'ombre`,
            detail: "Eau à 38 °C ou plus : elle chauffe vite par cette chaleur."
          };
    }

    return state === 2
      ? {
          title: `Aucune gorgée depuis ${gap} min`,
          toast: `ORYX-1 : aucune gorgée depuis ${gap} min — risque de déshydratation`,
          detail: "Rythme de consommation très insuffisant pour les conditions."
        }
      : {
          title: `Aucune gorgée depuis ${gap} min`,
          toast: `ORYX-1 : aucune gorgée depuis ${gap} min — pensez à boire`,
          detail: "Rappel de consommation : boire par petites gorgées régulières."
        };
  }

  function react(events) {
    events.sort((a, b) => b.state - a.state);
    const top = events[0];
    const worst = top.state;
    const sim = getSim();
    const lines = events.map((ev) => ({ ev, msg: describe(ev.metric, ev.state) }));

    // 1. Visuel : clignotement bref de la carte
    const card = $("oryx-card");
    if (card) {
      card.classList.remove("is-flash");
      void card.offsetWidth;
      card.classList.add("is-flash");
      setTimeout(() => card.classList.remove("is-flash"), 3000);
    }

    // 2. Message, vibration, son
    toast(lines[0].msg.toast, worst === 2 ? "danger" : "default");
    haptic(worst === 2 ? [160, 70, 160, 70, 260] : [60, 40, 60]);
    beep(worst === 2 ? "danger" : "warn");

    // 3. Actions automatiques : journal Robots + paquet Star Command
    let packetId = "";
    lines.forEach(({ ev, msg }) => {
      const level = ev.state === 2 ? "danger" : "warn";
      if (sim && typeof sim.addRobotLog === "function") {
        sim.addRobotLog(level, "ORYX-1", msg.title, msg.detail);
      }
      if (window.StarCommand && typeof window.StarCommand.emitPacket === "function") {
        try {
          const pkt = window.StarCommand.emitPacket({
            severity: ev.state === 2 ? "critical" : "warn",
            eventType: `ORYX1_${ev.metric.toUpperCase()}_${ev.state === 2 ? "CRITICAL" : "WARN"}`,
            annotation: `Gourde ORYX-1 : ${msg.title}`,
            sensors: ["ORYX-1"]
          });
          if (pkt && pkt.id) packetId = pkt.id;
        } catch (e) {
          /* Star Command indisponible : on garde le reste de la réaction */
        }
      }
    });
    if (typeof renderAlertsLog === "function") {
      try {
        renderAlertsLog();
      } catch (e) {
        /* écran Robots non prêt */
      }
    }

    s.lastReaction =
      `${lines[0].msg.title}. ${lines[0].msg.detail} ` +
      `Réaction automatique : message, vibration, journal Robots` +
      (packetId ? `, paquet ${packetId} envoyé à Star Command.` : ".");
  }

  // --- Actions utilisateur ---
  function refill() {
    const needMl = CAPACITY - s.volume;
    if (needMl < 50) {
      toast("Gourde déjà pleine");
      return;
    }

    const sim = getSim();
    const litres = needMl / 1000;
    if (sim && sim.resources && Number.isFinite(sim.resources.water)) {
      if (sim.resources.water < litres) {
        toast("Réserve d'eau insuffisante pour remplir la gourde", "danger");
        return;
      }
      sim.resources.water = +(sim.resources.water - litres).toFixed(2);
    }

    // Mélange thermique avec l'eau fraîche de la cuve
    s.temp = (s.temp * s.volume + REFILL_TEMP * needMl) / CAPACITY;
    s.readTemp = s.temp;
    s.volume = CAPACITY;
    s.readLevel = CAPACITY;
    s.nextSipAt = s.simTime + 60;
    s.holdTemp = 0;

    if (typeof renderStatusResources === "function") renderStatusResources();
    if (typeof renderRaidPackChecker === "function") {
      try {
        renderRaidPackChecker();
      } catch (e) {
        /* écran Check-list non prêt */
      }
    }

    haptic(15);
    if (typeof NamibAudio !== "undefined" && typeof NamibAudio.playConfirm === "function") {
      NamibAudio.playConfirm();
    }
    toast(`Gourde remplie : +${fmtInt(needMl)} mL prélevés sur la réserve`);
    evaluate();
    render();
  }

  function simulateOverrun() {
    const key = SCENARIOS[s.simStep % SCENARIOS.length];
    s.simStep += 1;

    if (key === "temp") {
      s.temp = 46.5;
      s.readTemp = 46.5;
      s.holdTemp = 20;
      s.exposure = 6;
    } else if (key === "level") {
      s.volume = 140;
      s.readLevel = 140;
      s.sipBlock = 10;
    } else {
      const hot = getAir() >= 35;
      s.lastSipAt = s.simTime - (gapThresholds(hot).danger + 5) * 60;
      s.sipBlock = 15;
    }

    evaluate({ force: key });
    render();
  }

  // --- Affichage ---
  function autonomyText() {
    if (s.readLevel < 10) return "0 min";
    if (s.flow < 20) return "—";
    const minutes = (s.readLevel / s.flow) * 60;
    if (minutes >= 600) return "> 10 h";
    if (minutes >= 60) {
      const h = Math.floor(minutes / 60);
      const m = Math.round(minutes - h * 60);
      return `${h} h ${String(m).padStart(2, "0")}`;
    }
    return `${Math.round(minutes)} min`;
  }

  function agoText(min) {
    return min < 1 ? "moins d'1 min" : `${Math.round(min)} min`;
  }

  function setText(id, text) {
    const el = $(id);
    if (el && el.textContent !== text) el.textContent = text;
  }

  function setTile(id, state) {
    const el = $(id);
    if (!el) return;
    el.classList.toggle("is-warn", state === 1);
    el.classList.toggle("is-danger", state === 2);
  }

  function heatClass(t) {
    if (t >= THRESHOLDS.temp.danger) return "crit";
    if (t >= THRESHOLDS.temp.warn) return "hot";
    if (t >= 33) return "warm";
    return "cool";
  }

  function factorTags() {
    const gap = Math.round(gapMinutes());
    const tags = [
      [s.states.level, ["Niveau suffisant", "Niveau bas", "Niveau critique"]],
      [s.states.temp, ["Eau fraîche", "Eau tiède", "Eau trop chaude"]],
      [
        s.states.gap,
        ["Rythme régulier", `Aucune gorgée depuis ${gap} min`, `Aucune gorgée depuis ${gap} min`]
      ]
    ];
    return tags
      .map(([st, labels]) => `<span class="factor-tag is-${STATE_LABEL[st]}">${labels[st]}</span>`)
      .join("");
  }

  function renderBottle() {
    const water = $("oryx-water");
    if (!water) return;
    const frac = clamp(s.readLevel / CAPACITY, 0, 1);
    water.style.transform = `translateY(${((1 - frac) * 128).toFixed(1)}px)`;
  }

  function renderChart() {
    const svg = $("oryx-chart");
    if (!svg) return;

    const W = 320;
    const H = 120;
    const L = 36;
    const R = 8;
    const T = 8;
    const B = 18;
    const data = s.history[s.chart];

    const flowMax = Math.max(1200, ...s.history.flow) * 1.1;
    const cfg = {
      temp: {
        min: 15,
        max: 50,
        ticks: [20, 30, 40, 50],
        guides: [
          { v: THRESHOLDS.temp.warn, cls: "oryx-th-warn" },
          { v: THRESHOLDS.temp.danger, cls: "oryx-th-danger" }
        ],
        label: "Température de l'eau (°C)"
      },
      level: {
        min: 0,
        max: CAPACITY,
        ticks: [0, 500, 1000, 1500],
        guides: [
          { v: THRESHOLDS.level.warn, cls: "oryx-th-warn" },
          { v: THRESHOLDS.level.danger, cls: "oryx-th-danger" }
        ],
        label: "Volume restant (mL)"
      },
      flow: {
        min: 0,
        max: flowMax,
        ticks: [0, Math.round(flowMax / 2 / 100) * 100, Math.round(flowMax / 100) * 100],
        guides: [],
        label: "Débit de consommation (mL/h)"
      }
    }[s.chart];

    const xAt = (i, n) => W - R - ((n - 1 - i) / (HISTORY_POINTS - 1)) * (W - L - R);
    const yAt = (v) => T + (1 - (v - cfg.min) / (cfg.max - cfg.min)) * (H - T - B);

    let html = "";
    cfg.ticks.forEach((tv) => {
      const y = yAt(tv).toFixed(1);
      html += `<line class="oryx-grid-line" x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"/>`;
      html += `<text class="oryx-axis-text" x="${L - 4}" y="${(+y + 3).toFixed(1)}" text-anchor="end">${fmtInt(tv)}</text>`;
    });
    cfg.guides.forEach((g) => {
      const y = yAt(g.v).toFixed(1);
      html += `<line class="${g.cls}" x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"/>`;
    });

    if (data.length > 1) {
      const n = data.length;
      const pts = data
        .map((v, i) => `${xAt(i, n).toFixed(1)},${yAt(clamp(v, cfg.min, cfg.max)).toFixed(1)}`)
        .join(" ");
      html += `<polyline class="oryx-line" points="${pts}"/>`;
      const last = data[n - 1];
      html += `<circle class="oryx-dot" cx="${xAt(n - 1, n).toFixed(1)}" cy="${yAt(clamp(last, cfg.min, cfg.max)).toFixed(1)}" r="3.5"/>`;
    }

    const spanMin = Math.round((HISTORY_POINTS * TIME_SCALE) / 60);
    html += `<text class="oryx-axis-text" x="${L}" y="${H - 4}">−${spanMin} min</text>`;
    html += `<text class="oryx-axis-text" x="${W - R}" y="${H - 4}" text-anchor="end">maintenant</text>`;

    svg.setAttribute("aria-label", `Courbe en direct : ${cfg.label}`);
    svg.innerHTML = html;
  }

  function render() {
    const card = $("oryx-card");
    if (!card) return;

    const worst = worstState();
    card.classList.remove("is-ok", "is-warn", "is-danger");
    card.classList.add(`is-${STATE_LABEL[worst]}`);
    card.dataset.heat = heatClass(s.readTemp);
    setText("oryx-badge", BADGE_LABEL[worst]);

    setText("oryx-level", `${fmtInt(levelRounded())} mL`);
    setText("oryx-temp", `${s.readTemp.toFixed(1).replace(".", ",")} °C`);
    setText("oryx-flow", `${fmtInt(Math.round(s.flow / 10) * 10)} mL/h`);
    setText("oryx-autonomy", autonomyText());
    setTile("oryx-tile-level", s.states.level);
    setTile("oryx-tile-temp", s.states.temp);

    const tags = factorTags();
    if (tags !== s.cache.factors) {
      s.cache.factors = tags;
      const el = $("oryx-factors");
      if (el) el.innerHTML = tags;
    }

    const reaction = $("oryx-reaction");
    if (reaction) {
      reaction.hidden = !s.lastReaction || worst === 0;
      setText("oryx-reaction", s.lastReaction);
    }

    setText(
      "oryx-lastsip",
      `Dernière gorgée : ${fmtInt(s.lastSipMl)} mL, il y a ${agoText(gapMinutes())} · temps simulé ×${TIME_SCALE}`
    );
    setText("oryx-sim-hint", `Prochain test : ${SCENARIO_HINT[SCENARIOS[s.simStep % SCENARIOS.length]]}`);

    renderBottle();
    renderChart();
  }

  // --- Boucle principale ---
  function tick() {
    const now = performance.now();
    const realDt = clamp((now - lastTs) / 1000, 0.2, 2.5);
    lastTs = now;

    advance(realDt * TIME_SCALE);
    evaluate();
    render();
  }

  function warmup() {
    const air = getAir();
    s.flow = desiredRate(air, false);
    for (let t = -1200; t < 0; t += 300) s.sips.push({ t, ml: 50 });
    planNextSip(NOMINAL_SIP);
    for (let i = 0; i < WARMUP_TICKS; i++) advance((TICK_MS / 1000) * TIME_SCALE);
    evaluate({ silent: true });
    s.lastReaction = "";
  }

  function bindEvents() {
    const refillBtn = $("btn-oryx-refill");
    if (refillBtn) refillBtn.addEventListener("click", refill);

    const simBtn = $("btn-oryx-simulate");
    if (simBtn) simBtn.addEventListener("click", simulateOverrun);

    document.querySelectorAll("[data-oryx-chart]").forEach((btn) => {
      btn.addEventListener("click", () => {
        s.chart = btn.dataset.oryxChart;
        document.querySelectorAll("[data-oryx-chart]").forEach((b) => {
          const active = b === btn;
          b.classList.toggle("is-active", active);
          b.setAttribute("aria-selected", String(active));
        });
        haptic(10);
        renderChart();
      });
    });
  }

  window.NamibGourde = {
    state: s,
    thresholds: THRESHOLDS,
    simulateOverrun,
    refill,
    render,
    tick
  };

  document.addEventListener("DOMContentLoaded", () => {
    if (!$("oryx-card")) return;
    warmup();
    bindEvents();
    render();
    lastTs = performance.now();
    setInterval(tick, TICK_MS);
  });
})();
