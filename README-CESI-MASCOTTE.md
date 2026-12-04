## Défi CESI — Mascotte

**Concept.** *Mirage* est l'assistante de NAMIB-OS : un visage pixel 1-bit (menthe sur noir) qui lit l'état réel de l'application (météo, constantes, alertes des robots, paquetage, Homme mort) et ne parle que quand ça sert. Elle change d'expression (neutre, alerte, surprise, sourire, sommeil, méfiance, clin d'œil, rire, glitch) et propose à chaque fois une action en un tap.

Fichiers : `mascotte.js`, `mascotte.css` (aucune IA, aucune API, aucun son).

### Situations à tester (reproductibles en moins d'une minute)

| # | Situation | Comment la déclencher | Réaction de Mirage |
|---|-----------|-----------------------|--------------------|
| 1 | Arrivée sur un écran clé | Changer d'onglet (Cockpit, Check-list, Robots, Star Cmd, Standard) | Un conseil ciblé par écran (une fois par écran en niveau « Normale »). Au Cockpit : indice de chaleur et bouton **Boire maintenant** |
| 2 | Alerte critique | Mode Démo : scénarios serpent ou orage | Bulle prioritaire avec l'action adaptée (dissuasion CH2019, repli vers le camp) |
| 3 | Seuil franchi | Mode Démo : pic à 70 °C | « Seuil de chaleur franchi » + raccourci vers le Cockpit ou **Boire** |
| 4 | Erreur / blocage | Mode Démo : scénario paquetage (anomalies) puis onglet Check-list | « Paquetage incomplet » + bouton **Voir lesquels** (défile jusqu'au matériel) |
| 5 | Inactivité | Ne plus toucher l'écran | Mirage parle juste avant la vérification de conscience de Star Command (≈ 14 s avec l'Homme mort réglé à 20 s, ≈ 30 s s'il est réglé à 60 s) et rappelle de toucher l'écran |
| 6 | Réussite | Appuyer sur **Boire** au Cockpit | Félicitation avec le nouveau taux d'hydratation (niveaux Normale et Bavarde) |

Gain concret : les boutons d'action de la bulle exécutent la bonne commande de l'application (boire, lancer la dissuasion, ouvrir Star Command, aller au matériel manquant).

### Régler, couper, rappeler

- Bouton **⚙** à côté du visage :
  - curseur **Niveau d'intrusion** : Discrète (alertes et blocages seulement) ↔ Normale ↔ Bavarde (conseil à chaque écran, relances plus fréquentes) ;
  - case **Silence** : plus aucune bulle automatique, un point orange « ! » signale seulement une alerte critique ;
  - case **Mode Clippy** (bonus) : insistante, relances toutes les 15 s, rebond du visage, blagues.
- **Réduire** : le visage rétrécit (animation de disparition) ; un clic sur le visage la rappelle. Cliquer sur le visage affiche aussi l'aide de l'écran courant à tout moment.
- Tous les réglages sont mémorisés dans `localStorage` (clé `namib_mascotte_v1`) : recharger la page les conserve.

### Accessibilité

- Clavier : **Alt+M** met le focus sur Mirage (ou la rappelle si elle est réduite), **Échap** ferme la bulle ou les réglages, tous les contrôles sont des boutons natifs avec focus visible.
- Sans le son : tout passe par du texte (région `aria-live` pour les lecteurs d'écran).
- `prefers-reduced-motion` : plus de clignement, de glitch, de rebond ni d'animation d'apparition.
- Mirage se tait quand une modale vitale (Homme mort, scanner, crise) est ouverte.

### Intégration

Dans `index.html`, après `brickbreaker.js` :

```html
<link rel="stylesheet" href="mascotte.css" />
<script src="mascotte.js" defer></script>
```
