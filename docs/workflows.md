# Workflows

Onglet **Workflows** : un déclencheur (manuel, cron ou webhook) lance des étapes. Les workflows v1 (manuel/cron + `ai`, `agent`, `http`, `condition`, `transform`) restent valides tels quels : aucune migration manuelle.

## Étapes

- `ai` : une IA (conversation éphémère, mode auto, MCP globaux) ; sortie = sa réponse.
- `agent` : écrit à un agent Lumio et attend sa réponse.
- `http` : appel HTTP sans IA (pas d'en-tête Authorization/Cookie/clé API : jamais de secret en base).
- `condition` : si fausse, le workflow s'arrête sans erreur.
- `transform` : assemble du texte.
- `branch` (v2) : si/sinon, mêmes opérateurs que `condition` (+ `gt`, `lt`, `gte`, `lte` numériques) ; n'arrête pas le workflow. `{{last}}` après le bloc = sortie de la dernière étape de la branche prise.
- `parallel` (v2) : sous-étapes concurrentes (`failFast` facultatif) ; chacune garde son `id` ; sortie du bloc = objet JSON `{id: sortie}`.
- `approval` (v2) : validation humaine (voir plus bas).

Limites de l'arbre : 3 niveaux d'imbrication, 30 étapes au total (20 au premier niveau), identifiants uniques sur tout l'arbre, pas d'`approval` dans un `parallel`.

Variables : `{{trigger.text}}`, `{{last}}`, `{{steps.<id>.output}}`, `{{now}}`, `{{workflow.name}}`, et (v2) l'accès par chemin
pointé aux objets JSON : `{{steps.<id>.json.items.0.title}}`, `{{last.json.urgent}}`, `{{trigger.json.repository.name}}`,
`{{trigger.body}}`, `{{trigger.query.<clé>}}`. Chemin introuvable = texte vide.

## Sorties structurées

`ai` et `agent` acceptent `outputSchema` (JSON Schema simple : `type`, `properties`, `required`, `items`, `enum`, bornes ; ou objet descriptif
`{"summary":"string"}`). La consigne JSON est ajoutée au prompt, la réponse est validée, un seul nouvel essai est fait avec l'erreur de
validation, puis l'étape échoue. `output` = JSON canonique, `json` = objet parsé. `http` accepte `"parseJson": true`.

## Webhook

Déclencheur `{"type":"webhook","responseMode":"async"|"sync"}` : `POST /api/webhooks/workflows/<id>` (port du cœur ; derrière un reverse proxy
HTTPS pour un service externe). Secret dans `X-Lumio-Secret` ou `Authorization: Bearer …`.

- Le secret est généré par le cœur ; **seule son empreinte SHA-256 est stockée** (jamais en clair en base ni dans les logs ni via MCP). Il n'est
  affiché qu'à la création ou à la rotation (bouton « Régénérer le secret »). Comparaison en temps constant.
- 404 webhook inconnu, 401 secret invalide, 403 workflow désactivé, 413 corps > 256 Ko, 429 (10 secrets invalides/min par client, 120 appels/min par workflow), 409 si déjà en cours.
- `async` : `202 {runId}`. `sync` : attend la sortie finale (30 s max) → `200 {runId,status,output,json?}` ; au-delà `202`.
- ⚠ Le contenu reçu alimente `{{trigger.*}}` donc d'éventuelles consignes IA : ne mets un webhook que derrière un secret bien gardé.

## Validation humaine

L'étape `approval` (`prompt`, `content`, `editable`, `timeoutMinutes`, 24 h par défaut) met le run en `waiting_approval` : son état complet
(étapes figées, contexte, pointeur) est persisté en base et **survit à un redémarrage**. Dans l'onglet : Approuver / Éditer & approuver / Rejeter
(badge sur Workflows). Approuvé : la sortie de l'étape (et `{{last}}`) devient le contenu approuvé et le workflow reprend à l'étape suivante.
Rejeté → `cancelled` ; échéance dépassée → `timed_out` ; la suite n'est pas exécutée.

## Créés par l'IA

Les conversations Chat et Code disposent du MCP `lumio_workflows` (list/get/create/update/delete/run).
Garde-fous : un workflow créé ou modifié par l'IA est **désactivé** jusqu'à validation humaine ;
`run_workflow` refuse un workflow désactivé ; l'IA ne supprime que ses propres workflows ;
les étapes IA d'un workflow n'ont pas ce MCP (pas de récursion).

Les workflows planifiés s'exécutent tant que le cœur tourne (Lumio ouvert ou `--server`).
