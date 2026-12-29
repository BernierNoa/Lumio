# Modèle de sécurité

- **Renderer isolé** : `contextIsolation`, `sandbox`, pas de `nodeIntegration`, CSP stricte. Il n'importe jamais le cœur, Electron ni Node (règle ESLint + `tools/arch-check`). Aucun accès direct au disque, à Git, aux processus ni aux secrets ; il parle au cœur par WebSocket seulement.
- **Preload minimal** : IPC étroits et testés (`core-connection`, `core-status`, `pick-folder`, `notify`, `notification-click`, `app-info`, `open-data-dir`). Aucun IPC métier.
- **WebSocket du cœur** : 127.0.0.1, port aléatoire, jeton aléatoire de 256 bits transmis par le processus principal (401 sinon), jamais journalisé. Tout message est validé (zod) ; un message invalide est refusé avec une erreur typée.
- **Chemins** : validés par le cœur seul (absolus, `realpath`, pas de racine de disque, pas de `..`, pas de lien sortant). Le client ne choisit ni cwd ni shell (terminal), ni fichier hors projet (mentions `@`, Git).
- **Permissions de l'agent** : chaque action sensible passe par `canUseTool` et l'interface. « Toujours autoriser » est limité à la session et à l'outil.
- **Secrets** : valeurs d'env et d'en-têtes MCP chiffrées par `safeStorage`, écrites par le processus principal seul, jamais en base, logs, événements ni renderer ([docs/mcp-secrets.md](mcp-secrets.md)). Les logs masquent le jeton et les motifs de secrets ; rotation 1 Mo × 5.
- **Sessions hermétiques** : par défaut `strictMcpConfig` : seuls les serveurs du registre Lumio sont chargés.
- **Production** : toutes les variables `LUMIO_E2E_*`, `LUMIO_FAKE_*`, `LUMIO_ENGINE`… sont retirées au démarrage de l'app empaquetée.

## Ce que Lumio ne fait jamais

- Lire, copier, stocker ou réutiliser les identifiants/jetons OAuth des CLI (`claude auth status`, `codex login status`, `agy models` uniquement).
- Utiliser une clé API (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY` sont retirées de l'environnement).
- Laisser des secrets MCP sur le disque : les dossiers temporaires par session (`0700`, fichiers `0600`) générés pour Codex/Antigravity sont supprimés à la fermeture de la session ; pour Codex, les valeurs transitent uniquement par l'environnement enfant, jamais dans `argv`.
- Lire autre chose que la section `mcpServers` de `~/.claude.json`.
- Exécuter une commande Git destructive de sa propre initiative : jamais de `reset --hard`, de `clean` ni de push
  `--force` simple. Les opérations du panneau Git qui peuvent perdre des données (abandon de modifications,
  suppression de branche, `stash drop`, push `--force-with-lease`) ne partent qu'après une confirmation explicite
  dans l'interface, et l'abandon ne touche que les fichiers choisis (jamais un dossier entier).
- Laisser l'agent piloter le terminal intégré, ni choisir lui-même un dossier hors projet.
- Se mettre à jour toute seule ni envoyer de télémétrie.

## Interface web

Cœur `--web` sur 127.0.0.1 derrière un reverse proxy HTTPS ; mot de passe scrypt, cookie `HttpOnly; SameSite=Strict`,
jeton WebSocket dérivé de la session (jamais le jeton maître), contrôle d'`Origin`, limitation des tentatives :
[web.md](web.md).

## Contrôle du PC

Outils `pc_*` de Lumy, dans l'application Windows seulement (jamais sur un cœur `--server` ou `--web`), soumis à sa garde
d'autonomie et à un réglage que Lumy ne peut pas modifier. Script PowerShell fixe, arguments transmis comme données ;
chemins réseau et protocoles hors liste refusés, fichiers exécutables soumis à accord : [pc-control.md](pc-control.md).

## Navigateur intégré

Profil isolé `persist:lumio-browser`, pages sans Node (`sandbox`, `contextIsolation`), seulement `http(s)`, permissions
des sites et téléchargements refusés. L'agent y accède par un MCP local (127.0.0.1, jeton Bearer distinct, masqué) ;
ses outils suivent le mode de permission de la session. Détails et limites (connexions du profil, injection de prompt) :
[browser.md](browser.md).

## Chat : outils et aperçus

Le Chat n'a aucun outil intégré (pas de fichiers, pas de terminal) mais peut appeler les serveurs MCP de portée globale
et le navigateur intégré (réglage « Outils dans le Chat ») ; chaque appel suit le mode de permission de la conversation.
Les pages HTML affichées en aperçu sont servies par le cœur (127.0.0.1, adresse aléatoire de 192 bits, en mémoire) dans
un iframe `sandbox="allow-scripts"` : origine opaque (aucun accès à l'application, à ses données ni au WebSocket), et
CSP `default-src 'none'` sans `connect-src`, donc aucune requête sortante, formulaire ni fenêtre. Les ressources
(images, styles, scripts, polices) ne peuvent venir que de `https`.

## Serveurs distants

Connexion SSH depuis le cœur local (ssh2) ; clé d'hôte vérifiée (empreinte `SHA256:` confirmée par l'utilisateur à la
première connexion, toute modification refusée sans nouvelle confirmation). Mots de passe et phrases de passe chiffrés
par safeStorage (`remote:<id>`), clé privée laissée sur le PC. Le cœur distant n'écoute que sur 127.0.0.1 du serveur
(accès par le tunnel SSH, jeton propre au serveur, fichiers 0600 dans `~/.lumio-server/data`). Le paquet installé est
vérifié par le SHA-256 publié avec la release. Détails : [remote.md](remote.md).

- **Recherche globale** : l'index `search_fts` duplique, dans la même base locale, le texte des messages déjà stocké dans `events` (déjà expurgé des secrets MCP) ; il suit les suppressions de sessions. Les requêtes sont neutralisées (pas de syntaxe FTS5 transmise telle quelle).
