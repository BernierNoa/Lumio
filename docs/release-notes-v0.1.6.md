## Lumio v0.1.6

Lumio est une application desktop (Windows d'abord) qui pilote **Claude Code** avec ton abonnement Claude : pas de clé API. Cette version rend le **Chat** beaucoup plus utile.

### Nouveautés

- **Le Chat utilise tes outils** : serveurs MCP activés pour tous les projets et navigateur intégré. Les appels s'affichent dans la conversation ; chacun demande ton autorisation. Réglable dans Réglages → « Outils dans le Chat ».
- **Aperçu des pages HTML, SVG et documents Markdown** : les blocs de code `html` / `svg` / `markdown` s'affichent en vrai (onglets Aperçu | Code, Agrandir, Enregistrer, Copier). La page s'exécute dans un cadre isolé : elle n'a accès ni à Lumio ni au réseau.
- **Barre d'effort** de faible à élevé à côté du modèle (Chat et sessions de code) : Claude (sauf Haiku), ChatGPT/Codex et Gemini (les variantes Low/Medium/High sont regroupées en un seul modèle).
- **Chat refait** : écran d'accueil avec suggestions, messages plus soignés, listes déroulantes aux couleurs de Lumio (le choix du modèle est enfin lisible), « Lumio réfléchit… ».
- **Gemini** : le chat tourne en mode `auto` (plus en `plan`).
- **Serveurs distants** : une version déjà installée de la même série (0.1.x) est réutilisée au lieu d'être renvoyée.

### Mise à jour

Depuis la v0.1.1 et après, Lumio te propose cette version au démarrage (vérification toutes les 6 h). Depuis la v0.1.0 : réinstalle à la main.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.1.6.exe` (installation par utilisateur, sans droits administrateur). L'installateur n'est **pas signé** : Windows affiche « Windows a protégé votre ordinateur ». Clique sur **Informations complémentaires**, puis **Exécuter quand même**.

Vérifie l'intégrité avec `SHA256SUMS.txt` (PowerShell : `Get-FileHash .\Lumio-Setup-0.1.6.exe -Algorithm SHA256`). Le fichier `lumio-server-linux-x64-0.1.6.tar.gz` est le cœur installé automatiquement sur tes serveurs distants : tu n'as rien à en faire.

### Limites connues

- le Chat reçoit les serveurs MCP de portée globale seulement (pas ceux liés à un projet) ; il n'a ni fichiers ni terminal ;
- aperçu HTML : scripts exécutés, mais aucun accès réseau ; images et ressources distantes en `https` uniquement ;
- effort : absent sur Haiku ; Gemini passe par des variantes de modèle ;
- Windows vérifié par les tests automatiques seulement (installation et mise à jour à tester à la main).

Détails : [docs/known-limits.md](https://github.com/BernierNoa/Lumio/blob/main/docs/known-limits.md) · [docs/security.md](https://github.com/BernierNoa/Lumio/blob/main/docs/security.md).
