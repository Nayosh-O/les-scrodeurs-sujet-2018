/* =========================================================
   NAMIB-OS — Étape 4 : Cockpit, Check-list, Robots & Alertes
   ========================================================= */

const STORAGE_KEY = "namib_os_state_v1";

const DEFAULT_STATE = {
  activeScreen: "cockpit",
  theme: "night",
  weatherMode: "history",
  selectedDayIndex: 3,
  checklistTab: "camp",
  taskFilter: "all",
  completedTasks: null,
  customTasks: [],
  raidConfig: {
    duration: 4,
    difficulty: "extreme",
    support: "qrx16"
  },
  gearOverrides: {},
  // État Étape 4 : préférences alertes
  soundEnabled: true,
  vibrateEnabled: true
};

let appState = loadState();
let toastTimer = null;
let radarAngle = 0;

// --- Utilitaire d'échappement HTML ---
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// --- Persistance locale (localStorage) ---
function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const saved = JSON.parse(raw);
    return {
      ...DEFAULT_STATE,
      ...saved,
      raidConfig: {
        ...DEFAULT_STATE.raidConfig,
        ...(saved.raidConfig || {})
      },
      customTasks: Array.isArray(saved.customTasks) ? saved.customTasks : [],
      gearOverrides: saved.gearOverrides && typeof saved.gearOverrides === "object" ? saved.gearOverrides : {}
    };
  } catch {
    return {
      ...DEFAULT_STATE,
      raidConfig: { ...DEFAULT_STATE.raidConfig },
      customTasks: [],
      gearOverrides: {}
    };
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
  } catch {
    // Stockage indisponible
  }
}

function ensureInitialTaskState() {
  if (!appState.completedTasks || typeof appState.completedTasks !== "object") {
    appState.completedTasks = {};
    window.NamibSim.campTasks.forEach((t) => {
      appState.completedTasks[t.id] = Boolean(t.defaultDone);
    });
    saveState();
  }
}

// =========================================================
// MOTEUR AUDIO (WEB AUDIO API) & VIBRATEUR (ÉTAPE 4)
// =========================================================
const NamibAudio = {
  ctx: null,

  getCtx() {
    if (!appState.soundEnabled) return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) this.ctx = new AudioCtx();
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  },

  tone(freq, startOffset, duration, type = "sine", volume = 0.18) {
    const ctx = this.getCtx();
    if (!ctx) return;

    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + duration + 0.02);
  },

  // Serpent CH2019 : bips aigus saccadés à haute urgence
  playSnakeAlert() {
    this.tone(1280, 0.0, 0.12, "square", 0.14);
    this.tone(1680, 0.15, 0.12, "square", 0.14);
    this.tone(1280, 0.34, 0.12, "square", 0.14);
    this.tone(1680, 0.49, 0.22, "square", 0.16);
  },

  // Orage imminent : 3 tonalités graves descendantes
  playStormAlert() {
    this.tone(540, 0.0, 0.22, "sawtooth", 0.13);
    this.tone(420, 0.26, 0.22, "sawtooth", 0.13);
    this.tone(300, 0.52, 0.38, "sawtooth", 0.15);
  },

  // Extraction urgence / SOS : sirène modulée
  playExtractionSiren() {
    this.tone(880, 0.0, 0.2, "triangle", 0.2);
    this.tone(660, 0.22, 0.2, "triangle", 0.2);
    this.tone(880, 0.44, 0.28, "triangle", 0.22);
  },

  // Impulsion dissuasive CH2019
  playDeterrentPulse() {
    this.tone(1950, 0.0, 0.08, "sawtooth", 0.1);
    this.tone(2400, 0.1, 0.14, "sawtooth", 0.1);
  },

  // Bip de confirmation
  playConfirm() {
    this.tone(680, 0.0, 0.09, "sine", 0.14);
    this.tone(920, 0.11, 0.14, "sine", 0.14);
  }
};

// --- Feedback tactile & visuel ---
function triggerHaptic(pattern = 15) {
  if (!appState.vibrateEnabled) return;
  if ("vibrate" in navigator) {
    navigator.vibrate(pattern);
  }
}

function showToast(message, variant = "default") {
  const toast = document.getElementById("toast");
  if (!toast) return;

  toast.textContent = message;
  toast.classList.remove("is-danger", "is-visible");
  if (variant === "danger") {
    toast.classList.add("is-danger");
  }

  void toast.offsetWidth;
  toast.classList.add("is-visible");

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove("is-visible");
  }, 2800);
}

function renderGlobalAlertBanner() {
  const alert = window.NamibSim.robots.activeAlert;
  const banner = document.getElementById("global-alert-banner");
  const navDot = document.getElementById("robots-nav-badge");
  if (!banner) return;

  if (navDot) {
    navDot.hidden = !alert;
  }

  if (!alert) {
    banner.hidden = true;
    return;
  }

  banner.hidden = false;
  banner.classList.remove("is-danger", "is-warn");
  banner.classList.add(alert.level === "warn" ? "is-warn" : "is-danger");

  document.getElementById("global-alert-source").textContent = `${alert.source} · ALERTE ACTIVE`;
  document.getElementById("global-alert-title").textContent = alert.title;
  document.getElementById("global-alert-detail").textContent = alert.detail;

  const actionBtn = document.getElementById("btn-alert-action");
  if (actionBtn) {
    if (alert.type === "snake") {
      actionBtn.textContent = "🔊 Dissuasion CH2019";
    } else if (alert.type === "storm") {
      actionBtn.textContent = "⛺ Repli → Camp";
    } else {
      actionBtn.textContent = "🤖 Voir QrX16";
    }
  }
}

function triggerCriticalAlert(type) {
  const alert = window.NamibSim.triggerThreat(type);

  if (type === "snake") {
    NamibAudio.playSnakeAlert();
    triggerHaptic([140, 70, 140, 70, 260]);
  } else if (type === "storm") {
    NamibAudio.playStormAlert();
    triggerHaptic([280, 110, 280]);
  } else {
    NamibAudio.playExtractionSiren();
    triggerHaptic([180, 90, 180, 90, 400]);
  }

  renderGlobalAlertBanner();
  renderRobotsScreen();
  renderCockpit();
  showToast(alert.title, alert.level === "danger" ? "danger" : "default");
}

// --- Gestion du Thème (Mode Nuit / Mode Soleil) ---
function applyTheme(theme) {
  const isSun = theme === "sun";
  document.documentElement.setAttribute("data-theme", theme);

  const iconEl = document.getElementById("theme-icon");
  const labelEl = document.getElementById("theme-label");

  if (iconEl && labelEl) {
    iconEl.textContent = isSun ? "🌙" : "☀️";
    labelEl.textContent = isSun ? "Nuit" : "Soleil";
  }

  appState.theme = theme;
  saveState();
}

