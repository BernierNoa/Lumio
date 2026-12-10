## Lumio v0.5.3

### Nouveautés

- **Nouveaux fournisseurs : OpenCode et DeepSeek.** OpenCode (agent de code open source) propose des modèles gratuits sans compte, ou tes propres comptes. DeepSeek utilise le même binaire avec ta clé API DeepSeek.
- **Installation depuis Réglages → Fournisseurs** : un bouton télécharge OpenCode depuis le registre npm (empreinte SHA-512 vérifiée), sans droits administrateur ni npm. Fonctionne sur ce PC comme sur un serveur distant : tout s'exécute sur la machine affichée.
- **Connexion depuis l'interface** : clé API DeepSeek à coller (rangée côté cœur, jamais renvoyée à l'interface), et terminal intégré pour `opencode auth login`.
- Les deux fournisseurs sont disponibles pour le Chat, le Code et les agents, avec injection des serveurs MCP de Lumio.

### Limites

- Permissions statiques (mode Plan = lecture seule, mode Auto = tout accepté), comme Codex.
- Processeurs sans AVX2 (binaires « baseline ») non gérés.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.5.3.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.5.3.exe -Algorithm SHA256`).
