# Fournisseurs et modèles (Phase 8)

Lumio pilote ses fournisseurs via leurs **CLI officiels** avec tes abonnements personnels (sans jamais lire ni copier de jeton OAuth), plus OpenCode et DeepSeek qui s'installent depuis l'interface :

- **Claude (Anthropic)** — Claude Agent SDK / `claude`
- **ChatGPT (OpenAI)** — Codex CLI (`codex exec --json`)
- **Gemini (Google)** — Antigravity CLI (`agy -p= --output-format stream-json --input-format stream-json`)
- **OpenCode** — agent de code open source (`opencode run --format json`) : modèles gratuits sans compte, ou tes comptes via `opencode auth login`
- **DeepSeek** — piloté par le même binaire OpenCode avec ta clé API DeepSeek (`DEEPSEEK_API_KEY`, facturation au jeton chez DeepSeek)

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

## Limite d'usage atteinte : relais et reprise

- **Dans une conversation** : la carte d'erreur propose « Continuer avec… » chez un autre fournisseur connecté. Lumio
  ouvre une nouvelle session avec un résumé (écrit par le nouveau fournisseur) et y renvoie la dernière demande. En Code,
  le worktree est transmis. Non proposé pour les agents et Lumy, dont le fournisseur se choisit dans leurs réglages.
- **Dans la file Kanban** : la tâche se met en pause avec son worktree et reprend seule à la remise à zéro si la file est
  active ; les autres tâches du même fournisseur attendent au lieu d'échouer une par une. Sans heure annoncée, nouvel
  essai toutes les 30 min (8 au plus) ; service surchargé : 5 min.
- **Relais automatique** (désactivé par défaut) : Réglages → Fournisseurs, choisis les abonnements à essayer, dans l'ordre.
  Le code du projet est alors envoyé au fournisseur qui prend le relais.
- Au redémarrage du cœur, les cartes coupées en plein travail reviennent dans « Prêt » et la file active repart.

## Relecture croisée des tâches Kanban

Dans la configuration de la file (Kanban → réglages du projet), choisis un relecteur. Quand l'agent a fini et que la
commande de vérification passe, ce modèle examine le diff complet (fichiers non commités compris) en lecture seule :

- remarques bloquantes → renvoyées à l'agent, puis nouvelle vérification et nouvelle relecture (2 relectures au plus) ;
- sinon, ou s'il reste des remarques → « À relire », avec l'avis affiché sur la carte ;
- relecteur indisponible, à sa limite ou réponse illisible → la carte avance quand même, marquée « Non relu ».

Un diff de plus de 60 000 caractères est tronqué, et les fichiers de verrouillage ou générés sont omis.

## OpenCode et DeepSeek : installation et connexion depuis Lumio (Réglages → Fournisseurs)

