## Lumio v0.7.0

### Nouveautés — Tableau Kanban & File autonome (« Overnight Queue »)

- **Tableau Kanban par projet dans l’onglet Code** :
  - Bascule rapide **Sessions / Kanban** (et raccourci direct depuis chaque projet), avec 4 colonnes (**À faire**, **En cours**, **À relire**, **Terminé**), glisser-déposer + boutons de déplacement clavier/mobile, et onglets par colonne sur petit écran.
  - Cartes riches avec priorité, fournisseur/modèle dédié, indicateur live lorsque l’agent travaille, badge de vérification (`✓ Tests OK`, `✕ Échec (n/max)` avec aperçu de la sortie) et actions directes par colonne.
- **Exécution isolée & File autonome (« Overnight Queue »)** :
  - Chaque tâche lancée crée sa session `code` en mode `auto` dans un worktree Git dédié (`lumio/task-<id>`).
  - Mode file autonome activable/pausable par projet : dépile automatiquement les cartes **À faire** (par priorité puis position) jusqu’au parallélisme configuré (`1..4` agents simultanés).
- **Boucle de vérification automatique avec auto-fix & Push** :
  - Commande de vérification par projet (ex. `pnpm typecheck && pnpm test`) exécutée dans le worktree à la fin de chaque tour (timeout 5 min, sortie bornée).
  - En cas d’échec, renvoie automatiquement les erreurs à l’agent jusqu’au nombre maximal de tentatives (`max_retries`), puis passe en **À relire**, envoie une notification Push (« Prêt à relire ») et démarre la carte suivante.
- **Fusion, Pull Requests GitHub, CI & Webhook Issues** :
  - Actions directes depuis **À relire** : fusion du worktree vers la branche cible (passage en **Terminé**), création de PR (`fastCommitModel` + `gh pr create`), suivi des checks CI (`gh pr checks`) et réparation automatique de la CI (`gh run view --log-failed`).
  - Endpoint webhook sécurisé `POST /api/webhooks/kanban/:projectId` pour créer automatiquement une carte **À faire** lorsqu’une issue GitHub reçoit le label `lumio`.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.7.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.7.0.exe -Algorithm SHA256`).
