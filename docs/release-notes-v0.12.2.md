## Lumio v0.12.2

### Lumy — scènes holographiques plus vivantes

- **Scènes natives redessinées** (`diagram`, `telemetry`, `metrics`, `timeline`, `spotlight`, `code`, `html`) avec fond holographique (grille, vignette, balayage lumineux), apparitions en cascade et micro-animations soignées :
  - Diagrammes : liaisons courbes, impulsions lumineuses circulant sur les liens, nœuds vitrés avec halo pulsant, rotation du nœud actif et fiche de détail animée.
  - Télémétrie : jauges radiales à remplissage animé, graduations, oscilloscope à double onde lumineuse, lignes et pastilles en apparition décalée.
  - Métriques : barres animées avec reflet, valeur et tendance mises en valeur, nouveau rendu en grille.
  - Timeline : progression lumineuse continue, points d'étape pulsants, carte active avec reflet.
  - Spotlight & code : titres et contenus en cascade, illustrations rehaussées, lignes de code surlignées avec annotations, barre d'étapes avec segments de progression.
  - HTML : fondu à l'arrivée de l'animation, chargement animé et barre d'étapes repensée.
- **Présence & interface Lumy** : anneaux réactifs autour de l'icône vivante (travail, écoute, validation), égaliseur d'activité à côté du statut, sous-titres et tiroirs animés, barre de commande avec halo lumineux au focus.
- **Pilotage complet depuis Lumy** :
  - Nouvelles actions `lumio_code_start` (lancer une vraie session de code dans un projet, worktree Git isolé en option), `lumio_session_send`, `lumio_session_wait` (attendre la fin d'un tour et récupérer la réponse), `lumio_session_interrupt` et `lumio_project_add`.
  - Guidage renforcé pour créer/piloter agents et workflows, et privilégier les scènes natives de Lumy pour les visualisations.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.12.2.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.12.2.exe -Algorithm SHA256`).