function toggleTheme() {
  const nextTheme = appState.theme === "night" ? "sun" : "night";
  applyTheme(nextTheme);
  triggerHaptic(15);
  showToast(
    nextTheme === "sun"
      ? "Mode Soleil activé — Contraste maximal"
      : "Mode Nuit activé — Économie visuelle"
  );
}

// --- Navigation entre les 4 écrans ---
function navigateTo(screenName, { silent = false } = {}) {
  const screens = document.querySelectorAll(".screen");
  const navButtons = document.querySelectorAll(".nav-btn");
  const targetScreen = document.getElementById(`screen-${screenName}`);

  if (!targetScreen) return;

  screens.forEach((screen) => {
    const isTarget = screen.id === `screen-${screenName}`;
    screen.classList.toggle("is-active", isTarget);
    screen.hidden = !isTarget;
  });

  navButtons.forEach((btn) => {
    const isTarget = btn.dataset.target === screenName;
    btn.classList.toggle("is-active", isTarget);
    btn.setAttribute("aria-selected", String(isTarget));
  });

  const contentArea = document.getElementById("app-content");
  if (contentArea) contentArea.scrollTop = 0;

  appState.activeScreen = screenName;
  saveState();

  if (screenName === "cockpit") renderCockpit();
  if (screenName === "checklist") renderChecklistScreen();
  if (screenName === "robots") renderRobotsScreen();

  if (!silent) triggerHaptic(12);
}

function renderStatusResources() {
  const r = window.NamibSim.resources;
  const satEl = document.getElementById("stat-sat");
  const batEl = document.getElementById("stat-bat");
  const waterEl = document.getElementById("stat-water");
  const energyEl = document.getElementById("stat-energy");
  const waterPill = document.getElementById("pill-water");

  if (satEl) satEl.textContent = r.sat;
  if (batEl) batEl.textContent = `${r.bat}%`;
  if (waterEl) waterEl.textContent = `${r.water.toFixed(1)} L`;
  if (energyEl) energyEl.textContent = `${r.energy}%`;

  if (waterPill) {
    waterPill.classList.remove("is-ok", "is-warn", "is-danger");
    if (r.water <= 6) waterPill.classList.add("is-danger");
    else if (r.water < 20) waterPill.classList.add("is-warn");
    else waterPill.classList.add("is-ok");
  }
}
// =========================================================
// MODULE 01 : COCKPIT (ÉTAPE 2)
// =========================================================
function renderHeatstrokeCard() {
  const sim = window.NamibSim;
  const risk = sim.computeHeatstrokeRisk();
  const card = document.getElementById("heatstroke-card");
  if (!card) return;

  card.classList.remove("is-ok", "is-warn", "is-danger");
  card.classList.add(`is-${risk.level}`);

  document.getElementById("risk-decision").textContent = risk.decision;
  document.getElementById("risk-badge").textContent = risk.badge;
  document.getElementById("risk-score").textContent = risk.score;
  document.getElementById("risk-bar-fill").style.width = `${risk.score}%`;
  document.getElementById("risk-advice").textContent = risk.advice;

  const factorsEl = document.getElementById("risk-factors");
  factorsEl.innerHTML = risk.factors.map((f) => `<span class="factor-tag">${f}</span>`).join("");

  document.getElementById("physio-hr").textContent = `${sim.physio.heartRate} bpm`;
  document.getElementById("physio-hydro").textContent = `${sim.physio.hydration}%`;
  document.getElementById("physio-temp").textContent = `${sim.physio.bodyTemp.toFixed(1)}°C`;
  document.getElementById("physio-pack").textContent = `${sim.physio.packWeight} kg`;

  const presetBtn = document.getElementById("btn-toggle-preset");
  if (presetBtn) {
    presetBtn.textContent =
      sim.preset === "extreme" ? "🌅 Simuler Aube 05h30" : "🔥 Simuler Pic +70°C";
  }
}

function renderWeatherSection() {
  const sim = window.NamibSim;
  const w = sim.weather;

  document.getElementById("weather-summary").textContent = w.summary;
  document.getElementById("weather-uv-badge").textContent = `UV ${w.uvIndex}`;
  document.getElementById("w-ground").textContent = `+${w.groundTemp}°C`;
  document.getElementById("w-air").textContent = `${w.airTemp}°C`;
  document.getElementById("w-humidity").textContent = `${w.humidity}%`;
  document.getElementById("w-wind").textContent = `${w.windSpeed} km/h`;

  const groundTile = document.getElementById("w-ground").closest(".weather-tile");
  const airTile = document.getElementById("w-air").closest(".weather-tile");
  if (groundTile) groundTile.classList.toggle("is-hot", w.groundTemp >= 55);
  if (airTile) airTile.classList.toggle("is-hot", w.airTemp >= 40);

  document.querySelectorAll("[data-weather-mode]").forEach((btn) => {
    const isActive = btn.dataset.weatherMode === appState.weatherMode;
    btn.classList.toggle("is-active", isActive);
    btn.setAttribute("aria-selected", String(isActive));
  });

  const list = appState.weatherMode === "history" ? sim.weatherHistory4d : sim.weatherForecast4d;
  if (appState.selectedDayIndex >= list.length) appState.selectedDayIndex = 0;

  const grid = document.getElementById("weather-days-grid");
  grid.innerHTML = list
    .map(
      (d, idx) => `
      <button
        type="button"
        class="day-card ${idx === appState.selectedDayIndex ? "is-selected" : ""}"
        data-day-index="${idx}"
      >
        <span class="day-name">${d.day}</span>
        <span class="day-date">${d.label}</span>
        <span class="day-temps">${d.airMax}° / ${d.airMin}°</span>
        <span class="day-ground">Sol +${d.groundMax}°</span>
        <span class="day-risk-dot is-${d.risk}" title="Risque ${d.risk}"></span>
      </button>
    `
    )
    .join("");

  grid.querySelectorAll(".day-card").forEach((cardBtn) => {
    cardBtn.addEventListener("click", () => {
      appState.selectedDayIndex = Number(cardBtn.dataset.dayIndex);
      saveState();
      triggerHaptic(10);
      renderWeatherSection();
    });
  });

  const selected = list[appState.selectedDayIndex];
  const detailBox = document.getElementById("weather-day-detail");
  detailBox.innerHTML = `
    <strong>${selected.day} (${selected.label}) — Risque ${selected.risk.toUpperCase()}</strong><br />
    Air jour/nuit : <strong>${selected.airMax}°C / ${selected.airMin}°C</strong> ·
    Sol max : <strong>+${selected.groundMax}°C</strong><br />
    Hygrométrie : <strong>${selected.humidity}%</strong> ·
    Vent : <strong>${selected.wind} km/h</strong><br />
    <em>${selected.note}</em>
  `;
}

function formatCoord(val, posHemisphere, negHemisphere) {
  const dir = val >= 0 ? posHemisphere : negHemisphere;
  return `${Math.abs(val).toFixed(4)}° ${dir}`;
}

