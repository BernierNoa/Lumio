## Lumio v0.4.0

### Nouveautés

- **Workflows** : nouvel onglet pour enchaîner des étapes après un déclencheur manuel ou planifié (cron, heure locale). Étapes disponibles : IA (conversation éphémère), Agent, requête HTTP, condition et texte, avec les variables `{{last}}`, `{{steps.id.output}}`, `{{trigger.text}}` et `{{now}}`. Historique des exécutions avec la sortie de chaque étape et deux modèles de départ.
- **Création par l’IA** : les conversations Chat et Code disposent d’un serveur MCP `lumio_workflows` pour lister, lire, créer, modifier, supprimer et lancer des workflows. Un workflow créé ou modifié par l’IA reste désactivé jusqu’à validation, et un bandeau « à valider » s’affiche.
- **Garde-fous** : les en-têtes HTTP `Authorization`, `Cookie` et clés API sont refusés, et les étapes IA d’un workflow n’ont pas accès à ce serveur MCP.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.4.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.4.0.exe -Algorithm SHA256`).
