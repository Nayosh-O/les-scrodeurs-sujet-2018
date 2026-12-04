/* =========================================================
   NAMIB-OS — Étape 11 : Atelier QrX16 · Radar CH2019 · Antenne
   Module non destructif : s'injecte dans #qrx16-card et #ch2019-card,
   lit l'état de NamibSim.robots et pilote la séquence de prise en charge.
   Contrat avec simulation.js : stepRobots() appelle NamibDrones.holdQrx()
   pour retarder le départ tant que vérins / rampe / treuil ne sont pas prêts.
   ========================================================= */
(function initNamibDrones() {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const sim = () => window.NamibSim;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const toast = (m, t) => { if (typeof showToast === "function") showToast(m, t); };
  const log = (lvl, src, title, detail) => {
    if (sim() && sim().addRobotLog) sim().addRobotLog(lvl, src, title, detail);
    if (typeof renderAlertsLog === "function") renderAlertsLog();
  };
  const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const robotsVisible = () => { const s = $("screen-robots"); return !!s && !s.hidden && s.offsetParent !== null; };
  const SECT = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
  const LV_LABEL = { ok: "OK", warn: "DÉGRADÉ", danger: "CRITIQUE" };
  const lvOf = (h) => (h >= 70 ? "ok" : h >= 40 ? "warn" : "danger");

  /* =======================================================
     1. QrX16 : SÉQUENCES (robot-araignée Militech « Flathead »)
     Paramètres animés : o = ancrage des pattes, s = brancard, a = bras,
     v = crochet clipsé / câble tendu, m = mât antenne.
     ======================================================= */
  const QX = {
    cur: { o: 0, s: 0, a: 0, v: 0, m: 0, expl: 0, gait: 0 },
    tgt: { o: 0, s: 0, a: 0, v: 0, m: 0 },
    manual: { o: 0, s: 0, a: 0, m: 0 },
    victim: false, beacon: false, link: "idle", walk: 0,
    phase: "idle", // idle | prep | drive | arrive
    seq: null, stepEnd: 0, label: "Au repos · debout, bras et brancard rentrés",
    prevMode: "follow", explTarget: 0, selected: null, el: null
  };

  const LOAD_STEPS = [
    { label: "Ancrage des pattes", dur: 2000, set: { o: 1 }, log: ["warn", "Posture d'ancrage", "Corps abaissé, pattes écartées et pointes plantées au sol."] },
    { label: "Brancard déployé", dur: 1900, set: { s: 1 }, victim: true },
    { label: "Bras tendu vers le harnais", dur: 2200, set: { a: 1 } },
    { label: "Crochet clipsé · câble tendu", dur: 1800, set: { v: 1 }, log: ["warn", "Victime accrochée", "Crochet verrouillé sur l'anneau du harnais, câble de treuil tendu."] },
    { label: "Bras rangé", dur: 1600, set: { a: 0 } },
    { label: "Posture de marche · brancard tracté", dur: 1800, set: { o: 0 }, log: ["ok", "Prêt à tracter", "Brancard arrimé, départ autorisé."] }
  ];
  const CALL_STEPS = [
    { label: "Mât longue portée", dur: 2400, set: { m: 1, o: 1 }, link: "deploy", log: ["warn", "Mât antenne déployé", "Antenne directive longue portée (868 MHz) en extension sur le dos du robot."] },
    { label: "Recherche du relais", dur: 1800, link: "search" },
    { label: "Appel d'extraction émis", dur: 1600, link: "tx", log: ["danger", "Appel extraction héliportée", "Message d'urgence + position transmis à l'équipe de soutien."] },
    { label: "Accusé de réception", dur: 1200, link: "ack", log: ["ok", "Accusé de réception", "Équipe de soutien : appel reçu, hélicoptère en préparation (simulé)."] }
  ];
  const UNLOAD_STEPS = (heli) => [
    { label: heli ? "Ancrage (souffle rotor)" : "Ancrage des pattes", dur: 2000, set: { o: 1 }, beacon: heli, log: ["warn", heli ? "Ancrage + balise" : "Ancrage à l'arrivée", heli ? "Balise stroboscopique active, pattes plantées contre le souffle du rotor." : "Robot stabilisé pour la remise du patient."] },
    ...(heli ? [{ label: "Attente équipe de soutien", dur: 3500, set: {} }] : []),
    { label: "Bras tendu · décrochage", dur: 2200, set: { a: 1 } },
    { label: "Patient libéré", dur: 1800, set: { v: 0 }, log: ["ok", "Patient remis", "Crochet décroché, transfert à " + (heli ? "l'équipe de soutien" : "l'équipe du camp") + "."] },
    { label: "Tout rentré", dur: 2400, set: { a: 0, s: 0, o: 0, m: 0 }, victim: false, beacon: false, link: "idle" }
  ];

  function startSeq(steps, endPhase) {
    QX.seq = { steps, i: -1, endPhase };
    buildDots();
    nextStep();
  }
  function nextStep() {
    const q = QX.seq;
    if (!q) return;
    q.i++;
    if (q.i >= q.steps.length) {
      QX.seq = null;
      QX.phase = q.endPhase;
      QX.label = q.endPhase === "drive" ? "En route · brancard tracté" : "Au repos · debout, bras et brancard rentrés";
      if (q.endPhase === "idle") { QX.victim = false; QX.beacon = false; QX.tgt.v = 0; }
      buildDots();
      return;
    }
    const st = q.steps[q.i];
    Object.assign(QX.tgt, st.set || {});
    if ("victim" in st) QX.victim = st.victim;
    if ("beacon" in st) QX.beacon = st.beacon;
    if (st.link) QX.link = st.link;
    if (st.log) log(st.log[0], "QrX16", st.log[1], st.log[2]);
    QX.label = st.label;
    QX.stepEnd = performance.now() + st.dur;
    updateDots();
  }

  function startExtraction(mode) {
    const heli = mode === "extract-heli";
    QX.phase = "prep";
    QX.victim = false; QX.tgt.v = 0; QX.cur.v = 0; QX.beacon = false;
    const steps = [...(heli ? CALL_STEPS : [{ label: "Mât rentré", dur: 400, set: { m: 0 }, link: "idle" }]), ...LOAD_STEPS];
    startSeq(steps, "drive");
  }
  function startArrival(fromMode) {
    QX.phase = "arrive";
    startSeq(UNLOAD_STEPS(fromMode === "extract-heli"), "idle");
  }
  function cancelToIdle() {
    QX.seq = null;
    QX.phase = "idle";
    QX.victim = false; QX.beacon = false; QX.link = "idle";
    QX.manual = { o: 0, s: 0, a: 0, m: 0 };
    QX.tgt = { o: 0, s: 0, a: 0, v: 0, m: 0 };
    QX.label = "Extraction annulée · tout est rentré";
    buildDots();
  }

  window.NamibDrones = {
    holdQrx: () => QX.phase === "prep",
    state: QX
  };

  /* =======================================================
     2. QrX16 : VISUEL SVG DÉMONTABLE
     ======================================================= */
  const QX_PARTS = {
    hull: { name: "Caisson principal", desc: "Coque noire anguleuse avec grille de haut-parleur et deux caissons ronds. Elle protège le calculateur et la batterie du sable et de la chaleur." },
    sensor: { name: "Tête capteurs", desc: "Module avant avec l'œil rouge : caméra, lidar et capteur thermique. Il suit l'explorateur et repère les obstacles." },
    core: { name: "Calculateur de bord", desc: "Pilote la marche, la séquence d'extraction et la liaison avec le QG." },
    battery: { name: "Bloc batterie", desc: "Alimente moteurs d'articulations, treuil et mât. La charge baisse pendant une extraction." },
    legs: { name: "4 pattes articulées", desc: "Deux segments par patte. En marche elles alternent en diagonale. À l'ancrage, le corps s'abaisse, les pattes s'écartent et les pointes se plantent au sol." },
    arms: { name: "Bras manipulateurs", desc: "Deux bras à pince sur le dos. Le bras principal se tend vers le harnais de la victime pour clipser ou décrocher le crochet." },
    hook: { name: "Crochet · point d'accroche", desc: "Mousqueton verrouillable qui se fixe sur l'anneau du harnais. Il relie la victime au câble du treuil." },
    winch: { name: "Treuil", desc: "Tambour à l'arrière du caisson. Il tend le câble entre le robot et la victime pendant le remorquage." },
    stretcher: { name: "Brancard déployable", desc: "Brancard télescopique à patins, stocké plié à l'arrière. Il se déploie au sol derrière le robot et est tracté une fois la victime arrimée." },
    mast: { name: "Mât antenne longue portée", desc: "Mât télescopique avec antenne directive 868 MHz, déployé pour appeler l'équipe de soutien lors d'une extraction héliportée." }
  };

  function qxSvg() {
    const leg = (k, far) => `<g class="qx-leg${far ? " is-far" : ""}" data-leg="${k}"><path class="qx-l1"/><path class="qx-l2"/><circle class="qx-knee" r="7"/><circle class="qx-hip" r="6"/><rect class="qx-foot" width="18" height="5" rx="2"/><line class="qx-band" /></g>`;
    const cells = Array.from({ length: 6 }, (_, i) => `<rect class="qx-cell" x="${198 + i * 11}" y="158" width="9" height="20" rx="1.5"/>`).join("");
    const ribs = Array.from({ length: 7 }, (_, i) => `<line class="qx-rib" x1="${25 + i * 25}" y1="0" x2="${25 + i * 25}" y2="6"/>`).join("");
    const grille = Array.from({ length: 5 }, (_, i) => `<line class="qx-panel" x1="238" y1="${150 + i * 4}" x2="266" y2="${150 + i * 4}"/>`).join("");
    return `
<svg class="qx-svg" viewBox="40 -80 560 400" role="img" aria-label="Vue latérale démontable du QrX16, robot-araignée">
 <defs><linearGradient id="qx-g-hull" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#47546a"/><stop offset="1" stop-color="#1b212b"/></linearGradient></defs>
 <g><line class="qx-ground-line" x1="20" y1="300" x2="620" y2="300"/>
  ${Array.from({ length: 30 }, (_, i) => `<line class="qx-ground-hatch" x1="${30 + i * 20}" y1="300" x2="${20 + i * 20}" y2="310"/>`).join("")}</g>

 <g class="qx-part" data-part="legs" tabindex="0" style="--dx:35;--dy:40">${leg("ff", true)}${leg("fr", true)}</g>

 <g class="qx-part" data-part="battery" tabindex="0" style="--dx:0;--dy:30"><g class="qx-bob">
  <rect class="qx-dark" x="194" y="154" width="74" height="28" rx="3"/>${cells}</g><text class="qx-lbl" x="196" y="215">Batterie</text></g>

 <g class="qx-part" data-part="core" tabindex="0" style="--dx:0;--dy:-20"><g class="qx-bob">
  <rect class="qx-core" x="196" y="128" width="70" height="20" rx="3"/>
  <rect class="qx-chip" x="203" y="133" width="20" height="10"/><rect class="qx-chip" x="228" y="133" width="12" height="10"/>
  <circle class="qx-led" cx="248" cy="138" r="2.5"/><circle class="qx-led" cx="256" cy="138" r="2.5"/></g>
  <text class="qx-lbl" x="196" y="112">Calculateur</text></g>

 <g class="qx-part" data-part="stretcher" tabindex="0" style="--dx:90;--dy:25">
  <g id="qx-str"><rect class="qx-ramp-body" x="0" y="0" width="200" height="6" rx="2"/>${ribs}
   <circle class="qx-roller" cx="30" cy="10" r="4"/><circle class="qx-roller" cx="170" cy="10" r="4"/><rect class="qx-roller" x="194" y="-3" width="8" height="12" rx="2"/></g>
  <text class="qx-lbl" x="400" y="335">Brancard</text></g>

 <g class="qx-part" data-part="hull" tabindex="0" style="--dx:0;--dy:-60"><g class="qx-bob">
  <rect class="qx-hull-f" x="180" y="120" width="100" height="70" rx="9"/>
  <path class="qx-edge" d="M189 121 L271 121"/>
  <path class="qx-panel" d="M180 150 L280 150 M262 121 L262 190"/>${grille}
  <path d="M242 132 l6 9 l6 -9" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linejoin="round"/>
  <circle class="qx-pod" cx="202" cy="174" r="12"/><circle class="qx-pod" cx="232" cy="174" r="12"/>
  <circle class="qx-led" cx="202" cy="174" r="4"/><circle class="qx-led" cx="232" cy="174" r="4"/>
  <circle id="qx-beacon" class="qx-beacon" cx="196" cy="117" r="4" style="opacity:0"/></g>
  <text class="qx-lbl" x="200" y="66">Caisson</text></g>

 <g class="qx-part" data-part="sensor" tabindex="0" style="--dx:-70;--dy:-15"><g class="qx-bob">
  <rect class="qx-hull2" x="156" y="128" width="26" height="38" rx="6"/>
  <circle id="qx-eye" class="qx-eye" cx="164" cy="146" r="7"/>
  <rect class="qx-visor" x="160" y="132" width="8" height="3" rx="1"/><rect class="qx-visor" x="160" y="158" width="8" height="3" rx="1"/></g>
  <text class="qx-lbl" x="110" y="110">Capteurs</text></g>

 <g class="qx-part" data-part="winch" tabindex="0" style="--dx:60;--dy:-30"><g class="qx-bob">
  <rect class="qx-metal" x="278" y="138" width="14" height="26" rx="3"/><circle class="qx-led" cx="285" cy="151" r="4"/></g>
  <text class="qx-lbl" x="300" y="110">Treuil</text></g>

 <g class="qx-part" data-part="legs" tabindex="0" style="--dx:-35;--dy:40">${leg("nf", false)}${leg("nr", false)}</g>

 <g class="qx-part" data-part="mast" tabindex="0" style="--dx:0;--dy:-80"><g class="qx-bob">
  <rect class="qx-metal" x="216" y="114" width="28" height="6" rx="2"/>
  <rect id="qx-m1" class="qx-metal"/><rect id="qx-m2" class="qx-metal"/><rect id="qx-m3" class="qx-metal"/>
  <g id="qx-mast-head" class="qx-mast-head">
   <line x1="-30" y1="0" x2="30" y2="0"/><line x1="-30" y1="-16" x2="-30" y2="16"/><line x1="-14" y1="-13" x2="-14" y2="13"/>
   <line x1="2" y1="-11" x2="2" y2="11"/><line x1="18" y1="-8" x2="18" y2="8"/>
   <g id="qx-arcs"><path class="qx-arc" d="M38 -10 Q50 0 38 10"/><path class="qx-arc" d="M46 -18 Q66 0 46 18"/><path class="qx-arc" d="M54 -26 Q82 0 54 26"/></g>
  </g></g><text class="qx-lbl" x="120" y="20">Mât antenne</text></g>

 <g class="qx-part" data-part="arms" tabindex="0" style="--dx:40;--dy:-40">
  <path id="qx-far-arm" class="qx-arm2 is-far"/>
  <path id="qx-a1" class="qx-arm1"/><path id="qx-a2" class="qx-arm2"/>
  <circle id="qx-elbow" class="qx-knee" r="7"/><circle id="qx-shoulder" class="qx-pod" r="9"/>
  <g id="qx-claw"><line class="qx-claw-l" id="qx-c1"/><line class="qx-claw-l" id="qx-c2"/></g>
  <text class="qx-lbl" x="330" y="-5">Bras</text></g>

 <g class="qx-part" data-part="hook" tabindex="0" style="--dx:70;--dy:-15">
  <g id="qx-hook"><ellipse class="qx-hook-p" cx="0" cy="9" rx="5" ry="9"/><line class="qx-hook-p" x1="-5" y1="5" x2="5" y2="5"/></g>
  <text class="qx-lbl" x="380" y="40">Crochet</text></g>

 <g id="qx-dyn">
  <line id="qx-cable" class="qx-cable" x1="0" y1="0" x2="0" y2="0" style="display:none"/>
  <g id="qx-victim" style="display:none" transform="translate(352 284)">
   <rect class="qx-blanket" x="-45" y="-5" width="90" height="10" rx="5"/><circle class="qx-skin" cx="-51" cy="-2" r="6"/>
   <line class="qx-strap" x1="-8" y1="-5" x2="-8" y2="5"/><line class="qx-strap" x1="18" y1="-5" x2="18" y2="5"/>
   <circle class="qx-ring" cx="-28" cy="-7" r="2.6"/></g>
 </g>
</svg>`;
  }

  function injectQrx() {
    const card = $("qrx16-card");
    if (!card || card.querySelector(".qx-studio")) return;
    const top = card.querySelector(".card-top");
    const studio = document.createElement("div");
    studio.className = "qx-studio";
    studio.innerHTML = `
      <div class="qx-toolbar">
        <button type="button" class="btn-tactical" id="qx-btn-explode">🔧 Démonter</button>
        <label class="qx-slider">Vue éclatée <input type="range" id="qx-explode" min="0" max="100" value="0" aria-label="Niveau de démontage" /></label>
      </div>
      <div class="qx-stage">${qxSvg()}</div>
      <div class="qx-phase" aria-live="polite"><strong id="qx-phase-label"></strong><ol class="qx-dots" id="qx-dots"></ol></div>
      <p class="qx-link" id="qx-link"></p>
      <div class="qx-gauges">
        ${[["o", "Ancrage pattes"], ["s", "Brancard"], ["a", "Bras"], ["v", "Crochet / câble"], ["m", "Mât antenne"]].map(([k, l]) =>
          `<div class="qx-gauge"><span>${l}</span><div class="progress-track"><div class="progress-fill" id="qx-g-${k}" style="width:0%"></div></div></div>`).join("")}
      </div>
      <div class="qx-chips" id="qx-chips" role="group" aria-label="Composants du QrX16"></div>
      <div class="qx-inspect" id="qx-inspect"></div>
      <div class="qx-manual" role="group" aria-label="Test manuel des mécanismes">
        <button type="button" class="btn-tactical" data-qx-man="o">Ancrage</button>
        <button type="button" class="btn-tactical" data-qx-man="s">Brancard</button>
        <button type="button" class="btn-tactical" data-qx-man="a">Bras</button>
        <button type="button" class="btn-tactical" data-qx-man="m">Mât</button>
      </div>`;
    top.insertAdjacentElement("afterend", studio);

    const svg = studio.querySelector(".qx-svg");
    const LEGS = { nf: { hx: 200, stand: 152, anc: 105, ph: 0, sg: 1 }, ff: { hx: 214, stand: 170, anc: 128, ph: Math.PI, sg: 1 },
                   nr: { hx: 262, stand: 285, anc: 268, ph: Math.PI, sg: -1 }, fr: { hx: 276, stand: 300, anc: 286, ph: 0, sg: -1 } };
    QX.el = {
      svg,
      bobs: [...svg.querySelectorAll(".qx-bob")],
      legs: [...svg.querySelectorAll(".qx-leg")].map((g) => ({
        l1: g.querySelector(".qx-l1"), l2: g.querySelector(".qx-l2"), knee: g.querySelector(".qx-knee"),
        hip: g.querySelector(".qx-hip"), foot: g.querySelector(".qx-foot"), ...LEGS[g.dataset.leg]
      })),
      a1: $("qx-a1"), a2: $("qx-a2"), far: $("qx-far-arm"), elbow: $("qx-elbow"), shoulder: $("qx-shoulder"),
      claw: $("qx-claw"), c1: $("qx-c1"), c2: $("qx-c2"), hook: $("qx-hook"),
      str: $("qx-str"), m1: $("qx-m1"), m2: $("qx-m2"), m3: $("qx-m3"),
      head: $("qx-mast-head"), arcs: [...svg.querySelectorAll("#qx-arcs path")],
      victim: $("qx-victim"), cable: $("qx-cable"), beacon: $("qx-beacon"), eye: $("qx-eye"),
      cells: [...svg.querySelectorAll(".qx-cell")],
      leds: [...svg.querySelectorAll('[data-part="core"] .qx-led')]
    };

    $("qx-chips").innerHTML = Object.keys(QX_PARTS).map((id) => `<button type="button" class="choice-btn" data-qx-part="${id}">${QX_PARTS[id].name}</button>`).join("");
    $("qx-chips").addEventListener("click", (e) => { const b = e.target.closest("[data-qx-part]"); if (b) selectPart(b.dataset.qxPart); });
    svg.addEventListener("click", (e) => { const p = e.target.closest(".qx-part"); if (p) selectPart(p.dataset.part); });
    svg.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && e.target.dataset && e.target.dataset.part) { e.preventDefault(); selectPart(e.target.dataset.part); }
    });

    $("qx-explode").addEventListener("input", (e) => { QX.explTarget = Number(e.target.value) / 100; });
    $("qx-btn-explode").addEventListener("click", () => {
      QX.explTarget = QX.explTarget > 0.5 ? 0 : 1;
      $("qx-explode").value = String(QX.explTarget * 100);
    });

    studio.querySelector(".qx-manual").addEventListener("click", (e) => {
      const b = e.target.closest("[data-qx-man]");
      if (!b || QX.phase !== "idle") return;
      const k = b.dataset.qxMan;
      QX.manual[k] = QX.manual[k] ? 0 : 1;
      toast(`QrX16 · test ${b.textContent.trim().toLowerCase()} : ${QX.manual[k] ? "activé" : "rentré"}`);
    });

    selectPart("hull");
    buildDots();
  }

  function selectPart(id) {
    QX.selected = id;
    document.querySelectorAll("#qrx16-card .qx-part").forEach((p) => p.classList.toggle("is-sel", p.dataset.part === id));
    document.querySelectorAll("#qx-chips [data-qx-part]").forEach((b) => b.classList.toggle("is-active", b.dataset.qxPart === id));
    updateQxInfo();
  }

  const LINK_TXT = {
    idle: "mât rentré", deploy: "extension du mât", search: "recherche du relais",
    tx: "appel en émission", ack: "liaison établie · accusé reçu"
  };

  function partStatus(id) {
    const q = sim().robots.qrx16;
    const pct = (v) => Math.round(v * 100);
    const c = QX.cur;
    switch (id) {
      case "battery": return { lv: q.battery < 25 ? "danger" : q.battery < 50 ? "warn" : "ok", text: `${Math.round(q.battery)} % de charge` };
      case "legs": return { lv: q.motorTemp > 70 ? "danger" : q.motorTemp > 55 ? "warn" : "ok", text: `${c.o > 0.95 ? "Ancrées au sol" : QX.walk ? "En marche" : "Debout"} · articulations à ${q.motorTemp} °C` };
      case "arms": return { lv: "ok", text: c.a > 0.95 ? "Tendu vers la victime" : c.a > 0.05 ? `En mouvement ${pct(c.a)} %` : "Rentrés" };
      case "hook": return { lv: "ok", text: QX.victim && c.v > 0.95 ? "Clipsé sur le harnais" : "Libre" };
      case "stretcher": return { lv: "ok", text: c.s > 0.95 ? (QX.victim ? "Déployé · patient dessus" : "Déployé") : c.s > 0.05 ? "En déploiement" : "Plié à l'arrière" };
      case "winch": return { lv: "ok", text: QX.victim && c.v > 0.02 ? "Câble sous tension" : "Au repos" };
      case "mast": return { lv: "ok", text: c.m > 0.95 ? "Déployé · " + LINK_TXT[QX.link] : c.m > 0.05 ? "En extension" : "Rentré" };
      case "core": return { lv: "ok", text: `${38 + Math.round(q.motorTemp / 8)} °C · séquence : ${QX.phase}` };
      case "sensor": return { lv: "ok", text: "Œil actif · lidar + IR" };
      default: return { lv: "ok", text: "Intègre" };
    }
  }

  function updateQxInfo() {
    const id = QX.selected;
    if (!id || !$("qx-inspect")) return;
    const p = QX_PARTS[id];
    const st = partStatus(id);
    const box = $("qx-inspect");
    box.className = `qx-inspect is-lv-${st.lv}`;
    box.innerHTML = `<strong>${p.name} · ${esc(st.text)}</strong><p>${p.desc}</p>`;
    document.querySelectorAll("#qx-chips [data-qx-part]").forEach((b) => {
      const l = partStatus(b.dataset.qxPart).lv;
      b.classList.toggle("is-lv-warn", l === "warn");
      b.classList.toggle("is-lv-danger", l === "danger");
    });
  }

  function buildDots() {
    const ol = $("qx-dots");
    if (!ol) return;
    ol.innerHTML = QX.seq ? QX.seq.steps.map((s) => `<li>${esc(s.label)}</li>`).join("") : "";
    updateDots();
  }
  function updateDots() {
    const ol = $("qx-dots");
    if (!ol || !QX.seq) return;
    [...ol.children].forEach((li, i) => {
      li.classList.toggle("is-done", i < QX.seq.i);
      li.classList.toggle("is-current", i === QX.seq.i);
    });
  }

  /* ---------- Animation & rendu QrX16 ---------- */
  function approach(cur, tgt, dt, rate) { return cur + (tgt - cur) * (1 - Math.exp(-dt * rate)); }

  // Cinématique inverse à deux segments : renvoie le coude et le point atteint
  function ik(hx, hy, fx, fy, l1, l2, sg) {
    const dx = fx - hx, dy = fy - hy;
    const d = clamp(Math.hypot(dx, dy), Math.abs(l1 - l2) + 0.5, l1 + l2 - 0.5);
    const a = Math.atan2(dy, dx);
    const A = Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
    const ang = a + sg * A;
    return { kx: hx + Math.cos(ang) * l1, ky: hy + Math.sin(ang) * l1, fx: hx + Math.cos(a) * d, fy: hy + Math.sin(a) * d };
  }

  function stepQx(dt, now) {
    const s = sim();
    if (!s) return;
    const q = s.robots.qrx16;

    if (q.mode !== QX.prevMode) {
      const was = QX.prevMode;
      QX.prevMode = q.mode;
      if (q.mode === "extract-heli" || q.mode === "extract-camp") startExtraction(q.mode);
      else if (was.startsWith("extract") && QX.phase === "drive" && q.extractProgress >= 1) startArrival(was);
      else if (was.startsWith("extract")) cancelToIdle();
    }

    if (QX.seq && now >= QX.stepEnd) nextStep();

    const t = QX.tgt;
    if (!QX.seq && QX.phase === "idle") { t.o = QX.manual.o; t.s = QX.manual.s; t.a = QX.manual.a; t.m = QX.manual.m; t.v = 0; }

    const c = QX.cur;
    c.o = approach(c.o, t.o, dt, 2.5);
    c.s = approach(c.s, t.s, dt, 2.5);
    c.a = approach(c.a, t.a, dt, 2.2);
    c.v = approach(c.v, t.v, dt, 3);
    c.m = approach(c.m, t.m, dt, 2.2);
    c.expl = approach(c.expl, QX.explTarget, dt, 5);

    QX.walk = QX.phase === "drive" ? 6 : q.mode === "follow" || q.mode === "recall" ? 2.5 : 0;
    c.gait = (c.gait + QX.walk * dt) % (Math.PI * 2);
  }

  const RING = { x: 324, y: 277 };

  function renderQx(now) {
    const e = QX.el;
    if (!e) return;
    const c = QX.cur;
    e.svg.style.setProperty("--e", c.expl.toFixed(3));

    const bob = QX.walk ? 2.5 * Math.sin(c.gait * 2) : 0;
    const dy = 45 * c.o + bob;
    e.bobs.forEach((g) => g.setAttribute("transform", `translate(0 ${dy.toFixed(1)})`));
    const by = 120 + dy, hipY = by + 62;

    // Pattes : cinématique inverse, démarche en diagonale
    e.legs.forEach((L) => {
      let fx = L.stand + (L.anc - L.stand) * c.o, fy = 300;
      if (QX.walk && c.o < 0.2) { const ph = c.gait + L.ph; fx -= 18 * Math.cos(ph); fy -= 12 * Math.max(0, Math.sin(ph)); }
      const r = ik(L.hx, hipY, fx, fy, 70, 85, L.sg);
      L.l1.setAttribute("d", `M${L.hx} ${hipY.toFixed(1)}L${r.kx.toFixed(1)} ${r.ky.toFixed(1)}`);
      L.l2.setAttribute("d", `M${r.kx.toFixed(1)} ${r.ky.toFixed(1)}L${r.fx.toFixed(1)} ${r.fy.toFixed(1)}`);
      L.knee.setAttribute("cx", r.kx.toFixed(1)); L.knee.setAttribute("cy", r.ky.toFixed(1));
      L.hip.setAttribute("cx", L.hx); L.hip.setAttribute("cy", hipY.toFixed(1));
      L.foot.setAttribute("x", (r.fx - 9).toFixed(1)); L.foot.setAttribute("y", (r.fy - 2).toFixed(1));
    });

    // Bras principal : IR entre la pose rangée (levé) et l'anneau du harnais
    const sh = { x: 258, y: by + 8 };
    const stow = { x: sh.x - 45, y: sh.y - 85 };
    const k = smooth(0, 1, c.a);
    const A = ik(sh.x, sh.y, stow.x + (RING.x - stow.x) * k, stow.y + (RING.y - stow.y) * k, 65, 65, -1);
    e.a1.setAttribute("d", `M${sh.x} ${sh.y.toFixed(1)}L${A.kx.toFixed(1)} ${A.ky.toFixed(1)}`);
    e.a2.setAttribute("d", `M${A.kx.toFixed(1)} ${A.ky.toFixed(1)}L${A.fx.toFixed(1)} ${A.fy.toFixed(1)}`);
    e.elbow.setAttribute("cx", A.kx.toFixed(1)); e.elbow.setAttribute("cy", A.ky.toFixed(1));
    e.shoulder.setAttribute("cx", sh.x); e.shoulder.setAttribute("cy", sh.y.toFixed(1));
    const dir = Math.atan2(A.fy - A.ky, A.fx - A.kx);
    const open = c.a > 0.05 && c.v < 0.5 ? 0.55 : 0.12;
    e.claw.setAttribute("transform", `translate(${A.fx.toFixed(1)} ${A.fy.toFixed(1)}) rotate(${(dir * 57.2958).toFixed(1)})`);
    e.c1.setAttribute("x2", (14 * Math.cos(open)).toFixed(1)); e.c1.setAttribute("y2", (14 * Math.sin(open)).toFixed(1));
    e.c2.setAttribute("x2", (14 * Math.cos(open)).toFixed(1)); e.c2.setAttribute("y2", (-14 * Math.sin(open)).toFixed(1));
    // Second bras (côté éloigné) : reste levé
    const sh2 = { x: 240, y: by + 8 };
    const F = ik(sh2.x, sh2.y, sh2.x - 70, sh2.y - 78, 65, 65, -1);
    e.far.setAttribute("d", `M${sh2.x} ${sh2.y.toFixed(1)}L${F.kx.toFixed(1)} ${F.ky.toFixed(1)}L${F.fx.toFixed(1)} ${F.fy.toFixed(1)}`);

    // Brancard télescopique au sol
    e.str.setAttribute("transform", `translate(284 288) scale(${(0.04 + 0.96 * c.s).toFixed(3)} 1)`);

    // Mât télescopique sur le dos
    const h = 6 + 104 * c.m;
    [[e.m1, 9, 0.45], [e.m2, 6.5, 0.75], [e.m3, 4, 1]].forEach(([r, w, f]) => {
      r.setAttribute("x", (230 - w / 2).toFixed(1)); r.setAttribute("width", w);
      r.setAttribute("height", (h * f).toFixed(1)); r.setAttribute("y", (114 - h * f).toFixed(1));
    });
    e.head.setAttribute("transform", `translate(230 ${(114 - h).toFixed(1)}) scale(${(0.3 + 0.7 * c.m).toFixed(3)})`);
    e.head.style.opacity = c.m > 0.04 ? 1 : 0;
    const linkOn = c.m > 0.95 && (QX.link === "tx" || QX.link === "ack");
    e.arcs.forEach((a, i) => { a.style.opacity = linkOn ? (0.25 + 0.75 * Math.max(0, Math.sin(now / 160 - i * 0.9))).toFixed(2) : 0; });

    e.beacon.style.opacity = QX.beacon ? (Math.sin(now / 120) > 0 ? 1 : 0.15) : 0;
    e.eye.style.opacity = (0.65 + 0.35 * Math.sin(now / 400)).toFixed(2);

    const q = sim().robots.qrx16;
    const lit = Math.round((q.battery / 100) * e.cells.length);
    const lvc = q.battery < 25 ? "is-danger" : q.battery < 50 ? "is-warn" : "";
    e.cells.forEach((cell, i) => { cell.setAttribute("class", `qx-cell ${i < lit ? lvc : "is-off"}`); });
    e.leds.forEach((l, i) => { l.style.opacity = Math.sin(now / 250 + i * 1.7) > -0.2 ? 1 : 0.25; });

    // Victime, crochet et câble
    const vis = QX.victim && c.s > 0.85 && c.expl < 0.5;
    e.victim.style.display = vis ? "" : "none";
    const clipped = QX.victim && c.v > 0.02;
    const hx = clipped ? RING.x : A.fx, hy = clipped ? RING.y : A.fy;
    e.hook.setAttribute("transform", `translate(${hx.toFixed(1)} ${hy.toFixed(1)})`);
    const cableOn = vis && clipped;
    e.cable.style.display = cableOn ? "" : "none";
    if (cableOn) {
      e.cable.setAttribute("x1", 285); e.cable.setAttribute("y1", (151 + dy).toFixed(1));
      e.cable.setAttribute("x2", hx.toFixed(1)); e.cable.setAttribute("y2", (hy + 2).toFixed(1));
      e.cable.style.opacity = c.v.toFixed(2);
    }
  }

  function updateQxHud() {
    if (!$("qx-phase-label")) return;
    $("qx-phase-label").textContent = QX.label;
    $("qx-link").textContent = QX.link === "idle" && QX.cur.m < 0.05 ? "" : `📡 Liaison longue portée : ${LINK_TXT[QX.link]}`;
    [["o", QX.cur.o], ["s", QX.cur.s], ["a", QX.cur.a], ["v", QX.cur.v], ["m", QX.cur.m]].forEach(([k, v]) => {
      const el = $(`qx-g-${k}`);
      if (el) el.style.width = `${Math.round(v * 100)}%`;
    });
    document.querySelectorAll("[data-qx-man]").forEach((b) => {
      b.disabled = QX.phase !== "idle";
      b.classList.toggle("is-active", !!QX.manual[b.dataset.qxMan]);
    });
    updateQxInfo();
  }

  /* =======================================================
     3. CH2019 : COMPOSANTS D'ANTENNE
     ======================================================= */
  const ANT = { faults: {}, selected: "radome", testing: null };

  const ANT_DEFS = [
    { id: "radome", name: "Radôme & élément rayonnant", desc: "Protège l'antenne du sable. Le vent fort et l'abrasion réduisent le gain." },
    { id: "mast", name: "Mât télescopique & haubans", desc: "Maintient l'antenne à 4 m. Les rafales augmentent la contrainte sur les trois haubans." },
    { id: "rotator", name: "Rotateur d'azimut", desc: "Oriente l'antenne vers le relais ou la zone de ronde." },
    { id: "lna", name: "Préampli LNA & filtre", desc: "Amplifie le signal faible. Un facteur de bruit élevé réduit la portée." },
    { id: "radio", name: "Module radio 868 MHz / 2,4 GHz", desc: "Liaison avec le camp, QrX16 et Star Command. Le niveau reçu (RSSI) indique la qualité du lien." },
    { id: "coax", name: "Câble coaxial & connecteur BNC", desc: "Relie la radio à l'antenne. Un ROS élevé signale un câble pincé ou un connecteur oxydé." },
    { id: "power", name: "Alimentation & batterie", desc: "Batterie de la sentinelle rechargée par le panneau solaire." },
    { id: "ir", name: "Capteur infrarouge", desc: "Détection thermique des serpents et des animaux dans le périmètre." }
  ];

  function antState() {
    const s = sim();
    const ch = s.robots.ch2019;
    const wind = (s.weather && s.weather.windSpeed) || 0;
    const t = Date.now() / 1000;
    const wob = (k) => Math.sin(t / 3 + k) * 0.5;
    const F = ANT.faults;
    const bearing = Math.round(((ch.angle * 180) / Math.PI + 90 + 360) % 360);
    const windLoad = clamp(wind / 90, 0, 1);

    const mk = (id, h, metric) => {
      const hh = Math.round(clamp(h, 0, 100));
      return { id, h: hh, lv: lvOf(hh), metric, fault: !!F[id] };
    };
    const rssi = F.radio ? -101 : Math.round(-62 - windLoad * 8 + wob(1) * 2);
    const swr = F.coax ? 3.8 : +(1.3 + wob(2) * 0.05 + windLoad * 0.15).toFixed(2);
    const nf = F.lna ? 4.9 : +(1.4 + wob(3) * 0.05).toFixed(2);
    return [
      mk("radome", F.radome ? 32 : 100 - Math.max(0, wind - 55) * 1.6, `Gain ${(8.5 - (F.radome ? 4 : Math.max(0, wind - 55) * 0.05)).toFixed(1)} dBi`),
      mk("mast", F.mast ? 30 : 100 - Math.max(0, wind - 40) * 1.4, `Contrainte ${Math.round(windLoad * 100 + (F.mast ? 40 : 0))} %`),
      mk("rotator", F.rotator ? 18 : 100, F.rotator ? "Bloqué" : ch.patrolling ? `Azimut ${bearing}°` : "À l'arrêt"),
      mk("lna", F.lna ? 28 : 100 - (nf - 1.4) * 10, `NF ${nf} dB`),
      mk("radio", F.radio ? 5 : 100 - Math.max(0, -rssi - 62) * 2.4, `${rssi} dBm`),
      mk("coax", F.coax ? 22 : 100 - (swr - 1.3) * 40, `ROS ${swr}:1`),
      mk("power", F.power ? 12 : ch.battery, `${ch.battery} % · ${(11 + ch.battery * 0.02).toFixed(1)} V`),
      mk("ir", F.ir ? 30 : 100, F.ir ? "Aveugle" : ch.status === "deterrent" ? "Émission" : "Veille 8–14 µm")
    ];
  }

  const ANT_SVG = `
<svg class="ant-svg" viewBox="0 0 220 300" role="img" aria-label="Schéma de l'antenne de la sentinelle CH2019">
 <line class="ant-ground" x1="10" y1="282" x2="210" y2="282"/>
 <path class="ant-guy" d="M110 150 L40 282 M110 150 L180 282"/>
 <g id="ant-waves" class="ant-wave-g"><path class="ant-wave" d="M148 44 Q160 56 148 68"/><path class="ant-wave" d="M158 36 Q176 56 158 76"/><path class="ant-wave" d="M68 44 Q56 56 68 68"/><path class="ant-wave" d="M58 36 Q40 56 58 76"/></g>
 <rect class="ant-c" data-comp="mast" x="107" y="82" width="6" height="150"/>
 <path class="ant-line" data-comp="coax" d="M118 232 L118 90 L112 84"/>
 <rect class="ant-c" data-comp="rotator" x="98" y="68" width="24" height="14" rx="2"/>
 <path class="ant-c" data-comp="radome" d="M80 68 A30 30 0 0 1 140 68 Z"/>
 <rect class="ant-c" data-comp="lna" x="122" y="104" width="18" height="12" rx="2"/>
 <line class="ant-guy" x1="113" y1="140" x2="140" y2="140"/>
 <circle class="ant-c" data-comp="ir" cx="148" cy="140" r="9"/>
 <rect class="ant-c" data-comp="radio" x="86" y="236" width="48" height="26" rx="3"/>
 <rect class="ant-c" data-comp="power" x="96" y="264" width="28" height="14" rx="2"/>
 <rect class="ant-c" data-comp="power" x="24" y="262" width="50" height="7" transform="rotate(-16 24 262)"/>
 <text x="110" y="298" text-anchor="middle" font-size="10" font-weight="800" fill="currentColor" opacity=".6">CH2019 · antenne</text>
</svg>`;

  function injectAntenna() {
    if ($("ch-antenna-card")) return;
    const grid = document.querySelector(".robots-grid");
    if (!grid) return;
    const card = document.createElement("article");
    card.className = "card";
    card.id = "ch-antenna-card";
    card.innerHTML = `
      <div class="card-top">
        <div><span class="mini-kicker">SENTINELLE CH2019 · LIAISON RADIO</span><h3>Antenne · état des composants</h3></div>
        <span class="badge badge-ok" id="ant-badge">NOMINALE</span>
      </div>
      <div class="ant-wrap">
        ${ANT_SVG}
        <div>
          <div class="ant-list" id="ant-list"></div>
          <div class="ch-detail" id="ant-detail" style="margin-top:8px"></div>
        </div>
      </div>
      <div class="ant-actions">
        <button type="button" class="btn-tactical btn-primary" id="ant-test">🔍 Test complet</button>
        <button type="button" class="btn-tactical" id="ant-fault">⚠ Simuler une panne</button>
        <button type="button" class="btn-tactical" id="ant-reset">🔧 Réparer tout</button>
      </div>`;
    grid.insertAdjacentElement("afterend", card);

    $("ant-list").innerHTML = ANT_DEFS.map((d) => `
      <button type="button" class="ant-row" data-ant="${d.id}"><i></i><b>${d.name}</b><small data-m></small>
        <div class="progress-track"><div class="progress-fill" data-bar style="width:100%"></div></div></button>`).join("");
    $("ant-list").addEventListener("click", (e) => { const r = e.target.closest("[data-ant]"); if (r) selectAnt(r.dataset.ant); });
    card.querySelector(".ant-svg").addEventListener("click", (e) => { const c = e.target.closest("[data-comp]"); if (c) selectAnt(c.dataset.comp); });

    $("ant-test").addEventListener("click", runAntTest);
    $("ant-fault").addEventListener("click", () => {
      const free = ANT_DEFS.filter((d) => !ANT.faults[d.id]);
      if (!free.length) return;
      const pick = free[Math.floor(Math.random() * free.length)];
      ANT.faults[pick.id] = true;
      selectAnt(pick.id);
      log("danger", "CH2019 · ANTENNE", `Panne détectée : ${pick.name}`, "Lancez un test complet puis une intervention sur site.");
      toast(`Antenne : panne simulée (${pick.name})`, "danger");
    });
    $("ant-reset").addEventListener("click", () => {
      if (!Object.keys(ANT.faults).length) return;
      ANT.faults = {};
      log("ok", "CH2019 · ANTENNE", "Maintenance effectuée", "Tous les composants de l'antenne sont revenus à l'état nominal.");
      toast("Antenne : composants réparés");
    });
    selectAnt("radome");
  }

  function selectAnt(id) { ANT.selected = id; renderAntenna(); }

  function runAntTest() {
    if (ANT.testing) return;
    ANT.testing = { i: 0, until: performance.now() + 450 };
    log("warn", "CH2019 · ANTENNE", "Test complet lancé", "Contrôle séquentiel des 8 composants.");
  }

  function renderAntenna() {
    const list = $("ant-list");
    if (!list) return;
    const comps = antState();
    const now = performance.now();
    if (ANT.testing && now >= ANT.testing.until) {
      ANT.testing.i++;
      ANT.testing.until = now + 450;
      if (ANT.testing.i >= comps.length) {
        ANT.testing = null;
        const bad = comps.filter((c) => c.lv !== "ok");
        log(bad.length ? "warn" : "ok", "CH2019 · ANTENNE", bad.length ? `Test terminé : ${bad.length} anomalie(s)` : "Test terminé : tout est nominal",
          bad.length ? bad.map((c) => ANT_DEFS.find((d) => d.id === c.id).name).join(", ") : "8 composants sur 8 conformes.");
      }
    }
    comps.forEach((c) => {
      const row = list.querySelector(`[data-ant="${c.id}"]`);
      const testing = ANT.testing && comps[ANT.testing.i] && comps[ANT.testing.i].id === c.id;
      row.className = `ant-row lv-${c.lv}${ANT.selected === c.id ? " is-sel" : ""}${testing ? " is-testing" : ""}`;
      row.querySelector("[data-m]").textContent = testing ? "TEST…" : c.metric;
      const bar = row.querySelector("[data-bar]");
      bar.style.width = `${c.h}%`;
      bar.className = `progress-fill${c.lv === "danger" ? " is-danger-fill" : ""}`;
    });
    document.querySelectorAll("#ch-antenna-card [data-comp]").forEach((el) => {
      const c = comps.find((x) => x.id === el.dataset.comp);
      const base = el.classList.contains("ant-line") ? "ant-line" : "ant-c";
      el.setAttribute("class", `${base} lv-${c.lv}${ANT.selected === c.id ? " is-sel" : ""}`);
    });
    const worst = comps.some((c) => c.lv === "danger") ? "danger" : comps.some((c) => c.lv === "warn") ? "warn" : "ok";
    const badge = $("ant-badge");
    badge.textContent = { ok: "NOMINALE", warn: "DÉGRADÉE", danger: "PANNE" }[worst];
    badge.className = `badge ${worst === "ok" ? "badge-ok" : worst === "warn" ? "badge-warn" : "badge-danger"}`;
    const waves = $("ant-waves");
    if (waves) waves.style.opacity = worst === "danger" ? 0.1 : (0.5 + 0.5 * Math.sin(Date.now() / 300)).toFixed(2);

    const def = ANT_DEFS.find((d) => d.id === ANT.selected);
    const cs = comps.find((c) => c.id === ANT.selected);
    const det = $("ant-detail");
    det.className = `ch-detail is-lv-${cs.lv}`;
    det.innerHTML = `<strong>${def.name} · ${LV_LABEL[cs.lv]} (${cs.h} %)</strong><p>${cs.metric}${cs.fault ? " · panne injectée" : ""}</p><p>${def.desc}</p>`;
  }

  /* =======================================================
     4. CH2019 : RADAR PÉRIMÉTRIQUE COMPLET
     ======================================================= */
  const RD = {
    zoom: 25, layers: { sweep: true, sectors: true, trail: true, grid: true },
    sweep: 0, trail: [], lastTrail: 0, sel: false, canvas: null, pal: null, palAt: 0, lastContactHtml: ""
  };

  function injectRadar() {
    const card = $("ch2019-card");
    if (!card || card.querySelector(".ch-pro")) return;
    const old = card.querySelector(".ch-radar-frame");
    if (old) old.hidden = true;
    const pro = document.createElement("div");
    pro.className = "ch-pro";
    pro.innerHTML = `
      <div class="ch-pro-canvas-wrap"><canvas id="ch-radar-pro" width="720" height="720" aria-label="Radar périmétrique CH2019, nord en haut"></canvas></div>
      <div class="ch-pro-bar" role="group" aria-label="Options du radar">
        <button type="button" class="choice-btn is-active" data-rd-zoom="25">Portée 25 m</button>
        <button type="button" class="choice-btn" data-rd-zoom="50">Portée 50 m</button>
        <button type="button" class="choice-btn is-active" data-rd-layer="sweep">Balayage</button>
        <button type="button" class="choice-btn is-active" data-rd-layer="sectors">Secteurs</button>
        <button type="button" class="choice-btn is-active" data-rd-layer="trail">Trace</button>
      </div>
      <div class="ch-contacts" id="ch-contacts" aria-live="polite"></div>`;
    (old || card.querySelector(".card-top")).insertAdjacentElement("afterend", pro);
    RD.canvas = $("ch-radar-pro");

    pro.addEventListener("click", (e) => {
      const z = e.target.closest("[data-rd-zoom]");
      const l = e.target.closest("[data-rd-layer]");
      if (z) {
        RD.zoom = Number(z.dataset.rdZoom);
        pro.querySelectorAll("[data-rd-zoom]").forEach((b) => b.classList.toggle("is-active", b === z));
      } else if (l) {
        const k = l.dataset.rdLayer;
        RD.layers[k] = !RD.layers[k];
        l.classList.toggle("is-active", RD.layers[k]);
      }
    });
    RD.canvas.addEventListener("click", (e) => {
      const ch = sim().robots.ch2019;
      if (!ch.threat) { RD.sel = false; return; }
      const rect = RD.canvas.getBoundingClientRect();
      const px = ((e.clientX - rect.left) / rect.width) * 360;
      const py = ((e.clientY - rect.top) / rect.height) * 360;
      const p = threatPos(ch.threat);
      RD.sel = Math.hypot(px - p.x, py - p.y) < 26;
    });
    $("ch-contacts").addEventListener("click", (e) => {
      if (e.target.closest("[data-rd-deter]")) {
        const repelled = sim().activateCh2019Deterrent();
        toast(repelled ? "Serpent repoussé hors périmètre !" : "Impulsion dissuasive CH2019 émise");
        if (typeof renderRobotsScreen === "function") renderRobotsScreen();
      } else if (e.target.closest("[data-rd-ack]")) {
        sim().clearActiveAlert();
        if (typeof renderRobotsScreen === "function") renderRobotsScreen();
      }
    });
  }

  const CX = 180, CY = 180, RR = 150;
  const mpx = () => RR / RD.zoom;
  const bearingOf = (ang) => (((ang * 180) / Math.PI + 90) % 360 + 360) % 360;
  const angOfBearing = (b) => ((b - 90) * Math.PI) / 180;
  function threatPos(t) {
    const d = Math.min(t.distM, RD.zoom) * mpx();
    return { x: CX + Math.cos(t.angle) * d, y: CY + Math.sin(t.angle) * d };
  }

  function palette() {
    const now = performance.now();
    if (RD.pal && now - RD.palAt < 1000) return RD.pal;
    const cs = getComputedStyle(document.documentElement);
    const g = (n, f) => cs.getPropertyValue(n).trim() || f;
    RD.pal = {
      bg: g("--radar-bg", "#080c12"), grid: g("--radar-grid", "#263241"), cyan: g("--cyan", "#38bdf8"),
      ok: g("--ok", "#22c55e"), warn: g("--warn", "#f59e0b"), danger: g("--danger", "#ef4444"),
      text: g("--text-secondary", "#94a3b8")
    };
    RD.palAt = now;
    return RD.pal;
  }

  function drawRadar(dt, now) {
    const cv = RD.canvas;
    if (!cv) return;
    const size = Math.round((cv.clientWidth || 360) * Math.min(2, window.devicePixelRatio || 1));
    if (cv.width !== size) { cv.width = size; cv.height = size; }
    const ctx = cv.getContext("2d");
    const k = cv.width / 360;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    const P = palette();
    const ch = sim().robots.ch2019;
    const m = mpx();

    ctx.clearRect(0, 0, 360, 360);
    ctx.fillStyle = P.bg;
    ctx.fillRect(0, 0, 360, 360);

    RD.sweep = (RD.sweep + dt * (reduced ? 0.4 : 1.25)) % (Math.PI * 2);

    const chBearing = bearingOf(ch.angle);
    const chSector = Math.round(chBearing / 45) % 8;
    let thSector = -1;
    if (ch.threat) thSector = Math.round(bearingOf(ch.threat.angle) / 45) % 8;

    // Secteurs
    if (RD.layers.sectors) {
      for (let i = 0; i < 8; i++) {
        const a = angOfBearing(i * 45);
        let fill = null;
        if (i === thSector) fill = ch.threat.type === "snake" ? P.danger : P.warn;
        else if (i === chSector) fill = P.cyan;
        if (!fill) continue;
        ctx.globalAlpha = i === thSector ? 0.16 + 0.1 * Math.sin(now / 200) : 0.08;
        ctx.fillStyle = fill;
        ctx.beginPath(); ctx.moveTo(CX, CY); ctx.arc(CX, CY, RR, a - Math.PI / 8, a + Math.PI / 8); ctx.closePath(); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // Grille : anneaux de portée + rayons de secteurs
    if (RD.layers.grid) {
      ctx.strokeStyle = P.grid; ctx.lineWidth = 1; ctx.fillStyle = P.text;
      ctx.font = "700 9px system-ui, sans-serif"; ctx.textAlign = "left";
      const step = RD.zoom / 5;
      for (let i = 1; i <= 5; i++) {
        ctx.beginPath(); ctx.arc(CX, CY, step * i * m, 0, Math.PI * 2); ctx.stroke();
        ctx.fillText(`${Math.round(step * i)} m`, CX + 3 + step * i * m * 0.7071, CY - 3 - step * i * m * 0.7071);
      }
      for (let i = 0; i < 8; i++) {
        const a = angOfBearing(i * 45 + 22.5);
        ctx.beginPath(); ctx.moveTo(CX, CY); ctx.lineTo(CX + Math.cos(a) * RR, CY + Math.sin(a) * RR); ctx.stroke();
      }
    }
    // Couronne de graduations
    ctx.strokeStyle = P.text; ctx.lineWidth = 1;
    for (let b = 0; b < 360; b += 5) {
      const a = angOfBearing(b), len = b % 30 === 0 ? 8 : 4;
      ctx.beginPath();
      ctx.moveTo(CX + Math.cos(a) * RR, CY + Math.sin(a) * RR);
      ctx.lineTo(CX + Math.cos(a) * (RR + len), CY + Math.sin(a) * (RR + len));
      ctx.stroke();
    }
    ctx.fillStyle = P.text; ctx.font = "800 11px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    SECT.forEach((n, i) => {
      const a = angOfBearing(i * 45), rr = RR + 20;
      ctx.fillStyle = i === 0 ? P.danger : i === chSector ? P.cyan : P.text;
      ctx.fillText(n, CX + Math.cos(a) * rr, CY + Math.sin(a) * rr);
    });

    // Cercle de ronde (pointillé)
    const patrolR = ch.radiusM * 0.78 * m;
    if (patrolR <= RR) {
      ctx.setLineDash([4, 5]); ctx.strokeStyle = P.cyan; ctx.globalAlpha = 0.5;
      ctx.beginPath(); ctx.arc(CX, CY, patrolR, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
    }
    // Limite du périmètre protégé
    ctx.strokeStyle = P.ok; ctx.lineWidth = 1.6; ctx.setLineDash([2, 3]);
    if (ch.radiusM * m <= RR) { ctx.beginPath(); ctx.arc(CX, CY, ch.radiusM * m, 0, Math.PI * 2); ctx.stroke(); }
    ctx.setLineDash([]); ctx.lineWidth = 1;

    // Balayage
    if (RD.layers.sweep) {
      for (let i = 0; i < 28; i++) {
        ctx.globalAlpha = (1 - i / 28) * 0.22;
        ctx.fillStyle = P.cyan;
        ctx.beginPath(); ctx.moveTo(CX, CY);
        ctx.arc(CX, CY, RR, RD.sweep - (i + 1) * 0.035, RD.sweep - i * 0.035);
        ctx.closePath(); ctx.fill();
      }
      ctx.globalAlpha = 0.9; ctx.strokeStyle = P.cyan; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(CX, CY); ctx.lineTo(CX + Math.cos(RD.sweep) * RR, CY + Math.sin(RD.sweep) * RR); ctx.stroke();
      ctx.globalAlpha = 1; ctx.lineWidth = 1;
    }

    // Trace de ronde
    if (now - RD.lastTrail > 140) {
      RD.trail.push(ch.angle);
      if (RD.trail.length > 70) RD.trail.shift();
      RD.lastTrail = now;
    }
    const botR = ch.radiusM * 0.78 * m;
    if (RD.layers.trail && botR <= RR + 1) {
      RD.trail.forEach((a, i) => {
        ctx.globalAlpha = (i / RD.trail.length) * 0.6;
        ctx.fillStyle = P.cyan;
        ctx.beginPath(); ctx.arc(CX + Math.cos(a) * botR, CY + Math.sin(a) * botR, 2, 0, Math.PI * 2); ctx.fill();
      });
      ctx.globalAlpha = 1;
    }

    // Camp
    ctx.fillStyle = P.ok;
    ctx.beginPath(); ctx.moveTo(CX, CY - 9); ctx.lineTo(CX + 9, CY + 7); ctx.lineTo(CX - 9, CY + 7); ctx.closePath(); ctx.fill();

    // CH2019 : cône IR + cap
    if (botR <= RR + 1) {
      const bx = CX + Math.cos(ch.angle) * botR, by = CY + Math.sin(ch.angle) * botR;
      ctx.fillStyle = P.cyan; ctx.globalAlpha = 0.2;
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.arc(bx, by, 7 * m + 14, ch.angle - 0.55, ch.angle + 0.55); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1;
      if (ch.status === "deterrent") {
        ctx.strokeStyle = P.warn; ctx.lineWidth = 2.4;
        const w = 12 + ((now % 600) / 600) * 70;
        ctx.globalAlpha = 1 - (now % 600) / 600;
        ctx.beginPath(); ctx.arc(bx, by, w, ch.angle - 0.9, ch.angle + 0.9); ctx.stroke();
        ctx.globalAlpha = 1; ctx.lineWidth = 1;
      }
      ctx.fillStyle = P.cyan;
      ctx.beginPath(); ctx.arc(bx, by, 5.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = P.bg; ctx.font = "800 7px system-ui"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("CH", bx, by + 0.5);
    }

    // Contact : plus visible juste après le passage du balayage
    if (ch.threat) {
      const t = ch.threat;
      const color = t.type === "snake" ? P.danger : P.warn;
      const since = (((RD.sweep - t.angle) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      const fade = RD.layers.sweep ? Math.max(0.35, 1 - since / (Math.PI * 2)) : 1;
      ctx.globalAlpha = fade;
      if (t.type === "storm") {
        ctx.strokeStyle = color; ctx.lineWidth = 8;
        const rr = Math.min(t.distM, RD.zoom) * m;
        ctx.beginPath(); ctx.arc(CX, CY, rr, t.angle - 0.45, t.angle + 0.45); ctx.stroke();
        ctx.lineWidth = 1;
      } else {
        const p = threatPos(t);
        const pulse = 8 + Math.sin(now / 150) * 3;
        ctx.strokeStyle = color; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(p.x, p.y, pulse, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.moveTo(p.x, p.y - 7); ctx.lineTo(p.x + 6, p.y); ctx.lineTo(p.x, p.y + 7); ctx.lineTo(p.x - 6, p.y); ctx.closePath(); ctx.fill();
        if (RD.sel) {
          ctx.strokeStyle = P.text; ctx.setLineDash([3, 3]);
          ctx.beginPath(); ctx.moveTo(CX, CY); ctx.lineTo(p.x, p.y); ctx.stroke(); ctx.setLineDash([]);
          ctx.beginPath(); ctx.rect(p.x - 14, p.y - 14, 28, 28); ctx.stroke();
          ctx.fillStyle = P.text; ctx.font = "800 10px system-ui"; ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
          ctx.fillText(`${t.distM} m · ${Math.round(bearingOf(t.angle))}°`, p.x + 16, p.y - 6);
        }
      }
      ctx.globalAlpha = 1;
    }
    ctx.textBaseline = "alphabetic";
  }

  function updateContacts() {
    const box = $("ch-contacts");
    if (!box) return;
    const ch = sim().robots.ch2019;
    const t = ch.threat;
    const chBearing = Math.round(bearingOf(ch.angle));
    let html = `<div class="ch-detail is-lv-ok"><strong>CH2019 · ${ch.patrolling ? "ronde en cours" : "en pause"}</strong><p>Cap ${chBearing}° (${SECT[Math.round(chBearing / 45) % 8]}) · rayon de ronde ${(ch.radiusM * 0.78).toFixed(1)} m · périmètre ${ch.radiusM} m · batterie ${ch.battery} %</p></div>`;
    if (t) {
      const b = Math.round(bearingOf(t.angle));
      const lv = t.type === "snake" ? "danger" : "warn";
      html += `<div class="ch-detail is-lv-${lv}"><strong>${esc(t.label)}</strong>
        <p>Relèvement ${b}° (${SECT[Math.round(b / 45) % 8]}) · distance ${t.distM} m du camp${RD.sel ? " · contact sélectionné" : " · touchez le radar pour le suivre"}</p>
        <div class="quick-actions-row" style="margin-top:8px">
          ${t.type === "snake" ? `<button type="button" class="btn-tactical btn-primary" data-rd-deter>🔊 Dissuasion IR</button>` : `<button type="button" class="btn-tactical" data-rd-ack>✔ Acquitter l'alerte</button>`}
        </div></div>`;
    } else {
      html += `<div class="ch-detail is-lv-ok"><strong>Aucun contact</strong><p>Les 8 secteurs sont dégagés. Dernier balayage complet il y a moins de 6 s.</p></div>`;
    }
    if (html !== RD.lastContactHtml) { box.innerHTML = html; RD.lastContactHtml = html; }
  }

  /* =======================================================
     5. BOUCLE PRINCIPALE
     ======================================================= */
  let last = performance.now();
  let hudAt = 0;
  function loop(ts) {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (sim()) {
      stepQx(dt, now);                 // la séquence avance même hors de l'écran robots
      if (robotsVisible()) {
        renderQx(now);
        drawRadar(dt, now);
        if (now - hudAt > 250) {
          hudAt = now;
          updateQxHud();
          updateContacts();
          renderAntenna();
        }
      }
    }
    requestAnimationFrame(loop);
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (!sim()) return;
    QX.prevMode = sim().robots.qrx16.mode;
    injectQrx();
    injectRadar();
    injectAntenna();
    requestAnimationFrame(loop);
    // Onglet masqué : requestAnimationFrame est suspendu, la préparation du QrX16 (vérins, rampe,
    // treuil, mât) restait bloquée et l'extraction ne démarrait jamais. Ce minuteur fait avancer
    // la séquence ; l'affichage SVG, lui, n'est pas redessiné tant que l'onglet est masqué.
    setInterval(() => {
      if (document.hidden && sim()) {
        const now = performance.now();
        stepQx(0.1, now);
      }
    }, 500);
  });
})();