function renderGpsTelemetry() {
  const sim = window.NamibSim;
  const dists = sim.getDistances();

  document.getElementById("gps-lat").textContent = formatCoord(sim.gps.lat, "N", "S");
  document.getElementById("gps-lon").textContent = formatCoord(sim.gps.lon, "E", "O");
  document.getElementById("gps-dist-camp").textContent = `${dists.campKm.toFixed(2)} km`;
  document.getElementById("gps-dist-heli").textContent = `${dists.helipadKm.toFixed(2)} km`;

  const badge = document.getElementById("gps-mode-badge");
  if (badge) {
    badge.textContent = sim.gps.mode === "real" ? "GPS RÉEL ACTIF" : "SIMULÉ NAMIB";
  }

  const moveBtn = document.getElementById("btn-sim-move");
  if (moveBtn) {
    moveBtn.textContent = sim.gps.moving ? "⏸ Pause marche" : "▶ Simuler marche";
    moveBtn.classList.toggle("is-active-toggle", sim.gps.moving);
  }
}

let cachedRadarTheme = null;
let cachedRadarPalette = null;
let lastGpsDomSync = 0;

function getRadarPalette() {
  const currentTheme = document.documentElement.getAttribute("data-theme") || "night";
  if (cachedRadarPalette && cachedRadarTheme === currentTheme) {
    return cachedRadarPalette;
  }
  const styles = getComputedStyle(document.documentElement);
  cachedRadarTheme = currentTheme;
  cachedRadarPalette = {
    bg: styles.getPropertyValue("--radar-bg").trim() || "#071018",
    grid: styles.getPropertyValue("--radar-grid").trim() || "rgba(56,189,248,0.22)",
    sweep: styles.getPropertyValue("--radar-sweep").trim() || "rgba(56,189,248,0.18)",
    textSecondary: styles.getPropertyValue("--text-secondary").trim() || "#94a3b8",
    cyan: styles.getPropertyValue("--cyan").trim() || "#38bdf8",
    ok: styles.getPropertyValue("--ok").trim() || "#22c55e",
    danger: styles.getPropertyValue("--danger").trim() || "#ef4444",
    accent: styles.getPropertyValue("--accent").trim() || "#f59e0b"
  };
  return cachedRadarPalette;
}

