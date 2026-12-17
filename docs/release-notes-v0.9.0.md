## Lumio v0.9.0

### Nouveautés — Lumy, compagnon IA persistant et proactif

- **Identité dédiée et conversation continue** : un espace **Lumy** accessible depuis la barre latérale (et la palette `Ctrl+K`), avec identité personnalisable (nom, `@handle`, style d’orbe animé, personnalité, instructions), mémoire persistante, connecteurs MCP et conversation principale dédiée qui survit aux redémarrages.
- **Missions en arrière-plan** : déléguez des objectifs longs exécutés en parallèle dans leurs propres fils sans bloquer votre discussion, avec suivi de progression, pilotage en direct (*Guider*), inspection du fil, livrables Markdown dans la boîte de réception et promotion en routine en un clic.
- **Routines planifiées et Heartbeat proactif** : programmez des routines récurrentes en cron (briefing matinal, veille, suivi régulier) et activez un heartbeat proactif qui passe en revue vos missions, routines et espaces pour publier des synthèses.
- **Validation humaine et garde-fous** : choisissez le niveau d’autonomie (*Supervisé*, *Équilibré*, *Autonome*) et définissez vos règles explicites. Avant toute action sensible, Lumy met l’exécution en pause, envoie une notification et affiche une carte d’approbation (niveau de risque, aperçu, verdict avec note).
- **Boîte de réception proactive et Espaces vivants** : retrouvez tous les briefings, rapports de routines, alertes et validations dans un flux unifié (avec badge temps réel dans la barre latérale) et suivez vos tableaux de bord vivants (*Espaces*) mis à jour par Lumy via son serveur MCP interne `lumio_lumy`.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.9.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.9.0.exe -Algorithm SHA256`).
