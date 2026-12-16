## Lumio v0.8.0

### Nouveautés — Mode Orchestrateur multi-modèles (sessions Code)

- **Activation en un clic dans toute session Code** :
  - Bouton **Orchestrateur** dans l’en-tête de session : l’agent principal (modèle de la session) devient orchestrateur, découpe le travail en petites sous-tâches autonomes et délègue leur exécution en parallèle aux modèles ouvriers configurés.
  - Boucle itérative complète : planification (`plan_tasks`), délégation parallèle (`run_subagents`), analyse des comptes rendus structurés (résumé, fichiers touchés, outils, durée, tokens, coût), mise à jour des statuts/verdicts (`update_task`) et relance ciblée en cas de correction ou d’étape suivante.
- **Pool de modèles ouvriers entièrement configurable** :
  - Accessible directement depuis la modale **Orchestrateur** d’une session Code et dans **Réglages → Orchestrateur**.
  - Ajout, activation/désactivation et suppression de n’importe quel modèle de n’importe quel fournisseur activé (Claude, ChatGPT/Codex, Gemini, OpenCode, DeepSeek, Ollama en local), avec identifiant personnalisé, spécialité de routage, niveau de coût indicatif (`Gratuit`, `Éco`, `Standard`, `Puissant`), parallélisme max (`1..6`) et mode de permissions des sous-agents (`Autonome` ou `Lecture seule`).
- **Panneau Orchestrateur temps réel & persistance** :
  - Suivi en direct des tâches du plan, des sous-agents actifs (avec arrêt individuel ou global), de la répartition des appels/tokens/coûts par modèle et des comptes rendus dépliables (fichiers modifiés, trace des outils, rapport complet).
  - État persisté en SQLite (`orchestrator_states`, migration `0019_orchestrator.sql`) et cartes MCP dédiées dans le fil de conversation.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.8.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.8.0.exe -Algorithm SHA256`).
