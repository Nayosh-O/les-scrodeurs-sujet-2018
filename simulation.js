/* =========================================================
   NAMIB-OS — Moteur de Simulation & Données Mission
   Centralise météo (4 jours), physiologie, GPS et calcul de risque.
   ========================================================= */

window.NamibSim = {
  // Ressources barre de statut
  resources: {
    sat: "4/4",
    bat: 86,
    water: 18.0, // Litres
    energy: 92
  },

  // Préréglage actif : "extreme" (pic 70°C du sujet) ou "dawn" (fenêtre favorable)
  preset: "extreme",

  // Conditions environnementales actuelles
  weather: {
    groundTemp: 70, // °C au sol
    airTemp: 47,    // °C air
    nightTemp: 14,  // °C nuit
    humidity: 8,    // %
    windSpeed: 34,  // km/h
    windDir: "SO",
    uvIndex: 12,
    summary: "Canicule extrême · Bouffées d'air brûlant"
  },

  // Historique 4 derniers jours (charge thermique cumulée)
  weatherHistory4d: [
    {
      day: "J-3",
      label: "12 déc.",
      airMax: 42,
      airMin: 13,
      groundMax: 61,
      humidity: 12,
      wind: 22,
      risk: "modéré",
      note: "Chaleur sèche stable"
    },
    {
      day: "J-2",
      label: "13 déc.",
      airMax: 44,
      airMin: 14,
      groundMax: 64,
      humidity: 10,
      wind: 26,
      risk: "élevé",
      note: "Vent chaud de secteur SO"
    },
    {
      day: "J-1",
      label: "14 déc.",
      airMax: 46,
      airMin: 15,
      groundMax: 68,
      humidity: 9,
      wind: 31,
      risk: "élevé",
      note: "Baisse rapide de l'hygrométrie"
    },
    {
      day: "Auj.",
      label: "15 déc.",
      airMax: 47,
      airMin: 14,
      groundMax: 70,
      humidity: 8,
      wind: 34,
      risk: "critique",
      note: "Pic thermique sol +70°C"
    }
  ],

  // Prévisions 4 jours pour le Raid
  weatherForecast4d: [
    {
      day: "J+1",
      label: "16 déc.",
      airMax: 46,
      airMin: 13,
      groundMax: 69,
      humidity: 8,
      wind: 36,
      risk: "critique",
      note: "Départ déconseillé entre 10h et 17h"
    },
    {
      day: "J+2",
      label: "17 déc.",
      airMax: 41,
      airMin: 11,
      groundMax: 58,
      humidity: 13,
      wind: 24,
      risk: "modéré",
      note: "Fenêtre matinale praticable (05h-10h)"
    },
    {
      day: "J+3",
      label: "18 déc.",
      airMax: 39,
      airMin: 10,
      groundMax: 54,
      humidity: 16,
      wind: 18,
      risk: "faible",
      note: "Meilleur créneau pour progression"
    },
    {
      day: "J+4",
      label: "19 déc.",
      airMax: 43,
      airMin: 12,
      groundMax: 62,
      humidity: 11,
      wind: 29,
      risk: "élevé",
      note: "Risque de bourrasques en fin d'après-midi"
    }
  ],

  // Paramètres physiologiques de l'explorateur
  physio: {
    heartRate: 118,   // BPM au repos/préparation
    hydration: 56,    // % (sous 65% = déficit hydrique)
    bodyTemp: 38.2,   // °C
    packWeight: 70    // kg (sac de raid)
  },

  // État GPS & Radar (coordonnées normalisées -1..1 autour du camp pour le radar)
  gps: {
    mode: "sim", // "sim" | "real"
    lat: -24.7241,
    lon: 15.3418,
    heading: 62,
    moving: false,
    progress: 0.12, // 0 à 1 le long de l'itinéraire du raid
    camp: { x: -0.35, y: 0.28, label: "CAMP" },
    helipad: { x: -0.58, y: -0.42, label: "HÉLI" },
    route: [
      { x: -0.35, y: 0.28, name: "Départ Camp" },
      { x: -0.05, y: 0.14, name: "WP1 · Crête" },
      { x: 0.28, y: -0.08, name: "WP2 · Erg Nord" },
      { x: 0.62, y: -0.44, name: "WP3 · Balise J4" }
    ]
  },

  // --- Moteur prédictif de coup de chaleur (0 à 100) ---
  computeHeatstrokeRisk() {
    const w = this.weather;
    const p = this.physio;

    // 1. Score environnemental (max 55 pts)
    const airScore = Math.max(0, Math.min(24, (w.airTemp - 28) * 1.25));
    const groundScore = Math.max(0, Math.min(16, (w.groundTemp - 35) * 0.46));
    const dryScore = Math.max(0, Math.min(10, (25 - w.humidity) * 0.58));
    const windHeatScore = w.airTemp >= 40 ? Math.min(5, w.windSpeed * 0.15) : 0;
    const envTotal = airScore + groundScore + dryScore + windHeatScore;

    // 2. Score physiologique & effort (max 45 pts)
    const hrScore = Math.max(0, Math.min(14, (p.heartRate - 75) * 0.32));
    const hydroScore = Math.max(0, Math.min(16, (85 - p.hydration) * 0.55));
    const tempScore = Math.max(0, Math.min(11, (p.bodyTemp - 37.0) * 9.0));
    const packScore = p.packWeight >= 60 ? 4 : 2;
    const physioTotal = hrScore + hydroScore + tempScore + packScore;

    const score = Math.round(Math.max(5, Math.min(99, envTotal + physioTotal)));

    // Facteurs aggravants détectés
    const factors = [];
    if (w.groundTemp >= 60) factors.push(`Sol brûlant (+${w.groundTemp}°C)`);
    if (w.airTemp >= 42) factors.push(`Air critique (${w.airTemp}°C)`);
    if (w.humidity <= 12) factors.push(`Air ultra-sec (${w.humidity}% HR)`);
    if (p.hydration < 70) factors.push(`Hydratation basse (${p.hydration}%)`);
    if (p.bodyTemp >= 38.0) factors.push(`Temp. interne élevée (${p.bodyTemp.toFixed(1)}°C)`);
    if (p.heartRate >= 110) factors.push(`Pouls élevé (${p.heartRate} bpm)`);

    if (score >= 75) {
      return {
        score,
        level: "danger",
        badge: "RISQUE CRITIQUE",
        decision: "REPORTER LE DÉPART DU RAID",
        advice:
          "Cumul thermique 4 jours critique et déficit hydrique. Risque élevé de coup de chaleur avec un sac de 70 kg. Rester à l'abri au camp et réévaluer à l'aube.",
        factors
      };
    }

    if (score >= 45) {
      return {
        score,
        level: "warn",
        badge: "VIGILANCE ÉLEVÉE",
        decision: "DÉPART CONDITIONNEL (FENÊTRE COURTE)",
        advice:
          "Progression possible uniquement avant 09h30 avec pauses à l'ombre toutes les 30 min et recharge hydrique prioritaire (+1 L/h).",
        factors
      };
    }

    return {
      score,
      level: "ok",
      badge: "CONDITIONS FAVORABLES",
      decision: "DÉPART RAID AUTORISÉ",
      advice:
        "Paramètres environnementaux et constantes physiologiques dans les seuils de sécurité. Maintenir le suivi QrX16 actif.",
      factors: factors.length ? factors : ["Constantes stabilisées", "Fenêtre thermique ouverte"]
    };
  },

  // --- Bascule rapide de scénario thermique (test live) ---
  applyPreset(presetName) {
    this.preset = presetName;

    if (presetName === "dawn") {
      this.weather = {
        groundTemp: 28,
        airTemp: 23,
        nightTemp: 12,
        humidity: 24,
        windSpeed: 12,
        windDir: "O",
        uvIndex: 3,
        summary: "Aube fraîche · Fenêtre de raid optimale"
      };
      this.physio = {
        heartRate: 78,
        hydration: 86,
        bodyTemp: 37.0,
        packWeight: 70
      };
    } else {
      this.weather = {
        groundTemp: 70,
        airTemp: 47,
        nightTemp: 14,
        humidity: 8,
        windSpeed: 34,
        windDir: "SO",
        uvIndex: 12,
        summary: "Canicule extrême · Bouffées d'air brûlant"
      };
      this.physio = {
        heartRate: 118,
        hydration: 56,
        bodyTemp: 38.2,
        packWeight: 70
      };
    }
  },

  // --- Action rapide : Réhydratation (+0.5 L) ---
  drinkWater() {
    if (this.resources.water < 0.5) return false;
    this.resources.water = Math.max(0, +(this.resources.water - 0.5).toFixed(1));
    this.physio.hydration = Math.min(100, this.physio.hydration + 12);
    this.physio.bodyTemp = Math.max(36.9, +(this.physio.bodyTemp - 0.2).toFixed(1));
    this.physio.heartRate = Math.max(72, this.physio.heartRate - 6);
    return true;
  },

  // --- Position interpolée de l'explorateur sur l'itinéraire ---
  getExplorerRadarPos() {
    const pts = this.gps.route;
    const totalSegs = pts.length - 1;
    const scaled = this.gps.progress * totalSegs;
    const idx = Math.min(totalSegs - 1, Math.floor(scaled));
    const t = scaled - idx;

    const p0 = pts[idx];
    const p1 = pts[idx + 1];
    return {
      x: p0.x + (p1.x - p0.x) * t,
      y: p0.y + (p1.y - p0.y) * t
    };
  },

  // --- Distances estimées (échelle radar : 1 unité = 2.0 km) ---
  getDistances() {
    const pos = this.getExplorerRadarPos();
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) * 2.0;
    return {
      campKm: dist(pos, this.gps.camp),
      helipadKm: dist(pos, this.gps.helipad)
    };
  }
};