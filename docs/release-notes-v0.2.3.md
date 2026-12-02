## Lumio v0.2.3

Gemini (Antigravity) devient pleinement utilisable dans les agents et l'onglet Code.

### Nouveautés

- **Choisir le CLI d'une session de code** directement dans son en-tête, tant qu'aucun message n'a été envoyé (Claude, ChatGPT, Gemini).

### Corrections

- **Gemini reçoit enfin les serveurs MCP** (Composio, etc.) : ils étaient préparés mais jamais lus par `agy`. Lumio les fournit désormais via un plugin de session temporaire, sans rien écrire dans ton dossier ni dans ta configuration Gemini ; seuls les serveurs de Lumio sont autorisés.
- **Un outil en erreur n'arrête plus le travail** : quand Gemini s'arrêtait sur un outil refusé ou en échec sans réagir, Lumio lui renvoie l'erreur pour qu'il l'analyse et continue (2 relances au plus par message).
- **Agents et Chat avec Gemini : plus de terminal**, comme avec les autres fournisseurs ; le refus est expliqué au modèle, qui passe par ses outils MCP.
- Tests e2e : état simulé de Codex et Gemini (l'accueil reste masqué quand un autre CLI est connecté).

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.2.3.exe`. L'installateur n'est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.2.3.exe -Algorithm SHA256`).
