## Lumio v0.2.7

Économies de tokens majeures (Vagues 1 et 2) : médias optimisés, compaction universelle et automatique, agents planifiés à contexte léger et contrôle MCP/Navigateur par session.

### Nouveautés

- **Compaction universelle et automatique** : le bouton « Compacter la conversation » fonctionne désormais sur **tous les fournisseurs** (`/compact` natif sur Claude, compaction synthétique avec résumé structuré sur Codex, Antigravity et Ollama). Un nouveau réglage **Compaction automatique** (Réglages → Modèle et permissions : désactivée, 60 %, 70 % ou 80 %) déclenche automatiquement la compaction dès que la fenêtre de contexte atteint le seuil choisi.
- **Continuer dans une nouvelle session** : depuis la jauge de contexte, démarre une nouvelle session vierge pré-remplie avec un résumé concis de la conversation en cours (en conservant projet, fournisseur, modèle, effort et réglages outils).
- **Agents planifiés (cron) à contexte léger** : nouvelle option par agent (« Contexte léger à chaque exécution planifiée ») qui conserve tout l’historique affiché tout en repartant d’un contexte moteur neuf contenant uniquement le résumé du dernier compte rendu.
- **Toggle MCP et Navigateur par session** : active ou coupe en un clic les serveurs MCP et le navigateur intégré sur une conversation Chat ou une session Code précise.
- **Médias & navigateur optimisés** : redimensionnement automatique des images collées/importées à 1 568 px max + recompression WebP/JPEG des PNG lourds, estimation du poids en tokens des pièces jointes avant envoi, captures `browser_screenshot` en JPEG 1 024 px et déduplication des lignes répétées de `browser_console`.
- **Messages de commit allégés & effort par défaut** : la proposition de message de commit utilise automatiquement un modèle rapide (`effort: low`) et omet les fichiers de verrouillage / générés (`pnpm-lock.yaml`, `dist/`, `graphify-out/`, etc.) ; réglages d’**effort par défaut** séparés pour Chat et Code.
- **Protection du prompt cache & anti-boucle Antigravity** : alerte dans la jauge lorsque le cache Claude a expiré (> 5 min d’inactivité) sur une longue conversation, et déduplication des relances automatiques sur erreur identique dans Antigravity.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.2.7.exe`. L'installateur n'est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.2.7.exe -Algorithm SHA256`).