function drawRadar() {
  const canvas = document.getElementById("radar-canvas");
  if (!canvas) return;

  // Mise à l'échelle HiDPI (Retina) sans déformer les proportions
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const logicalW = 340;
  const logicalH = 270;
  const targetW = Math.round(logicalW * dpr);
  const targetH = Math.round(logicalH * dpr);

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const sim = window.NamibSim;
  const p = getRadarPalette();
  const cx = logicalW / 2;
  const cy = logicalH / 2;
  const radius = Math.min(logicalW, logicalH) * 0.42;

  const toCanvas = (pt) => ({
    x: cx + pt.x * radius,
    y: cy + pt.y * radius
  });

  ctx.clearRect(0, 0, logicalW, logicalH);
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, logicalW, logicalH);

  ctx.strokeStyle = p.grid;
  ctx.lineWidth = 1.2;
  [0.33, 0.66, 1].forEach((ratio) => {
    ctx.beginPath();
    ctx.arc(cx, cy, radius * ratio, 0, Math.PI * 2);
    ctx.stroke();
  });

  ctx.beginPath();
  ctx.moveTo(cx - radius - 10, cy);
  ctx.lineTo(cx + radius + 10, cy);
  ctx.moveTo(cx, cy - radius - 10);
  ctx.lineTo(cx, cy + radius + 10);
  ctx.stroke();

  ctx.fillStyle = p.textSecondary;
  ctx.font = "bold 11px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("N", cx, cy - radius - 12);
  ctx.fillText("S", cx, cy + radius + 20);
  ctx.fillText("O", cx - radius - 16, cy + 4);
  ctx.fillText("E", cx + radius + 16, cy + 4);

  // Balayage radar
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, radius, radarAngle, radarAngle + 0.55);
  ctx.closePath();
  ctx.fillStyle = p.sweep;
  ctx.fill();
  ctx.restore();

  // Itinéraire du raid
  ctx.save();
  ctx.strokeStyle = p.accent;
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  sim.gps.route.forEach((wp, idx) => {
    const pt = toCanvas(wp);
    if (idx === 0) ctx.moveTo(pt.x, pt.y);
    else ctx.lineTo(pt.x, pt.y);
  });
  ctx.stroke();
  ctx.restore();

  sim.gps.route.slice(1).forEach((wp) => {
    const pt = toCanvas(wp);
    ctx.fillStyle = p.accent;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
  });

  // Camp
  const campPt = toCanvas(sim.gps.camp);
  ctx.fillStyle = p.ok;
  ctx.beginPath();
  ctx.moveTo(campPt.x, campPt.y - 8);
  ctx.lineTo(campPt.x + 8, campPt.y + 6);
  ctx.lineTo(campPt.x - 8, campPt.y + 6);
  ctx.closePath();
  ctx.fill();
  ctx.font = "bold 10px system-ui, sans-serif";
  ctx.fillText("CAMP", campPt.x, campPt.y + 18);

  // Hélisurface
  const heliPt = toCanvas(sim.gps.helipad);
  ctx.strokeStyle = p.danger;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(heliPt.x, heliPt.y, 9, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = p.danger;
  ctx.font = "bold 11px system-ui, sans-serif";
  ctx.fillText("H", heliPt.x, heliPt.y + 4);

  // Explorateur + QrX16
  const mePt = toCanvas(sim.getExplorerRadarPos());
  ctx.fillStyle = p.accent;
  ctx.fillRect(mePt.x - 18, mePt.y + 5, 8, 8);

  const pulse = 7 + Math.sin(radarAngle * 3) * 3;
  ctx.strokeStyle = p.cyan;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(mePt.x, mePt.y, pulse, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = p.cyan;
  ctx.beginPath();
  ctx.arc(mePt.x, mePt.y, 5, 0, Math.PI * 2);
  ctx.fill();
}

function requestRealGps() {
  const sim = window.NamibSim;
  if (sim.gps.mode === "real") {
    sim.gps.mode = "sim";
    sim.gps.lat = -24.7241;
    sim.gps.lon = 15.3418;
    renderGpsTelemetry();
    showToast("Retour aux coordonnées simulées du Namib");
    return;
  }

  if (!("geolocation" in navigator)) {
    showToast("GPS indisponible sur ce navigateur — Mode Namib maintenu", "danger");
    return;
  }

  showToast("Acquisition du signal GPS en cours...");
  navigator.geolocation.getCurrentPosition(
    (position) => {
      sim.gps.mode = "real";
      sim.gps.lat = position.coords.latitude;
      sim.gps.lon = position.coords.longitude;
      renderGpsTelemetry();
      triggerHaptic(20);
      showToast("Position GPS réelle verrouillée");
    },
    () => {
      showToast("Accès GPS refusé — Mode simulé Namib conservé");
    },
    { enableHighAccuracy: true, timeout: 6000 }
  );
}

function renderCockpit() {
  renderStatusResources();
  renderHeatstrokeCard();
  renderWeatherSection();
  renderGpsTelemetry();
}

// =========================================================
// MODULE 02 : CHECK-LIST CAMP & PAQUETAGE RAID (ÉTAPE 3)
// =========================================================
function getAllCampTasks() {
  return [...window.NamibSim.campTasks, ...appState.customTasks];
}

function renderChecklistScreen() {
  document.querySelectorAll("[data-checklist-tab]").forEach((btn) => {
    const active = btn.dataset.checklistTab === appState.checklistTab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });

  const campPanel = document.getElementById("checklist-panel-camp");
  const raidPanel = document.getElementById("checklist-panel-raid");
  if (campPanel) campPanel.hidden = appState.checklistTab !== "camp";
  if (raidPanel) raidPanel.hidden = appState.checklistTab !== "raid";

  renderCampProtocols();
  renderRaidPackChecker();
}

function renderCampProtocols() {
  ensureInitialTaskState();
  const tasks = getAllCampTasks();
  const total = tasks.length;
  const doneCount = tasks.filter((t) => appState.completedTasks[t.id]).length;
  const criticalRemaining = tasks.filter((t) => t.critical && !appState.completedTasks[t.id]).length;
  const pct = total ? Math.round((doneCount / total) * 100) : 0;

  document.getElementById("camp-progress-title").textContent = `${doneCount} / ${total} protocoles validés`;

  const badgeEl = document.getElementById("camp-progress-badge");
  badgeEl.textContent = pct === 100 ? "CONFORME 100%" : `${pct}%`;
  badgeEl.classList.toggle("badge-ok", pct === 100);

  const fillEl = document.getElementById("camp-progress-fill");
  fillEl.style.width = `${pct}%`;
  fillEl.classList.toggle("is-complete", pct === 100);

  document.getElementById("camp-critical-stat").textContent =
    criticalRemaining === 0 ? "Tous les protocoles critiques sont OK" : `Critiques restants : ${criticalRemaining}`;

  document.querySelectorAll("[data-task-filter]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.taskFilter === appState.taskFilter);
  });

  const filtered = tasks.filter((t) => {
    const done = Boolean(appState.completedTasks[t.id]);
    if (appState.taskFilter === "todo") return !done;
    if (appState.taskFilter === "repeat") return t.type === "repeat";
    if (appState.taskFilter === "once") return t.type === "once";
    return true;
  });

  const listEl = document.getElementById("camp-task-list");
  if (!filtered.length) {
    listEl.innerHTML = `<div class="empty-state">Aucune tâche dans ce filtre — Camp à jour.</div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((t) => {
      const done = Boolean(appState.completedTasks[t.id]);
      const typeLabel = t.type === "repeat" ? "Répétitif" : "Ponctuel";
      return `
        <button
          type="button"
          class="task-item ${done ? "is-done" : ""} ${t.critical ? "is-critical" : ""}"
          data-toggle-task="${escapeHtml(t.id)}"
          aria-pressed="${done}"
        >
          <span class="task-check" aria-hidden="true">${done ? "✓" : ""}</span>
          <span class="task-body">
            <span class="task-title">${escapeHtml(t.title)}</span>
            <span class="task-detail">${escapeHtml(t.detail)}</span>
            <span class="task-tags">
              <span class="tag-pill">${escapeHtml(t.category)}</span>
              <span class="tag-pill">${typeLabel}</span>
              <span class="tag-pill">${escapeHtml(t.schedule)}</span>
              ${t.critical ? `<span class="tag-pill is-crit">Critique</span>` : ""}
            </span>
          </span>
        </button>
      `;
    })
    .join("");

  listEl.querySelectorAll("[data-toggle-task]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.toggleTask;
      const next = !appState.completedTasks[id];
      appState.completedTasks[id] = next;
      saveState();
      triggerHaptic(next ? 18 : 10);
      renderCampProtocols();

      if (getAllCampTasks().every((t) => appState.completedTasks[t.id])) {
        NamibAudio.playConfirm();
        showToast("Cahier des charges camp validé à 100% !");
      }
    });
  });
}

function renderRaidPackChecker() {
  const sim = window.NamibSim;
  const cfg = appState.raidConfig;

  document.querySelectorAll("[data-raid-duration]").forEach((btn) => {
    btn.classList.toggle("is-active", Number(btn.dataset.raidDuration) === Number(cfg.duration));
  });
  document.querySelectorAll("[data-raid-difficulty]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.raidDifficulty === cfg.difficulty);
  });
  document.querySelectorAll("[data-raid-support]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.raidSupport === cfg.support);
  });

  const report = sim.evaluateRaidPack(cfg, appState.gearOverrides);

  renderStatusResources();
  renderHeatstrokeCard();

  document.getElementById("raid-weight-badge").textContent = `${report.totalKg} kg total`;

  const verdictCard = document.getElementById("raid-verdict-card");
  verdictCard.classList.remove("is-ok", "is-warn", "is-danger");
  verdictCard.classList.add(`is-${report.level}`);

  document.getElementById("raid-verdict-title").textContent = report.verdict;
  document.getElementById("raid-verdict-badge").textContent = report.badge;
  document.getElementById("raid-verdict-advice").textContent = report.advice;

  document.getElementById("raid-stat-ok").textContent = `${report.okCount}/${report.items.length}`;
  document.getElementById("raid-stat-ko").textContent = String(report.dangerCount + report.warnCount);
  document.getElementById("raid-stat-water").textContent = `${report.requiredWaterL.toFixed(1)} L`;
  document.getElementById("raid-stat-load").textContent =
    cfg.support === "qrx16" ? `${report.carriedKg} / ${report.robotKg} kg` : `${report.carriedKg} kg dos`;

  const categories = ["Comm & Sécurité", "Vivres & Eau", "Matériel Technique"];
  const listEl = document.getElementById("raid-gear-list");

  listEl.innerHTML = categories
    .map((cat) => {
      const subset = report.items.filter((i) => i.category === cat);
      if (!subset.length) return "";

      const cardsHtml = subset
        .map((item) => {
          const badgeClass =
            item.status === "ok" ? "badge-ok" : item.status === "warn" ? "badge-warn" : "badge-danger";
          const badgeText =
            item.status === "ok" ? "OPÉRATIONNEL" : item.status === "warn" ? "CONNECTIQUE" : "ANOMALIE";

          const issuesHtml = item.issues.length
            ? `<div class="gear-issue-list">${item.issues
                .map((msg) => `<span class="gear-issue">⚠ ${escapeHtml(msg)}</span>`)
                .join("")}</div>`
            : "";

          const fixBtnHtml = item.fixLabel
            ? `<button
                type="button"
                class="btn-tactical btn-primary"
                data-fix-gear="${escapeHtml(item.id)}"
                data-fix-type="${escapeHtml(item.fixType)}"
              >${escapeHtml(item.fixLabel)}</button>`
            : "";

          return `
            <article class="gear-card is-${item.status}">
              <div class="card-top">
                <h3>${escapeHtml(item.name)}</h3>
                <span class="badge ${badgeClass}">${badgeText}</span>
              </div>
              <p class="gear-meta">${escapeHtml(item.metaLine)}</p>
              ${issuesHtml}
              ${fixBtnHtml}
            </article>
          `;
        })
        .join("");

      return `<div class="gear-group-title">${cat}</div>${cardsHtml}`;
    })
    .join("");

  listEl.querySelectorAll("[data-fix-gear]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyGearFix(btn.dataset.fixGear, btn.dataset.fixType);
    });
  });
}

function applyGearFix(gearId, fixType) {
  const sim = window.NamibSim;
  const cfg = appState.raidConfig;
  const current = appState.gearOverrides[gearId] || {};

  if (fixType === "refill-water") {
    const litersPerDay = cfg.difficulty === "extreme" ? 5.0 : 3.5;
    sim.resources.water = Math.max(sim.resources.water, +(cfg.duration * litersPerDay).toFixed(1));
    showToast(`Réserve d'eau complétée à ${sim.resources.water.toFixed(1)} L`);
  } else if (fixType === "add-food") {
    appState.gearOverrides[gearId] = { ...current, daysPacked: Number(cfg.duration) };
    showToast(`Rations complétées pour ${cfg.duration} jour(s)`);
  } else if (fixType === "pack-item") {
    appState.gearOverrides[gearId] = { ...current, present: true };
    showToast("Équipement détecté dans le paquetage (RFID OK)");
  } else if (fixType === "charge-item") {
    appState.gearOverrides[gearId] = { ...current, battery: 100 };
    if (gearId === "gear-qrx16") sim.robots.qrx16.battery = 100;
    showToast("Batterie rechargée à 100%");
  } else if (fixType === "fix-connector") {
    appState.gearOverrides[gearId] = { ...current, connectorOk: true };
    showToast("Connectique adaptée et vérifiée");
  } else if (fixType === "fix-all") {
    appState.gearOverrides[gearId] = { ...current, present: true, battery: 100, connectorOk: true };
    showToast("Équipement remis en état opérationnel");
  }

  saveState();
  triggerHaptic(18);
  renderRaidPackChecker();
  renderRobotsScreen();
}

