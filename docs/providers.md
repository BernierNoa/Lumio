# Fournisseurs et modèles (Phase 8)

Lumio pilote trois fournisseurs via leurs **CLI officiels** avec tes abonnements personnels (sans clé API, sans jamais lire ni copier de jeton OAuth) :

- **Claude (Anthropic)** — Claude Agent SDK / `claude`
- **ChatGPT (OpenAI)** — Codex CLI (`codex exec --json`)
- **Gemini (Google)** — Antigravity CLI (`agy -p= --output-format stream-json --input-format stream-json`)

## Tableau des capacités

| Capacité                                 | Claude (Anthropic)                  | ChatGPT (OpenAI / Codex)                | Gemini (Google / `agy`)                                                           |
| ---------------------------------------- | ----------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------- |
| Permissions dynamiques (outil par outil) | ✅ (`canUseTool`)                   | ❌                                      | ❌                                                                                |
| Permissions statiques (mode / sandbox)   | ✅                                  | ✅ (`-s read-only` / `workspace-write`) | ✅ (`--mode plan` / `accept-edits` + `--settings`)                                |
| Interruption d'un tour                   | ✅                                  | ✅ (`SIGINT`)                           | ✅ (`SIGINT`)                                                                     |
| Reprise de session                       | ✅ (`resume`)                       | ✅ (`codex exec resume`)                | ✅ (`--conversation`)                                                             |
| Entrée en streaming persistante          | ✅                                  | ❌ (1 processus par tour)               | ✅ (NDJSON stdin)                                                                 |
| Streaming delta par token                | ✅                                  | ❌ (message complet à la fin)           | ✅ (`text_delta`)                                                                 |
| Liste de modèles                         | Statique (configurable)             | Statique (configurable)                 | ✅ Dynamique (`agy models`)                                                       |
| Changement de modèle en cours de session | ✅                                  | ✅ (au tour suivant)                    | ❌ (fixé au démarrage)                                                            |
| Mode Chat « 0 outil »                    | ✅ (`tools: []`)                    | ⚠️ limité à `read-only`                 | ⚠️ limité à `--mode plan`                                                         |
| Injection MCP depuis le registre Lumio   | ✅ `mcpServers` + `strictMcpConfig` | ⚠️ `-c mcp_servers.*` + `extraEnv`      | ⚠️ `mcp_config.json` + `permissions.allow` (0700/0600, nettoyé en fin de session) |

L'interface et le cœur s'adaptent aux capacités déclarées par chaque adaptateur : toute fonctionnalité non supportée est désactivée avec une explication visible, jamais simulée en silence.

## Prérequis de connexion

| Fournisseur | Installation                    | Connexion (abonnement)   | Vérification par Lumio                               |
| ----------- | ------------------------------- | ------------------------ | ---------------------------------------------------- |
| **Claude**  | Embarqué par le SDK ou `claude` | `claude login`           | `claude auth status` (booléen `loggedIn` uniquement) |
| **ChatGPT** | `npm i -g @openai/codex`        | `codex login`            | `codex login status`                                 |
| **Gemini**  | Installateur officiel `agy`     | `agy` (dans un terminal) | `agy models`                                         |

## Limites et conditions d'utilisation

- **Usage personnel uniquement** : chaque CLI est invoqué tel quel, uniquement sur action directe de l'utilisateur dans Lumio (pas de polling autonome, pas de redistribution avec abonnements grand public). Voir le détail des sources dans [docs/spikes-providers.md](spikes-providers.md).
- **Windows** : la validation réelle de `codex` et `agy` sous Windows reste à effectuer (les tests réels et Playwright de la Phase 8 ont tourné sous Linux).
