## Lumio v0.5.2

### Nouveautés

- **Agents code** : un agent peut désormais travailler dans un projet. Dans sa configuration, coche « Agent code » et choisis un projet : sa conversation est une vraie conversation de code (lecture, recherche, édition, commandes), affichée dans la page Agents. Mission, instructions, contexte, équipe et planification cron fonctionnent comme pour un agent classique. Ses actions sont acceptées automatiquement.
- Le MCP `lumio_agents` accepte le champ `projectId` dans `update_agent`.

### Divers

- Mises à jour des GitHub Actions regroupées dans Dependabot ; tests instables retirés de la CI.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.5.2.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.5.2.exe -Algorithm SHA256`).
