# Lumio

Application desktop (Windows d'abord) qui pilote **Claude Code**, **Codex CLI (ChatGPT)** et **Antigravity CLI (Gemini)** avec **tes abonnements personnels** — pas de clé API.
Chat en streaming, sessions de code avec permissions validées dans l'interface, diff / terminal / commit,
registre central de serveurs MCP, navigateur intégré (Aperçu) que l'agent peut piloter.

![Chat](docs/screenshots/chat-conversation.png)
![Code](docs/screenshots/code-permission.png)
![Diff](docs/screenshots/diff-split.png)
![MCP](docs/screenshots/mcp-list.png)

## Installation (Windows)

1. Installe et connecte Claude Code : `claude login` (Lumio ne lit jamais tes identifiants, elle constate seulement que ça marche).
2. Télécharge `Lumio-Setup-<version>.exe` (release GitHub ; les versions suivantes se mettent à jour toutes seules) et lance-le. Installation **par utilisateur**, sans droits administrateur.
3. L'installateur n'est **pas signé** : SmartScreen avertit → _Informations complémentaires_ → _Exécuter quand même_. Détails : [docs/installation-windows.md](docs/installation-windows.md).

Au premier lancement, l'écran d'accueil vérifie Claude Code ; s'il n'est pas connecté, il t'explique `claude login` et ouvre un terminal.

## Utilisation

`Ctrl+K` palette de commandes · `Ctrl+/` raccourcis · `Ctrl+J` panneau Diff/Terminal · `Maj+Tab` mode de permission · `Échap` interrompre.
Réglages : modèle et mode par défaut, réglages Claude Code hérités, connecteurs du compte (désactivés par défaut : sessions hermétiques).

## Développement

```bash
pnpm install
pnpm dev            # app (cœur compilé + electron-vite)
pnpm dev:fake       # moteur factice : aucun appel à Claude
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm e2e            # Playwright (Electron, moteur factice) ; LUMIO_E2E_CLAUDE=1 pour les tests réels
pnpm --filter @lumio/desktop pack:win     # installateur NSIS (Windows)
pnpm --filter @lumio/desktop pack:dir && pnpm --filter @lumio/desktop smoke:packaged   # app empaquetée + smoke
```

Linux : `node-pty` n'a pas de binaire précompilé (`g++` requis).

## Architecture

```
┌──────────────── Electron ────────────────┐
│ main  : fenêtre, safeStorage, supervision │──utilityProcess──▶ cœur (Node, sans Electron)
│ preload (minimal)                         │                    ├─ WebSocket 127.0.0.1 + jeton
│ renderer (React, sandbox) ── WebSocket ───┼───────────────────▶├─ SessionManager · AgentAdapter (Claude SDK)
└───────────────────────────────────────────┘                    ├─ SQLite (Drizzle) · git · node-pty
                                                                 └─ registre MCP · SecretStore (pont → safeStorage)
```

Paquets : `apps/desktop`, `packages/protocol` (zod), `packages/core`, `packages/ui`. Plan : [PLAN.md](PLAN.md).
Le cœur démarre aussi seul : `node packages/core/dist/bin.js --data-dir <dossier>` (`lumio-core`).

## Documentation

[Fournisseurs](docs/providers.md) · [Interface web](docs/web.md) · [Spikes fournisseurs](docs/spikes-providers.md) · [Sécurité](docs/security.md) · [Navigateur](docs/browser.md) · [Secrets MCP](docs/mcp-secrets.md) · [Limites connues](docs/known-limits.md) · [Checklist MVP](docs/mvp-checklist.md) · [Spikes](docs/spikes.md)
