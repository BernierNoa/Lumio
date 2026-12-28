## Lumio v0.12.0

### Lumy en mode J.A.R.V.I.S. — icône vivante, animations en direct & accès intégral à Lumio

- **Interface pure centrée sur l’icône vivante de Lumy** :
  - L’espace Lumy devient une présence directe autour de son icône configurable dans les paramètres (`orb`, `spark`, `prism`, `halo`), rendue en animation Canvas 60 fps réactive à la voix (niveau micro temps réel), à la réflexion, à l’activité des outils et aux demandes de validation.
  - Mode vocal intégré directement sur l’icône (clic ou `Espace`, mains-libres VAD ou Push-to-Talk, barge-in instantané), sous-titres en direct, barre de commande minimaliste et validations flottantes en 1 clic.
  - Fil de discussion complet, centre de commande (missions, routines, espaces, boîte de réception) et réglages accessibles en tiroirs coulissants discrets.
- **Scène holographique animée en direct (`lumy_stage_*`)** :
  - Lumy peut projeter instantanément des animations interactives autonomes 60 fps (`html` avec Canvas/WebGL/SVG/CSS/JS en iframe sandboxée), des schémas animés (`diagram`), de la télémétrie HUD temps réel (`telemetry`), des indicateurs (`metrics`), des séquences (`timeline`), des explications illustrées (`spotlight`) et du code annoté (`code`).
  - L’icône de Lumy glisse automatiquement en compagnon latéral pendant la projection ; navigation par étapes et sauvegarde en 1 clic vers l’onglet **Artéfacts**.
- **Accès intégral à tous les outils de Lumio** :
  - Outils natifs débloqués sans restriction pour Lumy (`restrictTools: false`) et chargement automatique des skills.
  - Injection complète des serveurs MCP internes (`lumio_lumy`, `lumio_memory`, `lumio_agents` avec création/lancement/interrogation, `lumio_workflows`, `lumio_artifacts`, `lumio_orchestrator`, `lumio_browser`) et des serveurs MCP externes configurés.
  - Nouveaux outils de pilotage plateforme dans `lumio_lumy` : projets et fichiers, Git (tout projet), Kanban & file autonome, terminaux PTY, sessions et recherche plein texte, skills, registre MCP, télémétrie système/quotas, réglages et navigation directe dans l’interface (`lumio_navigate`).

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.12.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.12.0.exe -Algorithm SHA256`).