function fixAllGearAnomalies() {
  const sim = window.NamibSim;
  const cfg = appState.raidConfig;
  const report = sim.evaluateRaidPack(cfg, appState.gearOverrides);

  report.items.forEach((item) => {
    if (item.kind === "water") {
      sim.resources.water = Math.max(sim.resources.water, item.requiredWaterL);
    } else if (item.kind === "food") {
      appState.gearOverrides[item.id] = { daysPacked: Number(cfg.duration) };
    } else {
      appState.gearOverrides[item.id] = {
        present: true,
        battery: item.defaultBattery === null ? null : 100,
        connectorOk: true
      };
    }
  });
  sim.robots.qrx16.battery = 100;

  saveState();
  NamibAudio.playConfirm();
  triggerHaptic([20, 30, 20]);
  renderRaidPackChecker();
  renderRobotsScreen();
  showToast("Toutes les anomalies ont été corrigées — Paquetage GO !");
}

function runAutoScanSequence() {
  const scanBtn = document.getElementById("btn-run-autoscan");
  if (!scanBtn || scanBtn.disabled) return;

  scanBtn.disabled = true;
  scanBtn.classList.add("is-scanning");
  scanBtn.textContent = "📡 Scan RFID, batteries & connectique...";
  triggerHaptic([15, 40, 15]);

  setTimeout(() => {
    scanBtn.disabled = false;
    scanBtn.classList.remove("is-scanning");
    scanBtn.textContent = "⚡ Lancer Auto-Check RFID & Télémétrie";

    const report = window.NamibSim.evaluateRaidPack(appState.raidConfig, appState.gearOverrides);
    renderRaidPackChecker();

    if (report.level === "ok") {
      NamibAudio.playConfirm();
      triggerHaptic([20, 30, 20]);
      showToast("Auto-Check terminé : Paquetage 100% opérationnel !");
    } else {
      NamibAudio.playStormAlert();
      triggerHaptic([50, 30, 50]);
      showToast(`Auto-Check : ${report.dangerCount + report.warnCount} anomalie(s) détectée(s)`, "danger");
    }
  }, 850);
}
// =========================================================
// MODULE 03 : FLOTTE ROBOTS QrX16 & CH2019 (ÉTAPE 4)
// =========================================================
function renderAlertControls() {
  const soundBtn = document.getElementById("btn-toggle-sound");
  const vibBtn = document.getElementById("btn-toggle-vibrate");
  const engineBadge = document.getElementById("alert-engine-badge");

  if (soundBtn) {
    soundBtn.classList.toggle("is-on", appState.soundEnabled);
    soundBtn.setAttribute("aria-pressed", String(appState.soundEnabled));
    soundBtn.textContent = appState.soundEnabled ? "🔊 Son : ON" : "🔇 Son : OFF";
  }

  if (vibBtn) {
    vibBtn.classList.toggle("is-on", appState.vibrateEnabled);
    vibBtn.setAttribute("aria-pressed", String(appState.vibrateEnabled));
    vibBtn.textContent = appState.vibrateEnabled ? "📳 Vibreur : ON" : "📴 Vibreur : OFF";
  }

  if (engineBadge) {
    const active = appState.soundEnabled || appState.vibrateEnabled;
    engineBadge.textContent = active ? "ACTIF" : "SILENCIEUX";
  }
}

function renderQrx16Card() {
  const qrx = window.NamibSim.robots.qrx16;
  const card = document.getElementById("qrx16-card");
  if (!card) return;

  const isExtracting = qrx.mode === "extract-camp" || qrx.mode === "extract-heli";
  card.classList.toggle("is-alert-state", isExtracting);

  const badge = document.getElementById("qrx-mode-badge");
  const modeLabels = {
    follow: ["SUIVI AUTO", "badge-ok"],
    recall: ["RAPPEL EN COURS", "badge-warn"],
    hold: ["STOP / VEILLE", ""],
    "extract-camp": ["EXTRACTION CAMP", "badge-danger"],
    "extract-heli": ["EXTRACTION HÉLI", "badge-danger"]
  };
  const [label, cls] = modeLabels[qrx.mode] || ["ACTIF", "badge-ok"];
  badge.textContent = label;
  badge.className = `badge ${cls}`.trim();

  document.getElementById("qrx-bat").textContent = `${Math.round(qrx.battery)}%`;
  document.getElementById("qrx-dist").textContent = isExtracting ? "À BORD" : `${qrx.distanceM} m`;
  document.getElementById("qrx-load").textContent = `${qrx.loadKg} kg`;
  document.getElementById("qrx-temp").textContent = `${qrx.motorTemp}°C`;

  document.querySelectorAll("[data-qrx-mode]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.qrxMode === qrx.mode);
  });

  const extractBox = document.getElementById("qrx-extract-box");
  if (extractBox) {
    extractBox.hidden = !isExtracting;
    if (isExtracting) {
      const destName = qrx.mode === "extract-camp" ? "Camp de base" : "Hélisurface";
      document.getElementById("qrx-extract-label").textContent = `Route autonome → ${destName}`;
      document.getElementById("qrx-extract-eta").textContent = `ETA ${qrx.etaMin} min`;
      document.getElementById("qrx-extract-fill").style.width = `${Math.round(qrx.extractProgress * 100)}%`;
    }
  }
}

