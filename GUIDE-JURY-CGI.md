# NAMIB-OS : Le Bluff du Désert (défi CGI)

## Où et comment
Onglet **Cockpit**, tout en bas. Toucher la carte pour la tirer, choisir une mise (10, 25 ou 50 jetons), puis « Je te crois » ou « Bluff ! ».

## Mécanique casino et valeur
Bluff, cartes à retourner, mises en jetons virtuels et jackpot. L'explorateur révise les réflexes de survie et vérifie qu'il connaît son état réel (réserve d'eau, indice de coup de chaleur, distances). Chaque réponse est expliquée.

## IA (algorithme local, sans API ni modèle de langage, hors ligne)
- Maîtrise de chaque thème estimée par un modèle bayésien Beta(réussites + 1, échecs + 1).
- Choix du thème par échantillonnage de Thompson : les lacunes reviennent plus souvent.
- Fréquence du bluff adaptée à la crédulité du joueur, bornée entre 30 % et 70 %.
- Le panneau « Ce que l'IA sait de vous » montre ces estimations.

Les affirmations sont rédigées à l'avance ou construites à partir de la simulation ; l'IA ne génère pas de texte.

## Références casino
1. Sons de gain, de perte et de jackpot.
2. Jackpot (+50) toutes les 3 bonnes réponses de suite, avec pluie de jetons.
3. Rangs de joueur selon les jetons.
4. Symboles ♠ ♥ ♦ ♣ et dos de carte.
5. Easter egg : taper 777 au clavier.
6. Page 404 « Mauvaise pioche » (404.html).

Aucun argent réel : les jetons ne s'achètent pas et ne s'échangent pas.

## Lancer
`python -m http.server 8000` dans le dossier, puis http://localhost:8000