Tout se passe **sur la machine du cœur affiché** : ce PC, ou un serveur distant (l'interface y est branchée, les
commandes `providers.install` et `providers.setKey` s'exécutent donc là-bas).

- **Installer** : Lumio télécharge le paquet npm de la plateforme (`opencode-<os>-<arch>`, version épinglée
  `1.19.6`) directement depuis le registre, **vérifie l'empreinte SHA-512**, extrait le binaire dans
  `<données>/providers/opencode/<version>/` (aucun droit administrateur, ni npm ni Node requis). Sur un serveur,
  c'est `~/.lumio-server/data/providers/`. Linux/macOS/Windows, x64 et arm64.
- **OpenCode** : modèles gratuits utilisables sans compte, et filtrage par catégorie dans Réglages → Fournisseurs
  (**OpenCode Go** et **Modèles gratuits** activés par défaut ; **API OpenCode** payante à l'usage et **Autres comptes**
  masqués par défaut). Tu peux renseigner ta clé API OpenCode / OpenCode Go dans Lumio (stockée dans le trousseau local,
  jamais renvoyée à l'interface) pour débloquer les modèles Go et le suivi en direct des quotas OpenCode Go (5 h,
  semaine, mois) dans l'onglet Quotas, ou utiliser « Connecter un compte… » (`opencode auth login`) dans le terminal.
- **DeepSeek** : colle ta clé API ; elle est rangée dans le SecretStore du cœur (safeStorage sur ce PC, fichier
  0600 sur un serveur), transmise au processus uniquement par la variable d'environnement `DEEPSEEK_API_KEY`, et
  n'est jamais renvoyée à l'interface ni écrite dans les journaux. Les modèles `deepseek/*` sont listés par
  `opencode models deepseek`.
- Permissions : statiques. Le mode Plan utilise l'agent `plan` d'OpenCode (lecture seule) ; le mode Auto (y compris
  les agents) passe `--auto`. Dans le Chat et les agents sans projet, `bash`, `edit` et `write` sont refusés via
  `OPENCODE_CONFIG_CONTENT` afin que les outils MCP s'exécutent en mode Auto sans commande dangereuse. Les serveurs
  MCP de Lumio sont injectés via `OPENCODE_CONFIG_CONTENT`.
- Limites : binaires `-baseline` (processeurs sans AVX2) non gérés ; OpenCode n'a pas de prompt système ajoutable,
  le contexte (agent, mémoire…) est donc préfixé au premier message.

## OpenCode et OpenCode Go : sessions rapides

- **Serveur gardé chaud.** `opencode run` recharge tout OpenCode à chaque message. Lumio garde donc un `opencode serve`
  (127.0.0.1, mot de passe aléatoire) et lui envoie les tours en HTTP. Mesuré sur un VPS chargé, pour une réponse d'un
  mot : environ 21 s avant ; environ 13 à 19 s au premier tour, puis 1 à 1,5 s. Le texte s'affiche au fil de l'eau et
  les outils apparaissent dès leur lancement.
- **Mémoire.** Un serveur occupe environ 400 Mo. Il s'arrête après 5 minutes d'inactivité ; deux serveurs inactifs au
  maximum. Il n'est réutilisé que pour les mêmes clés, serveurs MCP et droits, et par un seul tour à la fois.
- **Repli.** Si `opencode serve` ne démarre pas, le tour passe par `opencode run`. `LUMIO_OPENCODE_SERVER=0` impose ce
  mode.
- **Skills.** OpenCode décrit tous les skills de `~/.claude/skills` dans chaque requête (environ 23 000 jetons pour 140
  skills). Ils sont coupés hors des sessions Code (Chat, Lumy, agents sans projet). Dans l'onglet Code, le filtre de
  skills de Lumio s'applique aussi à OpenCode.
- **Quota épuisé.** Si OpenCode annonce une attente de plus d'une minute, Lumio arrête le tour et affiche la limite.
- Un seul flux d'événements par serveur, jamais rouvert : le fermer entre deux tours fige OpenCode 1.19.6 à 100 % CPU.

## Quotas

- Claude (`/usage` du SDK officiel), Antigravity (`agy /usage`) et OpenCode Go (API officielle, avec ta clé) sont
  interrogés à l'ouverture de l'onglet Quotas, au plus une fois par minute. Codex les note dans ses sessions locales.
- La lecture Claude n'envoie aucun message (aucun quota consommé) et compte aussi l'usage hors de Lumio : claude.ai,
  terminal, autres appareils. Claude annonce en plus ses limites pendant un tour ; la mesure la plus récente gagne.
  La méthode du SDK est marquée expérimentale : à revérifier à chaque mise à jour du SDK.
- Après un tour sur un modèle `opencode-go/…`, le quota Go est relu automatiquement (au plus une fois par minute).
- Antigravity a deux groupes séparés : Gemini, et Claude et GPT. Les deux sont affichés.
- Une vérification qui échoue est signalée sur la carte ; les dernières valeurs connues restent affichées avec leur âge.

## Logos

`apps/desktop/src/renderer/src/app/brands/` : un logo par marque, choisi d'après le nom du modèle (`brands.ts`). Un modèle
inconnu prend le logo de son fournisseur.
