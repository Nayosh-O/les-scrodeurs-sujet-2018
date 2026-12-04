/* =========================================================
   NAMIB-OS — Étape 8 : Polish Ergonomie, Accessibilité & Audit
   Non destructif — compatible Étapes 1 à 7 (Mobile & PC).
   ========================================================= */

(function initNamibPolish() {
  const MODAL_IDS = ["deadman-modal", "scanner-modal", "demo-drawer", "crisis-modal"];

  // 1. Couleur barre navigateur mobile synchronisée avec le thème Nuit / Soleil
  function syncThemeColorMeta() {
    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      document.head.appendChild(meta);
    }
    const isSun = document.documentElement.getAttribute("data-theme") === "sun";
    meta.content = isSun ? "#f8fafc" : "#0b1118";
  }

  // 2. Verrouillage propre du scroll arrière-plan quand une modale est ouverte
  function syncModalBodyState() {
    const anyOpen = MODAL_IDS.some((id) => {
      const el = document.getElementById(id);
      if (!el) return false;
      const isVisibleClass = el.classList.contains("is-open") || el.classList.contains("is-visible");
      return !el.hidden && (el.getAttribute("aria-hidden") !== "true") && (isVisibleClass || id.endsWith("-modal"));
    });
    document.body.classList.toggle("has-modal-open", anyOpen);
  }

  function observeModalsAndTheme() {
    const rootObserver = new MutationObserver(syncThemeColorMeta);
    rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"]
    });
    syncThemeColorMeta();

    const modalObserver = new MutationObserver(syncModalBodyState);
    MODAL_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        modalObserver.observe(el, {
          attributes: true,
          attributeFilter: ["hidden", "class", "aria-hidden"]
        });
      }
    });
    syncModalBodyState();
  }

  // 3. Navigation clavier sur les barres d'onglets + raccourcis PC pour la démo
  function setupKeyboardErgonomics() {
    // Flèches dans les groupes [role="tablist"]
    document.querySelectorAll('[role="tablist"]').forEach((tablist) => {
      tablist.addEventListener("keydown", (e) => {
        const tabs = Array.from(tablist.querySelectorAll('[role="tab"]:not([disabled])'));
        if (!tabs.length) return;
        const idx = tabs.indexOf(document.activeElement);
        if (idx === -1) return;

        let nextIdx = idx;
        if (e.key === "ArrowRight" || e.key === "ArrowDown") {
          nextIdx = (idx + 1) % tabs.length;
        } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
          nextIdx = (idx - 1 + tabs.length) % tabs.length;
        } else if (e.key === "Home") {
          nextIdx = 0;
        } else if (e.key === "End") {
          nextIdx = tabs.length - 1;
        } else {
          return;
        }

        e.preventDefault();
        tabs[nextIdx].focus();
        tabs[nextIdx].click();
      });
    });

    // Raccourcis rapides clavier (Alt+1..5, Alt+T thème, Alt+V voix)
    document.addEventListener("keydown", (e) => {
      const tag = (document.activeElement?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;

      // Ne jamais fermer l'alerte vitale Homme mort via Échap
      if (e.key === "Escape") {
        const dm = document.getElementById("deadman-modal");
        if (dm && !dm.hidden) {
          e.stopImmediatePropagation();
          return;
        }
      }

      if (!e.altKey || e.ctrlKey || e.metaKey) return;

      const screenMap = {
        "1": "tab-cockpit",
        "2": "tab-checklist",
        "3": "tab-robots",
        "4": "tab-starcommand",
        "5": "tab-dispatcher"
      };
      if (screenMap[e.key]) {
        e.preventDefault();
        document.getElementById(screenMap[e.key])?.click();
      } else if (e.key.toLowerCase() === "t") {
        e.preventDefault();
        document.getElementById("theme-toggle")?.click();
      } else if (e.key.toLowerCase() === "v") {
        e.preventDefault();
        document.getElementById("btn-voice-toggle")?.click();
      }
    });
  }

  // 4. Libération caméra & ressources si mise en veille / changement d'onglet
  function setupLifecycleGuards() {
    const releaseHardware = () => {
      if (window.NamibSensors?.state?.scannerOpen) {
        window.NamibSensors.closeScanner();
      }
    };

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        releaseHardware();
      } else if ("speechSynthesis" in window && window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    });

    window.addEventListener("pagehide", releaseHardware);
  }

  // 5. Utilitaire d'audit rapide (taper NamibAudit.run() dans la console F12)
  window.NamibAudit = {
    run() {
      const allWithId = Array.from(document.querySelectorAll("[id]"));
      const counts = {};
      allWithId.forEach((el) => {
        counts[el.id] = (counts[el.id] || 0) + 1;
      });
      const duplicateIds = Object.keys(counts).filter((id) => counts[id] > 1);

      const screens = ["screen-cockpit", "screen-checklist", "screen-robots", "screen-starcommand", "screen-dispatcher"];
      const missingScreens = screens.filter((id) => !document.getElementById(id));

      const report = {
        modules: {
          NamibSim: Boolean(window.NamibSim),
          StarCommand: Boolean(window.StarCommand),
          NamibSensors: Boolean(window.NamibSensors),
          NamibDispatch: Boolean(window.NamibDispatch)
        },
        screensOK: missingScreens.length === 0,
        missingScreens,
        duplicateIds,
        theme: document.documentElement.getAttribute("data-theme"),
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        localStorageOK: (() => {
          try {
            localStorage.setItem("_namib_probe", "1");
            localStorage.removeItem("_namib_probe");
            return true;
          } catch {
            return false;
          }
        })()
      };

      console.group("NAMIB-OS · Rapport d'audit Étape 8");
      console.table(report.modules);
      console.log("Écrans OK :", report.screensOK, missingScreens);
      console.log("IDs dupliqués :", duplicateIds.length ? duplicateIds : "Aucun (OK)");
      console.log("Viewport / Thème :", report.viewport, "/", report.theme);
      console.log("Persistance localStorage :", report.localStorageOK);
      console.groupEnd();
      return report;
    }
  };

  document.addEventListener("DOMContentLoaded", () => {
    observeModalsAndTheme();
    setupKeyboardErgonomics();
    setupLifecycleGuards();
  });
})();