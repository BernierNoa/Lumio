# Lumio

[![CI](https://github.com/BernierNoa/Lumio/actions/workflows/ci.yml/badge.svg)](https://github.com/BernierNoa/Lumio/actions/workflows/ci.yml)
![Version](https://img.shields.io/badge/version-0.20.0-8B7CF6)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e)](LICENSE)
![Electron](https://img.shields.io/badge/Electron-45-47848F)
![React 19](https://img.shields.io/badge/React-19-61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6)

[Français](README.fr.md) · **English**

**One workstation for your AI agents.** Lumio is a desktop app (Windows first, Linux in development) that drives **Claude Code**, **Codex CLI (ChatGPT)**, **Antigravity CLI (Gemini)**, **OpenCode** and **DeepSeek** using **your own subscriptions** (no API key required for Claude, ChatGPT or Gemini; optional `DEEPSEEK_API_KEY` for DeepSeek): Lumio never reads your OAuth credentials.

Streaming chat, coding sessions with permissions approved in the UI, isolated Git worktrees, Kanban & autonomous queue, multi-model Orchestrator, diff / terminal / commit, a central MCP server registry, a built-in browser the agent can drive, named & scheduled agents, Workflows v2, Lumy (proactive AI companion), private shareable artifacts, remote servers, a web interface (desktop and mobile) and 100% local voice.

![Code workspace: agent session, Diff panel and built-in Git tools](docs/screenshots/readme-code.png)

| Chat                                             | Git history                                     | Named & scheduled agents                                                                                   |
| ------------------------------------------------ | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| ![Chat](docs/screenshots/readme-chat.png)        | ![Git history](docs/screenshots/readme-git.png) | ![Agents](docs/screenshots/readme-agents.png)                                                              |
| **MCP registry**                                 | **Themes & Appearance**                         | **Mobile interface**                                                                                       |
| ![MCP registry](docs/screenshots/readme-mcp.png) | ![Themes](docs/screenshots/readme-themes.png)   | <p align="center"><img src="docs/screenshots/readme-mobile.png" alt="Mobile interface" height="190" /></p> |

## Features

**Chat**

- Centered **Launchpad** with recent conversation resume cards, streaming replies, Markdown and syntax highlighting, preview of generated HTML, SVG and Markdown documents (run without network access).
- **Private artifacts** with revocable public sharing links (`lumio_artifacts` MCP server, HTML/Markdown/SVG).
- **Chat projects**: instructions and documents (text, code, PDF) shared across conversations; provider, model and effort selection at start; pasted images and attached PDFs.
- Global search, command palette (`Ctrl+K`), effort bar, context gauge and compaction (manual or automatic).

**Code**

- **Message queue** (Chat and Code): write your next messages while the agent works; they are sent one per turn, can be edited or removed, and pause after a stop or an error.
- Coding sessions on a local folder, in tabs or side by side, several in parallel, with **isolated Git worktrees** and grouped merge proposal when agents finish.
- **Checkpoints & Rewind**: automatic Git snapshot before every turn with one-click restore (`↺ Rewind here`), plus inline diff comments to ask the agent to explain or edit a specific line.
- **Every sensitive action goes through the UI**: allow once, always for the session, or deny; Ask / Plan / Auto modes.
- **Kanban supervised by Lumy** (its own page, across all projects): write down an idea; Lumy scopes it, picks the subscription and model from the task size and your quotas, launches it, then takes it to the main branch. Below the quota reserve you set (20% of the week by default) it starts nothing new. Details: [`docs/kanban.md`](docs/kanban.md) (French). Columns Ideas / Ready / In Progress / In Review / Shipped, isolated worktree execution (1–4 parallel agents), auto-verify / auto-fix loop, GitHub PR creation & CI checks, and issue webhook (`POST /api/webhooks/kanban/:projectId`).
- **Multi-model Orchestrator mode**: delegate parallel sub-tasks to a configurable pool of worker models across any enabled provider with a real-time tracking panel.
- Diff panel (unified or side by side), integrated terminal (`node-pty` + xterm.js), commit (and `--amend`) from the app.
- **Full Git**: commit history with per-file details, branches (create, switch, delete), fetch / pull / push, stash, resuming an interrupted merge or rebase; any operation that can lose data is confirmed in the UI.

**Providers**

- Claude (Claude Agent SDK), ChatGPT (`codex exec --json`), Gemini (`agy`, stream-json), **OpenCode** (open-source CLI with free models or `opencode auth login`), **DeepSeek** (via OpenCode + `DEEPSEEK_API_KEY`) and local Ollama. OpenCode and DeepSeek can be installed and configured from Settings → Providers.
- The UI adapts to the capabilities each adapter declares: what a provider cannot do is disabled and explained, never simulated. Full table: [docs/providers.md](docs/providers.md).
- **Quotas** page: 5-hour and weekly windows, token breakdown per CLI and per model, with persistent disk cache for instant opening and background refresh.

**Tools**

- **Central MCP registry**: stdio / HTTP servers added once and injected into every session, secrets encrypted by the OS; import from `~/.claude.json`, connection test and tool listing.
- **Built-in browser** (isolated profile) the agent can drive: navigation, page reading, clicks, screenshots.
- **Skills**: choose which skills are shown to the agent to cut tokens (−46% measured on the first turn, see [docs/skills-et-tokens.md](docs/skills-et-tokens.md)).

**Agents & Workflows**

- Named agents (chat or project-bound code agents) with their own instructions, mission, context, memory access and MCP tools; run on demand or **scheduled (cron)**, system notification when done, agent-to-agent calls (`ask_agent`).
- **Workflows v2**: manual, cron or **webhook** triggers (hashed secret, sync/async modes); `ai`, `agent`, `http`, `condition`, `transform`, `branch`, `parallel` and human **approval** steps; structured JSON outputs (`outputSchema`, `lumio_workflows` MCP). See [docs/workflows.md](docs/workflows.md).

**Lumy (proactive AI companion)**

- Dedicated workspace centered on an animated 60 fps Canvas presence (`orb`, `spark`, `prism`, `halo`) with integrated voice mode (push-to-talk or hands-free VAD with barge-in), live subtitles and one-click approvals.
- Live holographic **Stage** scenes (`diagram`, `telemetry`, `metrics`, `timeline`, `spotlight`, `code`, `html`), background missions, cron routines, proactive heartbeat, inbox and live Spaces.
- Full access to Lumio's internal MCP tools (`lumio_lumy`, `lumio_memory`, `lumio_agents`, `lumio_workflows`, `lumio_artifacts`, `lumio_orchestrator`, `lumio_browser`) and direct control of coding sessions (`lumio_code_start`, `lumio_session_send`, `lumio_session_wait`, `lumio_session_interrupt`).
- Live stages: `system`, `sessions`, `usage`, `quotas` and `kanban` panels fed by real Lumio data, action buttons, and a history of the last 20 projections restored after a restart.
- Vision on request: Lumy can ask to see a window; you pick it or refuse, and a single image is sent to the model.
- PC control (Windows app): Lumy launches your apps, opens sites and folders, sets volume and brightness, and drives music and windows; sensitive actions need your approval depending on its autonomy. See [docs/pc-control.md](docs/pc-control.md).
- Optional "Hey Lumy" wake word, transcribed locally by Whisper, off by default and set per device.
- Floating orb on every screen and spoken announcements (importance threshold, quiet hours). Lumy watches coding sessions, quotas and Kanban PR checks, offers to relaunch or fix, and takes a spoken yes/no for permissions; risky commands still need the screen.

**Beyond the PC**

- **Remote servers**: Lumio installs its core on a VPS over SSH (host key fingerprint verified) and shows its projects, sessions, terminal and files; sessions keep running while your PC is off. See [docs/remote.md](docs/remote.md).
- **Web interface**: a server's core can serve the UI to a browser (PC without the app, tablet, phone) behind an HTTPS reverse proxy, with **Web Push notifications (VAPID)** and a daily summary widget. See [docs/web.md](docs/web.md).

**Voice (v0.3.0)**

- Piper TTS (7 neural FR/EN voices) and whisper.cpp recognition, **100% local and free**: dictation, reading replies aloud, voice Chat with voice detection and interruption. See [docs/voice.md](docs/voice.md).

**Memory (v0.5.0 → v0.6.1)**

- 3-layer cognitive memory (**Core**, **Semantic**, **Episodic**) with local multilingual FR/EN embeddings (Model2Vec, zero native deps) fused with FTS5, Just-in-Time `<lumio_memory>` injection, automatic extraction with 1-click undo, consolidation ("Dreaming"), `recall_sessions` MCP tool, and a Memory page (simulator, trash/history, entity graph, Markdown/Obsidian import).

**Application**

- Floating Bento UI with top command bar (collapsible via `Ctrl+Shift+H`) and Tools launcher, 15 themes (WCAG AA checked), multi-window support, window state persistence, native app menu, system tray icon and context menu, automatic updates, keyboard shortcuts (`Ctrl+/`) and system notifications.

## Architecture

```text
┌──────────────── Electron ─────────────────┐
│ main  : window, safeStorage, supervision  │──utilityProcess──▶ core (Node, no Electron)
│ preload (minimal)                         │                    ├─ WebSocket 127.0.0.1 + 256-bit token
│ renderer (React, sandbox) ── WebSocket ───┼───────────────────▶├─ SessionManager · adapters (Claude, Codex, Gemini, OpenCode, Ollama)
└───────────────────────────────────────────┘                    ├─ SQLite (Drizzle) · git · node-pty
                                                                 ├─ MCP registry · SecretStore (bridge → safeStorage)
                                                                 └─ local voice (Piper, whisper.cpp)
```

Principles that shape the whole project:

1. **The renderer only talks to the core, and only over WebSocket.** No business IPC; an ESLint rule and the `tools/arch-check` tool forbid the renderer from importing the core, Electron or Node.
2. **The core does not depend on Electron.** It starts on its own (`node packages/core/dist/bin.js --data-dir <folder>`), so it can run on a server and serve the web UI without a rewrite.
3. **A common event format**, defined as Zod schemas in `@lumio/protocol`, for every provider: the UI never knows a CLI's native format.
4. **Official binaries and SDKs only**: Lumio never reads, copies or reuses any OAuth token; API keys found in the environment are stripped.

| Package             | Role                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------ |
| `apps/desktop`      | Electron + electron-vite + React 19 + Tailwind CSS 4                                       |
| `packages/core`     | Node core: adapters, sessions, storage, MCP, git, terminal, remote server, voice           |
| `packages/protocol` | Zod schemas for WebSocket messages and agent events                                        |
| `packages/ui`       | shared UI components                                                                       |
| `tools/arch-check`  | package boundary checks                                                                    |
| `spikes/`           | validation prototypes (auth, streaming, permissions, resume, MCP, CLIs…) before each phase |

Detailed security model: [docs/security.md](docs/security.md). Design plan: [PLAN.md](PLAN.md).

## Stack

| Role        | Technology                                                                              |
| ----------- | --------------------------------------------------------------------------------------- |
| Monorepo    | pnpm workspaces, strict TypeScript                                                      |
| Application | Electron 45, electron-vite, electron-builder (NSIS), electron-updater                   |
| UI          | React 19, Tailwind CSS 4, xterm.js, Shiki                                               |
| Agents      | `@anthropic-ai/claude-agent-sdk`, Codex CLI, Antigravity CLI, OpenCode/DeepSeek, Ollama |
| Data        | SQLite (`better-sqlite3` + Drizzle ORM, versioned migrations)                           |
| System      | `node-pty`, `simple-git`, `ssh2`, `safeStorage`                                         |
| MCP         | `@modelcontextprotocol/sdk`                                                             |
| Quality     | Vitest (100+ test files), Playwright on Electron, ESLint, Prettier                      |

The CI (GitHub Actions, Windows) runs lint, typecheck, tests, build, a check that `node-pty` loads in Electron, Playwright e2e tests with a fake engine, then a startup test of the packaged app. A `vX.Y.Z` tag produces the Windows installer and the Linux server package.

## Project status

Lumio is a young (0.x) personal project, developed mainly on Linux. Feedback and bug reports are welcome through [issues](https://github.com/BernierNoa/Lumio/issues). Lumio is not affiliated with Anthropic, OpenAI or Google; "Claude", "Codex" and "Gemini" refer to third-party products that Lumio drives through their official CLIs.

## Installation (Windows)

1. Install and sign in to at least one CLI: `claude login`, `codex login` or `agy`. Lumio only checks that the login works.
2. Download `Lumio-Setup-<version>.exe` from the GitHub releases and run it. **Per-user** install, no admin rights; later versions update themselves.
3. The installer is **not signed**: SmartScreen warns you → _More info_ → _Run anyway_. Integrity: `SHA256SUMS.txt`. Details: [docs/installation-windows.md](docs/installation-windows.md).

On first launch, the welcome screen checks which providers are available and explains how to connect the missing ones.

## Development

Requirements: Node.js ≥ 22, pnpm 12. On Linux, `node-pty` is compiled locally (`g++` required).

```bash
pnpm install
pnpm dev            # app (compiled core + electron-vite)
pnpm dev:fake       # fake engine: no provider calls
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm e2e            # Playwright (Electron, fake engine); LUMIO_E2E_CLAUDE=1 for real tests
pnpm --filter @lumio/desktop pack:win     # NSIS installer (Windows)
pnpm --filter @lumio/desktop pack:dir && pnpm --filter @lumio/desktop smoke:packaged   # packaged app + startup test
```

## Known limitations

- Developed mainly on Linux: several Windows flows (install, ConPTY, DPAPI) still need validation in real conditions.
- Unsigned and large installer (~280 MB, because of the Claude Code binary embedded by the SDK).
- Codex, Gemini, OpenCode and DeepSeek only have static permissions in non-interactive mode (no per-tool approval).
- **Personal** use: each CLI is launched as-is, on the user's action, with their own subscription.

Full list: [docs/known-limits.md](docs/known-limits.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). For a vulnerability: [SECURITY.md](SECURITY.md) (do not open a public issue).

## Documentation

Most documents are written in French.

[Providers](docs/providers.md) · [Workflows](docs/workflows.md) · [Security](docs/security.md) · [Remote servers](docs/remote.md) · [Web interface](docs/web.md) · [Voice](docs/voice.md) · [Browser](docs/browser.md) · [MCP secrets](docs/mcp-secrets.md) · [Skills and tokens](docs/skills-et-tokens.md) · [Updates](docs/updates.md) · [Known limitations](docs/known-limits.md) · [Spikes](docs/spikes.md) · [Provider spikes](docs/spikes-providers.md) · [MVP checklist](docs/mvp-checklist.md) · Release notes: [v0.20.0](docs/release-notes-v0.20.0.md) · License: [MIT](LICENSE)
