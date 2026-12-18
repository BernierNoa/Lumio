## Lumio v0.9.2

### Nouveautés

- **Artéfacts privés avec partage public révocable** :
  - Nouvel onglet **Artéfacts** dans la barre latérale (avec raccourci clavier dédié) pour lister, prévisualiser et gérer les artéfacts générés (`HTML`, `Markdown`, `SVG`), ainsi qu’une intégration directe dans le fil de discussion.
  - Serveur MCP intégré `lumio_artifacts` (`/mcp/artifacts`) permettant aux agents de créer, lire, mettre à jour et supprimer des artéfacts persistés localement en base SQLite.
  - **Partage public révocable** : génère un lien public en lecture seule pour partager un artéfact, et révoque l’accès à tout moment en un clic (`artifact.share` / `artifact.unshare`).
- **Projets — choix du modèle, de la puissance et vue enrichie** :
  - Sélecteur de **fournisseur**, de **modèle** et de **puissance** (*effort* : de faible/rapide à élevé/approfondi) directement au démarrage d’une nouvelle conversation dans un projet.
  - Vue projet enrichie avec statistiques détaillées (capacité de connaissances, instructions, nombre de conversations, modèle utilisé par session) et bouton d’ajout de pièces jointes (images ou PDF).

### Corrections

- **Tests E2E / UI** : composant `Toggle` rendu directement cochable dans la vue Agents pour les tests Playwright.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.9.2.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.9.2.exe -Algorithm SHA256`).
