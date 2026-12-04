/* =========================================================
   NAMIB-OS — Étape 10 : Vue Pilote d'extraction
   Page autonome : lit le flux publié par le Poste Standardiste (dispatcher.js)
   et lui renvoie les changements de statut du pilote.
   Limite actuelle : le flux passe par localStorage, donc même navigateur et
   même origine. Pour deux appareils, remplacer FEED/CMD par un serveur
   (WebSocket ou SSE) sans changer le reste du code.
   ========================================================= */
(function initPilotView() {
  const FEED_KEY = "namib_os_pilot_feed_v1";
  const CMD_KEY = "namib_os_pilot_cmd_v1";
  const THEME_KEY = "namib_os_pilot_theme";
  const CHANNEL = "namib-pilot";
  const STALE_MS = 15000;
  const POS_KEY = "namib_os_pilot_pos_v1";
  const TRACK_MODE_KEY = "namib_os_pilot_trackmode";
  const POS_EVERY_MS = 2000;
  const CRUISE_KMH = 200;

  // Manœuvres que le QG peut laisser à l'initiative du pilote ou soumettre à validation.
  // Le déroutement de sécurité n'en fait pas partie : il est toujours autonome.
  const MAN_BY_NEXT = { airborne: "takeoff", onscene: "landing", departed: "depart" };
  const MAN_SHORT = { takeoff: "décollage", landing: "poser sur zone", depart: "décollage avec le patient" };
  const MAN_LABEL = { takeoff: "Décollage", landing: "Poser sur zone", depart: "Départ avec le patient" };
  const DIVERT_LABEL = { weather: "Météo", ground: "Danger au sol", tech: "Problème technique", other: "Autre raison" };
  const IN_FLIGHT = ["airborne", "onscene", "onboard", "departed"];
  const TRACKED = ["accepted", ...IN_FLIGHT];

  // Séquence de la mission : une seule action proposée à la fois
  const FLOW = {
    alerted: { next: "accepted", title: "Alerte reçue", btn: "Accepter la mission", tone: "danger" },
    accepted: { next: "airborne", title: "Mission acceptée", btn: "Décollage effectué", tone: "warn" },
    airborne: { next: "onscene", title: "En vol vers la zone", btn: "Posé sur zone", tone: "warn" },
    onscene: { next: "onboard", title: "Posé sur zone", btn: "Patient à bord", tone: "warn" },
    onboard: { next: "departed", title: "Patient à bord", btn: "Décollage vers la destination", tone: "ok" },
    departed: { next: null, title: "En route vers la destination", btn: "Mission terminée", tone: "ok" },
    declined: { next: null, title: "Indisponible", btn: "En attente d'une réaffectation", tone: "warn" }
  };

  const MODE_LABEL = {
    follow: "Suivi auto", recall: "Rappel", hold: "À l'arrêt",
    "extract-camp": "Vers le camp", "extract-heli": "Vers l'hélisurface"
  };

  let feed = null;
  let pending = null; // { status, at } : retour immédiat avant confirmation du QG
  let etaChoice = 20;
  let toastTimer = null;
  let bus = null;
  let reqPending = null; // { man, at } : demande d'autorisation envoyée, pas encore vue par le QG
  let trackMode = "sim10";
  let gps = null;
  let gpsWatch = null;
  let posBuf = [];
  let posIncident = null;
  let lastPosAt = 0;

  const $ = (id) => document.getElementById(id);
  const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  const mmss = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  };
  const hhmmss = (t) =>
    new Date(t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const coord = (lat, lon) =>
    `${Math.abs(lat).toFixed(4)}° ${lat < 0 ? "S" : "N"}, ${Math.abs(lon).toFixed(4)}° ${lon < 0 ? "O" : "E"}`;

  function toast(msg) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("is-visible"), 2400);
  }

  function readFeed() {
    try {
      const raw = localStorage.getItem(FEED_KEY);
      feed = raw ? JSON.parse(raw) : null;
    } catch {
      feed = null;
    }
  }

  function post(cmd) {
    if (!feed || !feed.incident) return false;
    try {
      const raw = localStorage.getItem(CMD_KEY);
      const list = raw ? JSON.parse(raw) : [];
      let id = Date.now();
      const lastId = list.length ? list[list.length - 1].id : 0;
      if (id <= lastId) id = lastId + 1;
      list.push({ id, incident: feed.incident.id, ...cmd });
      localStorage.setItem(CMD_KEY, JSON.stringify(list.slice(-20)));
    } catch {
      toast("Envoi impossible : stockage bloqué");
      return false;
    }
    if (bus) bus.postMessage({ type: "cmd" });
    try { navigator.vibrate && navigator.vibrate(30); } catch { /* ignoré */ }
    return true;
  }

  function sendCommand(status, extra = {}) {
    if (!post({ kind: "status", status, ...extra })) return;
    pending = { status, at: Date.now() };
    reqPending = null;
    render();
  }

  function sendRequest(man, status) {
    if (!post({ kind: "request", manoeuvre: man, status })) return;
    reqPending = { man, at: Date.now() };
    render();
  }

  // Autorisation de la manœuvre qui suit le statut courant
  function gateFor(flow) {
    if (!flow || !flow.next) return null;
    const man = MAN_BY_NEXT[flow.next];
    if (!man) return null;
    const mode = (feed.autonomy && feed.autonomy[man]) || "auto";
    if (mode === "auto") return { man, state: "auto" };
    const team = feed.team || {};
    if (team.clearance && team.clearance.manoeuvre === man) return { man, state: "granted" };
    const req = team.request && team.request.manoeuvre === man ? team.request : null;
    const local = reqPending && reqPending.man === man && Date.now() - reqPending.at < 4000;
    if ((req && req.state === "pending") || (local && !req)) return { man, state: "pending" };
    if (req && req.state === "denied") return { man, state: "denied", note: req.note };
    return { man, state: "needs" };
  }

  function effectiveStatus() {
    const real = feed && feed.team ? feed.team.status : "none";
    if (pending && Date.now() - pending.at < 4000 && real !== pending.status) return pending.status;
    return real;
  }

  // ---------- Rendu ----------
  function renderIdle(msg) {
    $("pl-top").dataset.tone = "";
    set("pl-mission", "Aucune mission");
    $("pl-prio").hidden = true;
    set("pl-elapsed", "T+00:00");
    set("pl-state-title", "En attente d'une mission");
    set("pl-state-sub", msg);
    $("pl-eta-pick").hidden = true;
    $("btn-pl-decline").hidden = true;
    const nb = $("btn-pl-next");
    nb.disabled = true;
    nb.textContent = "En attente";
    $("pl-pending").hidden = true;
    ["pl-k-eta", "pl-k-dist", "pl-k-qrx"].forEach((id) => set(id, "-"));
  }

  function render() {
    const stale = $("pl-stale");
    if (!feed || !feed.incident) {
      stale.hidden = true;
      renderIdle(feed ? "Cette vue s'active quand le QG alerte l'équipe d'extraction." : "Aucune donnée du QG. Ouvrez l'application principale dans ce navigateur.");
      set("pl-incident-label", "-");
      $("pl-hazards").innerHTML = "";
      $("pl-msgs").innerHTML = "";
      return;
    }

    const inc = feed.incident;
    const status = effectiveStatus();
    const flow = FLOW[status];
    const age = Date.now() - feed.ts;

    // Données figées : le pilote doit le savoir immédiatement
    stale.hidden = age < STALE_MS;
    if (!stale.hidden) stale.textContent = `Données du QG figées depuis ${Math.round(age / 1000)} s : n'utilisez pas ces valeurs sans confirmation radio.`;

    $("pl-top").dataset.tone = flow ? flow.tone : "warn";
    set("pl-mission", `${inc.id} · ${inc.label}`);
    const prio = $("pl-prio");
    prio.hidden = false;
    prio.textContent = inc.prio;
    prio.classList.toggle("is-warn", inc.prio !== "P1");
    set("pl-elapsed", `T+${mmss(Date.now() - inc.openedAt)}`);

    // Action suivante
    const nb = $("btn-pl-next");
    const decl = $("btn-pl-decline");
    const etaBox = $("pl-eta-pick");
    if (!flow) {
      set("pl-state-title", "Équipe non encore alertée");
      set("pl-state-sub", "Le QG prépare l'alerte. Les informations ci-dessous sont déjà à jour.");
      nb.disabled = true;
      nb.textContent = "En attente de l'alerte";
      etaBox.hidden = true;
      decl.hidden = true;
    } else {
      set("pl-state-title", flow.title);
      const sub = {
        alerted: "Annoncez votre ETA puis acceptez.",
        accepted: "Confirmez au décollage.",
        airborne: "Confirmez à l'atterrissage.",
        onscene: "Confirmez quand le patient est embarqué.",
        onboard: "Confirmez au décollage.",
        departed: "Le QG est informé. Bon vol.",
        declined: "Le QG a été prévenu et réaffecte la mission."
      }[status];
      set("pl-state-sub", sub);
      nb.textContent = flow.btn;
      nb.disabled = !flow.next;
      etaBox.hidden = status !== "alerted";
      decl.hidden = !(status === "alerted" || status === "accepted");
    }
    $("pl-pending").hidden = !(pending && Date.now() - pending.at < 4000 && feed.team && feed.team.status !== pending.status);

    // Autorisation éventuelle du QG pour la prochaine manœuvre
    const clear = $("pl-clear");
    const gate = gateFor(flow);
    clear.hidden = true;
    clear.className = "pl-clear";
    if (gate) {
      clear.hidden = false;
      if (gate.state === "auto") {
        clear.textContent = `${MAN_LABEL[gate.man]} : à votre initiative, le QG est informé.`;
      } else if (gate.state === "granted") {
        clear.textContent = `${MAN_LABEL[gate.man]} : autorisé par le QG.`;
        clear.classList.add("is-ok");
      } else if (gate.state === "pending") {
        clear.textContent = "Autorisation demandée : en attente de la réponse du QG…";
        clear.classList.add("is-warn");
        nb.disabled = true;
        nb.textContent = "Autorisation en attente…";
      } else {
        clear.textContent = gate.state === "denied"
          ? `Refusé par le QG. ${gate.note || ""} Vous pouvez redemander.`
          : `${MAN_LABEL[gate.man]} : validation du QG requise.`;
        clear.classList.add(gate.state === "denied" ? "is-danger" : "is-warn");
        nb.textContent = `Demander l'autorisation : ${MAN_SHORT[gate.man]}`;
      }
    }

    // Chiffres clés
    const team = feed.team || {};
    if (team.etaMin && team.acceptedAt && ["accepted", "airborne"].includes(status)) {
      const remain = team.etaMin * 60000 - (Date.now() - team.acceptedAt);
      set("pl-k-eta", remain > 0 ? `${Math.ceil(remain / 60000)} min` : "Dépassé");
      set("pl-k-eta-sub", `ETA annoncé : ${team.etaMin} min`);
    } else if (["onscene", "onboard", "departed"].includes(status)) {
      set("pl-k-eta", "Sur zone");
      set("pl-k-eta-sub", "arrivé");
    } else {
      set("pl-k-eta", "-");
      set("pl-k-eta-sub", "ETA non annoncé");
    }

    const lz = feed.lz;
    set("pl-k-dist", lz ? `${lz.distKm.toFixed(1)} km` : "-");
    set("pl-k-dist-sub", lz ? `patient au ${lz.bearingDeg}° de l'hélisurface` : "distance");

    const q = feed.qrx || {};
    if (q.mode === "extract-heli") {
      set("pl-k-qrx", q.etaMin > 0 ? `${q.etaMin} min` : "À l'hélisurface");
      set("pl-k-qrx-sub", `QrX16 vers l'hélisurface · ${q.progress} %`);
    } else if (q.mode === "extract-camp") {
      set("pl-k-qrx", "Va au camp");
      set("pl-k-qrx-sub", `QrX16 vers le camp (ETA ${q.etaMin} min)`);
    } else if (q.mode === "hold" && q.progress >= 100) {
      set("pl-k-qrx", "À l'hélisurface");
      set("pl-k-qrx-sub", "QrX16 arrivé");
    } else {
      set("pl-k-qrx", "Sur place");
      set("pl-k-qrx-sub", `QrX16 : ${MODE_LABEL[q.mode] || "—"}`);
    }

    // Dangers
    const hz = feed.hazards || [];
    $("pl-hazards").innerHTML = hz.length
      ? hz.map((h) => `<li class="is-${h.level}">${escapeHtml(h.text)}</li>`).join("")
      : "<li>Aucun danger signalé</li>";

    // Patient
    const p = feed.patient || {};
    set("pl-incident-label", inc.label);
    set("pl-pt-resp", p.responsive ? "Répond" : "Sans réponse");
    set("pl-pt-hr", `${p.hr} bpm`);
    set("pl-pt-temp", `${p.temp} °C`);
    set("pl-pt-hydro", `${p.hydro} %`);
    set("pl-protocol", `Protocole QG : ${inc.protocolDone}/${inc.protocolTotal} points validés · Liaison explorateur : ${feed.linkLabel}`);

    // Zone & météo
    set("pl-lz-coord", lz ? coord(lz.lat, lz.lon) : "-");
    set("pl-pt-coord", coord(p.lat || 0, p.lon || 0));
    const w = feed.weather || {};
    set("pl-w-wind", `${w.windKmh} km/h · ${Math.round(w.windKmh * 0.54)} kt`);
    set("pl-w-air", `${w.airTemp} °C`);
    set("pl-w-ground", `${w.groundTemp} °C`);
    set("pl-w-hum", `${w.humidity} %`);

    // Messages & dossier
    const msgs = (feed.messages || []).slice(-3).reverse();
    $("pl-msgs").innerHTML = msgs.length
      ? msgs.map((m) => `<div class="pl-msg"><small>${hhmmss(m.at)} · ${m.from === "dispatcher" ? "QG" : "Explorateur"}</small><p>${escapeHtml(m.text)}</p></div>`).join("")
      : '<p class="pl-note">Aucun message.</p>';
    set("pl-brief", feed.brief || "");

    renderAutonomy();
    renderDivert(status);
    renderTrackInfo();
  }

  function renderAutonomy() {
    const a = (feed && feed.autonomy) || {};
    const rows = Object.keys(MAN_LABEL).map((k) => {
      const auto = (a[k] || "auto") === "auto";
      return `<li class="${auto ? "" : "is-warn"}">${MAN_LABEL[k]} : ${auto ? "autonome" : "validation QG requise"}</li>`;
    });
    rows.push("<li>Déroutement de sécurité : toujours autonome</li>");
    $("pl-autonomy").innerHTML = rows.join("");
  }

  function renderDivert(status) {
    const box = $("pl-divert-box");
    box.hidden = !IN_FLIGHT.includes(status);
    const dv = feed.team && feed.team.divert;
    $("pl-divert-chips").hidden = Boolean(dv);
    $("pl-divert-active").hidden = !dv;
    if (dv) set("pl-divert-text", `Déroutement déclaré : ${DIVERT_LABEL[dv.reason] || "—"}. Le QG est informé.`);
  }

  function renderTrackInfo() {
    const real = feed.team ? feed.team.status : "none";
    let txt;
    if (!TRACKED.includes(real)) txt = "Le partage de position démarre quand vous acceptez la mission.";
    else if (trackMode === "gps") txt = gps ? `GPS actif (précision ${Math.round(gps.acc || 0)} m) : position envoyée au QG.` : "GPS : en attente de signal…";
    else txt = `Simulation ${trackMode === "sim10" ? "×10" : "temps réel"} : position envoyée au QG.`;
    set("pl-track-info", txt);
  }

  // ---------- Position partagée avec le QG ----------
  const toRad = (d) => (d * Math.PI) / 180;
  const distKm = (a, b) => {
    const kx = 111 * Math.cos(toRad(a.lat));
    return Math.hypot((b.lon - a.lon) * kx, (b.lat - a.lat) * 111);
  };
  const bearing = (a, b) => {
    const kx = Math.cos(toRad(a.lat));
    return (Math.atan2((b.lon - a.lon) * kx, b.lat - a.lat) * 180 / Math.PI + 360) % 360;
  };

  function simPos(status) {
    const sites = feed.sites;
    const lzRaw = feed.lz;
    const team = feed.team || {};
    if (!sites || !lzRaw) return null;
    const lz = { lat: lzRaw.lat, lon: lzRaw.lon };
    const base = { lat: sites.base.lat, lon: sites.base.lon };
    const dest = { lat: sites.dest.lat, lon: sites.dest.lon };
    const f = trackMode === "sim1" ? 1 : 10;
    let from;
    let to;
    let durMs;
    if (status === "accepted") return { ...base, spd: 0, hdg: bearing(base, lz), src: "sim" };
    if (status === "onscene" || status === "onboard") return { ...lz, spd: 0, hdg: bearing(base, lz), src: "sim" };
    if (status === "airborne") {
      from = base; to = lz; durMs = ((team.etaMin || 20) * 60000) / f;
    } else if (status === "departed") {
      from = lz; to = dest; durMs = ((distKm(lz, dest) / CRUISE_KMH) * 3600000) / f;
    } else {
      return null;
    }
    // Pendant un déroutement, l'appareil simulé reste en vol stationnaire
    const now = team.divert ? team.divert.at : Date.now();
    const k = Math.max(0, Math.min(1, (now - (team.updatedAt || now)) / durMs));
    const km = distKm(from, to);
    const kmh = km / ((durMs * f) / 3600000);
    return {
      lat: from.lat + (to.lat - from.lat) * k,
      lon: from.lon + (to.lon - from.lon) * k,
      spd: k < 1 && !team.divert ? Math.round(kmh) : 0,
      hdg: bearing(from, to),
      src: "sim"
    };
  }

  function currentPos(status) {
    if (trackMode === "gps") {
      if (!gps || Date.now() - gps.ts > STALE_MS) return null;
      return { lat: gps.lat, lon: gps.lon, spd: gps.spd, hdg: gps.hdg, src: "gps" };
    }
    return simPos(status);
  }

  function publishPos() {
    if (!feed || !feed.incident) return;
    const real = feed.team ? feed.team.status : "none";
    if (!TRACKED.includes(real)) return;
    if (Date.now() - lastPosAt < POS_EVERY_MS) return;
    const p = currentPos(real);
    if (!p) return;
    lastPosAt = Date.now();
    if (posIncident !== feed.incident.id) { posIncident = feed.incident.id; posBuf = []; }
    posBuf.push({ ts: lastPosAt, lat: p.lat, lon: p.lon, spd: p.spd || 0, hdg: p.hdg || 0, src: p.src });
    posBuf = posBuf.slice(-40);
    try {
      localStorage.setItem(POS_KEY, JSON.stringify({ incident: feed.incident.id, points: posBuf }));
    } catch { return; }
    if (bus) bus.postMessage({ type: "pos" });
  }

  function stopGps() {
    if (gpsWatch !== null && navigator.geolocation) navigator.geolocation.clearWatch(gpsWatch);
    gpsWatch = null;
    gps = null;
  }

  function setTrackMode(mode, persist = true) {
    trackMode = mode;
    $("pl-track-mode").value = mode;
    stopGps();
    if (mode === "gps") {
      if (!navigator.geolocation) {
        toast("GPS indisponible : simulation activée");
        return setTrackMode("sim10", persist);
      }
      gpsWatch = navigator.geolocation.watchPosition(
        (p) => {
          gps = {
            lat: p.coords.latitude,
            lon: p.coords.longitude,
            spd: p.coords.speed ? p.coords.speed * 3.6 : 0,
            hdg: p.coords.heading || 0,
            acc: p.coords.accuracy,
            ts: Date.now()
          };
        },
        () => {
          toast("GPS refusé ou indisponible : simulation activée");
          setTrackMode("sim10");
        },
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 }
      );
    }
    if (persist) { try { localStorage.setItem(TRACK_MODE_KEY, mode); } catch { /* ignoré */ } }
    lastPosAt = 0;
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  // ---------- Événements ----------
  function bind() {
    document.querySelectorAll("[data-pl-eta]").forEach((b) =>
      b.addEventListener("click", () => {
        etaChoice = Number(b.dataset.plEta);
        document.querySelectorAll("[data-pl-eta]").forEach((x) => x.classList.toggle("is-active", x === b));
      })
    );

    $("btn-pl-next").addEventListener("click", () => {
      const status = effectiveStatus();
      const flow = FLOW[status];
      if (!flow || !flow.next) return;
      const gate = gateFor(flow);
      if (gate && gate.state === "pending") return;
      if (gate && (gate.state === "needs" || gate.state === "denied")) {
        sendRequest(gate.man, flow.next);
        return;
      }
      sendCommand(flow.next, flow.next === "accepted" ? { etaMin: etaChoice } : {});
    });

    document.querySelectorAll("[data-pl-divert]").forEach((b) =>
      b.addEventListener("click", () => {
        if (post({ kind: "divert", reason: b.dataset.plDivert })) {
          toast("Déroutement signalé au QG");
          render();
        }
      })
    );
    $("btn-pl-divert-clear").addEventListener("click", () => {
      if (post({ kind: "divert-clear" })) render();
    });
    $("pl-track-mode").addEventListener("change", (e) => setTrackMode(e.target.value));

    $("btn-pl-decline").addEventListener("click", () => sendCommand("declined"));

    $("btn-pl-copy").addEventListener("click", async () => {
      if (!feed || !feed.patient) return;
      const lz = feed.lz;
      const text = `HÉLISURFACE ${lz ? coord(lz.lat, lz.lon) : "-"} | PATIENT ${coord(feed.patient.lat, feed.patient.lon)}`;
      try {
        await navigator.clipboard.writeText(text);
        toast("Coordonnées copiées");
      } catch {
        toast("Copie impossible");
      }
    });

    $("pl-theme").addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "sun" ? "night" : "sun";
      applyTheme(next);
    });

    window.addEventListener("storage", (e) => {
      if (e.key === FEED_KEY) { readFeed(); render(); }
    });
  }

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    $("pl-theme").textContent = theme === "sun" ? "🌙" : "☀️";
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* ignoré */ }
  }

  document.addEventListener("DOMContentLoaded", () => {
    // Le bandeau collant doit être identifiable pour les mises à jour de ton
    document.querySelector(".pl-top").id = "pl-top";
    let theme = "night";
    try { theme = localStorage.getItem(THEME_KEY) || "night"; } catch { /* ignoré */ }
    applyTheme(theme);
    bind();
    try { bus = new BroadcastChannel(CHANNEL); } catch { bus = null; }
    let savedMode = "sim10";
    try { savedMode = localStorage.getItem(TRACK_MODE_KEY) || "sim10"; } catch { /* ignoré */ }
    setTrackMode(["sim10", "sim1", "gps"].includes(savedMode) ? savedMode : "sim10", false);
    readFeed();
    render();
    setInterval(() => { readFeed(); render(); publishPos(); }, 1000);
  });
})();
