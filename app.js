/* =========================================================
   NAMIB-OS — Étape 3 : Navigation, Cockpit & Check-list / Raid
   ========================================================= */

const STORAGE_KEY = "namib_os_state_v1";

const DEFAULT_STATE = {
  activeScreen: "cockpit",
  theme: "night", // "night" | "sun"
  weatherMode: "history", // "history" | "forecast"
  selectedDayIndex: 3,
  // État Étape 3
  checklistTab: "camp", // "camp" | "raid"
  taskFilter: "all", // "all" | "todo" | "repeat" | "once"
  completedTasks: null, // initialisé depuis NamibSim.campTasks si null
  customTasks: [],
  raidConfig: {
    duration: 4,
    difficulty: "extreme",
    support: "qrx16"
  },
  gearOverrides: {}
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

// --- Feedback tactile & visuel ---
function triggerHaptic(pattern = 15) {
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
  }, 2600);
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
  if (contentArea) {
    contentArea.scrollTop = 0;
  }

  appState.activeScreen = screenName;
  saveState();

  if (screenName === "cockpit") renderCockpit();
  if (screenName === "checklist") renderChecklistScreen();

  if (!silent) {
    triggerHaptic(12);
  }
}

// --- Barre de statut : ressources synchronisées ---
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
  factorsEl.innerHTML = risk.factors
    .map((f) => `<span class="factor-tag">${f}</span>`)
    .join("");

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

  const list =
    appState.weatherMode === "history"
      ? sim.weatherHistory4d
      : sim.weatherForecast4d;

  if (appState.selectedDayIndex >= list.length) {
    appState.selectedDayIndex = 0;
  }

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

