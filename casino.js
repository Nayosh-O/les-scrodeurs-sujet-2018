/* =========================================================
   NAMIB-OS — Défi 2 (CGI) : « Le Bluff du Désert »
   Une IA croupière annonce une affirmation de survie, vraie ou bluff.
   L'explorateur mise des jetons (virtuels) : « Je te crois » / « Bluff ! ».

   IA locale (aucune API) :
   - maîtrise par thème : modèle bayésien Beta(réussites, échecs) ;
   - choix du thème : échantillonnage de Thompson (cible les lacunes) ;
   - fréquence du bluff : adaptée à la crédulité observée du joueur.
   ========================================================= */
(function initBluff() {
  "use strict";

  const KEY = "namib_os_bluff_v1";
  const START_CHIPS = 100;
  const TOPICS = { eau: "Hydratation", chaleur: "Chaleur", faune: "Faune", meteo: "Orage & terrain", mission: "Mission en direct" };
  const SUITS = { eau: "♥", chaleur: "♦", faune: "♠", meteo: "♣", mission: "★" };

  // [thème, affirmation vraie, version bluff, explication]
  const DECK = [
    ["eau", "En canicule, mieux vaut boire souvent, par petites quantités.", "En canicule, mieux vaut se priver d'eau le jour et tout boire le soir.", "Se rationner à l'excès expose à la déshydratation et au coup de chaleur."],
    ["eau", "L'alcool favorise la déshydratation.", "Un peu d'alcool aide à s'hydrater par forte chaleur.", "L'alcool augmente les pertes d'eau : à éviter."],
    ["chaleur", "Une confusion par forte chaleur est une urgence vitale.", "Une confusion par forte chaleur passe avec une courte sieste, sans alerter.", "C'est un signe possible de coup de chaleur : alerter et refroidir tout de suite."],
    ["chaleur", "Des vêtements amples et couvrants protègent mieux que le torse nu.", "Marcher torse nu est la meilleure protection contre la chaleur.", "Le tissu ample bloque le rayonnement et laisse la sueur s'évaporer."],
    ["faune", "Après une morsure de serpent, on immobilise le membre et on appelle les secours.", "Après une morsure de serpent, on incise la plaie et on aspire le venin.", "Inciser ou aspirer aggrave les lésions. Immobiliser et évacuer."],
    ["faune", "Face à un serpent, on recule calmement et on le laisse partir.", "Face à un serpent, on le repousse avec le pied.", "La plupart des morsures évitables viennent d'une approche ou d'une manipulation."],
    ["meteo", "Pendant un orage, un arbre isolé est un mauvais abri.", "Pendant un orage, un arbre isolé est un bon abri.", "Un objet isolé et haut attire la foudre."],
    ["meteo", "En plein soleil, le sable peut être bien plus chaud que l'air.", "Le sable n'est jamais plus chaud que l'air.", "Le sol absorbe le rayonnement : dans l'application, +70 °C au sol pour 47 °C dans l'air."]
  ];

  const sim = () => window.NamibSim;

  // Cartes construites à partir de l'état réel de la simulation
  function liveCards() {
    const s = sim();
    if (!s) return [];
    const need = 4 * 5; // règle de l'application : 5 L/jour en conditions extrêmes
    const water = s.resources.water;
    const enough = water >= need;
    const risk = s.computeHeatstrokeRisk();
    const d = s.getDistances();
    const campCloser = d.campKm < d.helipadKm;
    const say = (ok) => (ok ? "suffit" : "ne suffit pas");
    const near = (c) => (c ? "du camp que de l'hélisurface" : "de l'hélisurface que du camp");
    return [
      ["mission", `Votre réserve de ${water.toFixed(1)} L ${say(enough)} pour un raid extrême de 4 jours.`,
        `Votre réserve de ${water.toFixed(1)} L ${say(!enough)} pour un raid extrême de 4 jours.`,
        `Il faut ${need} L (5 L par jour).`],
      ["mission", `Votre indice de coup de chaleur est actuellement de ${risk.score}/100.`,
        `Votre indice de coup de chaleur est actuellement de ${risk.score >= 50 ? risk.score - 35 : risk.score + 35}/100.`,
        `Verdict du Cockpit : ${risk.decision}.`],
      ["mission", `Vous êtes plus près ${near(campCloser)}.`, `Vous êtes plus près ${near(!campCloser)}.`,
        `Camp : ${d.campKm.toFixed(2)} km · hélisurface : ${d.helipadKm.toFixed(2)} km.`]
    ];
  }

  // ---------- État persistant ----------
  const fresh = () => ({ chips: START_CHIPS, streak: 0, rounds: 0, believed: 0, skill: {} });
  let st = fresh();
  try { st = { ...st, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { /* stockage indisponible */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch { /* ignoré */ } };
  const skill = (t) => (st.skill[t] = st.skill[t] || { win: 0, loss: 0 });

  // ---------- IA ----------
  // Tirage Beta(a, b) pour a, b entiers : a-ième plus petite de a+b-1 uniformes
  function sampleBeta(a, b) {
    return Array.from({ length: a + b - 1 }, Math.random).sort((x, y) => x - y)[a - 1];
  }

  // Thompson : le thème dont la maîtrise tirée au sort est la plus faible
  function pickTopic() {
    return Object.keys(TOPICS)
      .map((t) => ({ t, v: sampleBeta(skill(t).win + 1, skill(t).loss + 1) }))
      .sort((a, b) => a.v - b.v)[0].t;
  }

  // Plus le joueur dit « je te crois », plus l'IA bluffe (bornée entre 30 % et 70 %)
  function bluffRate() {
    const trust = (st.believed + 1) / (st.rounds + 2);
    return Math.min(0.7, Math.max(0.3, trust));
  }

  const mastery = (t) => Math.round(((skill(t).win + 1) / (skill(t).win + skill(t).loss + 2)) * 100);

  let current = null;
  let lastText = "";
  let bet = 10;

  function deal() {
    const topic = pickTopic();
    const pool = (topic === "mission" ? liveCards() : DECK.filter((c) => c[0] === topic));
    const usable = pool.filter((c) => c[1] !== lastText && c[2] !== lastText);
    const list = usable.length ? usable : pool.length ? pool : DECK;
    const [t, truth, lie, why] = list[Math.floor(Math.random() * list.length)];
    const isBluff = Math.random() < bluffRate();
    current = { topic: t, text: isBluff ? lie : truth, truth, why, isBluff };
    lastText = current.text;
    render();
  }

  function answer(believe) {
    if (!current || current.done) return;
    const win = believe !== current.isBluff;
    const stake = Math.min(bet, st.chips);
    st.rounds += 1;
    if (believe) st.believed += 1;
    st.streak = win ? st.streak + 1 : 0;
    skill(current.topic)[win ? "win" : "loss"] += 1;
    const jackpot = win && st.streak % 3 === 0;
    const delta = win ? stake + (jackpot ? 50 : 0) : -stake;
    st.chips += delta;
    let refill = false;
    if (st.chips <= 0) { st.chips = START_CHIPS / 2; refill = true; }
    current.done = true;
    current.result =
      `${win ? "Gagné" : "Perdu"} (${delta > 0 ? "+" : ""}${delta} jetons). ` +
      `${current.isBluff ? "C'était un bluff. La vérité : " + current.truth : "C'était vrai."} ${current.why}` +
      (jackpot ? " 🎰 JACKPOT : 3 bonnes réponses de suite, +50 !" : "") +
      (refill ? " La maison vous offre 50 jetons pour continuer à apprendre." : "");
    current.win = win;
    save();
    sound(jackpot ? "jackpot" : win ? "win" : "loss");
    if (jackpot) celebrate();
    render();
  }

  // ---------- Références casino ----------
  function sound(kind) {
    if (typeof NamibAudio === "undefined") return;
    const notes = { win: [880, 1175], loss: [300, 220], jackpot: [660, 880, 1100, 1320, 1760], deal: [520] }[kind];
    notes.forEach((f, i) => NamibAudio.tone(f, i * 0.09, 0.1, "triangle", 0.12));
  }

  function celebrate() {
    const box = document.createElement("div");
    box.className = "bf-rain";
    box.setAttribute("aria-hidden", "true");
    box.innerHTML = Array.from({ length: 24 }, (_, i) =>
      `<span style="left:${(i * 41) % 100}%;animation-delay:${(i % 8) * 0.12}s">${["🪙", "♠", "♥", "♦", "♣"][i % 5]}</span>`).join("");
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 3000);
  }

  function rank() {
    if (st.chips >= 500) return "👑 Roi du Namib";
    if (st.chips >= 250) return "🂫 Valet des dunes";
    if (st.chips >= 100) return "🦊 Fennec joueur";
    return "🐣 Mise débutante";
  }

  // ---------- Interface ----------
  const $ = (id) => document.getElementById(id);

  function inject() {
    const screen = $("screen-cockpit");
    if (!screen) return false;
    const card = document.createElement("article");
    card.className = "card bf-card";
    card.id = "bluff-card";
    card.innerHTML = `
      <div class="card-top">
        <div><span class="mini-kicker">ENTRAÎNEMENT SURVIE · IA CROUPIÈRE</span><h3>🃏 Le Bluff du Désert</h3></div>
        <span class="badge" id="bf-chips" title="Jetons virtuels, sans valeur"></span>
      </div>
      <p class="card-desc">L'IA affirme quelque chose. Vérité ou bluff ? Misez des jetons virtuels. Aucun argent réel.</p>
      <p class="bf-rank" id="bf-rank"></p>
      <button type="button" class="bf-play" id="bf-play" aria-live="polite"></button>
      <div class="choice-row" role="group" aria-label="Mise">
        ${[10, 25, 50].map((v) => `<button type="button" class="choice-btn" data-bf-bet="${v}">🪙 ${v}</button>`).join("")}
      </div>
      <div class="quick-actions-row">
        <button type="button" class="btn-tactical btn-ok" id="bf-believe">✅ Je te crois</button>
        <button type="button" class="btn-tactical btn-danger" id="bf-call">🎭 Bluff !</button>
      </div>
      <p class="bf-result" id="bf-result" role="status"></p>
      <details><summary class="bf-sum">Ce que l'IA sait de vous</summary><div id="bf-ai"></div></details>`;
    screen.appendChild(card);

    card.addEventListener("click", (e) => {
      const b = e.target.closest("[data-bf-bet]");
      if (b) { bet = Number(b.dataset.bfBet); render(); }
    });
    $("bf-believe").addEventListener("click", () => answer(true));
    $("bf-call").addEventListener("click", () => answer(false));
    $("bf-play").addEventListener("click", () => { if (!current || current.done) { sound("deal"); deal(); } });
    return true;
  }

  function render() {
    $("bf-chips").textContent = `🪙 ${st.chips}`;
    $("bf-rank").textContent = `${rank()} · série ${st.streak}`;
    const play = $("bf-play");
    play.classList.toggle("is-back", !current);
    play.textContent = !current ? "♠ Touchez pour tirer une carte ♠"
      : `${SUITS[current.topic]} ${TOPICS[current.topic]}\n\n« ${current.text} »${current.done ? "\n\n↻ Carte suivante" : ""}`;
    const open = Boolean(current && !current.done);
    $("bf-believe").disabled = !open;
    $("bf-call").disabled = !open;
    const res = $("bf-result");
    res.textContent = current && current.done ? current.result : "";
    res.className = `bf-result${current && current.done ? (current.win ? " is-win" : " is-loss") : ""}`;
    document.querySelectorAll("[data-bf-bet]").forEach((b) => b.classList.toggle("is-active", Number(b.dataset.bfBet) === bet));
    $("bf-ai").innerHTML = Object.keys(TOPICS).map((t) =>
      `<p class="bf-skill">${SUITS[t]} ${TOPICS[t]} : maîtrise estimée ${mastery(t)} % (${skill(t).win + skill(t).loss} cartes)</p>`).join("") +
      `<p class="bf-skill">Probabilité de bluff à la prochaine carte : ${Math.round(bluffRate() * 100)} %</p>`;
  }

  // Easter egg : taper 777 hors d'un champ de saisie
  let keys = "";
  document.addEventListener("keydown", (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.altKey || e.ctrlKey) return;
    keys = (keys + e.key).slice(-3);
    if (keys === "777") {
      keys = "";
      celebrate();
      sound("jackpot");
      if (typeof showToast === "function") showToast("🎰 777 ! La chance du Namib vous sourit.");
    }
  });

  document.addEventListener("DOMContentLoaded", () => { if (inject()) render(); });
})();
