## Lumio v0.12.1

### Optimisations majeures des performances du cœur (`@lumio/core`) et réactivité sous charge

- **Ouverture instantanée de Réglages et Quotas** :
  - Persistance sur disque du dernier état connu des fournisseurs (`providers-cache.json`) et des quotas (`quotas-cache.json`) : réponse immédiate au démarrage et à la navigation (< 50 ms), avec rafraîchissement en arrière-plan poussé en direct à l'interface (protocole rétrocompatible avec les anciennes versions).
  - Déduplication des sondes CLI (`opencode --version`), parallélisation de Claude (`--version`, `auth status`, modèles), timeout OpenCode adapté aux serveurs chargés et limite de concurrence partagée (max 2 sondes simultanées).
- **Démarrage et navigation accélérés** :
  - Reconstruction du plugin de skills uniquement si le contenu a changé (empreinte `.stamp`), mise en cache mémoire des réglages globaux, de la liste des skills, du statut voix et de la détection Git des projets.
  - Parcours asynchrone et mis en cache de l'auto-complétion `@` (`project.files`) et optimisation O(N) de `memory.health`.
  - Requêtes préparées SQLite mises en cache, PRAGMAs WAL optimisés, sérialisation JSON directe de `session.get` sans double validation Zod redondante et regroupement des deltas de streaming (`message.delta`).
  - `git.status` réduit de 5 sous-processus séquentiels à 2 en parallèle, avec cache sur les statistiques des fichiers non suivis.
  - Resynchronisation parallèle côté client (`CoreClient.resync`) et déduplication des appels `providers.status`.
- **Gestion des processus & priorité OS sous forte charge** :
  - Priorité abaissée (`nice +10/+15`) sur Linux/macOS pour les agents CLI (Claude, Codex, Antigravity, OpenCode), les vérifications Kanban et les sondes CLI afin que le cœur reste toujours réactif.
  - Arrêt propre par groupe de processus (`killProcessTree`) pour éliminer les processus orphelins, et fermeture automatique des sessions CLI inactives après 5 minutes (avec reprise transparente au message suivant).

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.12.1.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.12.1.exe -Algorithm SHA256`).
