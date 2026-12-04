/* =========================================================
   NAMIB-OS — Étape 9 : Poste Standardiste (Régulation & Extraction)
   Module autonome, non destructif. Dépend de NamibSim, StarCommand (optionnel).
   Rôle couvert : Camille Roussel, standardiste QG.
   Prévu pour l'étape 10 : rôles « client » et « équipe d'extraction »
   (champ incident.handoff, canal BroadcastChannel, NamibDispatch.buildBrief).
   ========================================================= */
(function initDispatcher() {
  const KEY = "namib_os_dispatch_v1";
  const CHANNEL = "namib-dispatch";
  const FEED_KEY = "namib_os_pilot_feed_v1";
  const CMD_KEY = "namib_os_pilot_cmd_v1";
  const PILOT_CHANNEL = "namib-pilot";
  const POS_KEY = "namib_os_pilot_pos_v1";
  const POS_STALE_MS = 15000;
  const TRACK_MAX = 300;
  const FEED_HEARTBEAT_MS = 5000;
  const TEAM_NAME = "Équipe d'extraction héliportée";
  const MAX_HISTORY = 20;
  const ROLE = { id: "dispatcher", name: "Camille Roussel (Standardiste QG)" };

  const TYPES = {
    vital: { label: "Blessure vitale / malaise grave", prio: "P1", level: "danger" },
    heat: { label: "Coup de chaleur", prio: "P1", level: "danger" },
    extraction: { label: "Extraction demandée", prio: "P2", level: "warn" },
    assist: { label: "Demande d'assistance", prio: "P2", level: "warn" }
  };

  const PROTOCOLS = {
    vital: [
      "Conscience vérifiée (réponse à l'appel ou au bouton)",
      "Pouls et respiration relevés (capteur BIO-HR-01)",
      "Hémorragie ou traumatisme majeur identifié",
      "Position GPS et accès hélisurface confirmés",
      "Refroidissement engagé si hyperthermie",
      "Médecin de garde et équipe d'extraction alertés"
    ],
    heat: [
      "Effort stoppé, explorateur à l'ombre",
      "Refroidissement actif (eau, linge humide)",
      "Boissons par petites gorgées s'il est conscient",
      "Température corporelle suivie toutes les 5 min",
      "Extraction si température ≥ 40 °C ou confusion"
    ],
    extraction: [
      "Point de prise en charge choisi (camp ou hélisurface)",
      "Trajet QrX16 vérifié (batterie, charge)",
      "Météo compatible (vent, orage)",
      "ETA communiqué à l'explorateur",
      "Équipe d'extraction prévenue"
    ],
    assist: [
      "Besoin précisé par message",
      "État de conscience confirmé",
      "Décision prise : assistance à distance ou extraction"
    ]
  };

  const STAGES = [
    { id: "open", label: "Ouvert" },
    { id: "extracting", label: "Extraction en route" },
    { id: "arrived", label: "Au point de rendez-vous" },
    { id: "handover", label: "Pris en charge" }
  ];

  const QUICK_MESSAGES = [
    "Restez immobile, l'aide est en route.",
    "Montez sur QrX16, il vous ramène.",
    "Mettez-vous à l'ombre et buvez par petites gorgées.",
    "Confirmez votre état avec le bouton Reçu.",
    "Équipe d'extraction alertée, ETA communiqué."
  ];

  const MODE_LABEL = {
    follow: "Suivi auto",
    recall: "Rappel",
    hold: "À l'arrêt",
    "extract-camp": "Extraction → Camp",
    "extract-heli": "Extraction → Hélisurface"
  };
  const PILOT_LABEL = {
    alerted: "Alerte reçue",
    accepted: "Mission acceptée",
    declined: "Indisponible",
    airborne: "Décollé",
    onscene: "Posé sur zone",
    onboard: "Patient à bord",
    departed: "En route vers la destination"
  };
  // Manœuvres dont l'autonomie est réglable par le QG. Le déroutement de sécurité
  // reste toujours à la main du pilote (commandant de bord) et n'est pas listé ici.
  const MANOEUVRES = {
    takeoff: { label: "Décollage", short: "le décollage", status: "airborne" },
    landing: { label: "Poser sur zone", short: "le poser sur zone", status: "onscene" },
    depart: { label: "Départ avec le patient", short: "le départ avec le patient", status: "departed" }
  };
  const MAN_BY_STATUS = { airborne: "takeoff", onscene: "landing", departed: "depart" };
  const DEFAULT_AUTONOMY = { takeoff: "auto", landing: "auto", depart: "validate" };
  const DIVERT_LABEL = { weather: "Météo", ground: "Danger au sol", tech: "Problème technique", other: "Autre raison" };
  // Sites simulés, placés autour de l'hélisurface (distance km, cap depuis l'hélisurface)
  const SITE_OFFSETS = {
    base: { km: 40, brg: 220, label: "Base héliportée" },
    dest: { km: 35, brg: 40, label: "Hôpital (simulé)" }
  };
  const LINK_LABEL = { online: "Nominale", degraded: "Dégradée", offline: "Hors-ligne" };

  const st = { seq: 0, incident: null, history: [], messages: [], lastCmdId: 0 };
  let bus = null;
  let pilotBus = null;
  let feedWasEmpty = false;
  let lastFeedSig = "";
  let lastFeedAt = 0;
  let armedClose = false;
  let armedTimer = null;
  let lastPktId = null;
  let prevDmPhase = "armed";
  let prevQrxMode = null;

  const $ = (id) => document.getElementById(id);
  const sim = () => window.NamibSim || {};
  const esc = (s) =>
    String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const toast = (m, v) => (typeof window.showToast === "function" ? window.showToast(m, v) : null);
  const buzz = (p) => {
    try {
      if (navigator.vibrate) navigator.vibrate(p);
    } catch {
      /* ignoré */
    }
  };
  const hhmmss = (d) =>
    d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const mmss = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  };

  function checksum(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return "CHK-" + (h >>> 0).toString(16).toUpperCase().padStart(8, "0");
  }

  // ---------- Persistance & synchro multi-onglets ----------
  function ensureHandoff(inc) {
    if (!inc) return;
    const h = (inc.handoff = inc.handoff || {});
    h.client = h.client || { notified: false };
    h.team = h.team || { name: null, status: "none" };
    h.autonomy = { ...DEFAULT_AUTONOMY, ...(h.autonomy || {}) };
    h.track = Array.isArray(h.track) ? h.track : [];
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      st.seq = Number(p.seq) || 0;
      st.incident = p.incident || null;
      st.history = Array.isArray(p.history) ? p.history : [];
      st.messages = Array.isArray(p.messages) ? p.messages : [];
      st.lastCmdId = Number(p.lastCmdId) || 0;
      ensureHandoff(st.incident);
    } catch {
      /* stockage indisponible */
    }
  }

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(st));
    } catch {
      /* stockage plein ou bloqué */
    }
    if (bus) bus.postMessage({ type: "state" });
  }

  // ---------- Journal d'incident (ajout seulement) ----------
  function log(text, level = "info", actor = ROLE.name) {
    const inc = st.incident;
    if (!inc) return;
    const now = new Date();
    const entry = {
      n: inc.timeline.length + 1,
      iso: now.toISOString(),
      time: hhmmss(now),
      actor,
      level,
      text
    };
    entry.checksum = checksum(`${inc.id}|${entry.n}|${entry.iso}|${text}`);
    inc.timeline.unshift(entry);
  }

  function emit(severity, eventType, annotation) {
    if (window.StarCommand && typeof window.StarCommand.emitPacket === "function") {
      window.StarCommand.emitPacket({
        severity,
        eventType,
        annotation,
        sensors: ["SAT-LINK-01", "DISPATCH-01"]
      });
    }
  }

  // ---------- Données de situation ----------
  function situation() {
    const s = sim();
    const p = s.physio || {};
    const d =
      typeof s.getDistances === "function" ? s.getDistances() : { campKm: 0, helipadKm: 0 };
    const q = (s.robots && s.robots.qrx16) || {};
    const link = window.StarCommand ? window.StarCommand.state.linkStatus : "online";
    return {
      hr: Math.round(p.heartRate || 0),
      temp: Number((p.bodyTemp || 0).toFixed(1)),
      hydro: Math.round(p.hydration || 0),
      lat: s.gps ? s.gps.lat : 0,
      lon: s.gps ? s.gps.lon : 0,
      campKm: d.campKm,
      heliKm: d.helipadKm,
      qrxMode: q.mode || "—",
      qrxBat: Math.round(q.battery || 0),
      eta: q.etaMin || 0,
      progress: Math.round((q.extractProgress || 0) * 100),
      link
    };
  }

  // ---------- Cycle de vie d'un incident ----------
  function openIncident(type, { source = "manual", reason = "" } = {}) {
    if (st.incident) {
      toast("Un incident est déjà actif");
      return;
    }
    const t = TYPES[type] || TYPES.assist;
    st.seq += 1;
    st.incident = {
      id: `INC-${String(st.seq).padStart(4, "0")}`,
      type: TYPES[type] ? type : "assist",
      prio: t.prio,
      status: "open",
      source,
      reason,
      openedAt: Date.now(),
      timeline: [],
      protocol: {},
      // Réservé à l'étape 10 : client et équipe d'extraction
      handoff: {
        client: { notified: false },
        team: { name: null, status: "none" },
        autonomy: { ...DEFAULT_AUTONOMY },
        track: []
      }
    };
    const s = situation();
    log(
      `Incident ouvert (${source === "auto" ? "automatique" : "manuel"}) : ${t.label}${reason ? " — " + reason : ""}. ` +
        `Pouls ${s.hr} bpm, T° ${s.temp} °C, hydratation ${s.hydro} %, hélisurface à ${s.heliKm.toFixed(1)} km.`,
      "critical"
    );
    emit(
      t.level === "danger" ? "critical" : "warn",
      "DISPATCH_INCIDENT_OPEN",
      `${st.incident.id} ouvert : ${t.label} (${t.prio})`
    );
    armedClose = false;
    save();
    buzz([120, 60, 120]);
    toast(`Incident ${st.incident.id} ouvert · ${t.prio}`, t.level === "danger" ? "danger" : "default");
    render();
    if (source === "auto") alertTeam();
  }

  function advanceStage(to, note) {
    const inc = st.incident;
    if (!inc || inc.status === to) return;
    inc.status = to;
    const stage = STAGES.find((x) => x.id === to);
    log(note || `Étape : ${stage ? stage.label : to}`, "info");
    emit("info", "DISPATCH_STAGE", `${inc.id} → ${stage ? stage.label : to}`);
    save();
    render();
  }

  function advanceIfBehind(to, note) {
    const inc = st.incident;
    if (!inc) return;
    const cur = STAGES.findIndex((x) => x.id === inc.status);
    const target = STAGES.findIndex((x) => x.id === to);
    if (target > cur) advanceStage(to, note);
  }

  function nextStage() {
    const inc = st.incident;
    if (!inc) return;
    const i = STAGES.findIndex((x) => x.id === inc.status);
    if (i < STAGES.length - 1) {
      advanceStage(STAGES[i + 1].id, `Étape validée par le standardiste : ${STAGES[i + 1].label}`);
    }
  }

  // Clôture en deux temps (pas de confirm() natif)
  function closeIncident() {
    const inc = st.incident;
    if (!inc) return;
    if (!armedClose) {
      armedClose = true;
      clearTimeout(armedTimer);
      armedTimer = setTimeout(() => {
        armedClose = false;
        render();
      }, 4000);
      render();
      return;
    }
    log(`Incident clôturé après ${mmss(Date.now() - inc.openedAt)}.`, "info");
    inc.status = "closed";
    inc.closedAt = Date.now();
    emit("info", "DISPATCH_INCIDENT_CLOSE", `${inc.id} clôturé (durée ${mmss(inc.closedAt - inc.openedAt)})`);
    st.history.unshift(inc);
    st.history.length = Math.min(st.history.length, MAX_HISTORY);
    st.incident = null;
    armedClose = false;
    save();
    publishFeed();
    toast(`Incident ${inc.id} clôturé`);
    render();
  }

  // ---------- Actions de régulation ----------
  function commandQrx(mode) {
    const s = sim();
    if (typeof s.setQrxMode !== "function") {
      toast("Simulation robots indisponible", "danger");
      return;
    }
    s.setQrxMode(mode);
    if (typeof window.renderRobotsScreen === "function") window.renderRobotsScreen();
    if (typeof window.renderGpsTelemetry === "function") window.renderGpsTelemetry();
    log(
      `Ordre envoyé à QrX16 : ${MODE_LABEL[mode] || mode}.`,
      mode.startsWith("extract") ? "critical" : "info"
    );
    emit("warn", "DISPATCH_QRX_ORDER", `Standardiste → QrX16 : ${MODE_LABEL[mode] || mode}`);
    buzz(30);
    save();
    render();
  }

  function requestCheckIn() {
    if (window.StarCommand && typeof window.StarCommand.requestHqCheckIn === "function") {
      window.StarCommand.requestHqCheckIn();
      log("Point de situation demandé à l'explorateur.", "info");
      save();
      render();
    }
  }

  function sendMessage(text) {
    const clean = String(text || "").trim().slice(0, 140);
    if (!clean) return;
    st.messages.push({
      id: Date.now(),
      from: "dispatcher",
      text: clean,
      at: new Date().toISOString(),
      ack: null
    });
    st.messages = st.messages.slice(-40);
    log(`Message à l'explorateur : « ${clean} »`, "info");
    emit("info", "DISPATCH_MSG", "Message standardiste → explorateur");
    save();
    buzz([60, 40, 60]);
    render();
  }

  function replyAsExplorer(code) {
    const last = [...st.messages].reverse().find((m) => m.from === "dispatcher" && !m.ack);
    if (last) last.ack = code;
    const text = code === "help" ? "Besoin d'aide immédiate" : "Message reçu";
    st.messages.push({
      id: Date.now(),
      from: "explorer",
      text,
      at: new Date().toISOString(),
      ack: code
    });
    log(`Réponse de l'explorateur : ${text}.`, code === "help" ? "critical" : "info", "Marc Delaunay");
    if (code === "help" && !st.incident) {
      openIncident("assist", { source: "auto", reason: "Demande d'aide via message" });
      return;
    }
    save();
    render();
  }

  // Dossier de transfert : base du futur échange avec l'équipe d'extraction
  function buildBrief() {
    const inc = st.incident;
    if (!inc) return "";
    const s = situation();
    const t = TYPES[inc.type];
    const items = PROTOCOLS[inc.type] || [];
    const done = items.filter((_, i) => inc.protocol[i]).length;
    return [
      `DOSSIER D'EXTRACTION ${inc.id} — ${t.label} (${inc.prio})`,
      `Ouvert à ${hhmmss(new Date(inc.openedAt))} · T+${mmss(Date.now() - inc.openedAt)}`,
      `Explorateur : Marc Delaunay · Position ${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}`,
      `Distances : camp ${s.campKm.toFixed(1)} km · hélisurface ${s.heliKm.toFixed(1)} km`,
      `Constantes : pouls ${s.hr} bpm · T° ${s.temp} °C · hydratation ${s.hydro} %`,
      `QrX16 : ${MODE_LABEL[s.qrxMode] || s.qrxMode} · batterie ${s.qrxBat} % · ETA ${s.eta} min`,
      `Liaison QG : ${LINK_LABEL[s.link] || s.link}`,
      `Protocole : ${done}/${items.length} points validés`,
      "Derniers événements :",
      ...inc.timeline.slice(0, 5).map((e) => `  ${e.time} ${e.text}`)
    ].join("\n");
  }

  async function copyBrief() {
    const text = buildBrief();
    if (!text) {
      toast("Ouvrez d'abord un incident");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      toast("Dossier copié : prêt à transmettre à l'équipe");
    } catch {
      toast("Copie impossible : le dossier est dans le journal", "danger");
    }
    log("Dossier d'extraction généré pour l'équipe.\n" + text.split("\n").slice(0, 4).join(" | "), "info");
    save();
    render();
  }

  function exportIncident() {
    const inc = st.incident || st.history[0];
    if (!inc) {
      toast("Aucun incident à exporter");
      return;
    }
    const blob = new Blob([JSON.stringify(inc, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${inc.id}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }

  // ---------- Flux vers la vue Pilote ----------
  function lzGeometry() {
    const s = sim();
    const g = s.gps;
    if (!g || !g.helipad || typeof s.getExplorerRadarPos !== "function") return null;
    const me = s.getExplorerRadarPos();
    // Unités radar x2 = km (même convention que getDistances) ; y croît vers le sud
    const dxKm = (g.helipad.x - me.x) * 2.0;
    const dyKm = -(g.helipad.y - me.y) * 2.0;
    return {
      lat: g.lat + dyKm / 111,
      lon: g.lon + dxKm / (111 * Math.cos((g.lat * Math.PI) / 180)),
      distKm: Math.hypot(dxKm, dyKm),
      bearingDeg: Math.round(((Math.atan2(-dxKm, -dyKm) * 180) / Math.PI + 360) % 360)
    };
  }

  function offsetPoint(lat, lon, km, brgDeg) {
    const b = (brgDeg * Math.PI) / 180;
    return {
      lat: lat + (km * Math.cos(b)) / 111,
      lon: lon + (km * Math.sin(b)) / (111 * Math.cos((lat * Math.PI) / 180))
    };
  }

  function sitesFor(lz) {
    if (!lz) return null;
    const b = offsetPoint(lz.lat, lz.lon, SITE_OFFSETS.base.km, SITE_OFFSETS.base.brg);
    const d = offsetPoint(lz.lat, lz.lon, SITE_OFFSETS.dest.km, SITE_OFFSETS.dest.brg);
    return {
      base: { ...b, label: SITE_OFFSETS.base.label },
      dest: { ...d, label: SITE_OFFSETS.dest.label }
    };
  }

  function hazards() {
    const s = sim();
    const w = s.weather || {};
    const out = [];
    const alert = s.robots && s.robots.activeAlert;
    if (alert && alert.type === "storm") out.push({ level: "danger", text: "Orage imminent : foudre et rafales sur la zone" });
    if (alert && alert.type === "snake") out.push({ level: "warn", text: "Serpent détecté près du camp : prudence au sol" });
    if (w.windSpeed >= 50) out.push({ level: "danger", text: `Vent fort : ${w.windSpeed} km/h` });
    else if (w.windSpeed >= 35) out.push({ level: "warn", text: `Vent soutenu : ${w.windSpeed} km/h` });
    if (w.airTemp >= 40) out.push({ level: "warn", text: `Air à ${w.airTemp} °C : performances réduites, vérifier la masse maximale` });
    if (window.StarCommand && window.StarCommand.state.linkStatus !== "online") {
      out.push({ level: "warn", text: "Liaison explorateur dégradée : données possiblement figées" });
    }
    return out;
  }

  function publishFeed() {
    const inc = st.incident;
    let payload = { ts: Date.now(), incident: null };
    if (inc) {
      const s = situation();
      const w = sim().weather || {};
      const lz = lzGeometry();
      ensureHandoff(inc);
      const items = PROTOCOLS[inc.type] || [];
      const dm = window.StarCommand ? window.StarCommand.state.deadMan.phase : "armed";
      payload = {
        ts: Date.now(),
        incident: {
          id: inc.id,
          type: inc.type,
          label: TYPES[inc.type].label,
          prio: inc.prio,
          status: inc.status,
          openedAt: inc.openedAt,
          protocolDone: items.filter((_, i) => inc.protocol[i]).length,
          protocolTotal: items.length
        },
        team: inc.handoff.team,
        patient: {
          lat: s.lat,
          lon: s.lon,
          hr: s.hr,
          temp: s.temp,
          hydro: s.hydro,
          responsive: dm !== "alert"
        },
        lz,
        sites: sitesFor(lz),
        autonomy: inc.handoff.autonomy,
        qrx: { mode: s.qrxMode, etaMin: s.eta, progress: s.progress },
        weather: {
          airTemp: w.airTemp,
          groundTemp: w.groundTemp,
          humidity: w.humidity,
          windKmh: w.windSpeed
        },
        hazards: hazards(),
        link: s.link,
        linkLabel: LINK_LABEL[s.link] || s.link,
        messages: st.messages.slice(-5),
        brief: buildBrief()
      };
      feedWasEmpty = false;
    } else if (feedWasEmpty) {
      return;
    } else {
      feedWasEmpty = true;
    }
    // Le flux n'est réécrit que s'il a changé ; un battement de cœur toutes les 5 s
    // garde la détection de « données figées » du pilote (seuil 15 s) fiable.
    const sig = JSON.stringify({ ...payload, ts: 0, brief: "" }); // le dossier contient le chrono T+
    const now = Date.now();
    if (sig === lastFeedSig && now - lastFeedAt < FEED_HEARTBEAT_MS) return;
    try {
      localStorage.setItem(FEED_KEY, JSON.stringify(payload));
      lastFeedSig = sig;
      lastFeedAt = now;
    } catch {
      /* stockage bloqué */
    }
  }

  function alertTeam() {
    const inc = st.incident;
    if (!inc) {
      toast("Ouvrez d'abord un incident");
      return;
    }
    const team = inc.handoff.team;
    if (team.status !== "none" && team.status !== "declined") {
      toast("L'équipe est déjà alertée");
      return;
    }
    ensureHandoff(inc);
    inc.handoff.team = {
      name: TEAM_NAME,
      status: "alerted",
      etaMin: null,
      acceptedAt: null,
      updatedAt: Date.now(),
      request: null,
      clearance: null,
      divert: null
    };
    inc.handoff.track = [];
    inc.handoff.lastPosTs = Date.now();
    log(`${TEAM_NAME} alertée. Dossier et position transmis à la vue pilote.`, "critical");
    emit("critical", "DISPATCH_TEAM_ALERT", `${inc.id} : équipe d'extraction alertée`);
    buzz([80, 40, 80]);
    save();
    publishFeed();
    render();
  }

  function applyPilotCommands() {
    let list = [];
    try {
      list = JSON.parse(localStorage.getItem(CMD_KEY) || "[]");
    } catch {
      return;
    }
    list
      .filter((c) => c.id > st.lastCmdId)
      .sort((a, b) => a.id - b.id)
      .forEach((c) => {
        st.lastCmdId = c.id;
        const inc = st.incident;
        if (!inc || c.incident !== inc.id) return;
        ensureHandoff(inc);
        const kind = c.kind || "status";
        if (kind === "request") onPilotRequest(inc, c);
        else if (kind === "divert") onPilotDivert(inc, c);
        else if (kind === "divert-clear") onPilotDivertClear(inc, c);
        else if (kind === "status") onPilotStatus(inc, c);
      });
    save();
    publishFeed();
    render();
  }

  function onPilotStatus(inc, c) {
    if (!PILOT_LABEL[c.status]) return;
    const team = inc.handoff.team;
    team.name = team.name || TEAM_NAME;
    const man = MAN_BY_STATUS[c.status];
    let tag = "";
    let level = c.status === "declined" ? "critical" : "info";
    if (man) {
      const mode = inc.handoff.autonomy[man];
      const cleared = team.clearance && team.clearance.manoeuvre === man;
      if (mode === "auto") tag = " (décision autonome du pilote)";
      else if (cleared) tag = " (autorisé par le QG)";
      else {
        tag = " : SANS autorisation du QG alors que la validation était requise";
        level = "critical";
      }
      team.request = null;
      team.clearance = null;
    }
    team.status = c.status;
    team.updatedAt = c.id;
    if (c.etaMin) {
      team.etaMin = c.etaMin;
      team.acceptedAt = c.id;
    }
    log(
      `Pilote : ${PILOT_LABEL[c.status]}${c.etaMin ? ` (ETA ${c.etaMin} min)` : ""}${tag}.`,
      level,
      "Pilote d'extraction"
    );
    emit(level, "PILOT_STATUS", `${inc.id} · Pilote : ${PILOT_LABEL[c.status]}`);
    if (c.status === "onscene") advanceIfBehind("arrived", "Équipe posée sur zone.");
    if (c.status === "onboard") advanceIfBehind("handover", "Patient à bord de l'hélicoptère : pris en charge.");
    toast(
      c.status === "declined" ? "Pilote indisponible : réalertez une équipe" : `Pilote : ${PILOT_LABEL[c.status]}`,
      c.status === "declined" ? "danger" : "default"
    );
    buzz(c.status === "declined" ? [120, 60, 120] : 40);
  }

  function onPilotRequest(inc, c) {
    const m = MANOEUVRES[c.manoeuvre];
    const team = inc.handoff.team;
    if (!m || MAN_BY_STATUS[c.status] !== c.manoeuvre) return;
    team.name = team.name || TEAM_NAME;
    // Réglage passé en autonome entre-temps : la demande n'a plus lieu d'être
    if (inc.handoff.autonomy[c.manoeuvre] === "auto") {
      team.clearance = { manoeuvre: c.manoeuvre, at: c.id };
      team.request = null;
      log(`Pilote demande ${m.short} : autonomie accordée, pas de validation nécessaire.`, "info", "Pilote d'extraction");
      return;
    }
    team.request = { manoeuvre: c.manoeuvre, at: c.id, state: "pending" };
    team.clearance = null;
    log(`Pilote demande l'autorisation pour ${m.short}.`, "critical", "Pilote d'extraction");
    emit("warn", "PILOT_REQUEST", `${inc.id} · Pilote demande ${m.short}`);
    toast(`Pilote : autorisation demandée pour ${m.short}`, "danger");
    buzz([80, 40, 80]);
  }

  function onPilotDivert(inc, c) {
    const team = inc.handoff.team;
    team.name = team.name || TEAM_NAME;
    const reason = DIVERT_LABEL[c.reason] ? c.reason : "other";
    team.divert = { reason, at: c.id };
    log(
      `DÉROUTEMENT signalé par le pilote : ${DIVERT_LABEL[reason]}. Décision de sécurité du pilote, non soumise à validation.`,
      "critical",
      "Pilote d'extraction"
    );
    emit("critical", "PILOT_DIVERT", `${inc.id} · Pilote en déroutement : ${DIVERT_LABEL[reason]}`);
    toast(`Pilote en déroutement : ${DIVERT_LABEL[reason]}`, "danger");
    buzz([150, 60, 150]);
  }

  function onPilotDivertClear(inc, c) {
    const team = inc.handoff.team;
    if (!team.divert) return;
    // Le trajet simulé reprend là où il s'était arrêté
    team.updatedAt = (team.updatedAt || c.id) + Math.max(0, c.id - team.divert.at);
    team.divert = null;
    log("Pilote : déroutement terminé, reprise de la mission.", "info", "Pilote d'extraction");
    toast("Pilote : reprise de la mission");
  }

  // ---------- Décisions du QG sur l'autonomie du pilote ----------
  function grantRequest() {
    const inc = st.incident;
    const team = inc && inc.handoff.team;
    if (!team || !team.request || team.request.state !== "pending") return;
    const m = MANOEUVRES[team.request.manoeuvre];
    team.clearance = { manoeuvre: team.request.manoeuvre, at: Date.now() };
    team.request = null;
    log(`Autorisation accordée au pilote : ${m.short}.`, "critical");
    emit("info", "DISPATCH_CLEARANCE", `${inc.id} · QG autorise ${m.short}`);
    buzz(30);
    save();
    publishFeed();
    render();
  }

  function denyRequest() {
    const inc = st.incident;
    const team = inc && inc.handoff.team;
    if (!team || !team.request || team.request.state !== "pending") return;
    const m = MANOEUVRES[team.request.manoeuvre];
    team.request.state = "denied";
    team.request.note = "Attendez la confirmation radio du QG.";
    log(`Autorisation REFUSÉE au pilote : ${m.short}.`, "critical");
    emit("warn", "DISPATCH_DENY", `${inc.id} · QG refuse ${m.short}`);
    save();
    publishFeed();
    render();
  }

  function setAutonomy(man, mode) {
    const inc = st.incident;
    if (!inc || !MANOEUVRES[man] || !["auto", "validate"].includes(mode)) return;
    ensureHandoff(inc);
    if (inc.handoff.autonomy[man] === mode) return;
    inc.handoff.autonomy[man] = mode;
    const team = inc.handoff.team;
    if (mode === "auto" && team.request && team.request.manoeuvre === man) {
      team.request = null; // le pilote n'a plus à attendre
    }
    log(
      `Autonomie du pilote pour « ${MANOEUVRES[man].label} » : ${mode === "auto" ? "autonome (le QG est informé)" : "sous validation du QG"}.`,
      "info"
    );
    save();
    publishFeed();
    render();
  }

  // ---------- Suivi du trajet du pilote ----------
  function ingestPilotPos() {
    const inc = st.incident;
    if (!inc) return;
    ensureHandoff(inc);
    let data = null;
    try {
      data = JSON.parse(localStorage.getItem(POS_KEY) || "null");
    } catch {
      return;
    }
    if (!data || data.incident !== inc.id || !Array.isArray(data.points)) return;
    const h = inc.handoff;
    let added = false;
    data.points.forEach((p) => {
      if (p.ts > (h.lastPosTs || 0) && Number.isFinite(p.lat) && Number.isFinite(p.lon)) {
        h.track.push({ ts: p.ts, lat: p.lat, lon: p.lon, spd: p.spd || 0, hdg: p.hdg, src: p.src });
        h.lastPosTs = p.ts;
        added = true;
      }
    });
    if (h.track.length > TRACK_MAX) h.track.splice(0, h.track.length - TRACK_MAX);
    if (added) save();
  }

  const css = (name, fb) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb;
  const kmBetween = (a, b) => {
    const kx = 111 * Math.cos((a.lat * Math.PI) / 180);
    return Math.hypot((b.lon - a.lon) * kx, (b.lat - a.lat) * 111);
  };

  function renderTrack() {
    const cv = $("dp-trk-canvas");
    if (!cv) return;
    const inc = st.incident;
    const lz = inc ? lzGeometry() : null;
    const sites = sitesFor(lz);
    const track = inc ? inc.handoff.track : [];
    const last = track[track.length - 1] || null;
    const team = inc ? inc.handoff.team : null;
    const active = Boolean(team && ["accepted", "airborne", "onscene", "onboard", "departed"].includes(team.status));
    const age = last ? Date.now() - last.ts : null;

    const badge = $("dp-trk-badge");
    const alertEl = $("dp-trk-alert");
    const empty = $("dp-trk-empty");
    const showMap = Boolean(inc && lz && sites && (last || active));
    empty.hidden = showMap;
    cv.hidden = !showMap;

    if (!inc) {
      badge.textContent = "—";
    } else if (!active) {
      badge.textContent = team && team.status === "alerted" ? "EN ATTENTE DU PILOTE" : "PAS DE MISSION";
    } else if (age === null || age > POS_STALE_MS) {
      badge.textContent = "POSITION PERDUE";
    } else {
      badge.textContent = last.src === "gps" ? "GPS · EN DIRECT" : "SIMULATION · EN DIRECT";
    }

    const msgs = [];
    if (team && team.divert) msgs.push(`Déroutement en cours : ${DIVERT_LABEL[team.divert.reason]}. Décision de sécurité du pilote.`);
    if (active && (age === null || age > POS_STALE_MS)) {
      msgs.push(age === null ? "Aucune position reçue du pilote." : `Position du pilote figée depuis ${Math.round(age / 1000)} s : confirmez par radio.`);
    }
    alertEl.hidden = msgs.length === 0;
    alertEl.textContent = msgs.join(" ");

    const toDest = Boolean(team && team.status === "departed");
    const target = toDest ? sites && sites.dest : lz;
    const targetLabel = toDest ? "hôpital" : "hélisurface";
    $("dp-trk-pos").textContent = last
      ? `${Math.abs(last.lat).toFixed(3)}° ${last.lat < 0 ? "S" : "N"}, ${Math.abs(last.lon).toFixed(3)}° ${last.lon < 0 ? "O" : "E"}`
      : "—";
    $("dp-trk-spd").textContent = last ? `${Math.round(last.spd)} km/h · cap ${Math.round(last.hdg || 0)}°` : "—";
    const dist = last && target ? kmBetween(last, target) : null;
    $("dp-trk-dist").textContent = dist === null ? "—" : `${dist.toFixed(1)} km (${targetLabel})`;
    const eta = dist !== null && last.spd > 20 ? Math.ceil((dist / last.spd) * 60) : null;
    $("dp-trk-eta").textContent = eta === null ? (dist !== null && dist < 0.3 ? "Arrivé" : "—") : `${eta} min`;
    $("dp-trk-age").textContent = age === null ? "—" : `il y a ${Math.round(age / 1000)} s`;

    if (!showMap) return;
    drawTrack(cv, { lz, sites, track, last, patient: situation(), team });
  }

  function drawTrack(cv, d) {
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 320;
    const h = Math.round(Math.min(380, Math.max(240, w * 0.62)));
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.height = `${h}px`;
    }
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const col = {
      bg: css("--radar-bg", "#080c12"),
      grid: css("--radar-grid", "rgba(56,189,248,.22)"),
      txt: css("--text-secondary", "#9aa6b8"),
      main: css("--text-primary", "#ffffff"),
      accent: css("--accent", "#ff7a1a"),
      cyan: css("--cyan", "#38bdf8"),
      ok: css("--ok", "#22c55e"),
      warn: css("--warn", "#f59e0b"),
      danger: css("--danger", "#ef4444")
    };
    const ref = d.lz;
    const kx = 111 * Math.cos((ref.lat * Math.PI) / 180);
    const P = (p) => ({ x: (p.lon - ref.lon) * kx, y: (p.lat - ref.lat) * 111 });
    const pts = [d.sites.base, ref, d.sites.dest, d.patient, ...d.track]
      .filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon))
      .map(P);
    const minX = Math.min(...pts.map((p) => p.x));
    const maxX = Math.max(...pts.map((p) => p.x));
    const minY = Math.min(...pts.map((p) => p.y));
    const maxY = Math.max(...pts.map((p) => p.y));
    const spanX = Math.max(6, maxX - minX);
    const spanY = Math.max(6, maxY - minY);
    const pad = 34;
    const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const X = (p) => w / 2 + (P(p).x - cx) * scale;
    const Y = (p) => h / 2 - (P(p).y - cy) * scale;

    ctx.fillStyle = col.bg;
    ctx.fillRect(0, 0, w, h);

    // Grille et échelle
    const raw = 60 / scale;
    const step = [1, 2, 5, 10, 20, 50, 100].find((v) => v >= raw) || 100;
    ctx.strokeStyle = col.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = Math.ceil((cx - w / 2 / scale) / step) * step; gx < cx + w / 2 / scale; gx += step) {
      const px = w / 2 + (gx - cx) * scale;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
    }
    for (let gy = Math.ceil((cy - h / 2 / scale) / step) * step; gy < cy + h / 2 / scale; gy += step) {
      const py = h / 2 - (gy - cy) * scale;
      ctx.moveTo(0, py);
      ctx.lineTo(w, py);
    }
    ctx.stroke();
    ctx.fillStyle = col.txt;
    ctx.font = "700 11px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(`Grille : ${step} km · Nord en haut`, 8, h - 8);

    // Route prévue
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = col.txt;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(X(d.sites.base), Y(d.sites.base));
    ctx.lineTo(X(ref), Y(ref));
    ctx.lineTo(X(d.sites.dest), Y(d.sites.dest));
    ctx.stroke();
    ctx.setLineDash([]);

    // Trace parcourue
    if (d.track.length > 1) {
      ctx.strokeStyle = col.accent;
      ctx.lineWidth = 3;
      ctx.lineJoin = "round";
      ctx.beginPath();
      d.track.forEach((p, i) => (i ? ctx.lineTo(X(p), Y(p)) : ctx.moveTo(X(p), Y(p))));
      ctx.stroke();
    }

    const label = (txt, x, y) => {
      ctx.fillStyle = col.main;
      ctx.font = "800 11px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(txt, x, y);
    };
    const b = d.sites.base;
    ctx.fillStyle = col.cyan;
    ctx.fillRect(X(b) - 6, Y(b) - 6, 12, 12);
    label("BASE", X(b), Y(b) - 11);
    const dst = d.sites.dest;
    ctx.fillStyle = col.ok;
    ctx.fillRect(X(dst) - 3, Y(dst) - 8, 6, 16);
    ctx.fillRect(X(dst) - 8, Y(dst) - 3, 16, 6);
    label("HÔPITAL", X(dst), Y(dst) - 13);
    ctx.fillStyle = col.warn;
    ctx.beginPath();
    ctx.arc(X(ref), Y(ref), 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#000000";
    ctx.font = "900 11px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("H", X(ref), Y(ref) + 4);
    if (d.patient && Number.isFinite(d.patient.lat)) {
      ctx.fillStyle = col.danger;
      ctx.beginPath();
      ctx.arc(X(d.patient), Y(d.patient), 5, 0, Math.PI * 2);
      ctx.fill();
      label("PATIENT", X(d.patient), Y(d.patient) + 17);
    }

    // Hélicoptère (triangle orienté selon le cap)
    if (d.last) {
      ctx.save();
      ctx.translate(X(d.last), Y(d.last));
      ctx.rotate(((d.last.hdg || 0) * Math.PI) / 180);
      ctx.fillStyle = d.team && d.team.divert ? col.danger : col.main;
      ctx.strokeStyle = col.accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -11);
      ctx.lineTo(8, 9);
      ctx.lineTo(0, 5);
      ctx.lineTo(-8, 9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  // ---------- Rendu ----------
  function renderIncident() {
    const card = $("dp-incident-card");
    if (!card) return;
    const inc = st.incident;
    const s = situation();
    card.classList.remove("is-ok", "is-warn", "is-danger");
    card.classList.add(`is-${inc ? TYPES[inc.type].level : "ok"}`);

    $("dp-open-box").hidden = Boolean(inc);
    $("dp-live-box").hidden = !inc;
    $("dp-incident-badge").textContent = inc ? `${inc.prio} · ${inc.id}` : "AUCUN INCIDENT";
    $("dp-incident-title").textContent = inc ? TYPES[inc.type].label : "Veille standardiste";

    $("dp-vit-hr").textContent = `${s.hr} bpm`;
    $("dp-vit-temp").textContent = `${s.temp} °C`;
    $("dp-vit-hydro").textContent = `${s.hydro} %`;
    $("dp-vit-link").textContent = LINK_LABEL[s.link] || s.link;
    $("dp-vit-gps").textContent = `${Math.abs(s.lat).toFixed(3)}° S, ${s.lon.toFixed(3)}° E`;
    $("dp-vit-heli").textContent = `${s.heliKm.toFixed(1)} km`;
    $("dp-vit-qrx").textContent = MODE_LABEL[s.qrxMode] || s.qrxMode;
    $("dp-vit-eta").textContent = s.qrxMode.startsWith("extract") ? `${s.eta} min · ${s.progress} %` : "—";

    if (!inc) return;
    const cur = STAGES.findIndex((x) => x.id === inc.status);
    $("dp-stepper").innerHTML = STAGES.map(
      (s2, i) =>
        `<li class="dp-step${i < cur ? " is-done" : ""}${i === cur ? " is-current" : ""}"${i === cur ? ' aria-current="step"' : ""}>${esc(s2.label)}</li>`
    ).join("");
    $("dp-elapsed").textContent = `T+${mmss(Date.now() - inc.openedAt)}`;

    const nextBtn = $("btn-dp-next");
    nextBtn.hidden = cur >= STAGES.length - 1;
    if (!nextBtn.hidden) nextBtn.textContent = `Valider : ${STAGES[cur + 1].label}`;
    const team = inc.handoff.team;
    const teamEl = $("dp-team-status");
    if (teamEl) {
      teamEl.textContent =
        team.status === "none"
          ? "Équipe non alertée"
          : `${team.name || TEAM_NAME} : ${PILOT_LABEL[team.status] || team.status}${team.etaMin ? ` · ETA ${team.etaMin} min` : ""}${team.clearance ? ` · autorisé : ${MANOEUVRES[team.clearance.manoeuvre].short}` : ""}`;
    }
    renderTeamControls(inc, team);
    const alertBtn = $("btn-dp-alert-team");
    if (alertBtn) {
      const free = team.status === "none" || team.status === "declined";
      alertBtn.disabled = !free;
      alertBtn.textContent = team.status === "declined" ? "🚁 Réalerter l'équipe" : "🚁 Alerter l'équipe d'extraction";
    }
    const closeBtn = $("btn-dp-close");
    closeBtn.textContent = armedClose ? "Confirmer la clôture" : "Clôturer l'incident";
    closeBtn.classList.toggle("btn-danger-solid", armedClose);
  }

  function setHtml(el, html) {
    // Évite de reconstruire les boutons à chaque seconde (le focus clavier serait perdu)
    if (el.dataset.h !== html) {
      el.dataset.h = html;
      el.innerHTML = html;
    }
  }

  function renderTeamControls(inc, team) {
    const req = $("dp-request");
    if (req) {
      const pending = Boolean(team.request && team.request.state === "pending");
      req.hidden = !pending;
      if (pending) {
        $("dp-request-text").textContent = `Le pilote demande l'autorisation pour ${MANOEUVRES[team.request.manoeuvre].short}.`;
      }
    }
    const dv = $("dp-divert");
    if (dv) {
      dv.hidden = !team.divert;
      if (team.divert) dv.textContent = `Déroutement en cours : ${DIVERT_LABEL[team.divert.reason]}. Décision de sécurité du pilote.`;
    }
    const box = $("dp-autonomy");
    if (box) {
      const rows = Object.keys(MANOEUVRES)
        .map((k) => {
          const mode = inc.handoff.autonomy[k];
          const btn = (m, txt) =>
            `<button type="button" class="choice-btn${mode === m ? " is-active" : ""}" data-dp-auto="${k}" data-mode="${m}" aria-pressed="${mode === m}">${txt}</button>`;
          return `<div class="dp-auto-row"><span class="dp-auto-name">${esc(MANOEUVRES[k].label)}</span><div class="dp-auto-seg" role="group" aria-label="${esc(MANOEUVRES[k].label)}">${btn("auto", "Autonome")}${btn("validate", "Validation QG")}</div></div>`;
        })
        .join("");
      setHtml(
        box,
        rows +
          '<div class="dp-auto-row is-fixed"><span class="dp-auto-name">Déroutement de sécurité</span><span class="dp-auto-fixed">Toujours autonome</span></div>'
      );
    }
  }

  function renderProtocol() {
    const list = $("dp-protocol-list");
    if (!list) return;
    const inc = st.incident;
    if (!inc) {
      list.innerHTML = '<p class="card-desc">Le protocole s\'affiche à l\'ouverture d\'un incident.</p>';
      $("dp-protocol-badge").textContent = "—";
      return;
    }
    const items = PROTOCOLS[inc.type] || [];
    const done = items.filter((_, k) => inc.protocol[k]).length;
    $("dp-protocol-badge").textContent = `${done}/${items.length}`;
    list.innerHTML = items
      .map(
        (txt, k) =>
          `<label class="dp-check${inc.protocol[k] ? " is-done" : ""}"><input type="checkbox" data-dp-proto="${k}"${inc.protocol[k] ? " checked" : ""}><span>${esc(txt)}</span></label>`
      )
      .join("");
  }

  function renderMessages() {
    const box = $("dp-msg-list");
    if (!box) return;
    box.innerHTML = st.messages.length
      ? st.messages
          .slice(-6)
          .map((m) => {
            const who = m.from === "dispatcher" ? "QG" : "Explorateur";
            const flag = m.from === "dispatcher" ? (m.ack ? " · lu" : " · en attente") : "";
            return `<div class="dp-msg is-${m.from}${m.ack === "help" ? " is-help" : ""}"><small>${hhmmss(new Date(m.at))} · ${who}${flag}</small><p>${esc(m.text)}</p></div>`;
          })
          .join("")
      : '<p class="card-desc">Aucun message échangé.</p>';
  }

  function renderTimeline() {
    const box = $("dp-timeline");
    if (!box) return;
    const inc = st.incident || st.history[0];
    $("dp-timeline-badge").textContent = inc ? `${inc.id} · ${inc.timeline.length} entrées` : "vide";
    box.innerHTML =
      inc && inc.timeline.length
        ? inc.timeline
            .map(
              (e) =>
                `<div class="dp-tl is-${e.level}"><small>${e.time} · ${esc(e.actor)} · ${e.checksum}</small><p>${esc(e.text)}</p></div>`
            )
            .join("")
        : '<p class="card-desc">Le journal se remplit dès l\'ouverture d\'un incident.</p>';
  }

  function renderBanner() {
    const banner = $("dispatch-msg-banner");
    if (!banner) return;
    const pending = [...st.messages].reverse().find((m) => m.from === "dispatcher" && !m.ack);
    banner.hidden = !pending;
    if (pending) $("dispatch-msg-text").textContent = pending.text;
  }

  function render() {
    renderIncident();
    renderTrack();
    renderProtocol();
    renderMessages();
    renderTimeline();
    renderBanner();
  }

  // ---------- Surveillance automatique (1 Hz) ----------
  function tick() {
    const scs = window.StarCommand && window.StarCommand.state;
    if (scs) {
      const phase = scs.deadMan.phase;
      if (phase === "alert" && prevDmPhase !== "alert" && !st.incident) {
        openIncident("vital", { source: "auto", reason: "SOS automatique / Homme mort" });
      }
      prevDmPhase = phase;

      const top = scs.logs[0];
      if (top && top.id !== lastPktId) {
        lastPktId = top.id;
        if (top.eventType === "HQ_CHECKIN_ACK" && top.severity === "critical" && !st.incident) {
          openIncident("assist", { source: "auto", reason: "« Besoin d'aide » au point de situation" });
        }
      }
    }

    const q = sim().robots && sim().robots.qrx16;
    if (q) {
      const inc = st.incident;
      const extracting = q.mode === "extract-camp" || q.mode === "extract-heli";
      if (inc && extracting && inc.status === "open") {
        advanceStage("extracting", `QrX16 en route : ${MODE_LABEL[q.mode]} (ETA ${q.etaMin} min).`);
      } else if (
        inc &&
        !extracting &&
        prevQrxMode &&
        prevQrxMode.startsWith("extract") &&
        q.extractProgress >= 1 &&
        inc.status === "extracting"
      ) {
        advanceStage("arrived", "QrX16 arrivé au point de rendez-vous. En attente de prise en charge.");
      }
      prevQrxMode = q.mode;
    }

    ingestPilotPos();
    publishFeed();
    const screen = $("screen-dispatcher");
    if (screen && !screen.hidden) {
      renderIncident();
      renderTrack();
    }
    renderBanner();
  }

  // ---------- Événements ----------
  function bind() {
    document.querySelectorAll("[data-dp-open]").forEach((b) =>
      b.addEventListener("click", () => openIncident(b.dataset.dpOpen))
    );
    document.querySelectorAll("[data-dp-qrx]").forEach((b) =>
      b.addEventListener("click", () => commandQrx(b.dataset.dpQrx))
    );
    $("btn-dp-checkin")?.addEventListener("click", requestCheckIn);
    $("btn-dp-brief")?.addEventListener("click", copyBrief);
    $("btn-dp-next")?.addEventListener("click", nextStage);
    $("btn-dp-close")?.addEventListener("click", closeIncident);
    $("btn-dp-export")?.addEventListener("click", exportIncident);
    $("btn-dp-alert-team")?.addEventListener("click", alertTeam);
    $("btn-dp-grant")?.addEventListener("click", grantRequest);
    $("btn-dp-deny")?.addEventListener("click", denyRequest);
    $("dp-autonomy")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-dp-auto]");
      if (b) setAutonomy(b.dataset.dpAuto, b.dataset.mode);
    });

    $("dp-protocol-list")?.addEventListener("change", (e) => {
      const k = e.target.dataset ? e.target.dataset.dpProto : undefined;
      const inc = st.incident;
      if (k === undefined || !inc) return;
      inc.protocol[k] = e.target.checked;
      log(`${e.target.checked ? "Validé" : "Décoché"} : ${(PROTOCOLS[inc.type] || [])[k]}`, "info");
      save();
      render();
    });

    $("dp-quick-msgs")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-dp-msg]");
      if (b) sendMessage(QUICK_MESSAGES[Number(b.dataset.dpMsg)]);
    });
    $("dp-msg-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = $("dp-msg-input");
      sendMessage(input.value);
      input.value = "";
    });

    document.querySelectorAll("[data-dp-reply]").forEach((b) =>
      b.addEventListener("click", () => replyAsExplorer(b.dataset.dpReply))
    );
    $("tab-dispatcher")?.addEventListener("click", render);
  }

  window.NamibDispatch = {
    state: st,
    openIncident,
    buildBrief,
    sendMessage,
    alertTeam,
    publishFeed,
    render,
    setAutonomy,
    grantRequest,
    denyRequest
  };

  document.addEventListener("DOMContentLoaded", () => {
    load();

    const quick = $("dp-quick-msgs");
    if (quick) {
      quick.innerHTML = QUICK_MESSAGES.map(
        (m, i) => `<button type="button" class="btn-tactical" data-dp-msg="${i}">${esc(m)}</button>`
      ).join("");
    }
    bind();

    if (window.StarCommand) {
      const top = window.StarCommand.state.logs[0];
      lastPktId = top ? top.id : null;
      prevDmPhase = window.StarCommand.state.deadMan.phase;
    }

    try {
      bus = new BroadcastChannel(CHANNEL);
      bus.onmessage = () => {
        load();
        render();
      };
    } catch {
      bus = null;
    }

    try {
      pilotBus = new BroadcastChannel(PILOT_CHANNEL);
      pilotBus.onmessage = applyPilotCommands;
    } catch {
      pilotBus = null;
    }
    window.addEventListener("storage", (e) => {
      if (e.key === CMD_KEY) applyPilotCommands();
      if (e.key === POS_KEY) ingestPilotPos();
    });

    render();
    publishFeed();
    setInterval(tick, 1000);
  });
})();
