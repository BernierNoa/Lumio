## Lumio v0.5.4

### Nouveautés — Workflows v2

Les workflows existants (manuel ou cron ; étapes `ai`, `agent`, `http`, `condition`, `transform`) continuent de fonctionner sans aucune migration manuelle.

- **Déclencheur webhook** : `POST /api/webhooks/workflows/<id>` avec un secret généré par Lumio (en-tête `X-Lumio-Secret` ou `Authorization: Bearer`). Seule l'empreinte du secret est conservée : il n'est affiché qu'à la création ou à la rotation (bouton « Régénérer le secret »). Mode asynchrone (`202` + `runId`) ou synchrone (sortie finale, 30 s max). Limites de taille et de débit.
- **Si / sinon (`branch`) et `parallel`** : exécution conditionnelle et sous-étapes concurrentes, avec garde-fous (3 niveaux d'imbrication, 30 étapes au total, identifiants uniques). Nouveaux opérateurs numériques `gt`, `lt`, `gte`, `lte`.
- **Validation humaine (`approval`)** : le workflow se met en pause (`waiting_approval`), même après un redémarrage de Lumio. Approuver, éditer puis approuver, ou rejeter depuis l'onglet Workflows (badge d'alerte). Rejet → annulé ; délai dépassé → expiré.
- **Sorties structurées** : `outputSchema` sur les étapes IA et agent (validation JSON, un nouvel essai automatique), `parseJson` sur HTTP, et accès par chemin dans les textes : `{{steps.<id>.json.items.0.title}}`, `{{last.json.x}}`, `{{trigger.json.x}}`, `{{trigger.body}}`, `{{trigger.query.k}}`.
- Le MCP `lumio_workflows` expose ces nouveautés ; une IA ne voit jamais le secret d'un webhook, et un workflow créé ou modifié par une IA reste désactivé.

### Limites

- Un workflow n'a qu'une exécution active à la fois (un second appel webhook reçoit `409`) ; une exécution en attente de validation ne bloque pas.
- Avec `failFast`, les sous-étapes déjà lancées d'un bloc `parallel` ne sont pas interrompues.
- Le webhook est servi par le cœur : derrière un reverse proxy HTTPS pour un service externe.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.5.4.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.5.4.exe -Algorithm SHA256`).
