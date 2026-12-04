# Lumio — Plan du MVP

> Document de référence pour Claude Code (Sonnet 5.5). À placer à la racine du repo `lumio/`.
> Une phase = une session Claude Code (mode Plan d'abord, puis exécution). Ne jamais attaquer la phase N+1 tant que les critères de la phase N ne sont pas validés.

## 1. Objectif du MVP

Une app desktop **Electron** au design sombre/néon, avec :

- un onglet **Chat** : liste des conversations, nouveau chat, réponses en streaming ;
- un onglet **Code** : sessions de code sur un dossier local, quasi identiques à Claude Code Desktop (appels d'outils, demandes de permission, modes, diff, terminal, commit) ;
- un écran **MCP** : registre central des serveurs MCP, injectés automatiquement dans chaque session.

Moteur unique pour le MVP : **Claude Code** (abonnement Claude Pro), piloté via le **Claude Agent SDK (TypeScript)**. L'architecture doit déjà permettre d'ajouter Antigravity CLI et de déporter le cœur sur un VPS.

### Hors périmètre du MVP (plus tard)

Antigravity CLI, passerelle MCP agrégée, quotas, workflows/automatisations, serveur VPS + interface web, navigateur IA, checkpoints dans l'UI, kanban, mémoire partagée, modèles locaux, **agents nommés**.

## 2. Architecture

```
┌──────────────────────── Electron ────────────────────────┐
│  Renderer (React)  ──WebSocket (127.0.0.1 + jeton)──┐     │
│                                                     ▼     │
│  Main process ──démarre──▶  @lumio/core (Node)            │
│                              ├─ SessionManager            │
│                              ├─ Adapters: ClaudeAdapter   │
│                              │   (plus tard: Antigravity) │
│                              ├─ McpRegistry               │
│                              ├─ Git (diff, commit)        │
│                              ├─ Terminal (node-pty)       │
│                              └─ Storage (SQLite)          │
└───────────────────────────────────────────────────────────┘
```

Principes non négociables :

1. **Le renderer ne parle qu'au core, et seulement par WebSocket** (pas d'IPC métier). Le même core pourra tourner seul sur le VPS et servir une interface web sans rien réécrire.
2. **Le core ne dépend pas d'Electron.** Il expose `startCore({ host, port, token, dataDir })` et a son propre point d'entrée CLI (`lumio-core`).
3. **Format d'événements commun** entre adaptateurs (défini avec zod dans `@lumio/protocol`). Le renderer ne connaît jamais le format natif de Claude Code ou d'Antigravity.
4. On pilote les **binaires et SDK officiels**. On ne réutilise jamais les jetons OAuth de Claude ou Google dans notre propre code. Usage **personnel** uniquement : ne jamais redistribuer Lumio avec des identifiants d'abonnement (voir `docs/spikes.md` §10) ; prévoir plus tard une option « clé API » en secours.

## 3. Stack

- **Monorepo** pnpm workspaces + TypeScript strict.
  - `apps/desktop` : Electron + electron-vite + React 19 + Tailwind CSS.
  - `packages/core` : cœur Node (adaptateurs, sessions, stockage, MCP, git, terminal).
  - `packages/protocol` : schémas zod partagés (messages WS + événements d'agent).
- **Agent** : `@anthropic-ai/claude-agent-sdk` (option `canUseTool` pour les permissions, `permissionMode`, `mcpServers`, `resume`, `cwd`, streaming partiel). Vérifier chaque option dans la doc à jour avant de coder. Acquis Phase 0 : version épinglée (0.3.328) ; entrée en **streaming** (itérable asynchrone) obligatoire pour `setPermissionMode`/`interrupt` ; `permissionMode` et `settingSources` toujours passés explicitement (sinon le défaut du CLI, éventuellement `auto`, et les plugins/hooks/MCP de l'utilisateur sont chargés : 42 s vs 5 s avant le 1er delta) ; chemins absolus pour les commandes MCP.
- **Stockage** : SQLite via `better-sqlite3` + Drizzle ORM (migrations versionnées).
- **Terminal** : `node-pty` (core) + `xterm.js` (renderer).
- **Git** : `simple-git` ; rendu du diff avec `react-diff-view` (ou `diff2html`).
- **Markdown** : `react-markdown` + `remark-gfm` + Shiki pour la coloration.
- **MCP** : `@modelcontextprotocol/sdk` (client) pour tester une connexion et lister les outils.
- **Secrets** : `safeStorage` d'Electron (chiffrement par l'OS). Le core reçoit les secrets déchiffrés au démarrage d'une session.
- **Tests** : Vitest (core + protocol), Playwright pour Electron (smoke tests UI).
- **Qualité** : ESLint + Prettier, GitHub Actions (lint, typecheck, tests).
- **Packaging** : electron-builder, cible **Windows** d'abord (NSIS), avec `@electron/rebuild` pour les modules natifs (`better-sqlite3`, `node-pty`).

## 4. Design (validé)

- Fond `#07070B`, panneaux `#0B0B11` / `#09090E` / `#0E0E18`, bordures `#1C1C2B`.
- Texte `#E8E8F2`, secondaire `#9898B0`.
- Accent Chat : violet néon `#A78BFA` (bouton `#8B5CF6`). Accent Code : bleu néon `#60A5FA` (bouton `#3B82F6`).
- Dégradé violet→bleu **uniquement** pour le logo et les boutons d'envoi, halo léger (`box-shadow` 12–18 px).
- Polices : Geist + Geist Mono (embarquées localement, pas de CDN).
- Disposition : colonne de fonctionnalités 216 px → colonne de liste 272–300 px → zone principale → (Code) panneau Diff/Aperçu/Terminal à droite.
- Référence visuelle : maquettes « Néon · onglet Chat » et « Néon · onglet Code » du canvas de design.
- Accessibilité : contraste texte ≥ 4.5:1, vrais `<button>`, focus visible, navigation clavier.

## 5. Modèle de données (SQLite)

- `projects` (id, name, path, created_at)
- `sessions` (id, kind `chat|code`, project_id?, title, engine `claude`, model, permission_mode, cwd, branch?, engine_session_id, status `idle|working|waiting|error`, created_at, updated_at)
- `events` (id, session_id, seq, type, payload JSON, created_at) — journal append-only, source de vérité pour réafficher une session
- `mcp_servers` (id, name, transport `stdio|http`, command?, args JSON?, url?, env_keys JSON, enabled_global, created_at)
- `mcp_bindings` (mcp_server_id, project_id?, session_id?, enabled)
- `secrets` : stockés côté Electron via `safeStorage` (fichier chiffré), jamais en clair dans SQLite.

## 6. Protocole (extrait)

Événements d'agent (tous avec `sessionId`, `seq`, `ts`) :

- `session.status` (idle / working / waiting / error)
- `message.user`, `message.delta` (texte en streaming), `message.completed`
- `tool.call` (id, name, input), `tool.result` (id, output, isError)
- `permission.request` (requestId, tool, input, suggestions) / `permission.response` (allow / allowAlways / deny)
- `plan.update` (liste de tâches de l'agent)
- `turn.completed` (usage tokens, durée, `reason`: completed / interrupted / error)
- `error`

Mapping SDK → événements Lumio (Phase 0 : le SDK n'émet pas `message.completed`, `tool.result`, `turn.completed`, `plan.update`) :
`stream_event` `text_delta` → `message.delta` · `assistant` → `message.completed` + `tool.call` (blocs `tool_use`) · `user` (blocs `tool_result`) → `tool.result` · `canUseTool` → `permission.request` (`suggestions` du SDK ; `allowAlways` = `allow` + `updatedPermissions`) · `ExitPlanMode` = demande de validation de plan · `TodoWrite` → `plan.update` (à vérifier) · `result` → `turn.completed` (`error_during_execution` après `interrupt()` = `interrupted`, pas une erreur).

Commandes client → core : `session.create`, `session.send`, `session.interrupt`, `session.setMode`, `session.setModel`, `permission.respond`, `session.list`, `session.get`, `session.rename`, `session.delete`, `git.diff`, `git.commit`, `terminal.open|write|resize|close`, `mcp.list|add|update|remove|test|bind`.

## 7. Phases

### Phase 0 — Spike de faisabilité (½ journée) — ✅ fait (GO avec ajustements, voir `docs/spikes.md`)

But : lever les inconnues avant d'écrire l'app.

- Script Node qui lance une requête via l'Agent SDK **avec la connexion de l'abonnement Claude Pro** (pas de clé API) et affiche le flux d'événements.
- Tester : streaming partiel, `canUseTool` (demande de permission interceptée), `permissionMode` (`default`, `acceptEdits`, `plan`), `resume`, `mcpServers` avec un serveur MCP simple.
- Enregistrer des transcripts réels en **fixtures JSONL** (`packages/core/test/fixtures/`).
- Bonus : enregistrer aussi un transcript `agy -p --output-format stream-json` pour préparer l'adaptateur Antigravity.

Critères : `docs/spikes.md` répond oui/non à chaque point, avec les limites rencontrées.

**À faire en début de Phase 1** : rejouer les spikes sur Windows natif avec le compte Pro (`cd spikes && pnpm install && pnpm spike:win`, `01`, `03`, `06`), et valider `node-pty` avec Electron.

### Phase 1 — Squelette et design system — ✅ fait (voir `docs/screenshots/`; reste à valider sur Windows : `pty-smoke`, barre de titre, CI)

- Monorepo, electron-vite, Tailwind avec les tokens de la section 4, polices locales.
- Coquille de l'app : colonne de fonctionnalités (Chat, Code, MCP, Paramètres actifs ; Projets, Agents, Workflows, Navigateur, Terminal grisés « bientôt »), colonne de liste, zone principale, routing.
- Composants de base : Button, IconButton, Input, Badge de statut, Panel, ListItem, Kbd.
- ESLint, Prettier, Vitest, Playwright, CI GitHub Actions.

Critères : `pnpm dev` ouvre la coquille fidèle aux maquettes, `pnpm test` et la CI passent.

### Phase 2 — Core, protocole, stockage — ✅ fait (intégration Claude réelle validée sous Linux le 2026-11-20 ; à relancer sous Windows : `LUMIO_E2E_CLAUDE=1`)

- `@lumio/protocol` : schémas zod de la section 6.
- `@lumio/core` : serveur WebSocket (127.0.0.1, port aléatoire, jeton généré par le main process), SQLite + migrations, `SessionManager`, interface `AgentAdapter`, `ClaudeAdapter` (Agent SDK), `FakeAdapter` qui rejoue les fixtures.
- Le main Electron démarre le core et transmet port + jeton au renderer.
- Client WS côté renderer (reconnexion auto, file d'attente) + store (Zustand).

Critères : tests Vitest du `SessionManager` avec `FakeAdapter`, et une requête réelle de bout en bout affichée en texte brut.

Notes Phase 2 : commandes ajoutées au §6 : `session.resume`, `session.close` ; moteur `fake` (tests/CLI) en plus de `claude` ; `git.*`, `terminal.*`, `mcp.*` sont validées par le protocole mais renvoient `not_implemented` jusqu'aux Phases 5/6 ; `better-sqlite3` sera à recompiler pour l'ABI d'Electron (`@electron/rebuild`) quand le main démarrera le core (Phase 7 au plus tard) ; les fixtures vivent dans `packages/core/test/fixtures/` ; CLI de test : `pnpm --filter @lumio/core cli -- --approve allow`.

### Phase 3 — Onglet Chat — ✅ fait (e2e Playwright + conversation réelle validés sous Linux le 2026-11-20 ; à valider sous Windows : `pnpm dev`, `LUMIO_E2E_CLAUDE=1 pnpm e2e`)

- Liste des chats groupée (Aujourd'hui, Hier, 7 derniers jours), recherche, renommer, supprimer, « Nouveau chat ».
- Conversation : rendu markdown + code coloré, streaming, bouton Stop, sélecteur de modèle, appels MCP affichés en ligne.
- Un chat tourne dans un dossier de travail isolé propre à Lumio, avec les outils d'écriture et le Bash désactivés.
- Titre auto du chat après le premier échange.

Critères : créer, reprendre après redémarrage de l'app, et supprimer un chat ; le streaming est fluide.

Notes Phase 3 : le core tourne dans un `utilityProcess` supervisé par le main (même port et même jeton après redémarrage) ; `pnpm dev` compile le core puis lance l'app ; `pnpm dev:fake` (moteur fake, sans quota) ; `pnpm e2e` (Playwright + Electron, fake) ; `better-sqlite3` ≥ 12 est en Node-API avec binaires précompilés : il se charge tel quel dans Electron (`pnpm rebuild:electron` le vérifie et ne recompile qu'en repli) ; chat = dossier isolé `<données>/core/chats/<id>` + aucun outil intégré (`tools: []`) ; titre auto = début du 1er message ; modèles : Sonnet 5.5 (défaut), Opus 5.5, Haiku 5.5.

### Phase 4 — Onglet Code (cœur) — ✅ fait (e2e fake + session réelle validés sous Linux le 2026-11-20 ; à valider sous Windows : sélecteur de dossier, chemins `C:\`, notifications système)

- « Nouvelle session » : choix du dossier, détection git, branche courante, environnement « Local ».
- Liste des sessions avec statut (en cours / attend ta validation / terminée) et notification système quand une session attend.
- Conversation Code : blocs d'outils repliables (Read, Edit, Bash, MCP…), plan/todo de l'agent, résumé +/− des modifications.
- **Permissions dans l'UI** : carte avec Autoriser une fois / Toujours autoriser / Refuser, branchée sur `canUseTool`.
- Modes `default` / `acceptEdits` / `plan` avec ⇧Tab, interruption avec Échap, reprise d'une session après redémarrage (`resume`).

Critères : sur un vrai repo, demander une modification, valider une permission, interrompre, reprendre le lendemain.

Notes Phase 4 : projets (`project.add/list/update/remove/files`) et archivage (`session.archive/unarchive`) ajoutés au protocole ; chemins de projet validés **uniquement par le core** (absolu, `realpath`, pas de racine de disque, dédoublonnage insensible à la casse sous Windows) ; le cwd d'une session de code est le dossier du projet ; « Toujours autoriser » est assaini côté core (règle de CET outil, destination `session`, jamais `localSettings`) ; les mentions `@` sont validées par le core (Claude Code les lit sans permission) ; plan `ExitPlanMode` approuvé → retour au mode `default` ; réglages Claude Code de l'utilisateur désactivés par défaut, par projet ; faux moteur : balises `[tool] [perm] [bash] [plan] [todo] [edit] [slow]` dans le message ; la sélection de dossier et les notifications passent par deux IPC étroits du preload (aucun IPC métier).

### Phase 5 — Panneaux Diff, Terminal, Commit — ✅ fait (e2e fake validés sous Linux le 2026-11-20 ; à valider sous Windows : terminal PowerShell/ConPTY, commit réel avec ton identité Git, CI)

- Panneau de droite à onglets : **Diff** (git diff de la session, par fichier), **Terminal** (node-pty dans le dossier de la session), **Aperçu** (placeholder pour plus tard).
- Bouton **Commit** : message proposé par l'agent, modifiable, puis `git commit`. Bouton **Annuler** = `git restore` sur les fichiers touchés, avec confirmation.

Critères : le diff se met à jour après chaque édition de l'agent ; un commit apparaît dans `git log`.

Notes Phase 5 : `git.*` (status, diff, stage, unstage, commit, init, suggestMessage) et `terminal.*` (open, write, resize, close, + `terminal.list`) prennent un `projectId` (toutes les sessions d'un projet partagent le dossier ; pas de worktrees) ; tout est exécuté par le core (`simple-git`, `node-pty`), jamais par le renderer. Aucune commande destructive : pas de reset/clean/checkout/push ; `unstage` = `restore --staged` (index seulement). **Écarts avec ce plan** : le bouton **Annuler** (`git restore`) n'est pas implémenté (interdit par la consigne « aucune commande destructive » de cette phase — à décider plus tard) ; le message de commit est saisi par l'utilisateur, « Proposer un message » (session éphémère sans outils, mode `plan`) est optionnel et jamais auto-commité ; l'onglet **Aperçu** est un placeholder désactivé ; panneau placé **en bas** (pleine largeur de la zone Code). Chemins validés (relatifs, ni `..` ni absolu ni `.git`, `realpath` du plus proche ancêtre ⊂ projet) ; dossier sous-dossier d'un dépôt parent = état `nested` (refusé) ; non-dépôt = proposition de `git init` sur clic uniquement. Diff : limites 512 Ko / 20 000 lignes côté core, 5 000 lignes de rendu et 2 000 de coloration côté renderer (« diff trop volumineux »), binaires signalés. Terminal : le client n'envoie ni cwd ni shell (PowerShell sous Windows, `$SHELL` ailleurs), environnement sans `LUMIO_*`, historique borné (256 Ko) rejoué après rechargement, processus tués à la fermeture d'un onglet, à la suppression du projet et à l'arrêt du cœur. Raccourci `Ctrl+J` (masquer/afficher). Linux : node-pty n'a pas de binaire précompilé, `g++` est requis pour le compiler (`node-gyp rebuild` dans node-pty) ; Windows utilise les prébuilds. Noms de commandes : `terminal.open/write` (PLAN §6) et non create/input.

### Phase 6 — Registre MCP — ✅ fait (e2e fake + session réelle avec Claude validés sous Linux le 2026-11-20 ; à valider sous Windows : `cmd /c npx`, `.cmd`, safeStorage/DPAPI réel, chemin `~/.claude.json`, serveurs Notion/GitHub réels)

- Écran MCP : liste, ajout (stdio : commande + args + variables ; http : URL + en-têtes), modification, suppression.
- **Tester la connexion** : connexion via `@modelcontextprotocol/sdk` et liste des outils exposés.
- Secrets saisis une fois, chiffrés via `safeStorage`.
- Activation globale, par projet ou par session ; injection automatique dans `mcpServers` à la création de chaque session.
- Import des configs existantes (`~/.claude.json`, config de Claude Desktop) avec aperçu avant import.

Critères : ajouter le MCP Notion et GitHub, les voir utilisés dans une session Code sans configuration supplémentaire.

Notes Phase 6 : migration 0003 (`description`, `enabled`, `header_keys`, transport `sse`, dernier test, nom unique). **Écarts avec ce plan** : transports `stdio|http|sse` ; liaisons projet **et session** résolues par le cœur (l'UI n'expose que global/projet) ; commandes du §6 conservées (`mcp.list|add|update|remove|test|bind`) + `mcp.importPreview`, `mcp.import`, `mcp.active` ; événement d'agent `mcp.status` ajouté ; MCP **uniquement dans les sessions de code** (pas dans les chats) ; le transport « fichier chiffré côté Electron » est un pont privé cœur ↔ processus principal (`docs/mcp-secrets.md`). Règle : serveur actif = `enabled` ET (liaison session > liaison projet > `enabled_global`). Secrets : toutes les valeurs d'env/en-têtes dans le `SecretStore` (`RemoteSecretStore` ↔ `SafeStorageSecretStore`), SQLite ne garde que des noms ; args et URL en clair (avertissement UI). Import : `extractTopLevelKey` saute toutes les autres clés de `~/.claude.json` sans les décoder (jamais lues ni journalisées) ; aperçu = noms seulement, valeurs en mémoire du cœur puis directement dans le SecretStore. Windows : `npx|npm|pnpm|yarn|uvx|bunx|*.cmd|*.bat` → `cmd /c …` (logique partagée dans `@lumio/protocol`, commande exacte affichée avant ajout). Les connecteurs du compte Claude restent chargés par le SDK (spike §2) : seuls les serveurs injectés par Lumio sont rapportés dans l'indicateur ; `strictMcpConfig` n'est PAS activé (décision à prendre : sessions hermétiques ou non).

### Phase 7 — Finitions et packaging — ✅ fait (Linux : tests, e2e, app empaquetée + smoke, installateur .exe construit ; à valider sous Windows : installation, SmartScreen, désinstallation, exécution)

- Écran Paramètres : modèle par défaut, mode par défaut, dossier de données, raccourcis.
- États vides, erreurs claires (CLI introuvable, non connecté, quota atteint), journal de débogage exportable.
- Installateur Windows via electron-builder, test sur une machine propre.

Critères = **MVP terminé** (section 8).

Notes Phase 7 : sessions MCP hermétiques (`strictMcpConfig` par défaut ; réglage global + surcharge par projet, migration 0004) ; accueil / état de connexion (`claude.check` : seul le booléen `loggedIn` de `claude auth status` est lu) ; terminal « accueil » sans projet (dossier personnel choisi par le cœur) ; Réglages réels ; palette Ctrl+K et aide Ctrl+/ ; instance unique, arrêt propre du cœur (`lumio:shutdown`), logs avec rotation, variables de test retirées en production, `--self-test` ; liste des conversations virtualisée, transcripts en `content-visibility`, événements groupés par image ; electron-builder NSIS par utilisateur (cœur copié hors asar par `afterPack`), workflow `release.yml` (artefact seulement). **Écarts** : installateur ~280 Mo ; `productName: Lumio` change le dossier de données ; version `0.1.0` ; pas de fenêtrage JS du transcript. Rapport §8 : `docs/mvp-checklist.md`.

### Phase 8 — Choix du fournisseur et du modèle — ✅ fait (spikes, adaptateurs Codex & Antigravity, capacités, registre MCP par adaptateur, UI Chat/Code/Accueil/Réglages, tests unitaires + E2E + tours réels validés sous Linux le 2026-11-23 ; à valider sous Windows : `codex` et `agy` natifs)

### Phase 9 — Navigateur intégré, Aperçu et pilotage par l'agent — ✅ fait (Linux : tests unitaires, e2e Electron, tour réel Claude le 2026-11-25 ; à valider sous Windows et avec Codex / Antigravity réels)

Une `WebContentsView` unique (processus principal, profil `persist:lumio-browser`) partagée par l'onglet **Navigateur** et l'**Aperçu** du panneau Code ; commandes `browser.*` relayées par le core (pont `parentPort`), état `browser.state` ; MCP intégré `lumio_browser` (Streamable HTTP sur le serveur du core, jeton distinct) injecté dans les sessions de code des 3 fournisseurs, soumis au mode de permission ; réglage « Proposer le navigateur à l'agent » + effacement des données. Seule IPC ajoutée : mise en page de la vue. Doc : `docs/browser.md`.

### Phase 10 — Serveurs distants (piloter un VPS) — ✅ fait (Linux : tests unitaires, SSH réel ssh2, e2e Electron, installation + démarrage + tunnel réels avec un connecteur local le 2026-11-26 ; à valider : connexion depuis Windows vers un vrai VPS, première release avec paquet serveur)

Le cœur LOCAL se connecte en SSH (ssh2, clé / agent / mot de passe, clé d'hôte vérifiée à la première connexion puis épinglée), installe sur le serveur le cœur de la même version (`~/.lumio-server/<version>`, paquet Linux x64 publié avec la release et vérifié par SHA-256 ; Claude Code récupéré par npm sur le serveur), le lance détaché (`--server`, 127.0.0.1 seulement, secrets en fichier 0600) et ouvre un tunnel local. L'interface s'y branche comme au cœur local : projets, sessions, terminal et fichiers du serveur ; les sessions continuent quand Lumio est fermé. Page **Serveurs**, sélecteur de machine dans la barre de titre, choix d'un dossier distant (`fs.listDirs`). Aucune IPC ajoutée : commandes `remote.*` en WebSocket vers le cœur local. Doc : `docs/remote.md`.

### Phase 11 — Économie de tokens et skills — ✅ fait (mesures réelles, tests unitaires, e2e Electron, tour réel Claude : skill invoqué, compaction 13,8 k → 2,4 k, le 2026-11-27)

Mesures de consommation (`docs/skills-et-tokens.md`) → filtre des skills (option `skills` du SDK, −46 % au 1er tour d'une session de code), jauge de contexte par session (`turn.completed.contextTokens`/`contextWindow`), compaction à la demande (`session.compact`, événement `context.compacted`, capacité `compact`). Page **Skills** : skills Lumio (création, édition, import de `~/.claude/skills`) servis par un plugin local, skills de Claude Code découverts et cochables ; réglage `skillFilter`.

### Phase 12 — Chat utile : outils, aperçus, effort — ✅ fait (tests unitaires, e2e Electron, tour réel Claude : MCP appelé depuis un chat, effort `low` puis `high`, le 2026-11-28)

Le Chat reçoit les serveurs MCP de portée globale et le navigateur intégré (réglage `chatTools`, activé par défaut ; chaque outil reste soumis à autorisation) et affiche leurs appels (`ToolCard`). Les blocs `html`/`svg`/`markdown` d'un message ont un aperçu (onglets Aperçu | Code, copie, enregistrement) : les pages sont déposées au cœur (`artifact.put`) et servies sous une adresse aléatoire (`/artifact/<id>`, CSP sans réseau, `sandbox`) dans un iframe isolé. Barre d'**effort** (faible → élevé) : paramètre `effort` du SDK pour Claude (changement à chaud), `model_reasoning_effort` pour Codex, variantes de modèle pour Gemini (regroupées en une famille) ; colonne `sessions.effort`, commande `session.setEffort`. Refonte visuelle du Chat (accueil à suggestions, messages, cartes d'outils) ; chat Gemini en mode `auto`.

### Phase 13 — Projets du Chat (comme claude.ai) — ✅ fait (tests unitaires, e2e Electron le 2026-11-30)

Onglet « Projets » : liste (recherche, tri, favoris, archives), page projet (instructions, base de connaissances texte avec jauge de capacité, conversations du projet, composer). Conversations rangées/déplacées depuis la liste du Chat. Migration `0007_chat_projects.sql`, commandes `chatProject.*` et `session.setChatProject`, service `packages/core/src/chat-projects.ts`. Limites : `docs/known-limits.md`.
### Phase 14 — Quotas et recherche globale — ✅ fait (tests unitaires, e2e Electron, mesure réelle du coût cumulé du SDK le 2026-11-30 ; à valider sous Windows)

Onglet **Quotas** (`usage.summary`) : tokens (entrée, sortie, cache), tours et équivalent API agrégés depuis les `turn.completed` du journal, par jour (heure locale), fournisseur, projet et session, sur 1/7/30/90 jours. Limites de l'abonnement Claude : `rate_limit_event` du SDK → événement `rate.limit` (fenêtres 5 h / semaine, utilisation, remise à zéro), notice unique au-delà de 80 %. `turn.completed.costUsd` devient le coût du tour (le `total_cost_usd` du SDK est cumulé). **Recherche globale** (`search.query`, Ctrl+K ou Ctrl+Maj+F) : titres et messages complets, index FTS5 `search_fts` tenu par triggers (migration `0008_search.sql`, accents ignorés, préfixes), extraits surlignés, ouverture de la session.

### Phase 15 — Agents (v0.2.1) — ✅ fait (tests unitaires, e2e Electron)

Onglet **Agents** : IA nommées avec rôle, instructions, mission et contexte (prompt système), conversation dédiée (session de chat en mode `auto`, masquée du Chat), accès aux MCP globaux, échanges entre agents par le MCP interne `lumio_agents` (`list_agents`, `ask_agent`, jeton HMAC par session, profondeur 3), planification cron (5 champs, heure locale, vérifiée par le cœur toutes les 20 s). Migration `0009_agents.sql`, commandes `agent.*`, service `packages/core/src/agents.ts`. Limites : `docs/known-limits.md`.

### Phase 16 — Interface web — ✅ fait (tests unitaires, e2e Chromium avec moteur factice le 2026-12-04 ; à valider : derrière Caddy sur un vrai domaine, téléphone)

Le cœur `--server` sert aussi l'interface à un navigateur (`--web --public-origin https://…`, `packages/core/src/web.ts`) : fichiers statiques (`build:web`, embarqués dans le paquet serveur), mot de passe scrypt (`lumio-core web-password`), cookie de session, jeton WS dérivé, contrôle d'`Origin`. Le renderer s'amorce sans preload (`host/web-host.ts`, page de connexion) ; navigateur intégré et serveurs masqués. `start.sh` lit `data/web.env`. Doc : `docs/web.md`, exemple `deploy/web/Caddyfile`.

## 8. Définition du MVP terminé

- [~] L'installateur Windows s'installe et l'app démarre sans terminal ouvert (construit + smoke Linux ; à valider sous Windows).
- [x] Chat : créer, converser en streaming, retrouver et supprimer des chats.
- [x] Code : session sur un repo, permissions validées dans l'UI, modes, interruption, reprise.
- [x] Diff, terminal et commit fonctionnent dans l'app.
- [x] Un MCP ajouté une fois dans Lumio est disponible dans toutes les sessions concernées.
- [x] Le core démarre aussi seul en ligne de commande (`lumio-core`), base de la future version VPS.
- [x] Lint, typecheck et tests passent en CI.

## 9. Après le MVP (feuille de route)

1. **v1** : adaptateur Antigravity (`agy -p` en stream-json, règles `permissions.allow` pour les MCP), passerelle MCP agrégée, tableau de bord des quotas, checkpoints dans l'UI.
2. **v2** : core sur le VPS derrière Tailscale + interface web/PWA, notifications push, workflows (horaire, API, webhook GitHub) avec liste d'actions autorisées.
3. **v3** : navigateur IA, MCP Apps et elicitation dans le chat, livrables commentables, modèles locaux (RTX 5070), worktree par session.
4. **Plus tard** : agents nommés (équipes, rôles, moteurs, mémoire partagée), kanban.

## 10. Méthode de travail avec Claude Code

- Placer ce fichier à la racine et créer un `CLAUDE.md` avec le bloc ci-dessous.
- Une phase par session : `/clear`, mode Plan (⇧Tab), faire valider le plan, puis exécuter.
- À la fin de chaque phase : tests verts, mise à jour de la case de la phase dans ce fichier, commit `phase-N: …`.
- En cas de doute sur une option du SDK ou d'un CLI : vérifier la doc à jour, ne pas deviner.

### Bloc à copier dans `CLAUDE.md`

```md
# Lumio

App desktop Electron (pnpm monorepo, TypeScript strict) qui pilote Claude Code via le Claude Agent SDK.
Le plan de référence est dans PLAN.md : suivre la phase en cours, ne pas anticiper les suivantes.

## Règles
- Le renderer ne communique avec @lumio/core que par WebSocket ; pas d'IPC métier.
- @lumio/core ne doit importer aucun module Electron.
- Tout message WS et tout événement d'agent est défini et validé dans @lumio/protocol (zod).
- Jamais de jeton OAuth Claude/Google lu ou réutilisé par notre code ; on passe par le SDK/CLI officiel.
- Secrets uniquement via safeStorage, jamais en clair dans SQLite ni dans les logs.
- Couleurs et polices : utiliser les tokens Tailwind définis, pas de valeur en dur.
- Chaque fonctionnalité du core a des tests Vitest (utiliser FakeAdapter + fixtures).
- Cible principale : Windows. Penser aux chemins Windows et à ConPTY pour node-pty.

## Commandes
- pnpm dev — lance l'app
- pnpm test — tests
- pnpm lint && pnpm typecheck
```
