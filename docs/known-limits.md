# Limites connues

- **Windows non vérifié en conditions réelles** par l'auteur de cette phase (développement sous Linux) : installation, SmartScreen, désinstallation, ConPTY/PowerShell, `cmd /c npx`, `safeStorage` (DPAPI), notifications système, barre de titre. Voir [mvp-checklist.md](mvp-checklist.md).
- **Installateur non signé** (avertissement SmartScreen) et **volumineux** (~280 Mo : le binaire de Claude Code du SDK pèse ~380 Mo décompressé).
- Pas de mise à jour automatique : réinstaller la nouvelle version.
- Un seul moteur : Claude (pas d'Antigravity). Pas de worktrees, workflows, serveur VPS.
- Bouton « Annuler » (`git restore`) du PLAN §7 Phase 5 non implémenté (aucune commande Git destructive).
- Les connecteurs du compte Claude ne sont chargés que si le réglage est activé ; MCP absent des chats.
- Le texte en streaming n'est pas expurgé des secrets MCP (seuls les messages complets et sorties d'outils le sont).
- Args et URL des serveurs MCP stockés en clair.
- Longs transcripts : `content-visibility` (pas de fenêtrage JS) ; liste des sessions d'un projet non virtualisée (seule la liste des conversations l'est).
- Linux : `node-pty` se compile (aucun préconstruit) ; `safeStorage` y exige un trousseau (sinon refus d'enregistrer un secret).
- Le dossier de données est `%APPDATA%\Lumio` (nom de produit) : différent de l'ancien dossier de `pnpm dev`.
