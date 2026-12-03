/* =========================================================
   NAMIB-OS — Étape 2 : Navigation, Thème & Écran Cockpit
   ========================================================= */

const STORAGE_KEY = "namib_os_state_v1";

const DEFAULT_STATE = {
  activeScreen: "cockpit",
  theme: "night", // "night" | "sun"
  weatherMode: "history", // "history" | "forecast"
  selectedDayIndex: 3
};

let appState = loadState();
let toastTimer = null;
let radarAngle = 0;

// --- Persistance locale (localStorage) ---
function loadState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? { ...DEFAULT_STATE, ...JSON.parse(saved) } : { ...DEFAULT_STATE };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
  } catch {
    // Stockage indisponible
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
    else if (r.water <= 19) waterPill.classList.add("is-warn");
    else waterPill.classList.add("is-ok");
  }
}

// =========================================================
// MODULE COCKPIT : ALERTE PRÉDICTIVE COUP DE CHALEUR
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

  // Facteurs détectés
  const factorsEl = document.getElementById("risk-factors");
  factorsEl.innerHTML = risk.factors
    .map((f) => `<span class="factor-tag">${f}</span>`)
    .join("");

  // Paramètres physiologiques
  document.getElementById("physio-hr").textContent = `${sim.physio.heartRate} bpm`;
  document.getElementById("physio-hydro").textContent = `${sim.physio.hydration}%`;
  document.getElementById("physio-temp").textContent = `${sim.physio.bodyTemp.toFixed(1)}°C`;
  document.getElementById("physio-pack").textContent = `${sim.physio.packWeight} kg`;

  // Libellé du bouton de bascule scénario thermique
  const presetBtn = document.getElementById("btn-toggle-preset");
  if (presetBtn) {
    presetBtn.textContent =
      sim.preset === "extreme" ? "🌅 Simuler Aube 05h30" : "🔥 Simuler Pic +70°C";
  }
}

