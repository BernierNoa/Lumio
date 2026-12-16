## Lumio v0.8.3

### Nouveautés

- **Plusieurs fenêtres Lumio** : relancer l’application (ou `Ctrl+Maj+N`) ouvre désormais une nouvelle fenêtre qui partage le même cœur, au lieu de simplement remettre la première au premier plan. Le navigateur intégré suit la fenêtre qui l’affiche et se détache proprement à sa fermeture.

### Améliorations — Onglet Code plus beau et plus ergonomique

- **Conversation** :
  - Cartes d’appels d’outils avec une icône par type (terminal, fichier, édition, MCP), un liseré d’état (en cours, terminé, échec) et un bouton pour copier chaque bloc ; les contenus ajoutés ou remplacés sont teintés en vert ou en rouge.
  - Demandes de permission plus lisibles : la commande ou le fichier concerné est mis en avant, les paramètres complets sont repliés, et la carte prend une couleur de verdict (autorisée / refusée) une fois tranchée.
  - Bouton flottant **Dernier message** quand on a remonté dans l’historique, résumés de tour en pastille.
  - Session vide : suggestions de démarrage (explorer, chercher des bugs, écrire des tests, relire ses changements) et rappel des raccourcis ; l’écran n’est plus rogné sur une fenêtre basse.
- **Composer** : bannière « Lumio travaille… » avec rappel d’Échap pendant un tour, et pastille de couleur sur le mode de permission (Demander, Accepter les éditions, Auto, Plan).
- **Navigation** : onglet actif souligné, poignée de redimensionnement des volets plus facile à saisir, dates relatives et **filtre de sessions** (dès 6 sessions) dans la liste des projets, barre de progression dans le panneau Tâches.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.8.3.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.8.3.exe -Algorithm SHA256`).
