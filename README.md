# Lumio

[![CI](https://github.com/BernierNoa/Lumio/actions/workflows/ci.yml/badge.svg)](https://github.com/BernierNoa/Lumio/actions/workflows/ci.yml)
![Version](https://img.shields.io/badge/version-0.5.0-8B7CF6)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-22c55e)](LICENSE)
![Electron](https://img.shields.io/badge/Electron-45-47848F)
![React 19](https://img.shields.io/badge/React-19-61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6)

**Un seul poste de travail pour tes agents IA.** Lumio est une application desktop (Windows d'abord, Linux en développement) qui pilote **Claude Code**, **Codex CLI (ChatGPT)** et **Antigravity CLI (Gemini)** avec **tes abonnements personnels** : pas de clé API, et Lumio ne lit jamais tes identifiants.

Chat en streaming, sessions de code avec permissions validées dans l'interface, diff / terminal / commit, registre central de serveurs MCP, navigateur intégré que l'agent peut piloter, agents planifiés, serveurs distants, interface web (desktop & mobile) et voix 100 % locale.

![Espace Code : session d'agent, panneau Diff et outils Git intégrés](docs/screenshots/readme-code.png)

| Chat                                             | Historique Git                                     | Agents nommés & planifiés                                                                                  |
| ------------------------------------------------ | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| ![Chat](docs/screenshots/readme-chat.png)        | ![Historique Git](docs/screenshots/readme-git.png) | ![Agents](docs/screenshots/readme-agents.png)                                                              |
| **Registre MCP**                                 | **Thèmes & Apparence**                             | **Interface mobile**                                                                                       |
| ![Registre MCP](docs/screenshots/readme-mcp.png) | ![Thèmes](docs/screenshots/readme-themes.png)      | <p align="center"><img src="docs/screenshots/readme-mobile.png" alt="Interface mobile" height="190" /></p> |

## Fonctionnalités

**Chat**

- Réponses en streaming, Markdown et coloration syntaxique, aperçu des pages HTML, SVG et documents Markdown générés (exécutés sans accès réseau).
- **Projets du Chat** : instructions et documents (texte, code, PDF) partagés entre conversations ; images collées, PDF joints.
- Recherche globale, palette de commandes (`Ctrl+K`), barre d'effort, jauge de contexte et compaction (manuelle ou automatique).

**Code**

- Sessions de code sur un dossier local, en onglets ou côte à côte, plusieurs en parallèle.
- **Chaque action sensible passe par l'interface** : autoriser une fois, toujours pour la session, ou refuser ; modes Demander / Plan / Auto.
- Panneau Diff (unifié ou côte à côte), terminal intégré (`node-pty` + xterm.js), commit (et `--amend`) depuis l'application.
- **Git complet** : historique des commits avec détail par fichier, branches (création, bascule, suppression), fetch / pull / push, remises (`stash`), reprise d'une fusion ou d'un rebase interrompu ; toute opération qui peut perdre des données est confirmée dans l'interface.

**Fournisseurs**

- Claude (Claude Agent SDK), ChatGPT (`codex exec --json`), Gemini (`agy`, stream-json), Ollama en local.
- L'interface s'adapte aux capacités déclarées par chaque adaptateur : ce qu'un fournisseur ne sait pas faire est désactivé et expliqué, jamais simulé. Tableau complet : [docs/providers.md](docs/providers.md).
- Page **Quotas** : fenêtres de 5 h et hebdomadaires, détail des tokens par CLI et par modèle.

**Outils**

- **Registre MCP central** : serveurs stdio / HTTP ajoutés une fois et injectés dans chaque session, secrets chiffrés par l'OS ; import depuis `~/.claude.json`, test de connexion et liste des outils.
- **Navigateur intégré** (profil isolé) que l'agent peut piloter : navigation, lecture de page, clics, captures.
- **Skills** : choix des skills présentés à l'agent pour réduire les tokens (−46 % mesurés au premier tour, voir [docs/skills-et-tokens.md](docs/skills-et-tokens.md)).

**Agents**

- Agents nommés avec leurs instructions, leur mission, leur contexte et leurs outils MCP ; lancement à la demande ou **planifié (cron)**, notification système en fin d'exécution, échanges entre agents (`ask_agent`).

**Au-delà du PC**

- **Serveurs distants** : Lumio installe son cœur sur un VPS par SSH (empreinte de clé d'hôte vérifiée) et affiche ses projets, sessions, terminal et fichiers ; les sessions continuent quand le PC est éteint. Voir [docs/remote.md](docs/remote.md).
- **Interface web** : le cœur d'un serveur peut servir l'interface à un navigateur (PC sans l'app, tablette, téléphone) derrière un reverse proxy HTTPS. Voir [docs/web.md](docs/web.md).

**Voix (v0.3.0)**

- Synthèse Piper TTS (7 voix neurales FR/EN) et reconnaissance whisper.cpp, **100 % locales et gratuites** : dictée, lecture des réponses, Chat vocal avec détection de la voix et interruption. Voir [docs/voice.md](docs/voice.md).

**Mémoire (v0.5.0)**

- Faits durables (préférences, décisions, conventions) retenus d'une conversation à l'autre, globaux ou par projet ; résumé borné (~400 tokens) injecté au démarrage des sessions, page Mémoire pour les consulter, exporter et importer.

**Application**

- Mise à jour automatique, thèmes, raccourcis clavier (`Ctrl+/`), notifications système.

## Architecture

```text
┌──────────────── Electron ─────────────────┐
│ main  : fenêtre, safeStorage, supervision │──utilityProcess──▶ cœur (Node, sans Electron)
│ preload (minimal)                         │                    ├─ WebSocket 127.0.0.1 + jeton 256 bits
│ renderer (React, sandbox) ── WebSocket ───┼───────────────────▶├─ SessionManager · adaptateurs (Claude, Codex, Gemini, Ollama)
└───────────────────────────────────────────┘                    ├─ SQLite (Drizzle) · git · node-pty
                                                                 ├─ registre MCP · SecretStore (pont → safeStorage)
                                                                 └─ voix locale (Piper, whisper.cpp)
```

Principes qui structurent tout le projet :

1. **Le renderer ne parle qu'au cœur, et seulement par WebSocket.** Aucun IPC métier ; une règle ESLint et l'outil `tools/arch-check` interdisent au renderer d'importer le cœur, Electron ou Node.
2. **Le cœur ne dépend pas d'Electron.** Il démarre seul (`node packages/core/dist/bin.js --data-dir <dossier>`), ce qui permet de le déporter sur un serveur et de servir l'interface web sans rien réécrire.
3. **Un format d'événements commun**, défini en schémas Zod dans `@lumio/protocol`, pour tous les fournisseurs : l'interface ne connaît jamais le format natif d'un CLI.
4. **Binaires et SDK officiels uniquement** : Lumio ne lit, ne copie ni ne réutilise aucun jeton OAuth ; les clés API présentes dans l'environnement sont retirées.

| Paquet              | Rôle                                                                                           |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| `apps/desktop`      | Electron + electron-vite + React 19 + Tailwind CSS 4                                           |
| `packages/core`     | cœur Node : adaptateurs, sessions, stockage, MCP, git, terminal, serveur distant, voix         |
| `packages/protocol` | schémas Zod des messages WebSocket et des événements d'agent                                   |
| `packages/ui`       | composants d'interface partagés                                                                |
| `tools/arch-check`  | vérification des frontières entre paquets                                                      |
| `spikes/`           | prototypes de validation (auth, streaming, permissions, reprise, MCP, CLI…) avant chaque phase |

Modèle de sécurité détaillé : [docs/security.md](docs/security.md). Plan de conception : [PLAN.md](PLAN.md).

## Stack

| Rôle        | Technologie                                                               |
| ----------- | ------------------------------------------------------------------------- |
| Monorepo    | pnpm workspaces, TypeScript strict                                        |
| Application | Electron 45, electron-vite, electron-builder (NSIS), electron-updater     |
| Interface   | React 19, Tailwind CSS 4, xterm.js, Shiki                                 |
| Agents      | `@anthropic-ai/claude-agent-sdk`, Codex CLI, Antigravity CLI, Ollama      |
| Données     | SQLite (`better-sqlite3` + Drizzle ORM, migrations versionnées)           |
| Système     | `node-pty`, `simple-git`, `ssh2`, `safeStorage`                           |
| MCP         | `@modelcontextprotocol/sdk`                                               |
| Qualité     | Vitest (60+ fichiers de tests), Playwright sur Electron, ESLint, Prettier |

La CI (GitHub Actions, Windows) enchaîne lint, typecheck, tests, build, chargement de `node-pty` dans Electron, tests e2e Playwright avec un moteur factice, puis un test de démarrage de l'application empaquetée. Un tag `vX.Y.Z` produit l'installateur Windows et le paquet serveur Linux.

## Statut du projet

Lumio est un projet personnel, jeune (0.x) et développé principalement sous Linux. Les retours et rapports de bugs sont bienvenus via les [issues](https://github.com/BernierNoa/Lumio/issues). Lumio n'est affilié ni à Anthropic, ni à OpenAI, ni à Google ; « Claude », « Codex » et « Gemini » désignent des produits tiers que Lumio pilote via leurs CLI officiels.

## Installation (Windows)

1. Installe et connecte au moins un CLI : `claude login`, `codex login` ou `agy`. Lumio vérifie seulement que la connexion fonctionne.
2. Télécharge `Lumio-Setup-<version>.exe` depuis les releases GitHub et lance-le. Installation **par utilisateur**, sans droits administrateur ; les versions suivantes se mettent à jour toutes seules.
3. L'installateur n'est **pas signé** : SmartScreen avertit → _Informations complémentaires_ → _Exécuter quand même_. Intégrité : `SHA256SUMS.txt`. Détails : [docs/installation-windows.md](docs/installation-windows.md).

Au premier lancement, l'écran d'accueil vérifie les fournisseurs disponibles et explique comment connecter ceux qui manquent.

## Développement

Prérequis : Node.js ≥ 22, pnpm 12. Sous Linux, `node-pty` se compile (`g++` requis).

```bash
pnpm install
pnpm dev            # application (cœur compilé + electron-vite)
pnpm dev:fake       # moteur factice : aucun appel à un fournisseur
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm e2e            # Playwright (Electron, moteur factice) ; LUMIO_E2E_CLAUDE=1 pour les tests réels
pnpm --filter @lumio/desktop pack:win     # installateur NSIS (Windows)
pnpm --filter @lumio/desktop pack:dir && pnpm --filter @lumio/desktop smoke:packaged   # application empaquetée + test de démarrage
```

## Limites connues

- Développé principalement sous Linux : plusieurs parcours Windows (installation, ConPTY, DPAPI) restent à valider en conditions réelles.
- Installateur non signé et volumineux (~280 Mo, à cause du binaire Claude Code embarqué par le SDK).
- Codex et Gemini n'ont que des permissions statiques en mode non interactif (pas de validation outil par outil).
- Usage **personnel** : chaque CLI est lancé tel quel, sur action de l'utilisateur, avec son propre abonnement.

Liste complète : [docs/known-limits.md](docs/known-limits.md).

## Contribuer

Voir [CONTRIBUTING.md](CONTRIBUTING.md). Vulnérabilité : [SECURITY.md](SECURITY.md) (ne pas ouvrir d'issue publique).

## Documentation

[Fournisseurs](docs/providers.md) · [Sécurité](docs/security.md) · [Serveurs distants](docs/remote.md) · [Interface web](docs/web.md) · [Voix](docs/voice.md) · [Navigateur](docs/browser.md) · [Secrets MCP](docs/mcp-secrets.md) · [Skills et tokens](docs/skills-et-tokens.md) · [Mises à jour](docs/updates.md) · [Limites connues](docs/known-limits.md) · [Spikes](docs/spikes.md) · [Spikes fournisseurs](docs/spikes-providers.md) · [Checklist MVP](docs/mvp-checklist.md) · Notes de version : [v0.5.0](docs/release-notes-v0.5.0.md) · [Contribuer](CONTRIBUTING.md) · [Sécurité](SECURITY.md) · Licence : [MIT](LICENSE)

---

## English (short)

**Lumio** is a desktop app (Electron, React 19, TypeScript) that drives **Claude Code**, **Codex CLI** and **Antigravity CLI (Gemini)** through the user's own subscriptions, without API keys and without ever touching OAuth tokens.

- **Chat and coding sessions** with streaming, in-app tool permission prompts, diff viewer, integrated terminal and commits; several sessions in parallel.
- **Central MCP registry** with OS-encrypted secrets, an **agent-controllable built-in browser**, scheduled named agents, quota tracking, and fully local voice (Piper TTS + whisper.cpp).
- **Architecture**: a sandboxed React renderer talks only to an Electron-free Node core over an authenticated local WebSocket with Zod-validated messages, so the same core can run on a remote VPS (installed over SSH) and serve a web UI.
- **Quality**: strict TypeScript monorepo, Vitest, Playwright end-to-end tests on Electron with a fake engine, and a Windows CI that smoke-tests the packaged app.
