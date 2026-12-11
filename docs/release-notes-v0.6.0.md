## Lumio v0.6.0

### Nouveautés — Code & Git : Worktrees isolés, fusion groupée, Rewind et commentaires Diff

- **Worktrees Git isolés par session de code** :
  - Lancement de sessions isolées sur leur propre branche (`lumio/<id>`) et dossier worktree directement depuis la liste des projets, pour faire travailler plusieurs agents en parallèle sans conflits.
  - **Proposition systématique de fusion groupée** : dès que le dernier agent actif d’un projet termine son tour, Lumio propose de fusionner toutes les branches d’agents sur `main` (avec auto-commit des modifications en cours, gestion propre des conflits via `merge --abort` en conservant les worktrees concernés, et nettoyage des worktrees fusionnés).
- **Checkpoints & Rewind avant chaque tour** :
  - Capture automatique d’un snapshot Git léger (fichiers suivis et non suivis) avant chaque tour d’agent en session de code.
  - Bouton **↺ Revenir ici** sur les messages utilisateur pour restaurer à la fois l’état exact des fichiers et la conversation.
- **Commentaires inline dans le panneau Diff** :
  - Clic dans la gouttière d’une ligne du diff pour demander directement à l’agent d’**Expliquer** ou de **Modifier** ce passage avec le contexte du fichier et de la ligne.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.6.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.6.0.exe -Algorithm SHA256`).
