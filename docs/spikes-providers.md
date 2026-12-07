# Phase 8 — Spikes multi-fournisseurs (Codex CLI & Antigravity CLI)

Date : 2026-11-23 · Environnement : Linux x64 (Node 22.23) · Aucun jeton OAuth lu ; seuls les CLI officiels ont été exécutés.
Scripts : `spikes/10-codex.ts`, `spikes/11-agy.ts` · Fixtures (scrubbées, sans secret) :

- `packages/core/test/fixtures/codex-stream.jsonl`
- `packages/core/test/fixtures/agy-stream.jsonl`

---

## 1. Codex CLI (OpenAI — ChatGPT / OpenAI)

Version testée : `codex-cli 0.171.0` (`@openai/codex`).

| Point                          | Résultat | Observation                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exécution non interactive JSON | ✅       | `codex exec --json --skip-git-repo-check --ignore-user-config` émet du JSONL propre sur stdout (`thread.started`, `turn.started`, `item.started`, `item.completed`, `turn.completed`).                                                                                                                                                      |
| Connexion compte ChatGPT       | ✅       | `codex login status` renvoie `Logged in using ChatGPT` sans lire aucun fichier de jeton.                                                                                                                                                                                                                                                    |
| Choix du modèle                | ✅       | Flag `-m <model>` (et changement possible entre deux tours via `codex exec resume -m <model>`).                                                                                                                                                                                                                                             |
| Liste des modèles              | ⚠️       | **Statique uniquement** : aucune sous-commande `codex models` officielle ; liste par défaut configurable dans les Réglages.                                                                                                                                                                                                                 |
| Permissions & sandbox          | ⚠️       | **Statiques uniquement** en mode `--json` (`-s read-only`, `-s workspace-write`, `--approve-for-me`). Aucune demande d’approbation interactive dynamique (`approval policy is never`).                                                                                                                                                      |
| Interruption                   | ✅       | `SIGINT`/`SIGTERM` arrête proprement le sous-processus ; le tour se termine en `interrupted` côté adaptateur.                                                                                                                                                                                                                               |
| Reprise de session             | ✅       | `codex exec resume --json <thread_id> <prompt>` conserve le contexte et le même `thread_id`.                                                                                                                                                                                                                                                |
| Injection MCP                  | ⚠️       | `-c mcp_servers.<name>.command=...` / `args=[...]` / `url=...` injecte les serveurs et déclenche `mcp_tool_call`. Limites : `--trust` ne se combine pas avec `--ignore-user-config` et les outils MCP exigent l’approbation configurée (statique).                                                                                          |
| Entrée en streaming            | ❌       | Pas de flux NDJSON persistant sur stdin dans `codex exec` : un processus par tour (`exec` puis `exec resume <thread_id>`). Pas de delta par token (`agent_message` arrive complet à `item.completed`).                                                                                                                                      |
| Sessions parallèles            | ✅       | 2 `codex exec` simultanés terminent en 6,5 s (vrai parallélisme, threads isolés).                                                                                                                                                                                                                                                           |
| Conditions d’utilisation       | ⚠️       | [OpenAI Terms of Use](https://openai.com/policies/row-terms-of-use/) et [Codex CLI docs](https://developers.openai.com/codex/cli/) : l’usage personnel local via le CLI officiel connecté à son propre abonnement ChatGPT Plus/Pro est couvert ; pas de redistribution commerciale, pas de partage de compte ni de bridge web non officiel. |

### Table de correspondance Codex JSONL → `@lumio/protocol`

| Événement Codex JSONL                                                    | Événement `@lumio/protocol`                    | Notes                                                                    |
| ------------------------------------------------------------------------ | ---------------------------------------------- | ------------------------------------------------------------------------ |
| `thread.started` (`thread_id`)                                           | `setEngineSessionId(thread_id)`                | Utilisé pour `codex exec resume`                                         |
| `item.completed` (`type: "agent_message"`)                               | `message.delta` + `message.completed`          | Pas de streaming par token : un seul delta puis `completed`              |
| `item.started` (`command_execution` / `file_change` / `mcp_tool_call`)   | `tool.call`                                    | `id: item.id`, `name`: `Bash` / `FileChange` / `mcp__<server>__<tool>`   |
| `item.completed` (`command_execution` / `file_change` / `mcp_tool_call`) | `tool.result`                                  | `isError: status === "failed" \|\| exit_code !== 0`                      |
| `turn.completed` (`usage`)                                               | `turn.completed` (`reason: "completed"`)       | `inputTokens`, `outputTokens`, `cacheReadTokens` (`cached_input_tokens`) |
| `turn.failed` / `error`                                                  | `error` + `turn.completed` (`reason: "error"`) | Message expurgé des secrets                                              |
| `SIGINT` initié par Lumio                                                | `turn.completed` (`reason: "interrupted"`)     | Pas d’erreur rouge                                                       |

**Verdict Codex CLI : GO avec limites** (permissions statiques, pas d’entrée en streaming, liste de modèles statique, Chat limité à `-s read-only`).

---

## 2. Antigravity CLI (`agy` — Gemini / Google)

Version testée : `agy 1.5.15`.

| Point                          | Résultat | Observation                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exécution `agy -p` stream-json | ✅       | `agy -p= --output-format stream-json --input-format stream-json` fonctionne (attention : `-p=` attaché, sinon `-p` consomme le flag suivant).                                                                                                                                                                                                                                                                   |
| Entrée en streaming            | ✅       | NDJSON sur stdin : `{"event":"user","message":{"role":"user","content":"..."}}` (champ `event: "user"` + objet `message`).                                                                                                                                                                                                                                                                                      |
| Choix & liste des modèles      | ✅       | **Dynamique** via `agy models` (`<id>\t<label>` sur stdout) ; sélection par `--model <id>`.                                                                                                                                                                                                                                                                                                                     |
| État de connexion              | ✅       | `agy models` échoue proprement si non connecté et renvoie la liste si connecté, sans lire aucun jeton.                                                                                                                                                                                                                                                                                                          |
| Modes (`--mode`)               | ✅       | `--mode plan` (aucune écriture de fichier vérifiée), `--mode accept-edits` (écritures autorisées), `--mode auto`.                                                                                                                                                                                                                                                                                               |
| Permissions headless           | ⚠️       | **Statiques uniquement** en mode `-p` (`init.permission_mode = "always-proceed"`). Contrôlées par `--mode` et `--settings "{\"permissions\":{\"allow\":[...]}}"` (accepté par `agy`). Pas de dialogue dynamique par appel d’outil.                                                                                                                                                                              |
| Interruption                   | ✅       | `SIGINT`/`SIGTERM` arrête le processus ; tour clôturé avec `reason: "interrupted"`.                                                                                                                                                                                                                                                                                                                             |
| Reprise de session             | ✅       | `--conversation <conversation_id>` reprend la conversation avec le contexte intact.                                                                                                                                                                                                                                                                                                                             |
| Injection MCP                  | ⚠️       | `agy` lit `mcp_config.json` (et `permissions.allow` via `--settings` avec entrées `mcp(<serveur>/<outil>)`). Pas de flag équivalent à `--strict-mcp-config` isolant totalement les serveurs utilisateur globaux.                                                                                                                                                                                                |
| Sessions parallèles            | ✅       | 2 processus `agy` simultanés terminent en 17,7 s (~14 s chacun, `conversation_id` distincts).                                                                                                                                                                                                                                                                                                                   |
| Conditions d’utilisation       | ⚠️       | [Antigravity Additional Terms of Service (§6)](https://antigravity.google/terms) et [Google AI Developers](https://ai.google.dev/gemini-api/terms) : usage personnel direct sur action manuelle de l’utilisateur via le binaire officiel non modifié uniquement ; **interdiction stricte** de polling autonome en arrière-plan, d’extraction de jeton OAuth ou d’orchestration multi-agent tierce redistribuée. |

### Table de correspondance Antigravity (`agy`) JSONL → `@lumio/protocol`

| Événement `agy` JSONL                                          | Événement `@lumio/protocol`                    | Notes                                                                |
| -------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------- |
| `event: "init"` (`conversation_id`)                            | `setEngineSessionId(conversation_id)`          | Utilisé pour `--conversation`                                        |
| `step_update` (`step_type: "agent_response"`, `text_delta`)    | `message.delta`                                | Streaming incrémental par `step_index`                               |
| `step_update` (`step_type: "agent_response"`, `state: "DONE"`) | `message.completed`                            | Texte accumulé pour ce `step_index`                                  |
| `step_update` (`step_type: "tool"`, `state: "ACTIVE"`)         | `tool.call`                                    | `id: step_<index>`, `name: tool_name`, `input: tool_info.parameters` |
| `step_update` (`step_type: "tool"`, `state: "DONE"`)           | `tool.result`                                  | `output: tool_info.output`, `isError: state === "ERROR"`             |
| `event: "result"` (`status: "SUCCESS"`)                        | `turn.completed` (`reason: "completed"`)       | `durationMs = round(duration_seconds * 1000)`, `usage` mappé         |
| `event: "result"` (`status: "ERROR"`)                          | `error` + `turn.completed` (`reason: "error"`) | Sauf si interrompu par Lumio → `reason: "interrupted"`               |

**Verdict Antigravity CLI (`agy`) : GO avec limites** (permissions statiques en headless, pas d’isolation stricte des MCP globaux, Chat limité à `--mode plan`, vigilance ToS §6 : usage personnel manuel uniquement).

---

## 3. Synthèse des verdicts

| Fournisseur            | CLI                                  | Verdict             | Modèles                     | Permissions                         | Streaming      | Entrée streaming | Reprise             | MCP                                        |
| ---------------------- | ------------------------------------ | ------------------- | --------------------------- | ----------------------------------- | -------------- | ---------------- | ------------------- | ------------------------------------------ |
| **Claude** (Anthropic) | Claude Agent SDK / `claude`          | **GO**              | Statique                    | Dynamiques (`canUseTool`)           | ✅ deltas      | ✅               | ✅ `resume`         | ✅ `mcpServers` + strict                   |
| **ChatGPT** (OpenAI)   | `codex exec --json`                  | **GO avec limites** | Statique (configurable)     | Statiques (`-s`)                    | ⚠️ par message | ❌ (1 proc/tour) | ✅ `exec resume`    | ⚠️ via `-c`/TOML                           |
| **Gemini** (Google)    | `agy -p --output-format stream-json` | **GO avec limites** | ✅ Dynamique (`agy models`) | Statiques (`--mode` + `--settings`) | ✅ deltas      | ✅ NDJSON        | ✅ `--conversation` | ⚠️ `mcp_config.json` + `permissions.allow` |
