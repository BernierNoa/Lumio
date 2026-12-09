## Lumio v0.5.0

### Nouveautés

- **Mémoire persistante** : Lumio retient les faits durables (préférences, décisions, conventions) d’une conversation à l’autre. Un résumé borné (≈ 400 tokens) est ajouté au démarrage des sessions ; l’IA gère sa mémoire avec les outils `remember`, `recall` et `forget` (MCP `lumio_memory`), sans appel modèle supplémentaire. Faits globaux ou propres à un projet (code ou Chat).
- **Page Mémoire** : voir, rechercher, ajouter, épingler et supprimer les faits ; **exporter** en JSON et **importer** (export Lumio, tableau JSON ou texte brut, avec aperçu) ; interrupteur pour couper la mémoire (réglage `memoryEnabled`).
- **Commandes WebSocket** `memory.list`, `memory.add`, `memory.pin`, `memory.remove`, `memory.clear`, `memory.import`.

### Corrections

- **Antigravity** : la conversation reprend quand le moteur s’arrête ou se fige en plein tour.
- **Interface web** : la barre de titre est masquée (retour mobile conservé).

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.5.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.5.0.exe -Algorithm SHA256`).