// =========================================================
// MODULE COCKPIT : MÉTÉO TEMPS RÉEL & 4 JOURS
// =========================================================
function renderWeatherSection() {
  const sim = window.NamibSim;
  const w = sim.weather;

  document.getElementById("weather-summary").textContent = w.summary;
  document.getElementById("weather-uv-badge").textContent = `UV ${w.uvIndex}`;
  document.getElementById("w-ground").textContent = `+${w.groundTemp}°C`;
  document.getElementById("w-air").textContent = `${w.airTemp}°C`;
  document.getElementById("w-humidity").textContent = `${w.humidity}%`;
  document.getElementById("w-wind").textContent = `${w.windSpeed} km/h`;

  // Mise en évidence thermique sur les tuiles sol/air
  const groundTile = document.getElementById("w-ground").closest(".weather-tile");
  const airTile = document.getElementById("w-air").closest(".weather-tile");
  if (groundTile) groundTile.classList.toggle("is-hot", w.groundTemp >= 55);
  if (airTile) airTile.classList.toggle("is-hot", w.airTemp >= 40);

  // Onglets Cumul 4j / Prévisions Raid 4j
  document.querySelectorAll(".seg-btn").forEach((btn) => {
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

  // Brancher le clic sur chaque carte jour
  grid.querySelectorAll(".day-card").forEach((cardBtn) => {
    cardBtn.addEventListener("click", () => {
      appState.selectedDayIndex = Number(cardBtn.dataset.dayIndex);
      saveState();
      triggerHaptic(10);
      renderWeatherSection();
    });
  });

  // Détail du jour sélectionné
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

// =========================================================
// MODULE COCKPIT : RADAR TACTIQUE & GPS
// =========================================================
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

  // Lire les couleurs du thème actif (Mode Nuit ou Mode Soleil)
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

  // 1. Fond
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // 2. Cercles concentriques + axes cardinaux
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

  // Points cardinaux
  ctx.fillStyle = textSecondary;
  ctx.font = "bold 11px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("N", cx, cy - radius - 12);
  ctx.fillText("S", cx, cy + radius + 20);
  ctx.fillText("O", cx - radius - 16, cy + 4);
  ctx.fillText("E", cx + radius + 16, cy + 4);

  // 3. Balayage radar rotatif
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, radius, radarAngle, radarAngle + 0.55);
  ctx.closePath();
  ctx.fillStyle = sweep;
  ctx.fill();
  ctx.restore();

  // 4. Itinéraire du Raid (ligne en pointillés)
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

  // Balises d'itinéraire
  sim.gps.route.slice(1).forEach((wp) => {
    const p = toCanvas(wp);
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
  });

  // 5. Camp de base (carré/triangle vert)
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

  // 6. Hélisurface (cercle rouge + H)
  const heliPt = toCanvas(sim.gps.helipad);
  ctx.strokeStyle = danger;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(heliPt.x, heliPt.y, 9, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = danger;
  ctx.font = "bold 11px system-ui, sans-serif";
  ctx.fillText("H", heliPt.x, heliPt.y + 4);

  // 7. Position de l'explorateur + Robot QrX16 juste derrière
  const mePos = sim.getExplorerRadarPos();
  const mePt = toCanvas(mePos);

  // QrX16 en suivi rapproché
  const botPt = { x: mePt.x - 14, y: mePt.y + 9 };
  ctx.fillStyle = accent;
  ctx.fillRect(botPt.x - 4, botPt.y - 4, 8, 8);

  // Halo pulsant autour de l'explorateur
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

  // Si simulation de marche active, faire progresser l'explorateur sur le tracé
  if (sim.gps.moving) {
    sim.gps.progress += 0.0018;
    if (sim.gps.progress > 1) {
      sim.gps.progress = 0;
    }
    // Mise à jour réaliste des coordonnées Namib si en mode simulé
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

// --- Demande de vraie position GPS navigateur ---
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

// --- Rendu global du Cockpit ---
function renderCockpit() {
  renderStatusResources();
  renderHeatstrokeCard();
  renderWeatherSection();
  renderGpsTelemetry();
}

// --- Initialisation ---
document.addEventListener("DOMContentLoaded", () => {
  // 1. Appliquer l'état sauvegardé
  applyTheme(appState.theme);
  navigateTo(appState.activeScreen, { silent: true });

  // 2. Navigation basse (4 onglets)
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      navigateTo(btn.dataset.target);
    });
  });

  // 3. Bascule Mode Soleil / Mode Nuit
  const themeBtn = document.getElementById("theme-toggle");
  if (themeBtn) {
    themeBtn.addEventListener("click", toggleTheme);
  }

  // 4. Bouton SOS rapide
  const sosBtn = document.getElementById("sos-quick-btn");
  if (sosBtn) {
    sosBtn.addEventListener("click", () => {
      triggerHaptic([60, 40, 60]);
      navigateTo("starcommand", { silent: true });
      showToast("Canal SOS prêt — Activation complète aux étapes 4 et 5", "danger");
    });
  }

  // 5. Actions du module Coup de chaleur
  const drinkBtn = document.getElementById("btn-drink-water");
  if (drinkBtn) {
    drinkBtn.addEventListener("click", () => {
      const ok = window.NamibSim.drinkWater();
      triggerHaptic(15);
      if (ok) {
        renderCockpit();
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

  // 6. Onglets Météo (Cumul 4j / Prévisions Raid 4j)
  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.weatherMode = btn.dataset.weatherMode;
      appState.selectedDayIndex = appState.weatherMode === "history" ? 3 : 0;
      saveState();
      triggerHaptic(10);
      renderWeatherSection();
    });
  });

  // 7. Contrôles Radar & GPS
  const gpsRealBtn = document.getElementById("btn-gps-real");
  if (gpsRealBtn) {
    gpsRealBtn.addEventListener("click", requestRealGps);
  }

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

  // 8. Premier rendu + horloge + boucle radar
  renderCockpit();
  updateMissionClock();
  setInterval(updateMissionClock, 1000);
  requestAnimationFrame(animateRadar);
});