/* =========================================================
   NAMIB-OS — Moteur de Simulation & Données Mission (Étape 4)
   Météo, physiologie, GPS, protocoles camp, paquetage & robots.
   ========================================================= */

window.NamibSim = {
  // Ressources barre de statut
  resources: {
    sat: "4/4",
    bat: 86,
    water: 18.0,
    energy: 92
  },

  // Préréglage actif : "extreme" (pic 70°C) ou "dawn" (fenêtre favorable)
  preset: "extreme",

  // Conditions environnementales actuelles
  weather: {
    groundTemp: 70,
    airTemp: 47,
    nightTemp: 14,
    humidity: 8,
    windSpeed: 34,
    windDir: "SO",
    uvIndex: 12,
    summary: "Canicule extrême · Bouffées d'air brûlant"
  },

  // Historique 4 derniers jours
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
    heartRate: 118,
    hydration: 56,
    bodyTemp: 38.2,
    packWeight: 70
  },

  // État GPS & Radar
  gps: {
    mode: "sim",
    lat: -24.7241,
    lon: 15.3418,
    heading: 62,
    moving: false,
    progress: 0.12,
    extractPos: null,
    camp: { x: -0.35, y: 0.28, label: "CAMP" },
    helipad: { x: -0.58, y: -0.42, label: "HÉLI" },
    route: [
      { x: -0.35, y: 0.28, name: "Départ Camp" },
      { x: -0.05, y: 0.14, name: "WP1 · Crête" },
      { x: 0.28, y: -0.08, name: "WP2 · Erg Nord" },
      { x: 0.62, y: -0.44, name: "WP3 · Balise J4" }
    ]
  },

  // =========================================================
  // ÉTAPE 4 : FLOTTE DE ROBOTS (QrX16 & CH2019) & JOURNAL ALERTES
  // =========================================================
  robots: {
    qrx16: {
      mode: "follow", // "follow" | "hold" | "recall" | "extract-camp" | "extract-heli"
      battery: 91,
      motorTemp: 42,
      loadKg: 45,
      distanceM: 3.2,
      x: -0.30,
      y: 0.28,
      extractStart: null,
      extractTarget: null,
      extractProgress: 0,
      etaMin: 0
    },
    ch2019: {
      patrolling: true,
      angle: 0.6,
      battery: 84,
      radiusM: 25,
      sector: "SE",
      status: "veille", // "veille" | "pause" | "snake" | "storm" | "deterrent"
      threat: null, // { type, angle, distNorm, distM, sector, label }
      deterrentUntil: 0
    },
    activeAlert: null,
    alertsLog: [
      {
        time: "08:15:00",
        level: "ok",
        source: "QrX16",
        title: "Synchronisation 4×4 OK",
        detail: "Liaison radio 2.4 GHz verrouillée, suivi auto prêt."
      },
      {
        time: "09:40:12",
        level: "ok",
        source: "CH2019",
        title: "Ronde périmétrique active",
        detail: "Secteur 360° dégagé (rayon 25 m autour du camp)."
      }
    ]
  },

  // =========================================================
  // ÉTAPE 3 : PROTOCOLES DU CAMP
  // =========================================================
  campTasks: [
    {
      id: "task-health-am",
      title: "Bilan médical & constantes vitales",
      detail: "Pouls repos, tension, hydratation, poids et journal physiologique.",
      category: "Santé",
      type: "repeat",
      schedule: "07h00 · Quotidien",
      critical: true,
      defaultDone: true
    },
    {
      id: "task-solar",
      title: "Entretien panneaux solaires",
      detail: "Dépoussiérage complet des cellules et vérification tension de charge.",
      category: "Énergie",
      type: "repeat",
      schedule: "08h30 · Quotidien",
      critical: true,
      defaultDone: true
    },
    {
      id: "task-wind",
      title: "Inspection éolienne & haubans",
      detail: "Contrôle pales, vibrations roulements et tension des ancrages sable.",
      category: "Énergie",
      type: "repeat",
      schedule: "10h00 · Quotidien",
      critical: false,
      defaultDone: false
    },
    {
      id: "task-survival",
      title: "Systèmes de survie & filtration eau",
      detail: "Test unité de purification, étanchéité réserves et ventilation abri.",
      category: "Survie",
      type: "repeat",
      schedule: "12h00 · Quotidien",
      critical: true,
      defaultDone: false
    },
    {
      id: "task-robots",
      title: "Maintenance flotte QrX16 & CH2019",
      detail: "Nettoyage optiques/lidars, pression roues 4×4 et diagnostic batteries.",
      category: "Robots",
      type: "repeat",
      schedule: "16h00 · Quotidien",
      critical: true,
      defaultDone: false
    },
    {
      id: "task-camp-check",
      title: "Contrôle périmètre & sas du camp",
      detail: "Fermeture anti-intrusion, ombrières thermiques et dégagement hélisurface.",
      category: "Camp",
      type: "repeat",
      schedule: "18h30 · Quotidien",
      critical: false,
      defaultDone: false
    },
    {
      id: "task-science-soil",
      title: "Protocole scientifique : carottage sable",
      detail: "Prélèvement 3 échantillons zone Erg Nord + calibration sonde hygrométrie.",
      category: "Science",
      type: "once",
      schedule: "J42 · Ponctuel",
      critical: false,
      defaultDone: false
    },
    {
      id: "task-star-report",
      title: "Validation cahier des charges Star Cmd",
      detail: "Archivage données médicales et synchronisation avant départ raid.",
      category: "Survie",
      type: "once",
      schedule: "Avant raid · Ponctuel",
      critical: true,
      defaultDone: false
    }
  ],
  // =========================================================
  // ÉTAPE 3 : CATALOGUE MATÉRIEL & AUTO-VÉRIFICATION RAID
  // =========================================================
  raidGearCatalog: [
    {
      id: "gear-satphone",
      name: "Téléphone Satellite & Cockpit",
      category: "Comm & Sécurité",
      kind: "device",
      defaultPresent: true,
      defaultBattery: 94,
      connectorLabel: "Port SAT étanche",
      defaultConnectorOk: true,
      baseWeightKg: 0.9
    },
    {
      id: "gear-vhf",
      name: "Radio VHF longue portée",
      category: "Comm & Sécurité",
      kind: "device",
      defaultPresent: true,
      defaultBattery: 48,
      connectorLabel: "Antenne BNC + Jack",
      defaultConnectorOk: true,
      baseWeightKg: 1.1
    },
    {
      id: "gear-beacon",
      name: "Balise détresse Cospas-Sarsat",
      category: "Comm & Sécurité",
      kind: "device",
      defaultPresent: false,
      defaultBattery: 100,
      connectorLabel: "Verrouillage sécurité",
      defaultConnectorOk: true,
      baseWeightKg: 0.4
    },
    {
      id: "gear-firstaid",
      name: "Trousse survie + sérum anti-venin",
      category: "Comm & Sécurité",
      kind: "kit",
      defaultPresent: true,
      defaultBattery: null,
      connectorLabel: "Scellé isotherme",
      defaultConnectorOk: true,
      baseWeightKg: 2.2
    },
    {
      id: "gear-water",
      name: "Réserve d'eau potable",
      category: "Vivres & Eau",
      kind: "water",
      connectorLabel: "Poches & valves étanches",
      defaultConnectorOk: true
    },
    {
      id: "gear-food",
      name: "Rations lyophilisées & électrolytes",
      category: "Vivres & Eau",
      kind: "food",
      defaultDaysPacked: 3,
      connectorLabel: "Sachets sous vide",
      defaultConnectorOk: true
    },
    {
      id: "gear-solar-pack",
      name: "Kit solaire pliable & Powerbank",
      category: "Matériel Technique",
      kind: "device",
      defaultPresent: true,
      defaultBattery: 88,
      connectorLabel: "Adaptateur USB-C / 12V",
      defaultConnectorOk: false,
      baseWeightKg: 3.4
    },
    {
      id: "gear-science",
      name: "Valise capteurs & prélèvements",
      category: "Matériel Technique",
      kind: "device",
      defaultPresent: true,
      defaultBattery: 92,
      connectorLabel: "Sonde météo calibrée",
      defaultConnectorOk: true,
      baseWeightKg: 6.5
    },
    {
      id: "gear-qrx16",
      name: "Liaison & remorque Robot QrX16",
      category: "Matériel Technique",
      kind: "robot",
      onlyWhenSupport: "qrx16",
      defaultPresent: true,
      defaultBattery: 91,
      connectorLabel: "Lien radio 2.4 GHz + arrêt urgence",
      defaultConnectorOk: true,
      baseWeightKg: 0
    }
  ],

  evaluateRaidPack(config, gearOverrides = {}) {
    const duration = Number(config.duration) || 4;
    const isExtreme = config.difficulty === "extreme";
    const withRobot = config.support === "qrx16";

    const minBatteryReq = duration >= 4 ? 85 : duration >= 2 ? 75 : 65;
    const litersPerDay = isExtreme ? 5.0 : 3.5;
    const requiredWaterL = +(duration * litersPerDay).toFixed(1);
    const kcalPerDay = isExtreme ? 3600 : 2800;

    let totalWeightKg = 14 + duration * (isExtreme ? 4.2 : 3.0);
    const items = [];

    this.raidGearCatalog.forEach((raw) => {
      if (raw.onlyWhenSupport && raw.onlyWhenSupport !== config.support) return;

      const ov = gearOverrides[raw.id] || {};
      const issues = [];
      let status = "ok";
      let fixLabel = "";
      let fixType = "";
      let metaLine = "";

      if (raw.kind === "water") {
        const currentL = this.resources.water;
        const present = currentL > 0;
        const okQty = currentL >= requiredWaterL;
        totalWeightKg += currentL * 1.05;

        if (!okQty) {
          const missing = +(requiredWaterL - currentL).toFixed(1);
          issues.push(`Manque ${missing} L (${currentL.toFixed(1)} / ${requiredWaterL.toFixed(1)} L)`);
          status = "danger";
          fixLabel = `💧 Compléter (+${missing} L)`;
          fixType = "refill-water";
        }
        metaLine = `Embarqué : ${currentL.toFixed(1)} L · Requis (${duration}j) : ${requiredWaterL.toFixed(1)} L`;

        items.push({ ...raw, present, status, issues, metaLine, fixLabel, fixType, requiredWaterL });
        return;
      }

      if (raw.kind === "food") {
        const packedDays = ov.daysPacked !== undefined ? ov.daysPacked : raw.defaultDaysPacked;
        const present = packedDays > 0;
        const okQty = packedDays >= duration;
        totalWeightKg += packedDays * (isExtreme ? 1.8 : 1.4);

        if (!okQty) {
          const diff = duration - packedDays;
          issues.push(`Rations insuffisantes (${packedDays}j / ${duration}j)`);
          status = "danger";
          fixLabel = `📦 Ajouter +${diff}j rations`;
          fixType = "add-food";
        }
        metaLine = `${packedDays} jour(s) embarqué(s) · ${kcalPerDay} kcal/j requis`;

        items.push({ ...raw, present, packedDays, requiredDays: duration, status, issues, metaLine, fixLabel, fixType });
        return;
      }

      const present = ov.present !== undefined ? ov.present : raw.defaultPresent;
      const battery =
        raw.defaultBattery === null
          ? null
          : ov.battery !== undefined
            ? ov.battery
            : raw.kind === "robot"
              ? Math.round(this.robots.qrx16.battery)
              : raw.defaultBattery;
      const connectorOk = ov.connectorOk !== undefined ? ov.connectorOk : raw.defaultConnectorOk;

      totalWeightKg += raw.baseWeightKg || 0;

      if (!present) {
        issues.push("Non détecté dans le paquetage (RFID)");
        status = "danger";
        fixLabel = "📦 Emballer dans le sac";
        fixType = "pack-item";
      } else {
        if (battery !== null && battery < minBatteryReq) {
          issues.push(`Batterie faible : ${battery}% (min ${minBatteryReq} %)`);
          status = "danger";
          fixLabel = "⚡ Charge rapide 100%";
          fixType = "charge-item";
        }
        if (!connectorOk) {
          issues.push(`Connectique : ${raw.connectorLabel} non conforme`);
          status = status === "danger" ? "danger" : "warn";
          if (!fixLabel) {
            fixLabel = "🔌 Brancher adaptateur";
            fixType = "fix-connector";
          } else {
            fixLabel = "🔧 Corriger charge & connectique";
            fixType = "fix-all";
          }
        }
      }

      const parts = [present ? "RFID : Présent" : "RFID : Absent"];
      if (battery !== null) parts.push(`Charge : ${battery}%`);
      parts.push(connectorOk ? "Connectique : OK" : "Connectique : À vérifier");
      metaLine = parts.join(" · ");

      items.push({
        ...raw,
        present,
        battery,
        minBatteryReq,
        connectorOk,
        status,
        issues,
        metaLine,
        fixLabel,
        fixType
      });
    });

    const totalKg = Math.round(totalWeightKg);
    this.physio.packWeight = withRobot ? Math.max(18, Math.round(totalKg * 0.35)) : totalKg;
    this.robots.qrx16.loadKg = withRobot ? totalKg - this.physio.packWeight : 0;

    const dangerCount = items.filter((i) => i.status === "danger").length;
    const warnCount = items.filter((i) => i.status === "warn").length;
    const okCount = items.filter((i) => i.status === "ok").length;

    let level = "ok";
    let badge = "PAQUETAGE PRÊT";
    let verdict = "SORTIE VALIDÉE (GO)";
    let advice = withRobot
      ? `Tout le matériel est détecté et opérationnel pour ${duration} jour(s). Charge répartie avec QrX16 (${this.physio.packWeight} kg dos / ${this.robots.qrx16.loadKg} kg mule).`
      : `Paquetage conforme pour ${duration} jour(s) à pied (${totalKg} kg). Vérifiez la fenêtre météo sur le Cockpit avant départ.`;

    if (dangerCount > 0) {
      level = "danger";
      badge = `${dangerCount} ANOMALIE${dangerCount > 1 ? "S" : ""}`;
      verdict = "DÉPART BLOQUÉ (NO-GO)";
      advice = "Éléments critiques manquants, déchargés ou insuffisants pour la durée de la sortie. Corrigez les alertes rouges ci-dessous.";
    } else if (warnCount > 0) {
      level = "warn";
      badge = `${warnCount} POINT À VÉRIFIER`;
      verdict = "VÉRIFICATION CONNECTIQUE";
      advice = "Le matériel est présent et chargé, mais une connectique doit être adaptée avant de quitter le camp.";
    }

    return {
      items,
      totalKg,
      carriedKg: this.physio.packWeight,
      robotKg: this.robots.qrx16.loadKg,
      requiredWaterL,
      minBatteryReq,
      okCount,
      warnCount,
      dangerCount,
      level,
      badge,
      verdict,
      advice
    };
  },

  computeHeatstrokeRisk() {
    const w = this.weather;
    const p = this.physio;

    const airScore = Math.max(0, Math.min(24, (w.airTemp - 28) * 1.25));
    const groundScore = Math.max(0, Math.min(16, (w.groundTemp - 35) * 0.46));
    const dryScore = Math.max(0, Math.min(10, (25 - w.humidity) * 0.58));
    const windHeatScore = w.airTemp >= 40 ? Math.min(5, w.windSpeed * 0.15) : 0;
    const envTotal = airScore + groundScore + dryScore + windHeatScore;

    const hrScore = Math.max(0, Math.min(14, (p.heartRate - 75) * 0.32));
    const hydroScore = Math.max(0, Math.min(16, (85 - p.hydration) * 0.55));
    const tempScore = Math.max(0, Math.min(11, (p.bodyTemp - 37.0) * 9.0));
    const packScore = p.packWeight >= 55 ? 5 : p.packWeight >= 30 ? 3 : 1;
    const physioTotal = hrScore + hydroScore + tempScore + packScore;

    const score = Math.round(Math.max(5, Math.min(99, envTotal + physioTotal)));

    const factors = [];
    if (w.groundTemp >= 60) factors.push(`Sol brûlant (+${w.groundTemp}°C)`);
    if (w.airTemp >= 42) factors.push(`Air critique (${w.airTemp}°C)`);
    if (w.humidity <= 12) factors.push(`Air ultra-sec (${w.humidity}% HR)`);
    if (p.hydration < 70) factors.push(`Hydratation basse (${p.hydration}%)`);
    if (p.bodyTemp >= 38.0) factors.push(`Temp. interne élevée (${p.bodyTemp.toFixed(1)}°C)`);
    if (p.heartRate >= 110) factors.push(`Pouls élevé (${p.heartRate} bpm)`);
    if (p.packWeight >= 55) factors.push(`Portage lourd (${p.packWeight} kg)`);

    if (score >= 75) {
      return {
        score,
        level: "danger",
        badge: "RISQUE CRITIQUE",
        decision: "REPORTER LE DÉPART DU RAID",
        advice: `Cumul thermique 4 jours critique et déficit hydrique. Risque élevé de coup de chaleur avec un portage de ${p.packWeight} kg. Rester à l'abri au camp et réévaluer à l'aube.`,
        factors
      };
    }

    if (score >= 45) {
      return {
        score,
        level: "warn",
        badge: "VIGILANCE ÉLEVÉE",
        decision: "DÉPART CONDITIONNEL (FENÊTRE COURTE)",
        advice: "Progression possible uniquement avant 09h30 avec pauses à l'ombre toutes les 30 min et recharge hydrique prioritaire (+1 L/h).",
        factors
      };
    }

    return {
      score,
      level: "ok",
      badge: "CONDITIONS FAVORABLES",
      decision: "DÉPART RAID AUTORISÉ",
      advice: "Paramètres environnementaux et constantes physiologiques dans les seuils de sécurité. Maintenir le suivi QrX16 actif.",
      factors: factors.length ? factors : ["Constantes stabilisées", "Fenêtre thermique ouverte"]
    };
  },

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
      this.physio.heartRate = 78;
      this.physio.hydration = 86;
      this.physio.bodyTemp = 37.0;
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
      this.physio.heartRate = 118;
      this.physio.hydration = 56;
      this.physio.bodyTemp = 38.2;
    }
  },

  drinkWater() {
    if (this.resources.water < 0.5) return false;
    this.resources.water = Math.max(0, +(this.resources.water - 0.5).toFixed(1));
    this.physio.hydration = Math.min(100, this.physio.hydration + 12);
    this.physio.bodyTemp = Math.max(36.9, +(this.physio.bodyTemp - 0.2).toFixed(1));
    this.physio.heartRate = Math.max(72, this.physio.heartRate - 6);
    return true;
  },

  getExplorerRadarPos() {
    if (this.gps.extractPos) {
      return { ...this.gps.extractPos };
    }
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

  getDistances() {
    const pos = this.getExplorerRadarPos();
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) * 2.0;
    return {
      campKm: dist(pos, this.gps.camp),
      helipadKm: dist(pos, this.gps.helipad)
    };
  },

  // --- ÉTAPE 4 : LOGIQUE ROBOTS & ALERTES ---
  addRobotLog(level, source, title, detail) {
    const time = new Date().toLocaleTimeString("fr-FR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
    this.robots.alertsLog.unshift({ time, level, source, title, detail });
    if (this.robots.alertsLog.length > 14) {
      this.robots.alertsLog.pop();
    }
  },

  setQrxMode(mode) {
    const qrx = this.robots.qrx16;
    const me = this.getExplorerRadarPos();
    qrx.mode = mode;

    if (mode === "extract-camp" || mode === "extract-heli") {
      this.gps.moving = false;
      const dest = mode === "extract-camp" ? this.gps.camp : this.gps.helipad;
      const distKm = Math.hypot(dest.x - me.x, dest.y - me.y) * 2.0;
      qrx.extractStart = { ...me };
      qrx.extractTarget = { ...dest };
      qrx.extractProgress = 0;
      qrx.distanceM = 0;
      qrx.motorTemp = 54;
      qrx.etaMin = Math.max(1, Math.round((distKm / 12) * 60));
      this.gps.extractPos = { ...me };

      const destName = mode === "extract-camp" ? "le Camp de base" : "l'Hélisurface";
      this.addRobotLog(
        "danger",
        "QrX16",
        `Extraction auto → ${destName}`,
        `Explorateur embarqué · Distance ${distKm.toFixed(2)} km · ETA ~${qrx.etaMin} min.`
      );
    } else if (mode === "follow") {
      qrx.extractStart = null;
      qrx.extractTarget = null;
      qrx.extractProgress = 0;
      qrx.etaMin = 0;
      qrx.motorTemp = 42;
      this.addRobotLog("ok", "QrX16", "Mode Suivi Auto activé", "Maintien à 3 m derrière l'explorateur.");
    } else if (mode === "hold") {
      qrx.extractStart = null;
      qrx.extractTarget = null;
      qrx.extractProgress = 0;
      qrx.etaMin = 0;
      qrx.motorTemp = 38;
      this.addRobotLog("warn", "QrX16", "Arrêt & maintien position", "Freins électromagnétiques engagés.");
    } else if (mode === "recall") {
      qrx.extractStart = null;
      qrx.extractTarget = null;
      qrx.extractProgress = 0;
      qrx.motorTemp = 46;
      this.addRobotLog("ok", "QrX16", "Rappel rapide vers l'explorateur", "Trajectoire directe engagée.");
    }
  },

  triggerThreat(type) {
    const ch = this.robots.ch2019;

    if (type === "snake") {
      const sectors = [
        { name: "SE", angle: 0.72 },
        { name: "SO", angle: 2.35 },
        { name: "NO", angle: 3.92 },
        { name: "NE", angle: 5.45 }
      ];
      const pick = sectors[Math.floor(Math.random() * sectors.length)];
      const distM = +(4.5 + Math.random() * 6.5).toFixed(1);

      ch.status = "snake";
      ch.threat = {
        type: "snake",
        angle: pick.angle,
        distNorm: Math.min(0.86, distM / ch.radiusM),
        distM,
        sector: pick.name,
        label: "Vipère à cornes (Signature IR)"
      };

      const alert = {
        type: "snake",
        level: "danger",
        source: "CH2019",
        title: `SERPENT DÉTECTÉ · SECTEUR ${pick.name}`,
        detail: `Signature thermique mobile à ${distM} m du sas du camp. Restez à distance ou lancez la dissuasion CH2019.`
      };
      this.robots.activeAlert = alert;
      this.addRobotLog("danger", "CH2019", alert.title, alert.detail);
      return alert;
    }

    if (type === "storm") {
      ch.status = "storm";
      ch.threat = {
        type: "storm",
        angle: 3.7,
        distNorm: 0.92,
        distM: 23,
        sector: "OSO",
        label: "Front orageux & bourrasques"
      };
      this.weather.windSpeed = Math.max(this.weather.windSpeed, 68);
      this.weather.summary = "ALERTE ORAGE · Rafales de sable & décharges électriques";

      const alert = {
        type: "storm",
        level: "warn",
        source: "CH2019 · BARO",
        title: "ORAGE IMMINENT · SECTEUR OSO",
        detail: "Chute barométrique brutale et rafales > 65 km/h. Rentrez au camp, sécurisez les panneaux solaires et coupez le raid."
      };
      this.robots.activeAlert = alert;
      this.addRobotLog("warn", "CH2019", alert.title, alert.detail);
      return alert;
    }

    // Type "emergency" : urgence vitale + appel extraction QrX16
    this.setQrxMode("extract-heli");
    const alert = {
      type: "emergency",
      level: "danger",
      source: "QrX16 · SOS",
      title: "EXTRACTION D'URGENCE VERS HÉLISURFACE",
      detail: "Robot QrX16 verrouillé en évacuation autonome. Liaison balise SOS prête pour Star Command."
    };
    this.robots.activeAlert = alert;
    return alert;
  },

  activateCh2019Deterrent() {
    const ch = this.robots.ch2019;
    ch.deterrentUntil = Date.now() + 2500;
    ch.status = "deterrent";
    if (ch.threat && ch.threat.type === "snake") {
      const sec = ch.threat.sector;
      ch.threat = null;
      if (this.robots.activeAlert && this.robots.activeAlert.type === "snake") {
        this.robots.activeAlert = null;
      }
      this.addRobotLog("ok", "CH2019", `Dissuasion réussie (${sec})`, "Intrus repoussé hors périmètre de 25 m.");
      return true;
    }
    this.addRobotLog("ok", "CH2019", "Impulsion dissuasive émise", "Balayage ultrason & flash périmétrique.");
    return false;
  },

  clearActiveAlert() {
    const active = this.robots.activeAlert;
    if (!active) return;
    this.robots.activeAlert = null;
    if (active.type === "storm" && this.robots.ch2019.status === "storm") {
      this.robots.ch2019.threat = null;
      this.robots.ch2019.status = this.robots.ch2019.patrolling ? "veille" : "pause";
    }
    this.addRobotLog("ok", active.source, "Alerte acquittée", `${active.title} prise en compte par l'explorateur.`);
  },

  // k = durée écoulée exprimée en images à 60 Hz (1 = une image). Le résultat ne dépend
  // plus de la fréquence de l'écran (60/120/144 Hz) ni d'un onglet mis en arrière-plan.
  stepRobots(k = 1) {
    const qrx = this.robots.qrx16;
    const ch = this.robots.ch2019;
    const me = this.getExplorerRadarPos();
    let extractionFinished = null;

    // 1. Ronde périmétrique CH2019
    if (ch.deterrentUntil && Date.now() > ch.deterrentUntil) {
      ch.deterrentUntil = 0;
      if (!ch.threat) ch.status = ch.patrolling ? "veille" : "pause";
    }

    if (ch.patrolling) {
      ch.angle = (ch.angle + 0.018 * k) % (Math.PI * 2);
      const deg = ((ch.angle * 180) / Math.PI + 90 + 360) % 360;
      const dirs = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
      ch.sector = dirs[Math.round(deg / 45) % 8];
    }

    // 2. Déplacement QrX16
    if (qrx.mode === "follow") {
      const targetX = me.x - 0.05;
      const targetY = me.y + 0.04;
      const a = 1 - Math.pow(1 - 0.08, k);
      qrx.x += (targetX - qrx.x) * a;
      qrx.y += (targetY - qrx.y) * a;
      qrx.distanceM = Math.max(2.0, +(Math.hypot(me.x - qrx.x, me.y - qrx.y) * 55).toFixed(1));
    } else if (qrx.mode === "recall") {
      const a = 1 - Math.pow(1 - 0.1, k);
      qrx.x += (me.x - qrx.x) * a;
      qrx.y += (me.y - qrx.y) * a;
      qrx.distanceM = +(Math.hypot(me.x - qrx.x, me.y - qrx.y) * 55).toFixed(1);
      if (qrx.distanceM <= 2.4) {
        qrx.mode = "follow";
        qrx.motorTemp = 42;
      }
    } else if (qrx.mode === "hold") {
      qrx.distanceM = +(Math.hypot(me.x - qrx.x, me.y - qrx.y) * 2000).toFixed(0);
    } else if (qrx.mode === "extract-camp" || qrx.mode === "extract-heli") {
      // Étape 11 : le départ attend la fin de la préparation (vérins, rampe, treuil, mât)
      if (window.NamibDrones && window.NamibDrones.holdQrx()) return { extractionFinished };
      qrx.extractProgress = Math.min(1, qrx.extractProgress + 0.0045 * k);
      const s = qrx.extractStart;
      const d = qrx.extractTarget;
      const nx = s.x + (d.x - s.x) * qrx.extractProgress;
      const ny = s.y + (d.y - s.y) * qrx.extractProgress;
      qrx.x = nx;
      qrx.y = ny;
      this.gps.extractPos = { x: nx, y: ny };
      qrx.battery = Math.max(15, qrx.battery - 0.004 * k);
      const remKm = Math.hypot(d.x - nx, d.y - ny) * 2.0;
      qrx.etaMin = Math.max(0, Math.ceil((remKm / 12) * 60));

      if (qrx.extractProgress >= 1) {
        const destLabel = qrx.mode === "extract-camp" ? "Camp de base" : "Hélisurface";
        qrx.mode = "hold";
        qrx.motorTemp = 40;
        qrx.etaMin = 0;
        this.addRobotLog("ok", "QrX16", `Arrivée confirmée : ${destLabel}`, "Extraction autonome terminée sans incident.");
        extractionFinished = destLabel;
      }
    }

    return { extractionFinished };
  }
};