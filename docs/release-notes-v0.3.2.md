## Lumio v0.3.2

### Nouveautés

- **Interface mobile complète** : barre d’onglets en bas d’écran avec menu « Plus », navigation liste/détail sur Chat, Code, Agents, MCP et Réglages avec bouton retour dans l’en-tête, `100dvh` et zones sûres (`safe-area-inset`), clavier tactile adapté (Entrée à la ligne, pas de zoom iOS ni d’ouverture automatique), panneau Diff/Historique/Terminal plein écran sur téléphone, recadrage automatique des menus `Select` et popovers (`ContextMeter`, menus Git) dans la largeur de l’écran, et _Push-to-Talk_ vocal tactile.
- **Panneau Git complet** : onglet Historique avec inspection des commits et diffs, gestion des branches (création, changement, fusion, suppression), synchronisation (`pull` / `push` / `fetch`) et gestion des remises (_stash_).
- **Interface web derrière reverse proxy** : prise en charge des sous-chemins et de l’authentification déléguée par portail (Authelia).
- **Nouvelle identité visuelle** : nouveau logo Lumio (un « L » qui tient une lumière) décliné dans la barre de titre, l’accueil, les icônes et les messages.

### Corrections

- **Agents (`ask_agent`)** : un échec de remise de message dans `ask_agent` n’interrompt plus le cœur.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.3.2.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.3.2.exe -Algorithm SHA256`).