function renderCh2019Card() {
  const ch = window.NamibSim.robots.ch2019;
  const card = document.getElementById("ch2019-card");
  if (!card) return;

  const hasDanger = ch.status === "snake" || ch.status === "storm";
  card.classList.toggle("is-alert-state", hasDanger);

  const badge = document.getElementById("ch-status-badge");
  const statusMap = {
    veille: ["RONDE ACTIVE", "badge-ok"],
    pause: ["EN PAUSE", ""],
    snake: ["ALERTE SERPENT", "badge-danger"],
    storm: ["ALERTE ORAGE", "badge-warn"],
    deterrent: ["DISSUASION", "badge-warn"]
  };
  const [label, cls] = statusMap[ch.status] || ["VEILLE", "badge-ok"];
  badge.textContent = label;
  badge.className = `badge ${cls}`.trim();

  document.getElementById("ch-bat").textContent = `${ch.battery}%`;
  document.getElementById("ch-sector").textContent = ch.sector;
  document.getElementById("ch-threat-val").textContent = ch.threat
    ? ch.threat.type === "snake"
      ? `Serpent (${ch.threat.distM} m)`
      : `Orage (${ch.threat.sector})`
    : "Aucune";

  const patrolBtn = document.getElementById("btn-ch-patrol");
  if (patrolBtn) {
    patrolBtn.textContent = ch.patrolling ? "⏸ Pause ronde" : "▶ Reprendre ronde";
  }
}

function renderAlertsLog() {
  const log = window.NamibSim.robots.alertsLog;
  const countEl = document.getElementById("alerts-log-count");
  const listEl = document.getElementById("robots-alert-log");
  if (!listEl) return;

  if (countEl) {
    countEl.textContent = `${log.length} entrée${log.length > 1 ? "s" : ""}`;
  }

  listEl.innerHTML = log
    .map(
      (entry) => `
      <div class="alert-log-item is-${escapeHtml(entry.level)}">
        <span class="alert-log-meta">${escapeHtml(entry.time)} · ${escapeHtml(entry.source)}</span>
        <strong class="alert-log-title">${escapeHtml(entry.title)}</strong>
        <span class="alert-log-detail">${escapeHtml(entry.detail)}</span>
      </div>
    `
    )
    .join("");
}

