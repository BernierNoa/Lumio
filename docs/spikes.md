# Phase 0 — Résultats des spikes

Date : 2026-11-20 · SDK : `@anthropic-ai/claude-agent-sdk` 0.3.328 · CLI : Claude Code 2.1.294 · Node 22.23 · modèle de test : `claude-haiku-5-5`.

> **Limite majeure du protocole** : les spikes ont tourné dans une session **Linux cloud**, avec la connexion `claude.ai` *de cette session* (`apiKeySource: "none"`, aucune clé API). Ils prouvent que la mécanique SDK ↔ abonnement fonctionne, **pas** que ça marche sur ton Windows avec ton Pro. À refaire chez toi (voir « À exécuter sur ta machine »).
> Aucun fichier d'identifiants Claude n'a été lu ; seuls le SDK et le CLI officiels ont été utilisés.

Scripts : `spikes/NN-*.ts` · résultats bruts : `spikes/results/*.json` · fixture : `packages/core/test/fixtures/claude-stream.jsonl` (scrubbée : connecteurs/plugins/chemins perso retirés de l'événement `init`).

| # | Sujet | Statut |
|---|---|---|
| 1 | Auth SDK sans clé API | ✅ (⚠️ à reconfirmer sur ta machine) |
| 2 | Streaming + fixture | ✅ |
| 3 | Permissions / modes | ✅ |
| 4 | Interruption | ✅ |
| 5 | Reprise (`resume`) | ✅ |
| 6 | MCP injecté | ✅ |
| 7 | Sessions parallèles | ✅ |
| 8 | Windows natif | ⚠️ non vérifié |
| 9 | Antigravity (`agy`) | non testé |
| 10 | Conditions d'utilisation | ⚠️ zone grise |

---

## 1. Authentification — ✅ (réserve : environnement)
- **Fait** : `query()` avec `ANTHROPIC_API_KEY` retiré de l'env, `01-auth.ts`. Résultat : `init.apiKeySource = "none"`, réponse `pong`, `is_error:false`. Le SDK embarque/lance le CLI, qui réutilise la connexion `claude login` ; notre code ne touche à aucun jeton.
- **Comparaison CLI** (`02b`) : `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages` en sous-processus marche aussi et émet les mêmes types d'événements. Le SDK reste préférable (types, `canUseTool`, `interrupt()`, `setPermissionMode()`), le CLI est le plan B.
- **Écart PLAN** : aucun. À noter : sans `permissionMode` explicite, le SDK choisit le défaut du CLI (potentiellement `auto`, cf. `sdk.d.ts`) → **toujours passer `permissionMode` explicitement**.
- **Plan** : §2/§3 — ajouter une étape « vérifier la connexion » (`claude auth status`, ou `init.apiKeySource`) pour les erreurs « non connecté » de la Phase 7.

## 2. Streaming — ✅
- **Fait** : `includePartialMessages:true`, tâche Write + Read. Événements reçus (types) : `system/{init,status,hook_started,hook_response,task_summary,post_turn_summary,commands_changed,thinking_tokens}`, `stream_event/{message_start,content_block_start|delta|stop,message_delta,message_stop}` avec deltas `text_delta`, `thinking_delta`, `signature_delta`, `input_json_delta`, `assistant` (message complet, contient les `tool_use`), `user` (contient les `tool_result`), `rate_limit_event`, `result/success`.
- **Perf** : 1er delta à 5,4 s avec `settingSources: []` contre **42 s** en héritant des réglages utilisateur (plugins, hooks, 48 serveurs MCP, 129 skills ; ~140 k tokens de contexte pour un prompt trivial).
- **Écarts PLAN §6** : il n'existe pas d'événement natif `message.completed`, `tool.result`, `plan.update`, `turn.completed`. L'adaptateur doit les **dériver** : `assistant` → `message.completed` + `tool.call` ; `user.tool_result` → `tool.result` ; `result` → `turn.completed` (usage, `duration_ms`). `plan.update` = outil `TodoWrite` (non testé ici). Le texte arrive aussi en `assistant` complet : ne pas dupliquer avec les deltas.
- **Piège** : même avec `settingSources: []`, les connecteurs `claude.ai` du compte (14 ici) et 4 plugins restent chargés. Pour un chat léger/prévisible, prévoir `--strict-mcp-config`/option équivalente à valider en Phase 2.
- **Plan** : §3 — imposer `settingSources` explicite ; §6 — table de mapping SDK → événements Lumio ; §7 Phase 2 — le `FakeAdapter` rejoue la fixture (déjà fournie).

## 3. Permissions — ✅
- **Fait** (`03`) :
  - `default` : `canUseTool("Write", {file_path,…})` appelé ; `allow` pour `a.txt` (fichier créé), `deny` pour `b.txt` (non créé, `result.permission_denials = 1`, Claude s'en explique).
  - `options.suggestions` fourni (1 règle) → à renvoyer en `updatedPermissions` pour « Toujours autoriser ».
  - `acceptEdits` : Write **ne passe pas** par `canUseTool` (fichier créé directement).
  - `plan` : aucune écriture ; `canUseTool` est appelé pour **`ExitPlanMode`** (c'est là que l'UI affichera le plan à valider).
  - `setPermissionMode("acceptEdits")` en cours de session (entrée en streaming) : le tour suivant n'appelle plus `canUseTool`. ✅
- **Écart PLAN** : `permission.response.allowAlways` = `allow` + `updatedPermissions: suggestions`. `deny` accepte `message` (affiché à Claude) et `interrupt`. La Phase 4 doit aussi gérer `ExitPlanMode` comme une demande spéciale.
- **Plan** : §6 — préciser `permission.request.suggestions` ; §7 Phase 4 — carte « plan » pour `ExitPlanMode`. Le changement de mode exige le mode **streaming input** (itérable asynchrone), donc le `ClaudeAdapter` doit toujours l'utiliser.

## 4. Interruption — ✅ (⚠️ sémantique du résultat)
- **Fait** (`04`) : `await q.interrupt()` après 3 deltas ; retour en 168 ms (`{still_queued: []}`). Le tour se termine par `result/error_during_execution` avec `is_error:true` — **ce n'est pas une vraie erreur**. La session reste utilisable : le message suivant a répondu normalement.
- **Plan** : §6 — `turn.completed` porte un `reason: completed | interrupted | error` ; l'adaptateur marque `interrupted` quand c'est lui qui a appelé `interrupt()`. Ne pas afficher d'erreur rouge.

## 5. Reprise — ✅
- **Fait** (`05`) : process 1 mémorise un code, s'arrête ; process 2 `resume: <session_id>` répond `KIWI-4242`. Même `session_id` après reprise. `getSessionMessages()` renvoie 5 messages (historique) et `listSessions({dir})` liste la session.
- **Écart PLAN** : l'historique natif est stocké par le CLI (hors de notre contrôle) ; notre table `events` reste la source de vérité d'affichage, `engine_session_id` sert uniquement à `resume`. Le `cwd` doit rester le même.
- **Plan** : §5 — rien à changer ; noter que `getSessionMessages` permet de réimporter un historique si `events` est perdu.

## 6. MCP — ✅
- **Fait** (`06` + `fixtures-mcp-server.ts`, SDK MCP 1.32, transport stdio) : `mcpServers: { lumio_test: {type:"stdio",command,args,env} }` → `init.mcp_servers` = `connected`, Claude appelle `mcp__lumio_test__lumio_echo`, le serveur a bien reçu l'appel, `canUseTool` est invoqué avec `mcpServer: {name, source:"dynamic"}`.
- **Pièges** : (a) 1er essai « Connection closed » : `node --import tsx` résolvait `tsx` depuis le `cwd` de la session → utiliser des chemins **absolus** (`import.meta.resolve`). (b) les outils MCP sont **différés** : Claude passe d'abord par `ToolSearch` (tour supplémentaire). (c) `--mcp-config` (CLI) non testé : inutile tant qu'on garde le SDK.
- **Plan** : §7 Phase 6 — `McpRegistry` doit résoudre `command` en chemin absolu et surveiller `init.mcp_servers[].status` (afficher `failed`). Risque secrets : les variables `env` passent en clair au process enfant (normal).

## 7. Sessions parallèles — ✅
- **Fait** (`07`) : 2 `query()` simultanées, 2 dossiers : `session_id` distincts, chaque dossier ne contient que son fichier, durée murale 8,1 s contre 15,7 s cumulées (vrai parallélisme).
- **Plan** : aucun. Un process CLI par session : prévoir une limite de concurrence (Phase 4) vu la RAM/quota.

## 8. Windows natif — ⚠️ non vérifié (environnement Linux)
- **Fait** : `08-windows.ts` (portable). Sous Linux il valide : spawn de `claude` (sans/avec shell), `cwd` avec espaces/accents (SDK OK), `path.win32` ; `node-pty` n'a pas pu être chargé ici (pas de préconstruit `linux-x64`, pas de `g++`).
- **Constats documentaires/mesurés** : `node-pty@1.1.0` livre des préconstruits **`win32-x64` et `win32-arm64`** (ConPTY) ; Node ≥ 20.12 refuse de lancer un `.cmd` sans `shell:true` (si `claude` est installé via npm → `claude.cmd`), alors que l'installeur natif donne un `.exe`. Ne pas supposer le binaire : utiliser `pathToClaudeCodeExecutable` ou laisser le SDK gérer.
- **À exécuter sur ta machine** : `cd spikes && pnpm install && pnpm spike:win` puis `pnpm tsx 01-auth.ts`, `03`, `06`. Colle-moi `results/08-windows-win32.json`.
- **Plan** : §3 — ajouter `@electron/rebuild`/compatibilité Electron de `node-pty` à valider en Phase 1 ; §7 Phase 7 — détecter `.cmd` vs `.exe`.

## 9. Antigravity — non testé
`agy` absent du PATH (`results/09-agy.json`). Le script `09-agy.ts` capturera le transcript quand `agy` sera installé.

## 10. Conditions d'utilisation — ⚠️ zone grise (pas un avis juridique)
Sources principales :
- **Page officielle** [Legal and compliance — Claude Code](https://code.claude.com/docs/en/legal-and-compliance) (sans date affichée) :
  - « OAuth authentication is intended exclusively for purchasers of Claude Free, Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications. »
  - « Developers building products or services that interact with Claude's capabilities, including those using the Agent SDK, should use API key authentication through Claude Console or a supported cloud provider. Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens. »
  - « Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK. »
  - Utilisateur final autorisé : « an end user [can sign] in to the unmodified Claude Code binary with their own Claude subscription ».
  - `claude -p`/mode headless n'est **pas mentionné** ; aucune règle de crédit/quota spécifique SDK sur cette page.
- Presse/communauté (février 2026) : [The Register](https://www.theregister.com/2026/02/20/anthropic_clarifies_ban_third_party_claude_access), [The New Stack](https://thenewstack.io/anthropic-agent-sdk-confusion/), [WinBuzzer](https://winbuzzer.com/2026/02/19/anthropic-bans-claude-subscription-oauth-in-third-party-apps-xcxwbn/) : durcissement de la doc le 19/02/2026, puis un membre de l'équipe Claude Code a parlé d'un « docs clean up » prêtant à confusion. Un projet de crédit mensuel séparé pour SDK/`claude -p` (15 juin) est rapporté de façon contradictoire (annoncé puis, selon une source, abandonné) — **non confirmé par une source officielle**, à revérifier.
- [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) : la clause exacte n'a pas pu être relue ici.

**Lecture pour Lumio** : usage **personnel**, sur ta machine, avec **ton** abonnement, via le SDK/CLI officiel non modifié, sans stocker ni relayer de jeton → cohérent avec « ordinary, individual usage ». Mais : (1) la doc recommande l'API key pour « products built with the Agent SDK », donc le risque d'une application de plus en plus « produit » existe ; (2) **ne jamais distribuer Lumio à d'autres** en s'appuyant sur le Pro ; (3) la version **VPS/multi-appareils (v2)** reste dans la zone grise tant qu'elle ne sert que toi, mais ne doit pas devenir un service pour des tiers ; (4) un quota Pro partagé entre sessions parallèles et chat pourra être atteint vite.
**Plan** : §2 principe 4 — ajouter « usage personnel, jamais redistribué avec des identifiants d'abonnement » + prévoir une option « clé API » dans les paramètres comme sortie de secours (hors MVP).

---

## 11. Navigateur intégré (`WebContentsView`, Electron 45) — ✅ Linux (2026-11-25)

Vue masquée (`setVisible(false)`) ou hors champ : `capturePage` renvoie l'état **courant** de la page (vérifié en la
modifiant pendant qu'elle est masquée) ; `sendInputEvent` (souris) et `insertText` agissent ; `executeJavaScriptInIsolatedWorld`
fonctionne. Conséquence : l'agent pilote la vue même quand l'utilisateur ne l'affiche pas (`backgroundThrottling: false`).
Windows : à confirmer (couvert par les e2e de la CI).

## Verdict : **GO avec ajustements**
Toutes les hypothèses techniques tiennent (auth, streaming, `canUseTool`, modes, interruption, `resume`, MCP, parallélisme). Réserves : Windows non vérifié, règles d'usage ambiguës, coût/latence liés au chargement des réglages utilisateur.

### Ajustements avant la Phase 1 (appliqués à PLAN.md)
1. §3 : `settingSources` explicite, `permissionMode` toujours explicite, version du SDK épinglée (0.3.328), entrée en streaming obligatoire.
2. §6 : table de mapping SDK → événements Lumio (pas de `message.completed`/`tool.result`/`turn.completed` natifs) ; `turn.completed.reason` ; `ExitPlanMode` ; `allowAlways` = `updatedPermissions`.
3. §2 principe 4 : usage personnel + sortie de secours « clé API ».
4. §7 : Phase 0 cochée ; checklist Windows à passer au début de la Phase 1.

### Risques restants
- **R1** Auth/quota Pro non confirmés sur ton Windows (spike à rejouer).
- **R2** Évolution des conditions d'Anthropic (déjà changées en 2026) — surveiller la page légale.
- **R3** `node-pty` + Electron + Windows (ABI, ConPTY) non testés.
- **R4** Connecteurs/plugins du compte chargés malgré `settingSources: []` → latence, quota, comportement non déterministe.
- **R5** Version du SDK très mobile (0.3.x) : épingler et rejouer les fixtures à chaque montée de version.
- **R6** Outils MCP différés (`ToolSearch`) : un tour de plus, à surveiller pour l'UI.
- **R7** `agy` (Antigravity) non évalué.

### Hors périmètre (noté, non fait)
- Tester `TodoWrite` → `plan.update`, `--mcp-config`, MCP http, chat avec `disallowedTools`, `forkSession`/`rewind` pour les checkpoints, `getSessionMessages` comme import d'historique, mesurer le coût/quota réel d'un tour sur Pro.
