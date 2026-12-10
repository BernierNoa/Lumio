## Lumio v0.5.6

### Correctif — Clés API fournisseurs en local

- **Stockage des secrets (PC local)** : le pont de secrets entre le cœur et `safeStorage` (`SecretKey`) autorise désormais les clés API de fournisseurs (`provider:opencode:apiKey` et `provider:deepseek:apiKey`). Corrige le délai d’attente *« Le stockage des secrets ne répond pas »* lors de l’enregistrement d’une clé OpenCode / OpenCode Go ou DeepSeek en local (le mode serveur distant n’était pas touché).

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.5.6.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.5.6.exe -Algorithm SHA256`).
