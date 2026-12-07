## Lumio v0.3.1

### Nouveautés

- **Modification des agents depuis le Chat** : les conversations Chat classiques disposent désormais du serveur MCP interne `lumio_agents` (`list_agents`, `get_agent`, `update_agent`) dès qu’au moins un agent existe, permettant de consulter et modifier directement depuis le chat les instructions, la mission, le contexte, le rôle, le modèle, la planification cron et les réglages des agents créés (avec mise à jour temps réel dans l’interface).

### Corrections

- **Mode Auto Claude Code** : Claude Code accepte désormais automatiquement tous les outils en mode `Auto` (`Bash`, `Edit`, `Write`, `Read`, `WebFetch`, outils MCP, etc.) sans afficher constamment de demandes de permission, tout en conservant les questions interactives destinées à l’utilisateur. Passer en mode `Auto` en cours de session approuve également immédiatement les demandes d’outils déjà en attente.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.3.1.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.3.1.exe -Algorithm SHA256`).