function drawCh2019Radar() {
  const canvas = document.getElementById("ch2019-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const ch = window.NamibSim.robots.ch2019;

  const styles = getComputedStyle(document.documentElement);
  const bg = styles.getPropertyValue("--radar-bg").trim() || "#090d12";
  const grid = styles.getPropertyValue("--radar-grid").trim() || "#263241";
  const cyan = styles.getPropertyValue("--cyan").trim();
  const ok = styles.getPropertyValue("--ok").trim();
  const warn = styles.getPropertyValue("--warn").trim();
  const danger = styles.getPropertyValue("--danger").trim();

  const w = canvas.width;
  const h = canvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w, h) * 0.4;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Cercles de portée (10 m, 25 m)
  ctx.strokeStyle = grid;
  ctx.lineWidth = 1.2;
  [0.45, 0.85, 1.0].forEach((ratio) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r * ratio, 0, Math.PI * 2);
    ctx.stroke();
  });

  // Onde dissuasion active
  if (ch.status === "deterrent") {
    const waveR = r * (0.25 + ((Date.now() % 600) / 600) * 0.75);
    ctx.strokeStyle = warn;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, waveR, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Camp central
  ctx.fillStyle = ok;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 8);
  ctx.lineTo(cx + 8, cy + 6);
  ctx.lineTo(cx - 8, cy + 6);
  ctx.closePath();
  ctx.fill();

  // Position CH2019 sur le cercle de ronde
  const bx = cx + Math.cos(ch.angle) * (r * 0.78);
  const by = cy + Math.sin(ch.angle) * (r * 0.78);

  // Cône capteur infrarouge
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.arc(bx, by, 34, ch.angle - 0.5, ch.angle + 0.5);
  ctx.closePath();
  ctx.fillStyle = "rgba(56, 189, 248, 0.2)";
  ctx.fill();
  ctx.restore();

  // Point CH2019
  ctx.fillStyle = cyan;
  ctx.beginPath();
  ctx.arc(bx, by, 5.5, 0, Math.PI * 2);
  ctx.fill();

  // Menace détectée (serpent ou front orageux)
  if (ch.threat) {
    const tx = cx + Math.cos(ch.threat.angle) * (r * ch.threat.distNorm);
    const ty = cy + Math.sin(ch.threat.angle) * (r * ch.threat.distNorm);
    const pulse = 7 + Math.sin(radarAngle * 6) * 4;
    const color = ch.threat.type === "snake" ? danger : warn;

    ctx.strokeStyle = color;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(tx, ty, pulse, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(tx, ty, 5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function renderRobotsScreen() {
  renderAlertControls();
  renderQrx16Card();
  renderCh2019Card();
  renderAlertsLog();
  renderGlobalAlertBanner();
}

// =========================================================
// BOUCLE D'ANIMATION UNIFIÉE (RADAR + ROBOTS)
// =========================================================
const FRAME_MS = 1000 / 60;
let lastStepAt = performance.now();
let lastHudSync = 0;
const reduceMotionMQ = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

// Fait avancer le monde simulé de "k" images à 60 Hz (aucun accès DOM, sauf à l'arrivée du QrX16)
function stepWorld(k) {
  const sim = window.NamibSim;
  const slow = reduceMotionMQ && reduceMotionMQ.matches ? 0.25 : 1;
  radarAngle = (radarAngle + 0.025 * k * slow) % (Math.PI * 2);

  if (sim.gps.moving) {
    sim.gps.extractPos = null;
    sim.gps.progress += 0.0018 * k;
    if (sim.gps.progress > 1) sim.gps.progress = 0;
    if (sim.gps.mode === "sim") {
      sim.gps.lat = -24.7241 + sim.gps.progress * 0.019;
      sim.gps.lon = 15.3418 + sim.gps.progress * 0.024;
    }
  }

  const { extractionFinished } = sim.stepRobots(k);
  if (extractionFinished) {
    NamibAudio.playConfirm();
    triggerHaptic([30, 50, 30]);
    if (sim.robots.activeAlert && sim.robots.activeAlert.type === "emergency") {
      sim.robots.activeAlert = null;
    }
    renderRobotsScreen();
    renderGpsTelemetry();
    showToast(`QrX16 arrivé à destination : ${extractionFinished}`);
  }
}

// Temps réel écoulé -> images équivalentes. Plafonné pour qu'un onglet très longtemps masqué
// (timers ralentis par le navigateur) ne fasse pas un saut démesuré.
function advanceWorld() {
  const now = performance.now();
  const k = Math.min(3600, Math.max(0, (now - lastStepAt) / FRAME_MS));
  lastStepAt = now;
  if (k > 0) stepWorld(k);
}

function animateLoop(ts) {
  const sim = window.NamibSim;
  advanceWorld();

  // DOM : plafonné à 4 mises à jour/seconde au lieu d'une par image (≈ 375 mutations/s avant)
  if (ts - lastHudSync > 250) {
    lastHudSync = ts;
    const extracting =
      sim.robots.qrx16.mode === "extract-camp" || sim.robots.qrx16.mode === "extract-heli";
    if (appState.activeScreen === "cockpit" && (sim.gps.moving || extracting)) renderGpsTelemetry();
    if (appState.activeScreen === "robots" && extracting) renderQrx16Card();
  }

  if (appState.activeScreen === "cockpit") {
    drawRadar();
  } else if (appState.activeScreen === "robots") {
    drawCh2019Radar();
    const sectorEl = document.getElementById("ch-sector");
    if (sectorEl && sectorEl.textContent !== sim.robots.ch2019.sector) {
      sectorEl.textContent = sim.robots.ch2019.sector;
    }
  }

  requestAnimationFrame(animateLoop);
}

// --- Horloge de mission ---
function updateMissionClock() {
  const clockEl = document.getElementById("mission-clock");
  if (!clockEl) return;
  clockEl.textContent = new Date().toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

// --- Initialisation globale ---
document.addEventListener("DOMContentLoaded", () => {
  ensureInitialTaskState();
  applyTheme(appState.theme);
  navigateTo(appState.activeScreen, { silent: true });

  // 1. Navigation basse / latérale
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => navigateTo(btn.dataset.target));
  });

  // 2. Thème Nuit / Soleil
  const themeBtn = document.getElementById("theme-toggle");
  if (themeBtn) themeBtn.addEventListener("click", toggleTheme);

  // 3. Actions du bandeau d'alerte global
  const alertActionBtn = document.getElementById("btn-alert-action");
  if (alertActionBtn) {
    alertActionBtn.addEventListener("click", () => {
      const active = window.NamibSim.robots.activeAlert;
      if (!active) return;

      if (active.type === "snake") {
        NamibAudio.playDeterrentPulse();
        triggerHaptic([35, 30, 35]);
        window.NamibSim.activateCh2019Deterrent();
        renderRobotsScreen();
        showToast("CH2019 : dissuasion émise — serpent éloigné");
      } else if (active.type === "storm") {
        window.NamibSim.setQrxMode("extract-camp");
        window.NamibSim.clearActiveAlert();
        NamibAudio.playExtractionSiren();
        navigateTo("robots", { silent: true });
        renderRobotsScreen();
        showToast("Repli automatique vers le Camp engagé !");
      } else {
        navigateTo("robots", { silent: true });
      }
    });
  }

  const alertAckBtn = document.getElementById("btn-alert-ack");
  if (alertAckBtn) {
    alertAckBtn.addEventListener("click", () => {
      window.NamibSim.clearActiveAlert();
      triggerHaptic(15);
      renderRobotsScreen();
      showToast("Alerte acquittée et archivée au journal");
    });
  }

  // 5. Actions Cockpit (Étape 2)
  const drinkBtn = document.getElementById("btn-drink-water");
  if (drinkBtn) {
    drinkBtn.addEventListener("click", () => {
      const ok = window.NamibSim.drinkWater();
      triggerHaptic(15);
      if (ok) {
        renderCockpit();
        renderRaidPackChecker();
        showToast("Hydratation +12% · Réserve eau mise à jour");
      } else {
        showToast("Réserve d'eau critique épuisée !", "danger");
      }
    });
  }

  const presetBtn = document.getElementById("btn-toggle-preset");
  if (presetBtn) {
    presetBtn.addEventListener("click", () => {
      const next = window.NamibSim.preset === "extreme" ? "dawn" : "extreme";
      window.NamibSim.applyPreset(next);
      triggerHaptic(20);
      renderCockpit();
      showToast(
        next === "dawn"
          ? "Scénario Aube 05h30 — Fenêtre favorable au départ"
          : "Scénario Pic +70°C — Alerte coup de chaleur active",
        next === "extreme" ? "danger" : "default"
      );
    });
  }

  document.querySelectorAll("[data-weather-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.weatherMode = btn.dataset.weatherMode;
      appState.selectedDayIndex = appState.weatherMode === "history" ? 3 : 0;
      saveState();
      triggerHaptic(10);
      renderWeatherSection();
    });
  });

  const gpsRealBtn = document.getElementById("btn-gps-real");
  if (gpsRealBtn) gpsRealBtn.addEventListener("click", requestRealGps);

  const simMoveBtn = document.getElementById("btn-sim-move");
  if (simMoveBtn) {
    simMoveBtn.addEventListener("click", () => {
      window.NamibSim.gps.moving = !window.NamibSim.gps.moving;
      triggerHaptic(15);
      renderGpsTelemetry();
      showToast(
        window.NamibSim.gps.moving
          ? "Simulation de progression sur l'itinéraire activée"
          : "Progression mise en pause"
      );
    });
  }

  // 6. Actions Check-list & Paquetage (Étape 3)
  document.querySelectorAll("[data-checklist-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.checklistTab = btn.dataset.checklistTab;
      saveState();
      triggerHaptic(10);
      renderChecklistScreen();
    });
  });

  document.querySelectorAll("[data-task-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.taskFilter = btn.dataset.taskFilter;
      saveState();
      triggerHaptic(10);
      renderCampProtocols();
    });
  });

  const resetDailyBtn = document.getElementById("btn-reset-daily");
  if (resetDailyBtn) {
    resetDailyBtn.addEventListener("click", () => {
      getAllCampTasks().forEach((t) => {
        if (t.type === "repeat") appState.completedTasks[t.id] = false;
      });
      saveState();
      triggerHaptic(15);
      renderCampProtocols();
      showToast("Routine quotidienne réinitialisée");
    });
  }

  const addTaskForm = document.getElementById("form-add-task");
  if (addTaskForm) {
    addTaskForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const titleInput = document.getElementById("input-task-title");
      const catSelect = document.getElementById("input-task-cat");
      const title = titleInput.value.trim();
      if (!title) return;

      const newTask = {
        id: `custom-${Date.now()}`,
        title,
        detail: "Opération ponctuelle ajoutée par l'explorateur.",
        category: catSelect.value,
        type: "once",
        schedule: "J42 · Ajout manuel",
        critical: false
      };

      appState.customTasks.unshift(newTask);
      appState.completedTasks[newTask.id] = false;
      appState.taskFilter = "all";
      saveState();

      titleInput.value = "";
      triggerHaptic(15);
      renderCampProtocols();
      showToast("Protocole ponctuel ajouté et sauvegardé");
    });
  }

  document.querySelectorAll("[data-raid-duration]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.raidConfig.duration = Number(btn.dataset.raidDuration);
      saveState();
      triggerHaptic(10);
      renderRaidPackChecker();
      renderRobotsScreen();
    });
  });

  document.querySelectorAll("[data-raid-difficulty]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.raidConfig.difficulty = btn.dataset.raidDifficulty;
      saveState();
      triggerHaptic(10);
      renderRaidPackChecker();
      renderRobotsScreen();
    });
  });

  document.querySelectorAll("[data-raid-support]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.raidConfig.support = btn.dataset.raidSupport;
      saveState();
      triggerHaptic(10);
      renderRaidPackChecker();
      renderRobotsScreen();
    });
  });

  const autoScanBtn = document.getElementById("btn-run-autoscan");
  if (autoScanBtn) autoScanBtn.addEventListener("click", runAutoScanSequence);

  const fixAllBtn = document.getElementById("btn-fix-all-gear");
  if (fixAllBtn) fixAllBtn.addEventListener("click", fixAllGearAnomalies);

  const resetGearBtn = document.getElementById("btn-reset-gear");
  if (resetGearBtn) {
    resetGearBtn.addEventListener("click", () => {
      appState.gearOverrides = {};
      window.NamibSim.resources.water = 18.0;
      saveState();
      triggerHaptic(15);
      renderRaidPackChecker();
      showToast("Anomalies matériel réinitialisées pour test");
    });
  }

  // 7. Actions Robots & Alertes (Étape 4)
  const toggleSoundBtn = document.getElementById("btn-toggle-sound");
  if (toggleSoundBtn) {
    toggleSoundBtn.addEventListener("click", () => {
      appState.soundEnabled = !appState.soundEnabled;
      saveState();
      renderAlertControls();
      if (appState.soundEnabled) NamibAudio.playConfirm();
      showToast(appState.soundEnabled ? "Alertes sonores activées" : "Mode muet activé");
    });
  }

  const toggleVibBtn = document.getElementById("btn-toggle-vibrate");
  if (toggleVibBtn) {
    toggleVibBtn.addEventListener("click", () => {
      appState.vibrateEnabled = !appState.vibrateEnabled;
      saveState();
      renderAlertControls();
      if (appState.vibrateEnabled) triggerHaptic([30, 40, 30]);
      showToast(appState.vibrateEnabled ? "Alertes vibratiles activées" : "Vibreur désactivé");
    });
  }

  const testAlertBtn = document.getElementById("btn-test-alert");
  if (testAlertBtn) {
    testAlertBtn.addEventListener("click", () => {
      NamibAudio.playConfirm();
      triggerHaptic([40, 30, 40]);
      showToast("Signal sonore & vibratile testé");
    });
  }

  const simSnakeBtn = document.getElementById("btn-sim-snake");
  if (simSnakeBtn) simSnakeBtn.addEventListener("click", () => triggerCriticalAlert("snake"));

  const simStormBtn = document.getElementById("btn-sim-storm");
  if (simStormBtn) simStormBtn.addEventListener("click", () => triggerCriticalAlert("storm"));

  document.querySelectorAll("[data-qrx-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      window.NamibSim.setQrxMode(btn.dataset.qrxMode);
      NamibAudio.playConfirm();
      triggerHaptic(15);
      renderRobotsScreen();
    });
  });

  const qrxCampBtn = document.getElementById("btn-qrx-camp");
  if (qrxCampBtn) {
    qrxCampBtn.addEventListener("click", () => {
      window.NamibSim.setQrxMode("extract-camp");
      NamibAudio.playExtractionSiren();
      triggerHaptic([140, 70, 220]);
      renderRobotsScreen();
      showToast("Extraction autonome QrX16 → Camp engagée !", "danger");
    });
  }

  const qrxHeliBtn = document.getElementById("btn-qrx-heli");
  if (qrxHeliBtn) {
    qrxHeliBtn.addEventListener("click", () => {
      window.NamibSim.setQrxMode("extract-heli");
      NamibAudio.playExtractionSiren();
      triggerHaptic([140, 70, 220]);
      renderRobotsScreen();
      showToast("Extraction autonome QrX16 → Hélisurface engagée !", "danger");
    });
  }

  const qrxCancelBtn = document.getElementById("btn-qrx-cancel");
  if (qrxCancelBtn) {
    qrxCancelBtn.addEventListener("click", () => {
      window.NamibSim.setQrxMode("hold");
      triggerHaptic(20);
      renderRobotsScreen();
      showToast("Extraction annulée — QrX16 en arrêt sécurité");
    });
  }

  const chPatrolBtn = document.getElementById("btn-ch-patrol");
  if (chPatrolBtn) {
    chPatrolBtn.addEventListener("click", () => {
      const ch = window.NamibSim.robots.ch2019;
      ch.patrolling = !ch.patrolling;
      if (!ch.threat) ch.status = ch.patrolling ? "veille" : "pause";
      triggerHaptic(12);
      renderCh2019Card();
      showToast(ch.patrolling ? "CH2019 : ronde périmétrique reprise" : "CH2019 : ronde en pause");
    });
  }

  const chDeterrentBtn = document.getElementById("btn-ch-deterrent");
  if (chDeterrentBtn) {
    chDeterrentBtn.addEventListener("click", () => {
      NamibAudio.playDeterrentPulse();
      triggerHaptic([35, 30, 35]);
      const repelled = window.NamibSim.activateCh2019Deterrent();
      renderRobotsScreen();
      showToast(repelled ? "Serpent repoussé hors périmètre !" : "Impulsion dissuasive CH2019 émise");
    });
  }

  // 8. Premiers rendus + horloge + boucle d'animation
  renderCockpit();
  renderChecklistScreen();
  renderRobotsScreen();
  updateMissionClock();
  setInterval(updateMissionClock, 1000);
  // Onglet masqué : requestAnimationFrame s'arrête, donc la simulation (extraction du QrX16,
  // marche) gelait pendant qu'on consultait la vue pilote. Ce minuteur la fait continuer.
  setInterval(() => {
    if (document.hidden) advanceWorld();
  }, 500);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) advanceWorld(); // rattrape le temps écoulé sans saut
  });
  requestAnimationFrame(animateLoop);
});