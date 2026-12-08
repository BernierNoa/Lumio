# Workflows

Onglet **Workflows** : un déclencheur (manuel ou cron) lance des étapes l'une après l'autre.

## Étapes

- `ai` : une IA (conversation éphémère, mode auto, MCP globaux) ; sortie = sa réponse.
- `agent` : écrit à un agent Lumio et attend sa réponse.
- `http` : appel HTTP sans IA (pas d'en-tête Authorization/Cookie/clé API : jamais de secret en base).
- `condition` : si fausse, le workflow s'arrête sans erreur.
- `transform` : assemble du texte.

Variables : `{{trigger.text}}`, `{{last}}`, `{{steps.<id>.output}}`, `{{now}}`, `{{workflow.name}}`.

## Créés par l'IA

Les conversations Chat et Code disposent du MCP `lumio_workflows` (list/get/create/update/delete/run).
Garde-fous : un workflow créé ou modifié par l'IA est **désactivé** jusqu'à validation humaine ;
`run_workflow` refuse un workflow désactivé ; l'IA ne supprime que ses propres workflows ;
les étapes IA d'un workflow n'ont pas ce MCP (pas de récursion).

Les workflows planifiés s'exécutent tant que le cœur tourne (Lumio ouvert ou `--server`).
