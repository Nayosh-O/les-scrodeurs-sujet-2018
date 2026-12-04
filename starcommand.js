/* =========================================================
   NAMIB-OS — Étape 5 : Télé-assistance Vie, Homme Mort & Star Command
   Module autonome compatible Étapes 1 à 4 et responsive PC/Mobile.
   ========================================================= */

(function initStarCommandModule() {
  const TELEMETRY_STORAGE_KEY = "namib_os_starcommand_log_v1";
  const MAX_LOG_ENTRIES = 160;
  const PRE_ALERT_SECONDS = 15;

  // --- État interne du module Télé-assistance & Star Command ---
  const scState = {
    // Liaison QG Star Command : "online" | "degraded" | "offline"
    linkStatus: "online",
    latencyMs: 420,
    autoStream: true,
    streamIntervalSec: 10,
    pendingBuffer: [],

    // Activité & Vigilance explorateur
    activityMode: "walk", // "rest" | "walk" | "run" | "immobile"
    paceKmh: 4.2,
    reactionMs: 315,
    vigilanceStatus: "NORMALE", // "NORMALE" | "FATIGUE" | "CRITIQUE"
    reactionTest: {
      phase: "idle", // "idle" | "waiting" | "go"
      timerId: null,
      goTimestamp: 0
    },

    // Détecteur "Homme mort"
    deadMan: {
      enabled: true,
      timeoutSec: 20, // 20s (Démo) | 60s | 300s
      remainingSec: 20,
      lastInputSource: "Initialisation",
      lastActivityAt: Date.now(),
      imuEnabled: false,
      phase: "armed", // "armed" | "checking" | "alert"
      checkRemainingSec: PRE_ALERT_SECONDS
    },

    // Demande de point de situation (Camille Roussel - QG)
    hqCheckIn: {
      pending: false,
      requestedAt: null,
      lastResponse: "Aucun check-in récent"
    },

    // Filtre console QG : "all" | "critical" | "warn" | "info"
    severityFilter: "all",

    // Journal horodaté non modifiable
    seq: 0,
    logs: []
  };

  let audioCtx = null;
  let alarmInterval = null;
  let checkCountdownInterval = null;
  let streamTickCounter = 0;

  function stopCheckCountdown() {
    if (checkCountdownInterval) {
      clearInterval(checkCountdownInterval);
      checkCountdownInterval = null;
    }
  }

  // --- Accès sécurisé à NamibSim ---
  function getSim() {
    if (!window.NamibSim) {
      window.NamibSim = {
        resources: { sat: "4/4", bat: 86, water: 18.0, energy: 92 },
        weather: { groundTemp: 70, airTemp: 47, humidity: 8, windSpeed: 34 },
        physio: { heartRate: 118, hydration: 56, bodyTemp: 38.2, packWeight: 70 },
        gps: { lat: -24.7241, lon: 15.3418, moving: false }
      };
    }
    return window.NamibSim;
  }

  function safeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function safeToast(msg, variant = "default") {
    if (typeof window.showToast === "function") {
      window.showToast(msg, variant);
      return;
    }
    const toast = document.getElementById("toast");
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.toggle("is-danger", variant === "danger");
    toast.classList.add("is-visible");
    setTimeout(() => toast.classList.remove("is-visible"), 2600);
  }

  function safeVibrate(pattern) {
    if ("vibrate" in navigator) {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignorer si bloqué par le navigateur
      }
    }
  }

  // --- Synthèse sonore autonome (Web Audio API, zéro MP3 requis) ---
  function playTone(freq = 880, durationMs = 180, type = "square", volume = 0.08) {
    try {
      const AudioClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioClass) return;
      if (!audioCtx) audioCtx = new AudioClass();
      if (audioCtx.state === "suspended") audioCtx.resume();

      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
      gain.gain.setValueAtTime(volume, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(
        0.001,
        audioCtx.currentTime + durationMs / 1000
      );

      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + durationMs / 1000);
    } catch {
      // Autoplay audio bloqué avant première interaction utilisateur
    }
  }

  function startAlarmLoop(urgent = false) {
    stopAlarmLoop();
    const fire = () => {
      if (urgent) {
        playTone(1040, 220, "sawtooth", 0.11);
        setTimeout(() => playTone(760, 220, "sawtooth", 0.11), 240);
        safeVibrate([250, 100, 250]);
      } else {
        playTone(880, 160, "square", 0.08);
        safeVibrate([140, 80, 140]);
      }
    };
    fire();
    alarmInterval = setInterval(fire, urgent ? 950 : 1200);
  }

  function stopAlarmLoop() {
    if (alarmInterval) {
      clearInterval(alarmInterval);
      alarmInterval = null;
    }
    safeVibrate(0);
  }

  // --- Empreinte d'intégrité FNV-1a (journal non modifiable pour Camille Roussel) ---
  function computeChecksum(payloadStr) {
    let hash = 2166136261;
    for (let i = 0; i < payloadStr.length; i++) {
      hash ^= payloadStr.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return "CHK-" + (hash >>> 0).toString(16).toUpperCase().padStart(8, "0");
  }

  // --- Persistance du journal immuable ---
  function loadTelemetryHistory() {
    try {
      const raw = localStorage.getItem(TELEMETRY_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.logs)) {
        scState.logs = parsed.logs.slice(0, MAX_LOG_ENTRIES);
        scState.seq = Number(parsed.seq) || scState.logs.length;
        scState.pendingBuffer = scState.logs
          .filter((entry) => entry && entry.delivered === false)
          .map((entry) => entry.id);
      }
    } catch {
      // Stockage indisponible
    }
  }

  function saveTelemetryHistory() {
    try {
      localStorage.setItem(
        TELEMETRY_STORAGE_KEY,
        JSON.stringify({ seq: scState.seq, logs: scState.logs })
      );
    } catch {
      // Stockage plein ou bloqué
    }
  }

  // --- Calcul de vigilance croisé (pouls, hydratation, temps de réaction, activité) ---
  function computeVigilance() {
    const sim = getSim();
    const p = sim.physio;

    let penalty = 0;
    if (scState.reactionMs >= 650) penalty += 45;
    else if (scState.reactionMs >= 450) penalty += 22;

    if (p.hydration < 55) penalty += 25;
    else if (p.hydration < 70) penalty += 12;

    if (p.bodyTemp >= 38.5) penalty += 25;
    else if (p.bodyTemp >= 38.0) penalty += 12;

    if (p.heartRate >= 145 || p.heartRate <= 48) penalty += 25;
    if (scState.deadMan.phase === "alert") penalty = 95;

    const score = Math.max(5, Math.min(100, 100 - penalty));

    if (score < 45) {
      scState.vigilanceStatus = "CRITIQUE";
      return { score, level: "danger", label: "VIGILANCE CRITIQUE" };
    }
    if (score < 72) {
      scState.vigilanceStatus = "FATIGUE";
      return { score, level: "warn", label: "FATIGUE DÉTECTÉE" };
    }
    scState.vigilanceStatus = "NORMALE";
    return { score, level: "ok", label: "VIGILANCE OPTIMALE" };
  }

  // --- Création et émission d'un paquet de télémétrie Star Command ---
  function emitTelemetryPacket({
    severity = "info", // "info" | "warn" | "critical" | "emergency"
    eventType = "TELEMETRY_AUTO",
    annotation = "Paquet périodique automatique",
    sensors = ["BIO-HR-01", "ENV-TH-02", "GNSS-04", "IMU-03"]
  } = {}) {
    const sim = getSim();
    const now = new Date();
    const vigilance = computeVigilance();

    scState.seq += 1;
    const id = `PKT-${String(scState.seq).padStart(4, "0")}`;

    const packetBase = {
      id,
      timestampIso: now.toISOString(),
      timeLocal: now.toLocaleTimeString("fr-FR", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
      }),
      severity,
      eventType,
      annotation,
      linkStateAtSend: scState.linkStatus,
      delivered: scState.linkStatus !== "offline",
      sensors,
      biometrics: {
        heartRateBpm: Math.round(sim.physio.heartRate),
        hydrationPct: Math.round(sim.physio.hydration),
        bodyTempC: Number(sim.physio.bodyTemp.toFixed(1)),
        paceKmh: Number(scState.paceKmh.toFixed(1)),
        activity: scState.activityMode,
        reactionMs: scState.reactionMs,
        vigilanceScore: vigilance.score
      },
      environment: {
        airTempC: sim.weather.airTemp,
        groundTempC: sim.weather.groundTemp,
        humidityPct: sim.weather.humidity,
        windKmh: sim.weather.windSpeed
      },
      gps: {
        lat: Number(sim.gps.lat.toFixed(4)),
        lon: Number(sim.gps.lon.toFixed(4))
      },
      deadManPhase: scState.deadMan.phase
    };

    packetBase.checksum = computeChecksum(
      `${packetBase.id}|${packetBase.timestampIso}|${packetBase.eventType}|${packetBase.biometrics.heartRateBpm}`
    );

    if (scState.linkStatus === "offline") {
      scState.pendingBuffer.push(packetBase.id);
    }

    scState.logs.unshift(packetBase);
    if (scState.logs.length > MAX_LOG_ENTRIES) {
      scState.logs.length = MAX_LOG_ENTRIES;
    }

    saveTelemetryHistory();
    renderStarCommandScreen();
    return packetBase;
  }

  // --- Resynchronisation du tampon hors-ligne ---
  function flushOfflineBuffer() {
    if (!scState.pendingBuffer.length) return;
    const count = scState.pendingBuffer.length;
    const ids = new Set(scState.pendingBuffer);

    scState.logs.forEach((entry) => {
      if (ids.has(entry.id)) {
        entry.delivered = true;
      }
    });
    scState.pendingBuffer = [];
    saveTelemetryHistory();

    emitTelemetryPacket({
      severity: "info",
      eventType: "SYNC_BUFFER",
      annotation: `Resynchronisation QG réussie : ${count} paquet(s) tamponné(s) transmis`,
      sensors: ["SAT-LINK-01"]
    });
    safeToast(`Liaison rétablie : ${count} paquet(s) synchronisé(s) avec Star Command`);
  }

  // --- Gestion de l'état de liaison satellite ---
  function setLinkStatus(nextStatus) {
    const prev = scState.linkStatus;
    scState.linkStatus = nextStatus;

    const sim = getSim();
    const satEl = document.getElementById("stat-sat");
    const satPill = satEl ? satEl.closest(".metric-pill") : null;

    if (nextStatus === "online") {
      sim.resources.sat = "4/4";
      scState.latencyMs = 390 + Math.floor(Math.random() * 80);
    } else if (nextStatus === "degraded") {
      sim.resources.sat = "2/4";
      scState.latencyMs = 1450 + Math.floor(Math.random() * 450);
    } else {
      sim.resources.sat = "0/4";
      scState.latencyMs = 0;
    }

    if (satEl) satEl.textContent = sim.resources.sat;
    if (satPill) {
      satPill.classList.remove("is-ok", "is-warn", "is-danger");
      satPill.classList.add(
        nextStatus === "online" ? "is-ok" : nextStatus === "degraded" ? "is-warn" : "is-danger"
      );
    }

    if (prev === "offline" && nextStatus !== "offline") {
      flushOfflineBuffer();
    } else {
      emitTelemetryPacket({
        severity: nextStatus === "offline" ? "warn" : "info",
        eventType: "LINK_CHANGE",
        annotation:
          nextStatus === "offline"
            ? "Perte liaison satellite — Mise en tampon locale activée"
            : nextStatus === "degraded"
              ? "Liaison satellite dégradée (latence élevée)"
              : "Liaison satellite nominale (4/4)",
        sensors: ["SAT-LINK-01"]
      });
    }

    renderStarCommandScreen();
  }

  // --- Détecteur "Homme mort" : réinitialisation automatique ---
  function registerExplorerActivity(sourceLabel) {
    // Ne jamais annuler une pré-alerte ou alerte critique par un simple clic/scroll
    if (scState.deadMan.phase !== "armed") return;

    const now = Date.now();
    if (now - scState.deadMan.lastActivityAt < 500 && sourceLabel === scState.deadMan.lastInputSource) {
      return;
    }

    scState.deadMan.lastActivityAt = now;
    scState.deadMan.lastInputSource = sourceLabel;
    scState.deadMan.remainingSec = scState.deadMan.timeoutSec;
    updateDeadManVisualsOnly();
  }

 function startConsciousnessCheck(reason = "Inactivité prolongée détectée") {
    if (scState.deadMan.phase === "checking" || scState.deadMan.phase === "alert") return;

    stopCheckCountdown();
    scState.deadMan.phase = "checking";
    scState.deadMan.checkRemainingSec = PRE_ALERT_SECONDS;
    scState.activityMode = "immobile";
    scState.paceKmh = 0;

    emitTelemetryPacket({
      severity: "critical",
      eventType: "DEADMAN_PREALERT",
      annotation: `${reason} — Vérification de conscience (${PRE_ALERT_SECONDS} s)`,
      sensors: ["IMU-03", "BIO-HR-01"]
    });

    openDeadManModal();
    startAlarmLoop(false);
    renderStarCommandScreen();

    // Compte à rebours autonome : descend même si la veille 20s est en pause
    checkCountdownInterval = setInterval(() => {
      if (scState.deadMan.phase !== "checking") {
        stopCheckCountdown();
        return;
      }
      scState.deadMan.checkRemainingSec = Math.max(0, scState.deadMan.checkRemainingSec - 1);
      updateDeadManVisualsOnly();

      if (scState.deadMan.checkRemainingSec === 0) {
        stopCheckCountdown();
        escalateVitalEmergency("Compte à rebours de conscience écoulé (0 s)");
      }
    }, 1000);
  }

  function escalateVitalEmergency(reason = "Absence de réponse au contrôle Homme mort") {
    stopCheckCountdown();
    scState.deadMan.phase = "alert";
    scState.deadMan.checkRemainingSec = 0;
    scState.activityMode = "immobile";
    scState.paceKmh = 0;

    const robotMsg = "Ordre d'extraction auto transmis au robot mule QrX16 (vers Hélisurface)";
    const sim = getSim();
    if (sim.robots && sim.robots.qrx16) {
      sim.robots.qrx16.mode = "extraction";
      sim.robots.qrx16.status = "EXTRACTION URGENCE → HÉLISURFACE";
    }
    if (typeof window.triggerQrX16Extraction === "function") {
      try {
        window.triggerQrX16Extraction("helipad");
      } catch {
        // Ignorer si la signature diffère
      }
    }

    emitTelemetryPacket({
      severity: "emergency",
      eventType: "VITAL_SOS_AUTO",
      annotation: `ALERTE VITALE AUTOMATIQUE : ${reason}. ${robotMsg}.`,
      sensors: ["IMU-03", "BIO-HR-01", "GNSS-04", "SAT-LINK-01", "QRX16-LINK"]
    });

    openDeadManModal();
    startAlarmLoop(true);
    safeToast("URGENCE VITALE transmise à Star Command + rappel QrX16 !", "danger");
    renderStarCommandScreen();
  }

  function confirmExplorerConscious() {
    const wasAlert = scState.deadMan.phase === "alert";
    stopCheckCountdown();
    stopAlarmLoop();
    closeDeadManModal();

    scState.deadMan.phase = "armed";
    scState.deadMan.remainingSec = scState.deadMan.timeoutSec;
    scState.deadMan.checkRemainingSec = PRE_ALERT_SECONDS;
    scState.deadMan.lastActivityAt = Date.now();
    scState.deadMan.lastInputSource = "Validation consciente manuelle";

    if (scState.activityMode === "immobile") {
      scState.activityMode = "rest";
    }

    emitTelemetryPacket({
      severity: "info",
      eventType: wasAlert ? "SOS_RESOLVED" : "DEADMAN_CANCELLED",
      annotation: wasAlert
        ? "Alerte vitale levée par Marc Delaunay — Explorateur conscient"
        : "Contrôle de conscience validé — Reprise veille automatique",
      sensors: ["UI-CONFIRM", "BIO-HR-01"]
    });

    safeVibrate(20);
    safeToast("Statut confirmé : veille automatique Homme mort réarmée");
    renderStarCommandScreen();
  }

  function openDeadManModal() {
    const modal = document.getElementById("deadman-modal");
    if (!modal) return;
    modal.hidden = false;
    updateDeadManModalContent();
  }

  function closeDeadManModal() {
    const modal = document.getElementById("deadman-modal");
    if (!modal) return;
    modal.hidden = true;
  }

  function updateDeadManModalContent() {
    const modal = document.getElementById("deadman-modal");
    if (!modal || modal.hidden) return;

    const isEmergency = scState.deadMan.phase === "alert";
    modal.classList.toggle("is-emergency", isEmergency);

    const kicker = document.getElementById("dm-modal-kicker");
    const title = document.getElementById("dm-modal-title");
    const countdown = document.getElementById("dm-modal-countdown");
    const desc = document.getElementById("dm-modal-desc");
    const btnOk = document.getElementById("btn-dm-confirm-ok");

    if (isEmergency) {
      kicker.textContent = "ALERTE VITALE TRANSMISE · STAR COMMAND";
      title.textContent = "SOS AUTOMATIQUE ACTIF";
      countdown.textContent = "SOS";
      desc.textContent =
        "Position GPS, constantes vitales et dossier médical transmis au QG (Camille Roussel). Robot mule QrX16 rappelé pour extraction.";
      btnOk.textContent = "✅ JE SUIS CONSCIENT — LEVER L'ALERTE";
    } else {
      kicker.textContent = "DÉTECTEUR HOMME MORT · VÉRIFICATION";
      title.textContent = "MARC, ÊTES-VOUS CONSCIENT ?";
      countdown.textContent = `${scState.deadMan.checkRemainingSec} s`;
      desc.textContent =
        "Inactivité anormale détectée. Sans validation avant zéro, l'alerte vitale Star Command et l'extraction QrX16 seront lancées automatiquement.";
      btnOk.textContent = "✅ JE SUIS OK (ANNULER)";
    }
  }

  // --- Capteur accéléromètre smartphone (DeviceMotion) ---
  function toggleMotionSensor() {
    if (scState.deadMan.imuEnabled) {
      scState.deadMan.imuEnabled = false;
      window.removeEventListener("devicemotion", handleDeviceMotion);
      safeToast("Capteur mouvement (IMU) désactivé");
      renderStarCommandScreen();
      return;
    }

    const activate = () => {
      scState.deadMan.imuEnabled = true;
      window.addEventListener("devicemotion", handleDeviceMotion);
      safeToast("Capteur mouvement smartphone actif");
      renderStarCommandScreen();
    };

    if (
      typeof DeviceMotionEvent !== "undefined" &&
      typeof DeviceMotionEvent.requestPermission === "function"
    ) {
      DeviceMotionEvent.requestPermission()
        .then((res) => {
          if (res === "granted") activate();
          else safeToast("Permission accéléromètre refusée — Suivi tactile maintenu");
        })
        .catch(() => safeToast("Accéléromètre indisponible sur cet appareil"));
    } else if ("DeviceMotionEvent" in window) {
      activate();
    } else {
      safeToast("Accéléromètre non supporté — Suivi interactions actif");
    }
  }

  function handleDeviceMotion(event) {
    const acc = event.accelerationIncludingGravity || event.acceleration;
    if (!acc) return;
    const mag = Math.hypot(acc.x || 0, acc.y || 0, acc.z || 0);
    if (Math.abs(mag - 9.8) > 1.8) {
      registerExplorerActivity("Accéléromètre (IMU)");
    }
  }

  // --- Test éclair de temps de réaction (Vigilance cognitive) ---
  function handleReactionButton() {
    const rt = scState.reactionTest;
    const btn = document.getElementById("btn-reaction-test");
    if (!btn) return;

    if (rt.phase === "idle") {
      rt.phase = "waiting";
      btn.classList.remove("is-go");
      btn.classList.add("is-waiting");
      btn.textContent = "⏳ Attendez le signal VERT...";

      const delay = 1100 + Math.floor(Math.random() * 1900);
      rt.timerId = setTimeout(() => {
        rt.phase = "go";
        rt.goTimestamp = performance.now();
        btn.classList.remove("is-waiting");
        btn.classList.add("is-go");
        btn.textContent = "🟢 APPUYEZ MAINTENANT !";
        playTone(960, 100, "sine", 0.06);
        safeVibrate(25);
      }, delay);
      return;
    }

    if (rt.phase === "waiting") {
      clearTimeout(rt.timerId);
      rt.phase = "idle";
      btn.classList.remove("is-waiting", "is-go");
      btn.textContent = "⚡ Tester mon temps de réaction";
      safeToast("Trop tôt ! Attendez le passage au vert.", "danger");
      return;
    }

    if (rt.phase === "go") {
      const elapsed = Math.round(performance.now() - rt.goTimestamp);
      rt.phase = "idle";
      scState.reactionMs = Math.max(140, Math.min(2000, elapsed));
      btn.classList.remove("is-waiting", "is-go");
      btn.textContent = `⚡ Refaire le test (${scState.reactionMs} ms)`;

      const sev =
        scState.reactionMs >= 650 ? "critical" : scState.reactionMs >= 450 ? "warn" : "info";
      emitTelemetryPacket({
        severity: sev,
        eventType: "VIGILANCE_TEST",
        annotation: `Test réflexe cognitif mesuré à ${scState.reactionMs} ms (${computeVigilance().label})`,
        sensors: ["COG-REACT-01", "BIO-HR-01"]
      });

      safeVibrate(15);
      safeToast(`Temps de réaction enregistré : ${scState.reactionMs} ms`);
      renderStarCommandScreen();
    }
  }

  // --- Changement d'allure (Repos / Marche / Course / Immobile) ---
  function setActivityMode(mode) {
    const sim = getSim();
    scState.activityMode = mode;

    if (mode === "rest") {
      scState.paceKmh = 0.0;
      sim.physio.heartRate = 76;
    } else if (mode === "walk") {
      scState.paceKmh = 4.2;
      sim.physio.heartRate = 114;
    } else if (mode === "run") {
      scState.paceKmh = 9.4;
      sim.physio.heartRate = 152;
      sim.physio.bodyTemp = Math.min(39.4, +(sim.physio.bodyTemp + 0.3).toFixed(1));
    } else if (mode === "immobile") {
      scState.paceKmh = 0.0;
      sim.physio.heartRate = 132;
    }

    emitTelemetryPacket({
      severity: mode === "run" && sim.weather.airTemp >= 42 ? "warn" : "info",
      eventType: "ACTIVITY_SHIFT",
      annotation: `Changement d'allure détecté : ${getActivityLabel(mode)} (${scState.paceKmh.toFixed(1)} km/h)`,
      sensors: ["IMU-03", "BIO-HR-01", "GNSS-04"]
    });

    if (typeof window.renderCockpit === "function") {
      window.renderCockpit();
    }
    renderStarCommandScreen();
  }

  function getActivityLabel(mode) {
    const map = {
      rest: "Repos camp",
      walk: "Marche raid",
      run: "Course / Effort",
      immobile: "Immobile"
    };
    return map[mode] || "Marche";
  }

  // --- Demande de point de situation QG (Camille Roussel) ---
  function requestHqSituationCheck() {
    scState.hqCheckIn.pending = true;
    scState.hqCheckIn.requestedAt = new Date().toLocaleTimeString("fr-FR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });

    playTone(660, 140, "sine", 0.08);
    setTimeout(() => playTone(880, 180, "sine", 0.08), 160);
    safeVibrate([40, 40, 40]);

    emitTelemetryPacket({
      severity: "warn",
      eventType: "HQ_CHECKIN_REQ",
      annotation: "Star Command (C. Roussel) demande un point de situation terrain",
      sensors: ["SAT-LINK-01", "HQ-OPS"]
    });

    safeToast("Star Command demande un point de situation !");
    renderStarCommandScreen();
  }

  function replyHqSituationCheck(statusCode) {
    const labels = {
      ok: {
        sev: "info",
        text: "RAS — Explorateur opérationnel, constantes stables"
      },
      fatigue: {
        sev: "warn",
        text: "Fatigue thermique signalée — Pause hydratation en cours"
      },
      help: {
        sev: "critical",
        text: "Demande d'assistance QG — Préparation protocole secours"
      }
    };
    const chosen = labels[statusCode] || labels.ok;
    scState.hqCheckIn.pending = false;
    scState.hqCheckIn.lastResponse = `${new Date().toLocaleTimeString("fr-FR", {
      hour: "2-digit",
      minute: "2-digit"
    })} · ${chosen.text}`;

    emitTelemetryPacket({
      severity: chosen.sev,
      eventType: "HQ_CHECKIN_ACK",
      annotation: `Réponse Marc Delaunay → QG : ${chosen.text}`,
      sensors: ["SAT-LINK-01", "UI-CONFIRM"]
    });

    safeVibrate(20);
    safeToast("Point de situation transmis à Star Command");
    renderStarCommandScreen();
  }

  // --- Exports scientifiques & QG (PDF / CSV / JSON) ---
  function downloadBlob(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportTelemetryCSV() {
    const headers = [
      "ID_Paquet",
      "Horodatage_ISO",
      "Gravite",
      "Type_Evenement",
      "Annotation",
      "Transmis_QG",
      "Pouls_BPM",
      "Hydratation_Pct",
      "Temp_Corporelle_C",
      "Allure_kmh",
      "Activite",
      "Reaction_ms",
      "Score_Vigilance",
      "Temp_Air_C",
      "Temp_Sol_C",
      "Hygrometrie_Pct",
      "Vent_kmh",
      "Latitude",
      "Longitude",
      "Capteurs",
      "Empreinte_Integrite"
    ];

    const csvEscape = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = scState.logs.map((p) =>
      [
        p.id,
        p.timestampIso,
        p.severity,
        p.eventType,
        p.annotation,
        p.delivered ? "OUI" : "TAMPON_LOCAL",
        p.biometrics.heartRateBpm,
        p.biometrics.hydrationPct,
        p.biometrics.bodyTempC,
        p.biometrics.paceKmh,
        p.biometrics.activity,
        p.biometrics.reactionMs,
        p.biometrics.vigilanceScore,
        p.environment.airTempC,
        p.environment.groundTempC,
        p.environment.humidityPct,
        p.environment.windKmh,
        p.gps.lat,
        p.gps.lon,
        p.sensors.join(";"),
        p.checksum
      ]
        .map(csvEscape)
        .join(",")
    );

    const bom = "\uFEFF";
    downloadBlob(
      bom + [headers.join(","), ...rows].join("\n"),
      `namib_telemetry_J42_${new Date().toISOString().slice(0, 10)}.csv`,
      "text/csv;charset=utf-8;"
    );
    safeToast("Export CSV scientifique téléchargé (Dr Inès Garnier)");
  }

  function exportTelemetryJSON() {
    const payload = {
      mission: "Seul dans le Namib — Jour 42/121",
      explorer: "Marc Delaunay",
      hqOperator: "Camille Roussel (Star Command)",
      scienceLead: "Dr Inès Garnier",
      exportedAt: new Date().toISOString(),
      totalPackets: scState.logs.length,
      packets: scState.logs
    };
    downloadBlob(
      JSON.stringify(payload, null, 2),
      `namib_telemetry_J42_${new Date().toISOString().slice(0, 10)}.json`,
      "application/json;charset=utf-8;"
    );
    safeToast("Export JSON horodaté téléchargé");
  }

  function exportMissionPDF() {
    const printWin = window.open("", "_blank", "width=920,height=740");
    if (!printWin) {
      safeToast("Autorisez les fenêtres pop-up pour générer le rapport PDF", "danger");
      return;
    }

    const rowsHtml = scState.logs
      .map(
        (p) => `
        <tr>
          <td><strong>${safeHtml(p.id)}</strong><br/><small>${safeHtml(p.timeLocal)}</small></td>
          <td><span class="sev sev-${safeHtml(p.severity)}">${safeHtml(p.severity.toUpperCase())}</span></td>
          <td><strong>${safeHtml(p.eventType)}</strong><br/>${safeHtml(p.annotation)}</td>
          <td>${p.biometrics.heartRateBpm} bpm · ${p.biometrics.hydrationPct}% · ${p.biometrics.bodyTempC}°C<br/>Réact. ${p.biometrics.reactionMs} ms</td>
          <td>Sol +${p.environment.groundTempC}°C / Air ${p.environment.airTempC}°C<br/>${p.gps.lat}, ${p.gps.lon}</td>
          <td><small>${safeHtml(p.sensors.join(", "))}<br/>${safeHtml(p.checksum)}</small></td>
        </tr>
      `
      )
      .join("");

    printWin.document.write(`<!DOCTYPE html>
      <html lang="fr">
      <head>
        <meta charset="UTF-8" />
        <title>Rapport Télémétrie Star Command — NAMIB-OS</title>
        <style>
          body { font-family: system-ui, sans-serif; color: #111; margin: 24px; font-size: 12px; }
          h1 { margin: 0 0 4px; font-size: 20px; }
          .meta { color: #444; margin-bottom: 16px; border-bottom: 2px solid #111; padding-bottom: 10px; }
          table { width: 100%; border-collapse: collapse; margin-top: 12px; }
          th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; vertical-align: top; }
          th { background: #f2f2f2; font-weight: 700; }
          .sev { display: inline-block; padding: 2px 6px; border-radius: 4px; font-weight: 700; font-size: 10px; }
          .sev-emergency, .sev-critical { background: #fee2e2; color: #991b1b; }
          .sev-warn { background: #fef3c7; color: #92400e; }
          .sev-info { background: #e0f2fe; color: #075985; }
        </style>
      </head>
      <body>
        <h1>STAR COMMAND — JOURNAL DE MISSION IMMUABLE</h1>
        <div class="meta">
          Mission : <strong>Seul dans le Namib (Jour 42/121)</strong> · Explorateur : <strong>Marc Delaunay</strong><br/>
          Opératrice QG : <strong>Camille Roussel</strong> · Export généré le : <strong>${new Date().toLocaleString("fr-FR")}</strong> · Total : <strong>${scState.logs.length} paquets</strong>
        </div>
        <table>
          <thead>
            <tr>
              <th>Paquet / Heure</th>
              <th>Gravité</th>
              <th>Événement & Annotation</th>
              <th>Biométrie</th>
              <th>Environnement & GPS</th>
              <th>Capteurs & Intégrité</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </body>
      </html>`);
    printWin.document.close();
    printWin.focus();
    setTimeout(() => printWin.print(), 300);
  }

  // --- Rendu léger du compte à rebours Homme mort (chaque seconde) ---
  function updateDeadManVisualsOnly() {
    updateDeadManModalContent();

    const countEl = document.getElementById("dm-countdown");
    const barEl = document.getElementById("dm-progress-fill");
    const metaEl = document.getElementById("dm-last-input");
    const badgeEl = document.getElementById("dm-state-badge");
    const cardEl = document.getElementById("deadman-card");

    if (!countEl || !barEl) return;

    const dm = scState.deadMan;
    const pct = dm.enabled
      ? Math.max(0, Math.min(100, (dm.remainingSec / dm.timeoutSec) * 100))
      : 100;

    if (!dm.enabled) {
      countEl.textContent = "PAUSE";
      barEl.style.width = "0%";
    } else if (dm.phase === "alert") {
      countEl.textContent = "SOS ACTIF";
      barEl.style.width = "100%";
    } else if (dm.phase === "checking") {
      countEl.textContent = `VÉRIF ${dm.checkRemainingSec} s`;
      barEl.style.width = `${(dm.checkRemainingSec / PRE_ALERT_SECONDS) * 100}%`;
    } else {
      countEl.textContent = `${dm.remainingSec} s`;
      barEl.style.width = `${pct}%`;
    }

    if (metaEl) {
      const idleSec = Math.floor((Date.now() - dm.lastActivityAt) / 1000);
      metaEl.textContent = `Dernier signe de vie : il y a ${idleSec} s (${dm.lastInputSource})`;
    }

    if (cardEl && badgeEl) {
      cardEl.classList.remove("is-ok", "is-warn", "is-danger");
      if (!dm.enabled) {
        cardEl.classList.add("is-warn");
        badgeEl.textContent = "EN PAUSE";
      } else if (dm.phase === "alert" || dm.phase === "checking") {
        cardEl.classList.add("is-danger");
        badgeEl.textContent = dm.phase === "alert" ? "ALERTE VITALE" : "VÉRIFICATION";
      } else if (dm.remainingSec <= Math.min(8, dm.timeoutSec * 0.35)) {
        cardEl.classList.add("is-warn");
        badgeEl.textContent = "INACTIVITÉ";
      } else {
        cardEl.classList.add("is-ok");
        badgeEl.textContent = "VEILLE ACTIVE";
      }
    }
  }

  // --- Rendu complet de l'écran Star Command ---
  function renderStarCommandScreen() {
    const sim = getSim();
    const vigilance = computeVigilance();

    // 1. Carte Liaison QG Star Command
    const linkCard = document.getElementById("sc-link-card");
    const linkBadge = document.getElementById("sc-link-badge");
    const linkTitle = document.getElementById("sc-link-title");
    const linkSub = document.getElementById("sc-link-sub");
    const bufStat = document.getElementById("sc-buffer-count");

    if (linkCard && linkBadge && linkTitle && linkSub) {
      linkCard.classList.remove("is-ok", "is-warn", "is-danger");
      if (scState.linkStatus === "online") {
        linkCard.classList.add("is-ok");
        linkBadge.textContent = "CONNECTÉ · SAT 4/4";
        linkTitle.textContent = "Liaison Star Command Nominale";
        linkSub.textContent = `Latence : ${scState.latencyMs} ms · Opératrice QG : Camille Roussel · Flux temps réel actif`;
      } else if (scState.linkStatus === "degraded") {
        linkCard.classList.add("is-warn");
        linkBadge.textContent = "DÉGRADÉ · SAT 2/4";
        linkTitle.textContent = "Signal Satellite Instable";
        linkSub.textContent = `Latence élevée : ${scState.latencyMs} ms · Priorité accordée aux paquets vitaux`;
      } else {
        linkCard.classList.add("is-danger");
        linkBadge.textContent = "HORS-LIGNE · TAMPON";
        linkTitle.textContent = "Liaison Interrompue — Enregistrement Local";
        linkSub.textContent =
          "Les paquets sont conservés localement et seront transmis automatiquement au retour du signal.";
      }
    }

    if (bufStat) {
      bufStat.textContent =
        scState.pendingBuffer.length > 0
          ? `${scState.pendingBuffer.length} en attente`
          : "0 en attente";
    }

    document.querySelectorAll("[data-sc-link]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.scLink === scState.linkStatus);
    });

    // Bandeau Point de situation QG
    const checkinBanner = document.getElementById("hq-checkin-banner");
    const checkinLast = document.getElementById("hq-checkin-last");
    if (checkinBanner) {
      checkinBanner.hidden = !scState.hqCheckIn.pending;
    }
    if (checkinLast) {
      checkinLast.textContent = `Dernier point QG : ${scState.hqCheckIn.lastResponse}`;
    }

    // 2. Carte Monitoring Télé-assistance Vie
    const vigCard = document.getElementById("sc-vital-card");
    const vigBadge = document.getElementById("sc-vigilance-badge");
    if (vigCard && vigBadge) {
      vigCard.classList.remove("is-ok", "is-warn", "is-danger");
      vigCard.classList.add(`is-${vigilance.level}`);
      vigBadge.textContent = `${vigilance.label} (${vigilance.score}%)`;
    }

    const setText = (id, txt) => {
      const el = document.getElementById(id);
      if (el) el.textContent = txt;
    };

    setText("sc-hr", `${Math.round(sim.physio.heartRate)} bpm`);
    setText("sc-hydro", `${Math.round(sim.physio.hydration)}%`);
    setText("sc-pace", `${scState.paceKmh.toFixed(1)} km/h`);
    setText("sc-react", `${scState.reactionMs} ms`);
    setText("sc-activity-label", getActivityLabel(scState.activityMode));

    document.querySelectorAll("[data-sc-activity]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.scActivity === scState.activityMode);
    });

    // 3. Carte Détecteur Homme Mort
    document.querySelectorAll("[data-dm-timeout]").forEach((btn) => {
      btn.classList.toggle(
        "is-active",
        Number(btn.dataset.dmTimeout) === scState.deadMan.timeoutSec
      );
    });

    const toggleDmBtn = document.getElementById("btn-dm-toggle");
    if (toggleDmBtn) {
      toggleDmBtn.textContent = scState.deadMan.enabled
        ? "⏸ Mettre en pause"
        : "▶ Réactiver veille";
    }

    const imuBtn = document.getElementById("btn-dm-imu");
    if (imuBtn) {
      imuBtn.textContent = scState.deadMan.imuEnabled
        ? "📱 Capteur IMU : ACTIF"
        : "📱 Activer capteur IMU";
      imuBtn.classList.toggle("is-active-toggle", scState.deadMan.imuEnabled);
    }

    updateDeadManVisualsOnly();

    // 4. Console Télémétrie QG (Journal immuable hiérarchisé)
    const streamBtn = document.getElementById("btn-sc-stream-toggle");
    if (streamBtn) {
      streamBtn.textContent = scState.autoStream ? "⏸ Pause flux 10s" : "▶ Reprendre flux";
    }

    setText(
      "sc-total-packets",
      `${scState.logs.length} paquet${scState.logs.length > 1 ? "s" : ""}`
    );

    document.querySelectorAll("[data-sc-filter]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.scFilter === scState.severityFilter);
    });

    const filteredLogs = scState.logs.filter((entry) => {
      if (scState.severityFilter === "critical") {
        return entry.severity === "critical" || entry.severity === "emergency";
      }
      if (scState.severityFilter === "warn") return entry.severity === "warn";
      if (scState.severityFilter === "info") return entry.severity === "info";
      return true;
    });

    const logList = document.getElementById("sc-telemetry-list");
    if (logList) {
      if (!filteredLogs.length) {
        logList.innerHTML = `<div class="empty-state">Aucun paquet dans ce niveau de gravité.</div>`;
      } else {
        const sevLabelMap = {
          emergency: "URGENCE VITALE",
          critical: "CRITIQUE",
          warn: "VIGILANCE",
          info: "INFO"
        };

        logList.innerHTML = filteredLogs
          .slice(0, 40)
          .map((p) => {
            const deliveryTag = p.delivered
              ? `<span class="pkt-tag is-sent">✓ QG</span>`
              : `<span class="pkt-tag is-buffered">⏳ TAMPON</span>`;

            return `
              <article class="pkt-item is-${safeHtml(p.severity)}">
                <div class="pkt-head">
                  <div class="pkt-id-row">
                    <span class="pkt-seq">${safeHtml(p.id)}</span>
                    <span class="pkt-time">${safeHtml(p.timeLocal)}</span>
                    <span class="pkt-sev is-${safeHtml(p.severity)}">${sevLabelMap[p.severity] || "INFO"}</span>
                  </div>
                  ${deliveryTag}
                </div>
                <p class="pkt-annotation"><strong>${safeHtml(p.eventType)}</strong> — ${safeHtml(p.annotation)}</p>
                <div class="pkt-metrics">
                  <span>♥ ${p.biometrics.heartRateBpm} bpm</span>
                  <span>💧 ${p.biometrics.hydrationPct}%</span>
                  <span>🏃 ${p.biometrics.paceKmh} km/h</span>
                  <span>⚡ ${p.biometrics.reactionMs} ms</span>
                  <span>🌡 Sol +${p.environment.groundTempC}°C</span>
                </div>
                <div class="pkt-foot">
                  <span>Capteurs : ${safeHtml(p.sensors.join(" · "))}</span>
                  <span class="pkt-hash">${safeHtml(p.checksum)}</span>
                </div>
              </article>
            `;
          })
          .join("");
      }
    }
  }

  // --- Boucle temps réel (1 Hz) : Homme mort, micro-variations bio & flux QG ---
  function tickOneSecond() {
    const sim = getSim();

    const drift = Math.floor(Math.random() * 3) - 1;
    sim.physio.heartRate = Math.max(58, Math.min(182, Math.round(sim.physio.heartRate + drift)));

    const dm = scState.deadMan;
    if (dm.enabled) {
      if (dm.phase === "armed") {
        dm.remainingSec = Math.max(0, dm.remainingSec - 1);
        if (dm.remainingSec === 0) {
          startConsciousnessCheck("Aucune activité détectée dans le délai imparti");
        }
      }
    }

    if (scState.autoStream) {
      streamTickCounter += 1;
      if (streamTickCounter >= scState.streamIntervalSec) {
        streamTickCounter = 0;
        const risk =
          typeof sim.computeHeatstrokeRisk === "function"
            ? sim.computeHeatstrokeRisk()
            : { score: 50, level: "warn" };

        emitTelemetryPacket({
          severity: risk.score >= 80 ? "warn" : "info",
          eventType: "TELEMETRY_AUTO",
          annotation:
            risk.score >= 80
              ? `Télémétrie périodique — Charge thermique élevée (${risk.score}/100)`
              : `Télémétrie périodique nominale (Vigilance ${computeVigilance().score}%)`,
          sensors: ["BIO-HR-01", "ENV-TH-02", "GNSS-04", "IMU-03"]
        });
      }
    }

    updateDeadManVisualsOnly();
    const hrEl = document.getElementById("sc-hr");
    if (hrEl) hrEl.textContent = `${Math.round(sim.physio.heartRate)} bpm`;
  }

  // --- Annotations automatiques sur les actions du Cockpit (Dr Inès Garnier) ---
  function hookExistingSimulationEvents() {
    const sim = getSim();

    if (typeof sim.drinkWater === "function" && !sim._scHookedDrink) {
      const origDrink = sim.drinkWater.bind(sim);
      sim.drinkWater = function wrappedDrink() {
        const res = origDrink();
        if (res) {
          emitTelemetryPacket({
            severity: "info",
            eventType: "HYDRATION_LOG",
            annotation: `Prise hydrique +0,5 L (Hydratation ${sim.physio.hydration}%, Réserve ${sim.resources.water.toFixed(1)} L)`,
            sensors: ["BIO-HYD-01", "FLOW-H2O"]
          });
        }
        return res;
      };
      sim._scHookedDrink = true;
    }

    if (typeof sim.applyPreset === "function" && !sim._scHookedPreset) {
      const origPreset = sim.applyPreset.bind(sim);
      sim.applyPreset = function wrappedPreset(presetName) {
        const res = origPreset(presetName);
        emitTelemetryPacket({
          severity: presetName === "extreme" ? "critical" : "info",
          eventType: "ENV_SHIFT",
          annotation:
            presetName === "extreme"
              ? "Alerte environnement : Pic thermique sol +70°C / air 47°C"
              : "Fenêtre thermique favorable : Aube 05h30 (+28°C sol)",
          sensors: ["ENV-TH-02", "BIO-HR-01"]
        });
        return res;
      };
      sim._scHookedPreset = true;
    }
  }

  // --- Initialisation & branchements DOM ---
  function bindEvents() {
    // 1. Intercepter le bouton SOS permanent (en phase capture)
    const sosBtn = document.getElementById("sos-quick-btn");
    if (sosBtn) {
      sosBtn.addEventListener(
        "click",
        (e) => {
          e.stopImmediatePropagation();
          safeVibrate([80, 40, 80, 40, 120]);
          if (typeof window.navigateTo === "function") {
            window.navigateTo("starcommand", { silent: true });
          }
          escalateVitalEmergency("Déclenchement manuel bouton SOS");
        },
        true
      );
    }

    // 2. Boutons de liaison QG
    document.querySelectorAll("[data-sc-link]").forEach((btn) => {
      btn.addEventListener("click", () => {
        safeVibrate(12);
        setLinkStatus(btn.dataset.scLink);
      });
    });

    // 3. Point de situation QG (Camille Roussel)
    const reqCheckBtn = document.getElementById("btn-hq-request-checkin");
    if (reqCheckBtn) {
      reqCheckBtn.addEventListener("click", requestHqSituationCheck);
    }
    document.querySelectorAll("[data-hq-reply]").forEach((btn) => {
      btn.addEventListener("click", () => replyHqSituationCheck(btn.dataset.hqReply));
    });

    // 4. Allure & Test réflexe
    document.querySelectorAll("[data-sc-activity]").forEach((btn) => {
      btn.addEventListener("click", () => {
        safeVibrate(10);
        setActivityMode(btn.dataset.scActivity);
      });
    });

    const reactBtn = document.getElementById("btn-reaction-test");
    if (reactBtn) {
      reactBtn.addEventListener("click", handleReactionButton);
    }

    // 5. Contrôles Homme mort
    document.querySelectorAll("[data-dm-timeout]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sec = Number(btn.dataset.dmTimeout) || 20;
        scState.deadMan.timeoutSec = sec;
        scState.deadMan.remainingSec = sec;
        safeVibrate(10);
        renderStarCommandScreen();
        safeToast(`Délai Homme mort réglé sur ${sec} secondes`);
      });
    });

    const toggleDmBtn = document.getElementById("btn-dm-toggle");
    if (toggleDmBtn) {
      toggleDmBtn.addEventListener("click", () => {
        scState.deadMan.enabled = !scState.deadMan.enabled;
        scState.deadMan.remainingSec = scState.deadMan.timeoutSec;
        safeVibrate(12);
        renderStarCommandScreen();
      });
    }

    const imuBtn = document.getElementById("btn-dm-imu");
    if (imuBtn) {
      imuBtn.addEventListener("click", toggleMotionSensor);
    }

    const simFallBtn = document.getElementById("btn-dm-simulate");
    if (simFallBtn) {
      simFallBtn.addEventListener("click", () => {
        startConsciousnessCheck("Simulation perte de conscience / chute");
      });
    }

    const confirmOkBtn = document.getElementById("btn-dm-confirm-ok");
    if (confirmOkBtn) {
      confirmOkBtn.addEventListener("click", confirmExplorerConscious);
    }

    // 6. Contrôles Console Télémétrie & Exports
    const streamToggleBtn = document.getElementById("btn-sc-stream-toggle");
    if (streamToggleBtn) {
      streamToggleBtn.addEventListener("click", () => {
        scState.autoStream = !scState.autoStream;
        safeVibrate(10);
        renderStarCommandScreen();
      });
    }

    const forceSendBtn = document.getElementById("btn-sc-force-send");
    if (forceSendBtn) {
      forceSendBtn.addEventListener("click", () => {
        safeVibrate(15);
        emitTelemetryPacket({
          severity: "info",
          eventType: "TELEMETRY_MANUAL",
          annotation: "Instantané biométrique et météo envoyé manuellement au QG",
          sensors: ["BIO-HR-01", "ENV-TH-02", "GNSS-04", "IMU-03"]
        });
        safeToast("Paquet de télémétrie transmis à Star Command");
      });
    }

    document.querySelectorAll("[data-sc-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        scState.severityFilter = btn.dataset.scFilter;
        safeVibrate(10);
        renderStarCommandScreen();
      });
    });

    const pdfBtn = document.getElementById("btn-export-pdf");
    if (pdfBtn) pdfBtn.addEventListener("click", exportMissionPDF);

    const csvBtn = document.getElementById("btn-export-csv");
    if (csvBtn) csvBtn.addEventListener("click", exportTelemetryCSV);

    const jsonBtn = document.getElementById("btn-export-json");
    if (jsonBtn) jsonBtn.addEventListener("click", exportTelemetryJSON);

    // 7. Détection passive d'activité sur toute la page
    ["pointerdown", "keydown", "touchstart"].forEach((evt) => {
      window.addEventListener(evt, () => registerExplorerActivity("Interaction tactile/clavier"), {
        passive: true
      });
    });

    const contentEl = document.getElementById("app-content");
    if (contentEl) {
      contentEl.addEventListener("scroll", () => registerExplorerActivity("Défilement écran"), {
        passive: true
      });
    }

    const tabBtn = document.getElementById("tab-starcommand");
    if (tabBtn) {
      tabBtn.addEventListener("click", () => {
        renderStarCommandScreen();
      });
    }
  }

  // --- API publique (utile pour l'Étape 7 : Simulateur de crise) ---
  window.StarCommand = {
    state: scState,
    emitPacket: emitTelemetryPacket,
    triggerConsciousnessCheck: startConsciousnessCheck,
    triggerVitalSOS: escalateVitalEmergency,
    confirmConscious: confirmExplorerConscious,
    requestHqCheckIn: requestHqSituationCheck,
    setLinkStatus,
    render: renderStarCommandScreen
  };

  document.addEventListener("DOMContentLoaded", () => {
    loadTelemetryHistory();
    hookExistingSimulationEvents();
    bindEvents();

    if (scState.logs.length === 0) {
      emitTelemetryPacket({
        severity: "info",
        eventType: "SESSION_BOOT",
        annotation: "Initialisation Télé-assistance Vie & liaison Star Command (Jour 42/121)",
        sensors: ["SAT-LINK-01", "BIO-HR-01", "ENV-TH-02", "GNSS-04"]
      });
    } else {
      renderStarCommandScreen();
    }

    setInterval(tickOneSecond, 1000);
  });
})();