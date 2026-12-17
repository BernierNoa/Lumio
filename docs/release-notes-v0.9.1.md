## Lumio v0.9.1

### Améliorations — Design de Lumy et expérience mobile

- **Identité et en-tête de Lumy** :
  - En-tête épuré avec une aura radiale subtile selon le statut (veille, en action, validation requise) et barre compacte sur une seule ligne sur mobile.
  - Suppression du double en-tête dans la discussion de Lumy : la jauge de contexte rejoint discrètement la barre du composer, les réponses affichent le nom et l’orbe de Lumy, et une vue d’accueil dédiée présente son accroche, son activité et ses suggestions de démarrage.
  - Orbe de Lumy enrichi de dégradés lumineux et d’animations organiques respectant la réduction de mouvement (`prefers-reduced-motion`).
- **Navigation et ergonomie mobile** :
  - **Lumy** passe en accès direct dans la barre de navigation mobile, le bouton **Plus** agrège les badges des pages secondaires, et la barre du bas se masque automatiquement à l’ouverture du clavier virtuel.
  - Barre d’onglets interne scrollable horizontalement avec libellés courts, icônes et pastilles numériques sur petit écran.
  - Panneau de contexte (missions actives, prochain heartbeat, espaces épinglés, starters) accessible en **Bottom Sheet** sur mobile et en tiroir sur tablette (`< 1280 px`).
  - Modales et éditeurs transformés en **Bottom Sheets** adaptés au clavier virtuel (`dvh`, zones sûres) et empilement `z-index` corrigé pour le fil de mission, les modales et les dialogues de confirmation.
- **Onglets Activité, Routines, Espaces et Réglages** :
  - **Activité** : sous-filtres rapides avec compteurs (`Tout`, `À valider`, `Missions`, `Boîte de réception`), section Approbations compactée lorsqu’elle est vide, et boutons `Refuser` / `Approuver` en deux colonnes tactiles sur mobile.
  - **Routines & Espaces** : véritables interrupteurs tactiles (*switches*), badge cron monospace, sélecteur visuel d’icônes et d’émojis dans l’éditeur d’espace, et lecture d’espace en modale plein confort sans scroll imbriqué.
  - **Réglages** : raccourcis rapides par section et barre flottante **Enregistrer / Annuler** affichée uniquement en cas de modification.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.9.1.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.9.1.exe -Algorithm SHA256`).