function drawRadar() {
  const canvas = document.getElementById("radar-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const sim = window.NamibSim;

  const styles = getComputedStyle(document.documentElement);
  const bg = styles.getPropertyValue("--radar-bg").trim();
  const grid = styles.getPropertyValue("--radar-grid").trim();
  const sweep = styles.getPropertyValue("--radar-sweep").trim();
  const textSecondary = styles.getPropertyValue("--text-secondary").trim();
  const cyan = styles.getPropertyValue("--cyan").trim();
  const ok = styles.getPropertyValue("--ok").trim();
  const danger = styles.getPropertyValue("--danger").trim();
  const accent = styles.getPropertyValue("--accent").trim();

  const w = canvas.width;
  const h = canvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const radius = Math.min(w, h) * 0.42;

  const toCanvas = (pt) => ({
    x: cx + pt.x * radius,
    y: cy + pt.y * radius
  });

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = grid;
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

  ctx.fillStyle = textSecondary;
  ctx.font = "bold 11px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("N", cx, cy - radius - 12);
  ctx.fillText("S", cx, cy + radius + 20);
  ctx.fillText("O", cx - radius - 16, cy + 4);
  ctx.fillText("E", cx + radius + 16, cy + 4);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, radius, radarAngle, radarAngle + 0.55);
  ctx.closePath();
  ctx.fillStyle = sweep;
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  sim.gps.route.forEach((wp, idx) => {
    const p = toCanvas(wp);
    if (idx === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.stroke();
  ctx.restore();

  sim.gps.route.slice(1).forEach((wp) => {
    const p = toCanvas(wp);
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
  });

  const campPt = toCanvas(sim.gps.camp);
  ctx.fillStyle = ok;
  ctx.beginPath();
  ctx.moveTo(campPt.x, campPt.y - 8);
  ctx.lineTo(campPt.x + 8, campPt.y + 6);
  ctx.lineTo(campPt.x - 8, campPt.y + 6);
  ctx.closePath();
  ctx.fill();
  ctx.font = "bold 10px system-ui, sans-serif";
  ctx.fillText("CAMP", campPt.x, campPt.y + 18);

  const heliPt = toCanvas(sim.gps.helipad);
  ctx.strokeStyle = danger;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(heliPt.x, heliPt.y, 9, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = danger;
  ctx.font = "bold 11px system-ui, sans-serif";
  ctx.fillText("H", heliPt.x, heliPt.y + 4);

  const mePos = sim.getExplorerRadarPos();
  const mePt = toCanvas(mePos);

  const botPt = { x: mePt.x - 14, y: mePt.y + 9 };
  ctx.fillStyle = accent;
  ctx.fillRect(botPt.x - 4, botPt.y - 4, 8, 8);

  const pulse = 7 + Math.sin(radarAngle * 3) * 3;
  ctx.strokeStyle = cyan;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(mePt.x, mePt.y, pulse, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = cyan;
  ctx.beginPath();
  ctx.arc(mePt.x, mePt.y, 5, 0, Math.PI * 2);
  ctx.fill();
}

function animateRadar() {
  const sim = window.NamibSim;
  radarAngle = (radarAngle + 0.025) % (Math.PI * 2);

  if (sim.gps.moving) {
    sim.gps.progress += 0.0018;
    if (sim.gps.progress > 1) sim.gps.progress = 0;
    if (sim.gps.mode === "sim") {
      sim.gps.lat = -24.7241 + sim.gps.progress * 0.019;
      sim.gps.lon = 15.3418 + sim.gps.progress * 0.024;
    }
    renderGpsTelemetry();
  }

  if (appState.activeScreen === "cockpit") {
    drawRadar();
  }

  requestAnimationFrame(animateRadar);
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
  // Onglets Camp / Paquetage Raid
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
  const criticalRemaining = tasks.filter(
    (t) => t.critical && !appState.completedTasks[t.id]
  ).length;
  const pct = total ? Math.round((doneCount / total) * 100) : 0;

  document.getElementById("camp-progress-title").textContent =
    `${doneCount} / ${total} protocoles validés`;

  const badgeEl = document.getElementById("camp-progress-badge");
  badgeEl.textContent = pct === 100 ? "CONFORME 100%" : `${pct}%`;
  badgeEl.classList.toggle("badge-ok", pct === 100);

  const fillEl = document.getElementById("camp-progress-fill");
  fillEl.style.width = `${pct}%`;
  fillEl.classList.toggle("is-complete", pct === 100);

  document.getElementById("camp-critical-stat").textContent =
    criticalRemaining === 0
      ? "Tous les protocoles critiques sont OK"
      : `Critiques restants : ${criticalRemaining}`;

  // Filtres actifs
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

      const allDone = getAllCampTasks().every((t) => appState.completedTasks[t.id]);
      if (allDone) {
        showToast("Cahier des charges camp validé à 100% !");
      }
    });
  });
}

function renderRaidPackChecker() {
  const sim = window.NamibSim;
  const cfg = appState.raidConfig;

  // Mise à jour des boutons de configuration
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

  // Synchronise le Cockpit (poids portage & barre statut eau)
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
  document.getElementById("raid-stat-ko").textContent = String(
    report.dangerCount + report.warnCount
  );
  document.getElementById("raid-stat-water").textContent = `${report.requiredWaterL.toFixed(1)} L`;
  document.getElementById("raid-stat-load").textContent =
    cfg.support === "qrx16"
      ? `${report.carriedKg} / ${report.robotKg} kg`
      : `${report.carriedKg} kg dos`;

  // Grouper les équipements par catégorie
  const categories = ["Comm & Sécurité", "Vivres & Eau", "Matériel Technique"];
  const listEl = document.getElementById("raid-gear-list");

  listEl.innerHTML = categories
    .map((cat) => {
      const subset = report.items.filter((i) => i.category === cat);
      if (!subset.length) return "";

      const cardsHtml = subset
        .map((item) => {
          const badgeClass =
            item.status === "ok"
              ? "badge-ok"
              : item.status === "warn"
                ? "badge-warn"
                : "badge-danger";
          const badgeText =
            item.status === "ok"
              ? "OPÉRATIONNEL"
              : item.status === "warn"
                ? "CONNECTIQUE"
                : "ANOMALIE";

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

  // Brancher les boutons de correction rapide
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

  saveState();
  triggerHaptic([20, 30, 20]);
  renderRaidPackChecker();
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

    const report = window.NamibSim.evaluateRaidPack(
      appState.raidConfig,
      appState.gearOverrides
    );
    renderRaidPackChecker();

    if (report.level === "ok") {
      triggerHaptic([20, 30, 20]);
      showToast("Auto-Check terminé : Paquetage 100% opérationnel !");
    } else {
      triggerHaptic([50, 30, 50]);
      showToast(
        `Auto-Check : ${report.dangerCount + report.warnCount} anomalie(s) détectée(s)`,
        "danger"
      );
    }
  }, 850);
}

// --- Horloge de mission temps réel ---
function updateMissionClock() {
  const clockEl = document.getElementById("mission-clock");
  if (!clockEl) return;

  const now = new Date();
  clockEl.textContent = now.toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

// --- Initialisation ---
document.addEventListener("DOMContentLoaded", () => {
  ensureInitialTaskState();
  applyTheme(appState.theme);
  navigateTo(appState.activeScreen, { silent: true });

  // 1. Navigation basse (4 onglets)
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => navigateTo(btn.dataset.target));
  });

  // 2. Bascule Mode Soleil / Mode Nuit
  const themeBtn = document.getElementById("theme-toggle");
  if (themeBtn) themeBtn.addEventListener("click", toggleTheme);

  // 3. Bouton SOS rapide
  const sosBtn = document.getElementById("sos-quick-btn");
  if (sosBtn) {
    sosBtn.addEventListener("click", () => {
      triggerHaptic([60, 40, 60]);
      navigateTo("starcommand", { silent: true });
      showToast("Canal SOS prêt — Activation complète aux étapes 4 et 5", "danger");
    });
  }

  // 4. Actions Cockpit (Étape 2)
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

  // 5. Actions Check-list & Paquetage (Étape 3)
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
        if (t.type === "repeat") {
          appState.completedTasks[t.id] = false;
        }
      });
      saveState();
      triggerHaptic(15);
      renderCampProtocols();
      showToast("Routine quotidienne réinitialisée pour une nouvelle journée");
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

  // Configuration du Raid
  document.querySelectorAll("[data-raid-duration]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.raidConfig.duration = Number(btn.dataset.raidDuration);
      saveState();
      triggerHaptic(10);
      renderRaidPackChecker();
    });
  });

  document.querySelectorAll("[data-raid-difficulty]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.raidConfig.difficulty = btn.dataset.raidDifficulty;
      saveState();
      triggerHaptic(10);
      renderRaidPackChecker();
    });
  });

  document.querySelectorAll("[data-raid-support]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.raidConfig.support = btn.dataset.raidSupport;
      saveState();
      triggerHaptic(10);
      renderRaidPackChecker();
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

  // 6. Premiers rendus + horloge + boucle radar
  renderCockpit();
  renderChecklistScreen();
  updateMissionClock();
  setInterval(updateMissionClock, 1000);
  requestAnimationFrame(animateRadar);
});