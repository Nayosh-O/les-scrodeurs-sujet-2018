/* =========================================================
   NAMIB-OS — Étape 6 : Caméra Scanner & Synthèse Vocale
   Module autonome compatible Étapes 1 à 5 et prêt pour l'Étape 7.
   ========================================================= */

(function initSensorsModule() {
  const VOICE_STORAGE_KEY = "namib_os_voice_enabled_v1";

  // --- Base de profils d'analyse (Matériel & Environnement Namib) ---
  const SCAN_CATALOG = {
    gear: [
      {
        id: "vhf",
        name: "Radio VHF Tactique",
        code: "RFID-VHF-04",
        severity: "warn",
        status: "ANOMALIE CHARGE (48 %)",
        temp: "41.5 °C",
        advice: "Recharger sur batterie tampon camp avant le départ en raid.",
        voice: "Scan matériel : Radio VHF à 48 pour cent. Recharge requise avant départ."
      },
      {
        id: "solar",
        name: "Panneau Solaire Pliable 120W",
        code: "NRJ-SOL-02",
        severity: "ok",
        status: "OPÉRATIONNEL · RENDEMENT 94 %",
        temp: "56.2 °C",
        advice: "Surface propre, connectique MC4 intacte. Dépoussiérage non requis.",
        voice: "Scan matériel : Panneau solaire opérationnel, rendement 94 pour cent."
      },
      {
        id: "qrx16",
        name: "Cellule Batterie Robot QrX16",
        code: "BOT-QRX-BAT",
        severity: "ok",
        status: "NOMINAL · ISOLATION THERMIQUE OK",
        temp: "44.0 °C",
        advice: "Autonomie validée pour suivi raid et extraction d'urgence.",
        voice: "Scan matériel : Cellule batterie QrX16 nominale. Isolation thermique conforme."
      },
      {
        id: "beacon",
        name: "Balise Détresse Satellite",
        code: "SAT-SOS-01",
        severity: "critical",
        status: "CONNECTEUR OXIDÉ / SIGNAL FAIBLE",
        temp: "39.8 °C",
        advice: "Nettoyer la borne antenne et vérifier l'accroche satellite avant sortie.",
        voice: "Alerte scan matériel : signal faible sur la balise de détresse satellite. Vérifiez l'antenne."
      }
    ],
    env: [
      {
        id: "snake",
        name: "Vipère Heurtante (Bitis arietans)",
        code: "BIO-FAUNA-WARN",
        severity: "critical",
        status: "DANGER FAUNE · DISTANCE 2.8 M",
        temp: "34.1 °C (signature IR)",
        advice: "Reculez lentement de 5 mètres. Déclenchez le périmètre sentinelle CH2019.",
        voice: "Alerte environnement critique : serpent venimeux détecté à moins de 3 mètres. Reculez lentement."
      },
      {
        id: "ground",
        name: "Surface Sableuse Surchauffée",
        code: "ENV-IR-70C",
        severity: "critical",
        status: "RAYONNEMENT EXTRÊME (+70 °C)",
        temp: "+70.4 °C",
        advice: "Risque de brûlure semelle et coup de chaleur rapide. Privilégiez l'aube.",
        voice: "Alerte thermique : température au sol supérieure à 70 degrés. Progression déconseillée."
      },
      {
        id: "storm",
        name: "Front Orageux / Cumulonimbus",
        code: "METEO-CELL-09",
        severity: "warn",
        status: "ORAGE SEC IMMINENT (18 MIN)",
        temp: "Rafales 58 km/h",
        advice: "Sécurisez les panneaux solaires et mettez le matériel radio à l'abri.",
        voice: "Alerte météo : front orageux détecté. Sécurisez le camp et mettez-vous à l'abri."
      },
      {
        id: "corridor",
        name: "Corridor Rocher / Sol Stable",
        code: "NAV-PATH-OK",
        severity: "ok",
        status: "PASSAGE FAVORABLE · OMBRAGE PARTIEL",
        temp: "+44.2 °C",
        advice: "Tracé praticable pour le robot mule QrX16. Pente inférieure à 12 degrés.",
        voice: "Scan environnement : corridor stable détecté, praticable pour QrX16."
      }
    ]
  };

  // --- État interne du module ---
  const sensorState = {
    voiceEnabled: loadVoicePref(),
    voices: [],
    lastSpokenText: "",
    lastSpokenAt: 0,

    scannerOpen: false,
    scanMode: "gear", // "gear" | "env"
    facingMode: "environment", // "environment" | "user"
    useSimulatedFeed: false,
    cameraActive: false,
    stream: null,
    simRafId: null,
    isScanning: false,
    scanIndex: { gear: 0, env: 0 },
    lastResult: null,
    scanHistory: []
  };

  let scanAudioCtx = null;
  let lastModalPhase = "hidden";
  let lastToastSignature = "";
  let cameraRequestSeq = 0;

  // --- Persistance préférence vocale ---
  function loadVoicePref() {
    try {
      const val = localStorage.getItem(VOICE_STORAGE_KEY);
      return val === null ? true : val === "true";
    } catch {
      return true;
    }
  }

  function saveVoicePref(enabled) {
    try {
      localStorage.setItem(VOICE_STORAGE_KEY, String(enabled));
    } catch {
      // Stockage bloqué
    }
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
        // Non supporté ou bloqué
      }
    }
  }

  function playScanBeep(freq = 1120, durationMs = 90) {
    try {
      const AudioClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioClass) return;
      if (!scanAudioCtx) scanAudioCtx = new AudioClass();
      if (scanAudioCtx.state === "suspended") scanAudioCtx.resume();

      const osc = scanAudioCtx.createOscillator();
      const gain = scanAudioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, scanAudioCtx.currentTime);
      gain.gain.setValueAtTime(0.06, scanAudioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(
        0.001,
        scanAudioCtx.currentTime + durationMs / 1000
      );

      osc.connect(gain);
      gain.connect(scanAudioCtx.destination);
      osc.start();
      osc.stop(scanAudioCtx.currentTime + durationMs / 1000);
    } catch {
      // Audio bloqué
    }
  }

  // =========================================================
  // 1. MOTEUR DE SYNTHÈSE VOCALE (SPEECHSYNTHESIS)
  // =========================================================
  function loadVoices() {
    if (!("speechSynthesis" in window)) return;
    sensorState.voices = window.speechSynthesis.getVoices() || [];
  }

  function pickFrenchVoice() {
    if (!sensorState.voices.length) loadVoices();
    return (
      sensorState.voices.find((v) => v.lang && v.lang.toLowerCase() === "fr-fr") ||
      sensorState.voices.find((v) => v.lang && v.lang.toLowerCase().startsWith("fr")) ||
      null
    );
  }

  function cleanTextForSpeech(text) {
    return String(text || "")
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2700}-\u{27BF}✅⚠🚨🆘📡📷🔊🔇]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function speakAlert(rawText, { priority = "normal", force = false } = {}) {
    if (!sensorState.voiceEnabled && !force) return false;
    if (!("speechSynthesis" in window)) return false;

    const text = cleanTextForSpeech(rawText);
    if (!text) return false;

    const now = Date.now();
    // Anti-répétition si même alerte déclenchée deux fois en moins de 3,5 s
    if (
      !force &&
      text.toLowerCase() === sensorState.lastSpokenText.toLowerCase() &&
      now - sensorState.lastSpokenAt < 3500
    ) {
      return false;
    }

    sensorState.lastSpokenText = text;
    sensorState.lastSpokenAt = now;

    try {
      if (priority === "urgent" || force) {
        window.speechSynthesis.cancel();
      }

      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = "fr-FR";
      utter.rate = priority === "urgent" ? 1.07 : 1.0;
      utter.pitch = priority === "urgent" ? 1.05 : 1.0;
      utter.volume = 1.0;

      const frVoice = pickFrenchVoice();
      if (frVoice) utter.voice = frVoice;

      const voiceBtn = document.getElementById("btn-voice-toggle");
      utter.onstart = () => {
        if (voiceBtn) voiceBtn.classList.add("is-speaking");
      };
      utter.onend = () => {
        if (voiceBtn) voiceBtn.classList.remove("is-speaking");
      };
      utter.onerror = () => {
        if (voiceBtn) voiceBtn.classList.remove("is-speaking");
      };

      window.speechSynthesis.speak(utter);
      return true;
    } catch {
      return false;
    }
  }

  function updateVoiceButtonUI() {
    const btn = document.getElementById("btn-voice-toggle");
    const icon = document.getElementById("voice-icon");
    const label = document.getElementById("voice-label");
    if (!btn) return;

    const active = sensorState.voiceEnabled;
    btn.classList.toggle("is-voice-on", active);
    btn.setAttribute("aria-pressed", String(active));
    if (icon) icon.textContent = active ? "🔊" : "🔇";
    if (label) label.textContent = active ? "Voix" : "Muet";
  }

  function setVoiceEnabled(enabled, { announce = true } = {}) {
    sensorState.voiceEnabled = Boolean(enabled);
    saveVoicePref(sensorState.voiceEnabled);
    updateVoiceButtonUI();

    if (!sensorState.voiceEnabled && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }

    if (announce) {
      if (sensorState.voiceEnabled) {
        safeToast("Lecture vocale des alertes activée");
        speakAlert("Assistance vocale Namib activée. Lecture des alertes critiques prête.", {
          force: true
        });
      } else {
        safeToast("Assistance vocale mise en sourdine");
      }
    }
  }

  function speakMissionBriefing() {
    const sim = window.NamibSim || {
      resources: { water: 18, sat: "4/4" },
      weather: { groundTemp: 70, airTemp: 47 },
      physio: { heartRate: 118, hydration: 56 }
    };

    const vigilance = window.StarCommand?.state?.vigilanceStatus || "NORMALE";
    const summary =
      `Briefing vocal Namib. Sol à ${sim.weather.groundTemp} degrés, air à ${sim.weather.airTemp} degrés. ` +
      `Pouls ${Math.round(sim.physio.heartRate)} battements par minute, hydratation ${Math.round(sim.physio.hydration)} pour cent. ` +
      `Réserve d'eau ${Number(sim.resources.water).toFixed(1)} litres. Vigilance ${vigilance.toLowerCase()}.`;

    speakAlert(summary, { priority: "urgent", force: true });
    safeToast("Lecture du briefing vocal en cours...");
  }

  // =========================================================
  // 2. OBSERVATEURS AUTOMATIQUES D'ALERTES CRITIQUES (ÉTAPES 2-5)
  // =========================================================
  function installAlertVoiceHooks() {
    // A. Observer la modale Homme mort / SOS (Étape 5)
    const dmModal = document.getElementById("deadman-modal");
    if (dmModal) {
      const dmObserver = new MutationObserver(() => {
        const isHidden = dmModal.hidden;
        const isEmergency = dmModal.classList.contains("is-emergency");
        const phase = isHidden ? "hidden" : isEmergency ? "emergency" : "checking";

        if (phase === lastModalPhase) return;
        lastModalPhase = phase;

        if (phase === "checking") {
          speakAlert(
            "Attention Marc. Inactivité anormale détectée. Confirmez votre conscience avant déclenchement automatique du SOS.",
            { priority: "urgent" }
          );
        } else if (phase === "emergency") {
          speakAlert(
            "Urgence vitale activée. Position GPS et constantes transmises à Star Command. Extraction par le robot QrX16 engagée.",
            { priority: "urgent" }
          );
        }
      });
      dmObserver.observe(dmModal, { attributes: true, attributeFilter: ["hidden", "class"] });
    }

    // B. Observer la demande de point de situation QG (Camille Roussel)
    const hqBanner = document.getElementById("hq-checkin-banner");
    if (hqBanner) {
      let wasHidden = hqBanner.hidden;
      const hqObserver = new MutationObserver(() => {
        if (wasHidden && !hqBanner.hidden) {
          speakAlert("Message prioritaire de Star Command. Camille Roussel demande un point de situation.", {
            priority: "urgent"
          });
        }
        wasHidden = hqBanner.hidden;
      });
      hqObserver.observe(hqBanner, { attributes: true, attributeFilter: ["hidden"] });
    }

    // C. Observer les toasts critiques (alertes Robots Étape 4 : serpent, orage, batterie, etc.)
    const toastEl = document.getElementById("toast");
    if (toastEl) {
      const toastObserver = new MutationObserver(() => {
        const visible = toastEl.classList.contains("is-visible");
        const isDanger = toastEl.classList.contains("is-danger");
        const text = (toastEl.textContent || "").trim();

        if (!visible || !text) return;
        const isCriticalKeyword = /(serpent|orage|urgence|sos|critique|extraction|coup de chaleur|alerte)/i.test(
          text
        );

        if (!isDanger && !isCriticalKeyword) return;

        const sig = `${text}|${Math.floor(Date.now() / 3000)}`;
        if (sig === lastToastSignature) return;
        lastToastSignature = sig;

        // Éviter le doublon si la modale SOS vient déjà d'annoncer l'urgence
        if (lastModalPhase === "emergency" && /urgence vitale/i.test(text)) return;

        speakAlert(`Alerte critique : ${text}`, { priority: "urgent" });
      });
      toastObserver.observe(toastEl, {
        attributes: true,
        childList: true,
        characterData: true,
        subtree: true
      });
    }

    // D. Observer le passage en zone critique de la carte Coup de chaleur (Étape 2)
    const heatCard = document.getElementById("heatstroke-card");
    if (heatCard) {
      let prevDanger = heatCard.classList.contains("is-danger");
      const heatObserver = new MutationObserver(() => {
        const nowDanger = heatCard.classList.contains("is-danger");
        if (!prevDanger && nowDanger) {
          speakAlert(
            "Alerte coup de chaleur critique. Reportez le départ du raid et hydratez-vous immédiatement.",
            { priority: "urgent" }
          );
        }
        prevDanger = nowDanger;
      });
      heatObserver.observe(heatCard, { attributes: true, attributeFilter: ["class"] });
    }

    // E. Wrapper l'API publique StarCommand.emitPacket (utile pour l'Étape 7)
    if (window.StarCommand && typeof window.StarCommand.emitPacket === "function") {
      const origEmit = window.StarCommand.emitPacket;
      window.StarCommand.emitPacket = function wrappedEmit(opts = {}) {
        const pkt = origEmit(opts);
        if (
          opts &&
          (opts.severity === "critical" || opts.severity === "emergency") &&
          opts.eventType !== "OPTICAL_SCAN" &&
          opts.eventType !== "DEADMAN_PREALERT" &&
          opts.eventType !== "VITAL_SOS_AUTO"
        ) {
          speakAlert(`Alerte Star Command : ${opts.annotation || opts.eventType}`, {
            priority: "urgent"
          });
        }
        return pkt;
      };
    }

    // F. Bus d'événements global (prêt pour l'Étape 7 : Simulateur de crise)
    window.addEventListener("namib:alert", (e) => {
      const detail = e.detail || {};
      if (detail.text) {
        speakAlert(detail.text, {
          priority: detail.priority || "urgent",
          force: Boolean(detail.force)
        });
      }
    });
  }

  // =========================================================
  // 3. CAMÉRA EN MODE SCANNER + FALLBACK SIMULÉ CANVAS
  // =========================================================
  function stopCameraStream() {
    if (sensorState.stream) {
      sensorState.stream.getTracks().forEach((track) => track.stop());
      sensorState.stream = null;
    }
    sensorState.cameraActive = false;
    const video = document.getElementById("scanner-video");
    if (video) {
      video.srcObject = null;
      video.hidden = true;
    }
  }

  function stopSimulatedFeed() {
    if (sensorState.simRafId) {
      cancelAnimationFrame(sensorState.simRafId);
      sensorState.simRafId = null;
    }
    const canvas = document.getElementById("scanner-sim-canvas");
    if (canvas) canvas.hidden = true;
  }

  function setScannerSourceBadge(text, level = "ok") {
    const badge = document.getElementById("scanner-source-badge");
    if (!badge) return;
    badge.textContent = text;
    badge.classList.remove("is-ok", "is-warn", "is-danger");
    badge.classList.add(`is-${level}`);
  }

  function startSimulatedFeed(reasonText = "") {
    stopCameraStream();
    sensorState.useSimulatedFeed = true;

    const canvas = document.getElementById("scanner-sim-canvas");
    const fallbackNote = document.getElementById("scanner-fallback-note");
    if (!canvas) return;

    canvas.hidden = false;
    setScannerSourceBadge("FLUX SIMULÉ · SECOURS", "warn");

    if (fallbackNote) {
      fallbackNote.textContent =
        reasonText ||
        "Mode simulateur optique actif (caméra indisponible ou basculée manuellement).";
      fallbackNote.hidden = false;
    }

    const ctx = canvas.getContext("2d");
    let frame = 0;

    function drawSimFrame() {
      if (!sensorState.scannerOpen || !sensorState.useSimulatedFeed) return;
      frame += 1;

      const w = canvas.width;
      const h = canvas.height;
      const isEnv = sensorState.scanMode === "env";

      // Fond thermique / désert
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      if (isEnv) {
        grad.addColorStop(0, "#1c1208");
        grad.addColorStop(0.55, "#4a2511");
        grad.addColorStop(1, "#9a3412");
      } else {
        grad.addColorStop(0, "#08141e");
        grad.addColorStop(0.5, "#0f2436");
        grad.addColorStop(1, "#091826");
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Dunes ou silhouette d'équipement
      ctx.fillStyle = isEnv ? "rgba(245, 158, 11, 0.22)" : "rgba(56, 189, 248, 0.14)";
      ctx.beginPath();
      ctx.moveTo(0, h * 0.72);
      for (let x = 0; x <= w; x += 20) {
        const y =
          h * 0.68 +
          Math.sin(x * 0.015 + frame * 0.015) * 14 +
          Math.cos(x * 0.03) * 6;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();

      // Grille tactique
      ctx.strokeStyle = isEnv ? "rgba(251, 191, 36, 0.16)" : "rgba(56, 189, 248, 0.18)";
      ctx.lineWidth = 1;
      for (let x = 32; x < w; x += 48) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 32; y < h; y += 48) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Signature thermique / RFID mobile au centre
      const pulse = 26 + Math.sin(frame * 0.08) * 6;
      const cx = w * 0.5 + Math.sin(frame * 0.025) * 28;
      const cy = h * 0.52 + Math.cos(frame * 0.03) * 12;

      const heatGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, pulse * 1.9);
      if (isEnv) {
        heatGrad.addColorStop(0, "rgba(239, 68, 68, 0.85)");
        heatGrad.addColorStop(0.5, "rgba(245, 158, 11, 0.45)");
        heatGrad.addColorStop(1, "rgba(245, 158, 11, 0)");
      } else {
        heatGrad.addColorStop(0, "rgba(56, 189, 248, 0.85)");
        heatGrad.addColorStop(0.5, "rgba(34, 197, 94, 0.35)");
        heatGrad.addColorStop(1, "rgba(56, 189, 248, 0)");
      }
      ctx.fillStyle = heatGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, pulse * 1.9, 0, Math.PI * 2);
      ctx.fill();

      // Encadré de verrouillage cible
      ctx.strokeStyle = isEnv ? "#f59e0b" : "#38bdf8";
      ctx.lineWidth = 2;
      ctx.strokeRect(cx - 32, cy - 24, 64, 48);

      // Télémétrie superposée
      ctx.fillStyle = "#e2e8f0";
      ctx.font = "700 11px ui-monospace, SFMono-Regular, monospace";
      ctx.fillText(
        isEnv ? "SIM-IR · NAMIB SECTOR 4 · 70°C" : "SIM-OPT · RFID / DIAGNOSTIC MATÉRIEL",
        12,
        22
      );
      ctx.fillText(`LOCK X:${Math.round(cx)} Y:${Math.round(cy)}`, 12, h - 12);

      sensorState.simRafId = requestAnimationFrame(drawSimFrame);
    }

    stopSimulatedFeed();
    canvas.hidden = false;
    sensorState.simRafId = requestAnimationFrame(drawSimFrame);
  }

  async function startRealCamera() {
  const reqId = ++cameraRequestSeq;
  stopSimulatedFeed();
  stopCameraStream();
  sensorState.useSimulatedFeed = false;

  const video = document.getElementById("scanner-video");
  const fallbackNote = document.getElementById("scanner-fallback-note");
  const flipBtn = document.getElementById("btn-scanner-flip");
  if (flipBtn) flipBtn.disabled = false;

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    startSimulatedFeed("API Caméra indisponible (HTTPS ou localhost requis) — Mode simulé activé.");
    return;
  }

  setScannerSourceBadge("CONNEXION CAMÉRA...", "warn");

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: sensorState.facingMode },
        width: { ideal: 960 },
        height: { ideal: 640 }
      },
      audio: false
    });

    // Annule si la modale a été fermée ou qu'un autre appel a démarré entre-temps
    if (!sensorState.scannerOpen || reqId !== cameraRequestSeq) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    sensorState.stream = stream;
    sensorState.cameraActive = true;

    if (video) {
      video.srcObject = stream;
      video.hidden = false;
      await video.play().catch(() => {});
    }
    if (fallbackNote) fallbackNote.hidden = true;

    setScannerSourceBadge("CAMÉRA RÉELLE · DIRECT", "ok");
  } catch (err) {
    if (reqId !== cameraRequestSeq) return;
    if (flipBtn) flipBtn.disabled = true;
    const msg =
      err && err.name === "NotAllowedError"
        ? "Accès caméra refusé — Bascule automatique en mode scanner simulé."
        : "Caméra introuvable ou bloquée — Mode scanner simulé activé.";
    startSimulatedFeed(msg);
  }
}

  // Prélèvement lumineux réel sur la frame vidéo si la caméra tourne
  function sampleOpticalMetrics() {
    if (!sensorState.cameraActive) {
      return {
        source: "CAM-SIM-01",
        luxEst: sensorState.scanMode === "env" ? "92 400 lux (simulé)" : "4 200 lux (simulé)"
      };
    }

    const video = document.getElementById("scanner-video");
    if (!video || !video.videoWidth) {
      return { source: "CAM-OPT-01", luxEst: "Capteur optique actif" };
    }

    try {
      const probe = document.createElement("canvas");
      probe.width = 48;
      probe.height = 36;
      const ctx = probe.getContext("2d");
      ctx.drawImage(video, 0, 0, 48, 36);
      const data = ctx.getImageData(0, 0, 48, 36).data;
      let lumSum = 0;
      for (let i = 0; i < data.length; i += 4) {
        lumSum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      }
      const avgLum = Math.round(lumSum / (data.length / 4));
      const luxEst = Math.round((avgLum / 255) * 95000);
      return {
        source: "CAM-OPT-01",
        luxEst: `${luxEst.toLocaleString("fr-FR")} lux (lum. ${Math.round((avgLum / 255) * 100)} %)`
      };
    } catch {
      return { source: "CAM-OPT-01", luxEst: "Flux optique direct" };
    }
  }

  function populateTargetSelect() {
    const select = document.getElementById("scanner-target-select");
    if (!select) return;
    const list = SCAN_CATALOG[sensorState.scanMode] || [];
    select.innerHTML =
      `<option value="auto">Détection automatique (cycle démo)</option>` +
      list.map((item) => `<option value="${item.id}">${item.name}</option>`).join("");
  }

  function setScanMode(mode) {
    sensorState.scanMode = mode === "env" ? "env" : "gear";
    document.querySelectorAll("[data-scan-mode]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.scanMode === sensorState.scanMode);
    });
    populateTargetSelect();

    const reticleLabel = document.getElementById("scanner-reticle-label");
    if (reticleLabel) {
      reticleLabel.textContent =
        sensorState.scanMode === "env"
          ? "MODE ENVIRONNEMENT · FAUNE / THERMIQUE"
          : "MODE MATÉRIEL · RFID / DIAGNOSTIC";
    }
  }

  function runOpticalScan(forcedPresetId = null) {
    if (sensorState.isScanning) return;
    sensorState.isScanning = true;

    const viewport = document.getElementById("scanner-viewport");
    const scanBtn = document.getElementById("btn-run-scan");
    if (viewport) viewport.classList.add("is-scanning");
    if (scanBtn) {
      scanBtn.disabled = true;
      scanBtn.textContent = "⏳ Analyse optique en cours...";
    }

    playScanBeep(980, 90);
    safeVibrate(20);

    setTimeout(() => {
      const list = SCAN_CATALOG[sensorState.scanMode];
      const select = document.getElementById("scanner-target-select");
      const selectedVal = forcedPresetId || (select ? select.value : "auto");

      let match = list.find((item) => item.id === selectedVal);
      if (!match) {
        const idx = sensorState.scanIndex[sensorState.scanMode] % list.length;
        match = list[idx];
        sensorState.scanIndex[sensorState.scanMode] += 1;
      }

      const optical = sampleOpticalMetrics();
      const timestamp = new Date().toLocaleTimeString("fr-FR", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
      });

      const result = {
        ...match,
        mode: sensorState.scanMode,
        sensorId: optical.source,
        luxEst: optical.luxEst,
        timestamp
      };

      sensorState.lastResult = result;
      sensorState.scanHistory.unshift(result);
      if (sensorState.scanHistory.length > 6) sensorState.scanHistory.length = 6;

      sensorState.isScanning = false;
      if (viewport) viewport.classList.remove("is-scanning");
      if (scanBtn) {
        scanBtn.disabled = false;
        scanBtn.textContent = "🔍 Lancer l'analyse";
      }

      playScanBeep(result.severity === "critical" ? 640 : 1320, 140);
      safeVibrate(result.severity === "critical" ? [90, 50, 90] : 25);

      renderScanResult(result);

      // Lecture vocale automatique du diagnostic
      speakAlert(result.voice, {
        priority: result.severity === "critical" ? "urgent" : "normal"
      });

      // Envoi automatique au journal de télémétrie Star Command (Étape 5)
      if (window.StarCommand && typeof window.StarCommand.emitPacket === "function") {
        window.StarCommand.emitPacket({
          severity: result.severity === "ok" ? "info" : result.severity,
          eventType: "OPTICAL_SCAN",
          annotation: `[${result.code}] ${result.name} — ${result.status} (${result.luxEst})`,
          sensors: [result.sensorId, "GNSS-04"]
        });
      }
    }, 1050);
  }

  function renderScanResult(result) {
    const card = document.getElementById("scanner-result-card");
    if (!card || !result) return;

    card.hidden = false;
    card.classList.remove("is-ok", "is-warn", "is-danger");
    card.classList.add(
      result.severity === "critical" ? "is-danger" : result.severity === "warn" ? "is-warn" : "is-ok"
    );

    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    set("scan-res-code", `${result.code} · ${result.timestamp}`);
    set("scan-res-name", result.name);
    set("scan-res-status", result.status);
    set("scan-res-meta", `Temp. ${result.temp} · Luminosité ${result.luxEst} · Capteur ${result.sensorId}`);
    set("scan-res-advice", result.advice);
  }

  // Capture photo horodatée PNG (caméra réelle ou vue simulée)
  function captureScannerSnapshot() {
  const out = document.createElement("canvas");
  out.width = 640;
  out.height = 420;
  const ctx = out.getContext("2d");

  const video = document.getElementById("scanner-video");
  const simCanvas = document.getElementById("scanner-sim-canvas");

  if (sensorState.cameraActive && video && video.videoWidth && video.videoHeight) {
    // Recadrage proportionnel (object-fit: cover) pour ne jamais déformer en portrait
    const srcRatio = video.videoWidth / video.videoHeight;
    const dstRatio = out.width / out.height;
    let sx = 0, sy = 0, sw = video.videoWidth, sh = video.videoHeight;
    if (srcRatio > dstRatio) {
      sw = video.videoHeight * dstRatio;
      sx = (video.videoWidth - sw) / 2;
    } else {
      sh = video.videoWidth / dstRatio;
      sy = (video.videoHeight - sh) / 2;
    }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, out.width, out.height);
  } else if (simCanvas) {
    ctx.drawImage(simCanvas, 0, 0, out.width, out.height);
  } else {
    ctx.fillStyle = "#0b1118";
    ctx.fillRect(0, 0, out.width, out.height);
  }

  ctx.fillStyle = "rgba(10, 14, 20, 0.80)";
  ctx.fillRect(0, out.height - 58, out.width, 58);

  const sim = window.NamibSim || { gps: { lat: -24.7241, lon: 15.3418 } };
  const stamp = new Date().toLocaleString("fr-FR");
  const diag = sensorState.lastResult
    ? `${sensorState.lastResult.name} — ${sensorState.lastResult.status}`
    : "Cliché optique terrain";

  ctx.fillStyle = "#38bdf8";
  ctx.font = "700 13px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText(
    `NAMIB-OS · ${stamp} · GPS ${sim.gps.lat.toFixed(4)}, ${sim.gps.lon.toFixed(4)}`,
    14,
    out.height - 34
  );
  ctx.fillStyle = "#ffffff";
  ctx.font = "600 13px system-ui, sans-serif";
  ctx.fillText(diag, 14, out.height - 14);

  const a = document.createElement("a");
  a.href = out.toDataURL("image/png");
  a.download = `namib_scan_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  safeVibrate(20);
  safeToast("Cliché horodaté enregistré (PNG)");
}

  function openScanner(mode = "gear") {
    const modal = document.getElementById("scanner-modal");
    if (!modal) return;

    sensorState.scannerOpen = true;
    modal.hidden = false;
    setScanMode(mode);

    if (sensorState.useSimulatedFeed) {
      startSimulatedFeed("Mode simulateur optique actif.");
    } else {
      startRealCamera();
    }
  }

  function closeScanner() {
    const modal = document.getElementById("scanner-modal");
    sensorState.scannerOpen = false;
    stopCameraStream();
    stopSimulatedFeed();
    if (modal) modal.hidden = true;
  }

  // --- Branchements DOM ---
  function bindEvents() {
    const voiceBtn = document.getElementById("btn-voice-toggle");
    if (voiceBtn) {
      voiceBtn.addEventListener("click", () => {
        safeVibrate(12);
        setVoiceEnabled(!sensorState.voiceEnabled);
      });
    }

    const openScanBtn = document.getElementById("btn-open-scanner");
    if (openScanBtn) {
      openScanBtn.addEventListener("click", () => {
        safeVibrate(12);
        openScanner(sensorState.scanMode);
      });
    }

    const closeScanBtn = document.getElementById("btn-close-scanner");
    if (closeScanBtn) {
      closeScanBtn.addEventListener("click", closeScanner);
    }

    const modal = document.getElementById("scanner-modal");
    if (modal) {
      modal.addEventListener("click", (e) => {
        if (e.target === modal) closeScanner();
      });
    }

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && sensorState.scannerOpen) {
        closeScanner();
      }
    });

    document.querySelectorAll("[data-scan-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        safeVibrate(10);
        setScanMode(btn.dataset.scanMode);
      });
    });

    const toggleFeedBtn = document.getElementById("btn-scanner-toggle-feed");
    if (toggleFeedBtn) {
      toggleFeedBtn.addEventListener("click", () => {
        safeVibrate(10);
        if (sensorState.useSimulatedFeed) {
          startRealCamera();
        } else {
          startSimulatedFeed("Bascule manuelle vers le flux optique simulé.");
        }
      });
    }

    const flipBtn = document.getElementById("btn-scanner-flip");
    if (flipBtn) {
      flipBtn.addEventListener("click", () => {
        safeVibrate(10);
        sensorState.facingMode =
          sensorState.facingMode === "environment" ? "user" : "environment";
        startRealCamera();
      });
    }

    const runBtn = document.getElementById("btn-run-scan");
    if (runBtn) {
      runBtn.addEventListener("click", () => runOpticalScan());
    }

    const snapBtn = document.getElementById("btn-scanner-snapshot");
    if (snapBtn) {
      snapBtn.addEventListener("click", captureScannerSnapshot);
    }

    const replayVoiceBtn = document.getElementById("btn-scan-replay-voice");
    if (replayVoiceBtn) {
      replayVoiceBtn.addEventListener("click", () => {
        if (sensorState.lastResult) {
          speakAlert(sensorState.lastResult.voice, { priority: "urgent", force: true });
        }
      });
    }

    const briefingBtn = document.getElementById("btn-voice-briefing");
    if (briefingBtn) {
      briefingBtn.addEventListener("click", speakMissionBriefing);
    }
  }

  // --- API publique (utilisable par l'Étape 7 : Simulateur de crise) ---
  window.NamibSensors = {
    state: sensorState,
    speak: speakAlert,
    speakBriefing: speakMissionBriefing,
    setVoiceEnabled,
    openScanner,
    closeScanner,
    runScan: runOpticalScan
  };

  document.addEventListener("DOMContentLoaded", () => {
    if ("speechSynthesis" in window) {
      loadVoices();
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }

    updateVoiceButtonUI();
    bindEvents();
    installAlertVoiceHooks();
  });
})();