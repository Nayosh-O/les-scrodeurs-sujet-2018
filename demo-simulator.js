/* =========================================================
   NAMIB-OS — Étape 7 : Panneau Simulateur de Crise (Mode Démo)
   Déclenche tous les scénarios du sujet en 1 clic et synchronise
   Cockpit, Check-list Raid, Robots QrX16/CH2019, Star Command & Voix.
   ========================================================= */

(function initDemoSimulator() {
  const demoState = {
    isOpen: false,
    autoNavigate: true,
    soundEnabled: true,
    activeScenarioId: null,
    history: []
  };

  let audioCtx = null;
  let crisisAlarmTimer = null;

  // --- Utilitaires sûrs (compatibles même si un module est absent) ---
  function getSim() {
    if (!window.NamibSim) {
      window.NamibSim = {
        resources: { sat: "4/4", bat: 86, water: 18.0, energy: 92 },
        preset: "extreme",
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
        physio: { heartRate: 118, hydration: 56, bodyTemp: 38.2, packWeight: 70 },
        gps: { lat: -24.7241, lon: 15.3418, moving: false }
      };
    }
    return window.NamibSim;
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

  function safeToast(message, variant = "default") {
    if (typeof window.showToast === "function") {
      window.showToast(message, variant);
      return;
    }
    const toast = document.getElementById("toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.toggle("is-danger", variant === "danger");
    toast.classList.add("is-visible");
    setTimeout(() => toast.classList.remove("is-visible"), 2800);
  }

  function safeNavigate(screenName) {
    if (!demoState.autoNavigate) return;
    if (typeof window.navigateTo === "function") {
      window.navigateTo(screenName, { silent: true });
    }
  }

  function refreshAllViews() {
    if (typeof window.renderCockpit === "function") window.renderCockpit();
    if (typeof window.renderStatusResources === "function") window.renderStatusResources();
    if (typeof window.renderChecklistScreen === "function") window.renderChecklistScreen();
    if (window.StarCommand && typeof window.StarCommand.render === "function") {
      window.StarCommand.render();
    }
    // Compatibilité si le module Robots expose une fonction de rendu globale
    if (typeof window.renderRobotsScreen === "function") window.renderRobotsScreen();
    if (window.NamibRobots && typeof window.NamibRobots.render === "function") {
      window.NamibRobots.render();
    }
  }

  // --- Synthèse audio Web Audio API (alarmes distinctes par crise) ---
  function playTone(freq, durationMs, type = "sawtooth", volume = 0.09) {
    if (!demoState.soundEnabled) return;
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
      // Autoplay bloqué avant interaction
    }
  }

  function stopCrisisAudio() {
    if (crisisAlarmTimer) {
      clearInterval(crisisAlarmTimer);
      crisisAlarmTimer = null;
    }
    safeVibrate(0);
  }

  function playCrisisPattern(kind) {
    stopCrisisAudio();
    if (!demoState.soundEnabled) return;

    if (kind === "snake") {
      // Triple bip aigu rapide (alerte faune / serpent CH2019)
      let pulses = 0;
      const fire = () => {
        playTone(1320, 110, "square", 0.09);
        setTimeout(() => playTone(1580, 110, "square", 0.09), 140);
        setTimeout(() => playTone(1320, 140, "square", 0.09), 280);
        safeVibrate([120, 60, 120, 60, 180]);
        pulses += 1;
        if (pulses >= 3) stopCrisisAudio();
      };
      fire();
      crisisAlarmTimer = setInterval(fire, 1100);
      return;
    }

    if (kind === "storm") {
      // Signal grave descendant (front orageux)
      let pulses = 0;
      const fire = () => {
        playTone(340, 260, "sawtooth", 0.1);
        setTimeout(() => playTone(210, 340, "triangle", 0.11), 280);
        safeVibrate([260, 100, 260]);
        pulses += 1;
        if (pulses >= 3) stopCrisisAudio();
      };
      fire();
      crisisAlarmTimer = setInterval(fire, 1250);
      return;
    }

    if (kind === "heat") {
      playTone(820, 180, "triangle", 0.09);
      setTimeout(() => playTone(640, 240, "triangle", 0.09), 210);
      safeVibrate([180, 80, 180]);
      return;
    }

    if (kind === "calm") {
      playTone(523, 120, "sine", 0.06);
      setTimeout(() => playTone(659, 150, "sine", 0.06), 130);
      safeVibrate(20);
    }
  }

  // --- Lecture vocale (s'appuie sur Étape 6 ou fallback SpeechSynthesis) ---
  function speakCrisis(text, priority = true) {
    if (!demoState.soundEnabled) return;

    const voiceToggle = document.getElementById("btn-voice-toggle");
    if (voiceToggle && voiceToggle.getAttribute("aria-pressed") === "false") {
      return;
    }

    // Laisse 120 ms pour éviter un doublon si sensors.js a déjà pris la parole
    setTimeout(() => {
      if ("speechSynthesis" in window && window.speechSynthesis.speaking && !priority) {
        return;
      }

      if (window.NamibSensors && typeof window.NamibSensors.speak === "function") {
        window.NamibSensors.speak(text, { urgent: priority });
        return;
      }

      if (!("speechSynthesis" in window)) return;
      try {
        if (priority) window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = "fr-FR";
        utter.rate = 1.04;
        utter.pitch = 1.0;
        window.speechSynthesis.speak(utter);
      } catch {
        // Synthèse vocale indisponible
      }
    }, 120);
  }

  // --- Bandeau d'alerte critique global (visible sur tous les écrans) ---
  function showCrisisBanner({
    level = "danger", // "danger" | "warn" | "ok"
    kicker = "ALERTE CRITIQUE",
    title = "Incident détecté",
    detail = "",
    actionLabel = "",
    onAction = null
  }) {
    const banner = document.getElementById("crisis-banner");
    if (!banner) return;

    banner.classList.remove("is-danger", "is-warn", "is-ok");
    banner.classList.add(`is-${level}`);
    banner.hidden = false;

    const kickerEl = document.getElementById("crisis-banner-kicker");
    const titleEl = document.getElementById("crisis-banner-title");
    const detailEl = document.getElementById("crisis-banner-detail");
    const actionBtn = document.getElementById("btn-crisis-banner-action");

    if (kickerEl) kickerEl.textContent = kicker;
    if (titleEl) titleEl.textContent = title;
    if (detailEl) detailEl.textContent = detail;

    if (actionBtn) {
      if (actionLabel && typeof onAction === "function") {
        actionBtn.hidden = false;
        actionBtn.textContent = actionLabel;
        actionBtn.onclick = () => onAction();
      } else {
        actionBtn.hidden = true;
        actionBtn.onclick = null;
      }
    }
  }

  function hideCrisisBanner() {
    const banner = document.getElementById("crisis-banner");
    if (banner) banner.hidden = true;
    stopCrisisAudio();
  }

  // --- Journalisation Star Command + diffusion événement personnalisé ---
  function logAndDispatch(scenarioId, packetConfig, customPayload = {}) {
    demoState.activeScenarioId = scenarioId;
    demoState.history.unshift({
      id: scenarioId,
      time: new Date().toLocaleTimeString("fr-FR", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
      }),
      label: packetConfig.eventType
    });
    demoState.history = demoState.history.slice(0, 6);

    if (window.StarCommand && typeof window.StarCommand.emitPacket === "function") {
      window.StarCommand.emitPacket(packetConfig);
    }

    window.dispatchEvent(
      new CustomEvent("namib:crisis", {
        detail: { scenarioId, ...customPayload }
      })
    );

    renderDemoDrawerState();
  }

  // =========================================================
  // SCÉNARIOS DE CRISE EN 1 CLIC (CONFORMES AU SUJET)
  // =========================================================
  const SCENARIOS = {
    // 1. Pic à 70°C / Risque coup de chaleur
    heatstroke() {
      const sim = getSim();
      sim.preset = "extreme";
      sim.weather = {
        groundTemp: 70,
        airTemp: 47,
        nightTemp: 15,
        humidity: 8,
        windSpeed: 36,
        windDir: "SO",
        uvIndex: 12,
        summary: "CANICULE EXTRÊME · Sol +70°C · Alerte coup de chaleur"
      };
      sim.physio.heartRate = 138;
      sim.physio.hydration = 42;
      sim.physio.bodyTemp = 38.7;
      sim.physio.packWeight = Math.max(sim.physio.packWeight || 70, 70);

      safeNavigate("cockpit");
      refreshAllViews();
      playCrisisPattern("heat");

      logAndDispatch(
        "heatstroke",
        {
          severity: "critical",
          eventType: "HEATSTROKE_CRISIS",
          annotation:
            "Pic thermique sol +70°C / air 47°C, hydratation 42%, temp. interne 38,7°C — Départ raid interdit",
          sensors: ["ENV-TH-02", "BIO-HR-01", "BIO-HYD-01", "BIO-TEMP-01"]
        },
        { groundTemp: 70, airTemp: 47 }
      );

      showCrisisBanner({
        level: "danger",
        kicker: "CRISE THERMIQUE · INDICE CRITIQUE",
        title: "Pic +70 °C au sol — Coup de chaleur imminent",
        detail:
          "Température interne 38,7 °C · Hydratation 42 % · Reporter le départ du raid et se réhydrater à l'abri.",
        actionLabel: "💧 Boire 0,5 L maintenant",
        onAction: () => {
          const drinkBtn = document.getElementById("btn-drink-water");
          if (drinkBtn) drinkBtn.click();
          else {
            sim.drinkWater();
            refreshAllViews();
          }
        }
      });

      speakCrisis(
        "Alerte critique coup de chaleur. Température au sol 70 degrés, air 47 degrés, hydratation critique à 42 pour cent. Reporter immédiatement le départ du raid et rester à l'ombre."
      );
      safeToast("Scénario activé : Pic à +70 °C / Risque coup de chaleur", "danger");
    },

    // 2. CH2019 détecte un serpent dans le périmètre du camp
    snake() {
      const sim = getSim();
      sim.robots = sim.robots || {};
      sim.robots.ch2019 = {
        ...(sim.robots.ch2019 || {}),
        status: "ALERTE INTRUSION FAUNE",
        alertType: "snake",
        threat: "Vipère à cornes du Namib (Bitis caudalis)",
        distanceM: 4.2,
        sector: "Sas Nord · Périmètre Camp"
      };

      // Déclenche aussi le bouton natif Étape 4 s'il existe dans le DOM
      const step4SnakeBtn = document.querySelector(
        "[data-robot-alert='snake'], #btn-ch2019-snake, #btn-alert-snake"
      );
      if (step4SnakeBtn) {
        try {
          step4SnakeBtn.click();
        } catch {
          // Fallback pris en charge ci-dessous
        }
      }

      safeNavigate("robots");
      refreshAllViews();
      playCrisisPattern("snake");

      logAndDispatch(
        "snake",
        {
          severity: "critical",
          eventType: "CH2019_SNAKE_ALERT",
          annotation:
            "Sentinelle CH2019 : serpent venimeux détecté à 4,2 m du sas Nord — Balisage laser & verrouillage périmètre",
          sensors: ["CH2019-LIDAR", "CH2019-THERM", "CAMP-PERIM"]
        },
        { threat: "snake", distanceM: 4.2 }
      );

      showCrisisBanner({
        level: "danger",
        kicker: "SENTINELLE CH2019 · INTRUSION FAUNE",
        title: "🐍 Serpent venimeux détecté (4,2 m · Sas Nord)",
        detail:
          "CH2019 maintient la cible sous suivi thermique. Ne pas sortir par le sas Nord ; sérum anti-venin localisé en trousse survie.",
        actionLabel: "📷 Vérifier au Scanner Env.",
        onAction: () => {
          const openScan = document.getElementById("btn-open-scanner");
          if (openScan) openScan.click();
          const envTab = document.querySelector("[data-scan-mode='env']");
          if (envTab) envTab.click();
        }
      });

      speakCrisis(
        "Alerte sentinelle CH 20 19. Présence de serpent détectée à 4 mètres du sas nord du camp. Maintenez vos distances et attendez l'éloignement de la cible."
      );
      safeToast("ALERTE CH2019 : Serpent détecté près du camp !", "danger");
    },

    // 3. Orage imminent (tempête de sable & foudre)
    storm() {
      const sim = getSim();
      sim.preset = "storm";
      sim.weather = {
        groundTemp: 41,
        airTemp: 31,
        nightTemp: 11,
        humidity: 38,
        windSpeed: 74,
        windDir: "OSO",
        uvIndex: 2,
        summary: "ORAGE IMMINENT · Front poussière & rafales 74 km/h"
      };
      sim.robots = sim.robots || {};
      sim.robots.ch2019 = {
        ...(sim.robots.ch2019 || {}),
        status: "ALERTE MÉTÉO · ORAGE",
        alertType: "storm",
        threat: "Cellule orageuse à 8 km (impact < 15 min)"
      };

      const step4StormBtn = document.querySelector(
        "[data-robot-alert='storm'], #btn-ch2019-storm, #btn-alert-storm"
      );
      if (step4StormBtn) {
        try {
          step4StormBtn.click();
        } catch {
          // Fallback pris en charge ci-dessous
        }
      }

      safeNavigate("cockpit");
      refreshAllViews();
      playCrisisPattern("storm");

      logAndDispatch(
        "storm",
        {
          severity: "critical",
          eventType: "STORM_IMMINENT",
          annotation:
            "Orage imminent détecté (rafales 74 km/h, activité électrique < 15 min) — Sécurisation abri, panneaux solaires & mise à l'abri robots",
          sensors: ["ENV-BARO-01", "ENV-WIND-02", "CH2019-METEO"]
        },
        { windSpeed: 74 }
      );

      showCrisisBanner({
        level: "warn",
        kicker: "ALERTE MÉTÉO · ORAGE IMMINENT (< 15 MIN)",
        title: "⛈️ Front orageux & rafales 74 km/h en approche",
        detail:
          "Replier les panneaux solaires, arrimer l'éolienne, verrouiller le sas du camp et rapatrier QrX16 sous abri.",
        actionLabel: "📋 Ouvrir Check-list Camp",
        onAction: () => {
          if (typeof window.navigateTo === "function") window.navigateTo("checklist");
        }
      });

      speakCrisis(
        "Alerte météo prioritaire. Orage imminent dans moins de 15 minutes avec rafales à 74 kilomètres heure. Mettez-vous à l'abri, sécurisez les panneaux solaires et rapatriez les robots."
      );
      safeToast("ALERTE ORAGE IMMINENT — Rafales 74 km/h !", "danger");
    },

    // 4. Perte de conscience (Pré-alerte Homme mort 15s → Star Command + QrX16)
    unconscious() {
      const sim = getSim();
      sim.physio.heartRate = 154;
      sim.physio.hydration = 44;
      sim.physio.bodyTemp = 39.1;

      closeDemoDrawer();
      safeNavigate("starcommand");
      refreshAllViews();

      if (
        window.StarCommand &&
        typeof window.StarCommand.triggerConsciousnessCheck === "function"
      ) {
        window.StarCommand.triggerConsciousnessCheck(
          "Simulateur de crise : chute et perte de conscience détectées"
        );
      } else {
        playCrisisPattern("snake");
        showCrisisBanner({
          level: "danger",
          kicker: "DÉTECTEUR HOMME MORT · CRITIQUE",
          title: "🚨 Perte de conscience détectée — Vérification active",
          detail:
            "Module Star Command non détecté : alerte locale activée et appel d'extraction QrX16 demandé."
        });
      }

      demoState.activeScenarioId = "unconscious";
      renderDemoDrawerState();

      speakCrisis(
        "Alerte homme mort. Perte de conscience détectée. Marc, confirmez votre état sur l'écran dans les 15 secondes, sinon l'alerte vitale Star Command et l'extraction par le robot QrX 16 seront lancées automatiquement."
      );
    },

    // 4 bis. Escalade SOS vitale immédiate + Extraction auto QrX16 (zéro attente jury)
    sosInstant() {
      const sim = getSim();
      sim.physio.heartRate = 162;
      sim.physio.hydration = 39;
      sim.physio.bodyTemp = 39.3;

      closeDemoDrawer();
      safeNavigate("starcommand");
      refreshAllViews();

      if (window.StarCommand && typeof window.StarCommand.triggerVitalSOS === "function") {
        window.StarCommand.triggerVitalSOS(
          "Simulateur de crise : non-réponse confirmée — Extraction QrX16 vers Hélisurface"
        );
      }

      if (typeof window.triggerQrX16Extraction === "function") {
        try {
          window.triggerQrX16Extraction("helipad");
        } catch {
          // Ignorer
        }
      }

      demoState.activeScenarioId = "sosInstant";
      renderDemoDrawerState();

      speakCrisis(
        "Urgence vitale transmise à Star Command. Position GPS et constantes envoyées à Camille Roussel. Le robot mule QrX 16 engage l'extraction automatique vers l'hélisurface."
      );
    },

    // 5. Paquetage Raid défaillant (démonstration blocage NO-GO Étape 3)
    gearFault() {
      const sim = getSim();
      sim.resources.water = 12.0; // Insuffisant pour un raid 4j extrême (20 L requis)

      safeNavigate("checklist");
      const raidTab = document.querySelector("[data-checklist-tab='raid']");
      if (raidTab) raidTab.click();

      const resetGearBtn = document.getElementById("btn-reset-gear");
      if (resetGearBtn) resetGearBtn.click();

      // Remet l'eau à 12 L après le reset par défaut (18 L) pour accentuer l'alerte
      sim.resources.water = 12.0;
      if (typeof window.renderRaidPackChecker === "function") {
        window.renderRaidPackChecker();
      }
      if (typeof window.renderStatusResources === "function") {
        window.renderStatusResources();
      }

      setTimeout(() => {
        const scanBtn = document.getElementById("btn-run-autoscan");
        if (scanBtn) scanBtn.click();
      }, 180);

      logAndDispatch("gearFault", {
        severity: "warn",
        eventType: "RAID_NOGO_GEAR",
        annotation:
          "Contrôle paquetage Raid 4j : Départ bloqué (eau 12 L / 20 L, balise Cospas absente, VHF 48%, adaptateur solaire manquant)",
        sensors: ["RFID-PACK-01", "BATT-DIAG"]
      });

      showCrisisBanner({
        level: "warn",
        kicker: "AUTO-CHECK RAID 4 JOURS · DÉPART BLOQUÉ",
        title: "📦 4 anomalies critiques détectées dans le paquetage",
        detail:
          "Eau insuffisante (12 L / 20 L), balise détresse absente, radio VHF à 48 % et connectique solaire non conforme.",
        actionLabel: "🔧 Tout corriger (GO)",
        onAction: () => {
          const fixBtn = document.getElementById("btn-fix-all-gear");
          if (fixBtn) fixBtn.click();
          hideCrisisBanner();
        }
      });

      speakCrisis(
        "Attention, départ du raid bloqué. Quatre anomalies détectées dans le paquetage : réserve d'eau insuffisante, balise de détresse absente, batterie radio faible et connectique solaire à adapter."
      );
    },

    // 6. Coupure Satellite + Point de situation QG (Tampon hors-ligne)
    satOutage() {
      safeNavigate("starcommand");

      if (window.StarCommand && typeof window.StarCommand.setLinkStatus === "function") {
        window.StarCommand.setLinkStatus("offline");
        window.StarCommand.emitPacket({
          severity: "warn",
          eventType: "OFFLINE_DIAG",
          annotation:
            "Perte signal satellite dans le canyon de dunes — Paquet stocké dans le tampon local sécurisé",
          sensors: ["SAT-LINK-01", "GNSS-04"]
        });
      }

      playCrisisPattern("heat");
      demoState.activeScenarioId = "satOutage";
      renderDemoDrawerState();

      showCrisisBanner({
        level: "warn",
        kicker: "STAR COMMAND · LIAISON INTERROMPUE (0/4)",
        title: "📡 Coupure Satellite — Enregistrement tampon actif",
        detail:
          "Les paquets biométriques continuent d'être horodatés localement et seront resynchronisés au retour du signal.",
        actionLabel: "🛰️ Rétablir la liaison SAT",
        onAction: () => {
          if (window.StarCommand && typeof window.StarCommand.setLinkStatus === "function") {
            window.StarCommand.setLinkStatus("online");
          }
          hideCrisisBanner();
        }
      });

      speakCrisis(
        "Liaison satellite Star Command interrompue. Mode tampon local activé, aucune donnée de mission ne sera perdue."
      );
      safeToast("Coupure satellite simulée — Tampon local actif", "danger");
    },

    // 7. Retour au calme / Réinitialisation complète (Aube 05h30 · Tout nominal)
    resetNominal() {
      const sim = getSim();
      hideCrisisBanner();

      // Lever une éventuelle alerte Homme mort / SOS
      if (
        window.StarCommand &&
        window.StarCommand.state &&
        window.StarCommand.state.deadMan.phase !== "armed"
      ) {
        window.StarCommand.confirmConscious();
      }

      // Rétablir la liaison satellite si hors-ligne
      if (
        window.StarCommand &&
        window.StarCommand.state &&
        window.StarCommand.state.linkStatus !== "online"
      ) {
        window.StarCommand.setLinkStatus("online");
      }

      // Conditions favorables Aube 05h30
      if (typeof sim.applyPreset === "function") {
        sim.applyPreset("dawn");
      } else {
        sim.preset = "dawn";
        sim.weather.groundTemp = 28;
        sim.weather.airTemp = 23;
        sim.weather.humidity = 24;
        sim.weather.windSpeed = 12;
        sim.weather.uvIndex = 3;
        sim.weather.summary = "Aube fraîche · Fenêtre de raid optimale";
        sim.physio.heartRate = 78;
        sim.physio.hydration = 86;
        sim.physio.bodyTemp = 37.0;
      }

      sim.resources.water = 22.0;
      sim.resources.bat = 92;
      sim.resources.energy = 95;

      if (sim.robots) {
        if (sim.robots.ch2019) {
          sim.robots.ch2019.status = "RONDE NOMINALE · RAS";
          sim.robots.ch2019.alertType = null;
          sim.robots.ch2019.threat = null;
        }
        if (sim.robots.qrx16) {
          sim.robots.qrx16.mode = "follow";
          sim.robots.qrx16.status = "SUIVI RAPPROCHÉ · PRÊT";
        }
      }

      refreshAllViews();
      playCrisisPattern("calm");

      logAndDispatch("resetNominal", {
        severity: "info",
        eventType: "MISSION_NOMINAL",
        annotation:
          "Fin de simulation de crise — Retour conditions nominales (Aube 05h30, liaison SAT 4/4, robots RAS)",
        sensors: ["SYS-DEMO", "SAT-LINK-01", "ENV-TH-02"]
      });

      speakCrisis(
        "Retour aux conditions nominales. Aube fraîche, liaison Star Command active et périmètre sécurisé.",
        false
      );
      safeToast("Retour au calme : tous les systèmes sont nominaux");
    }
  };

  // --- Ouverture / fermeture du tiroir Simulateur ---
  function openDemoDrawer() {
    const drawer = document.getElementById("demo-drawer");
    const trigger = document.getElementById("btn-open-demo");
    if (!drawer) return;
    demoState.isOpen = true;
    drawer.hidden = false;
    if (trigger) trigger.classList.add("is-demo-open");
    renderDemoDrawerState();
    safeVibrate(12);
  }

  function closeDemoDrawer() {
    const drawer = document.getElementById("demo-drawer");
    const trigger = document.getElementById("btn-open-demo");
    if (!drawer) return;
    demoState.isOpen = false;
    drawer.hidden = true;
    if (trigger) trigger.classList.remove("is-demo-open");
  }

  function toggleDemoDrawer() {
    if (demoState.isOpen) closeDemoDrawer();
    else openDemoDrawer();
  }

  function renderDemoDrawerState() {
    document.querySelectorAll("[data-crisis-id]").forEach((btn) => {
      btn.classList.toggle("is-triggered", btn.dataset.crisisId === demoState.activeScenarioId);
    });

    const activeBadge = document.getElementById("demo-active-badge");
    if (activeBadge) {
      const labels = {
        heatstroke: "ACTIF : PIC +70 °C",
        snake: "ACTIF : SERPENT CH2019",
        storm: "ACTIF : ORAGE IMMINENT",
        unconscious: "ACTIF : HOMME MORT",
        sosInstant: "ACTIF : SOS + QRX16",
        gearFault: "ACTIF : PAQUETAGE NO-GO",
        satOutage: "ACTIF : SAT HORS-LIGNE",
        resetNominal: "SYSTÈME NOMINAL"
      };
      activeBadge.textContent = labels[demoState.activeScenarioId] || "PRÊT POUR DÉMO";
      activeBadge.classList.remove("badge-ok", "badge-warn", "badge-danger");
      if (!demoState.activeScenarioId || demoState.activeScenarioId === "resetNominal") {
        activeBadge.classList.add("badge-ok");
      } else if (["gearFault", "satOutage", "storm"].includes(demoState.activeScenarioId)) {
        activeBadge.classList.add("badge-warn");
      } else {
        activeBadge.classList.add("badge-danger");
      }
    }

    const histEl = document.getElementById("demo-history-line");
    if (histEl) {
      if (!demoState.history.length) {
        histEl.textContent = "Aucun scénario déclenché dans cette session.";
      } else {
        const last = demoState.history[0];
        histEl.textContent = `Dernier déclenchement : ${last.time} · ${last.label}`;
      }
    }
  }

  // --- Branchements DOM & raccourci clavier Shift+D ---
  function bindDemoEvents() {
    const openBtn = document.getElementById("btn-open-demo");
    if (openBtn) openBtn.addEventListener("click", toggleDemoDrawer);

    const closeBtn = document.getElementById("btn-close-demo");
    if (closeBtn) closeBtn.addEventListener("click", closeDemoDrawer);

    const backdrop = document.getElementById("demo-drawer");
    if (backdrop) {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) closeDemoDrawer();
      });
    }

    const dismissBannerBtn = document.getElementById("btn-crisis-banner-close");
    if (dismissBannerBtn) {
      dismissBannerBtn.addEventListener("click", hideCrisisBanner);
    }

    const autoNavCheck = document.getElementById("demo-opt-autonav");
    if (autoNavCheck) {
      autoNavCheck.checked = demoState.autoNavigate;
      autoNavCheck.addEventListener("change", () => {
        demoState.autoNavigate = autoNavCheck.checked;
      });
    }

    const soundCheck = document.getElementById("demo-opt-sound");
    if (soundCheck) {
      soundCheck.checked = demoState.soundEnabled;
      soundCheck.addEventListener("change", () => {
        demoState.soundEnabled = soundCheck.checked;
        if (!demoState.soundEnabled) stopCrisisAudio();
      });
    }

    document.querySelectorAll("[data-crisis-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.crisisId;
        if (SCENARIOS[id]) {
          SCENARIOS[id]();
        }
      });
    });

    // Raccourci clavier présentation PC : Shift + D (ouvrir/fermer) et Echap (fermer)
    window.addEventListener("keydown", (e) => {
      if (e.shiftKey && (e.key === "D" || e.key === "d")) {
        const tag = (document.activeElement && document.activeElement.tagName) || "";
        if (tag !== "INPUT" && tag !== "TEXTAREA") {
          e.preventDefault();
          toggleDemoDrawer();
        }
      } else if (e.key === "Escape" && demoState.isOpen) {
        closeDemoDrawer();
      }
    });
  }

  // --- API publique ---
  window.NamibDemo = {
    open: openDemoDrawer,
    close: closeDemoDrawer,
    trigger: (id) => SCENARIOS[id] && SCENARIOS[id](),
    hideBanner: hideCrisisBanner,
    scenarios: Object.keys(SCENARIOS)
  };

  document.addEventListener("DOMContentLoaded", () => {
    bindDemoEvents();
    renderDemoDrawerState();
  });
})();