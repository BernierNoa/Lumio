## Lumio v0.11.2

### Ergonomie

- **Barre supérieure réductible (`Ctrl+Maj+H`)** : un nouveau bouton chevron en haut à droite (ainsi que le raccourci `Ctrl+Maj+H` et la palette `Ctrl+K`) permet de réduire la barre de navigation supérieure pour libérer un maximum d’espace vertical sur les conversations et les espaces de travail.
  - **Sur Desktop (Electron)** : la barre passe de `52 px` à un micro-bandeau discret de `28 px` qui ajuste automatiquement la hauteur des boutons fenêtre natifs (`setTitleBarOverlay`), conserve la zone de déplacement de fenêtre, et propose un bouton centré « Afficher la barre » ainsi que l’accès rapide `Ctrl+K` au survol.
  - **Sur Web** : la barre se masque complètement (`0 px`) avec une petite languette flottante centrée en haut pour la réafficher.
  - L’état réduit/affiché est mémorisé automatiquement d’une session à l’autre.
- **Intégration des contrôles fenêtre** : la couleur d’arrière-plan de `titleBarOverlay` s’aligne désormais sur le fond principal (`bg`) pour éviter tout décalage visuel autour des boutons Windows.
