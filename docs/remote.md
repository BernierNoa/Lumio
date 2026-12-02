# Serveurs distants (piloter un VPS)

Lumio peut afficher et piloter une machine distante (un VPS) comme ce PC : projets, sessions de code (Claude tourne
**sur le serveur**, avec le compte Claude du serveur), terminal et fichiers du serveur. Les sessions continuent quand
Lumio est fermé ou que le PC s'éteint.

![Page Serveurs](screenshots/servers.png)

## Prérequis sur le serveur

- Linux x86_64 (glibc : Debian, Ubuntu, Fedora… ; pas Alpine) joignable en SSH ;
- Node.js ≥ 22 et npm (dans le `PATH`, ou via nvm / volta / fnm) ;
- accès au registre npm (installation de Claude Code) ;
- de préférence un utilisateur dédié plutôt que `root` : l'agent agit avec ses droits.

## Utilisation

1. Rail de gauche → **Serveurs** → **Ajouter** : nom, hôte, port, utilisateur, authentification
   (**clé SSH** : chemin de la clé privée sur ce PC + phrase de passe facultative ; **agent SSH** : OpenSSH sous
   Windows, `ssh-agent` ailleurs ; **mot de passe**).
2. **Afficher** : à la première connexion, Lumio montre l'empreinte de la clé d'hôte du serveur. Compare-la avec celle
   du serveur (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) avant d'accepter.
3. Première fois seulement : Lumio envoie le cœur (~15 Mo), le serveur télécharge Claude Code depuis npm (quelques
   minutes), puis le cœur démarre. L'interface se recharge sur le serveur.
4. Si Claude Code n'est pas connecté sur le serveur, l'écran d'accueil propose de le faire dans le terminal… du serveur.
5. Le sélecteur en haut à gauche (**Ce PC ▾**) indique toujours la machine affichée et permet d'en changer.

Ajouter un projet sur le serveur ouvre un navigateur de dossiers **du serveur** (le sélecteur natif ne voit que ce PC).

## Fonctionnement

```
Interface ──WS──▶ cœur local ──SSH (ssh2)──▶ serveur
    │                 └─ tunnel 127.0.0.1:<port local> ──▶ 127.0.0.1:<port> cœur distant (--server)
    └──WS (par le tunnel, jeton du serveur)──────────────────────────▶
```

- Le **cœur local** gère les serveurs (`remote.list|add|update|remove|connect|disconnect|stopServer`) : rien ne
  passe par l'IPC Electron. Les serveurs sont dans `<données>/core/remotes.json` (sans secret) ; mot de passe et
  phrase de passe dans safeStorage (`remote:<id>`).
- Sur le serveur, tout est dans `~/.lumio-server/` : `<version>/` (cœur installé), `data/` (base SQLite, jeton,
  `secrets.json` 0600, `server.json`, `server.log`).
- `server/start.sh` réutilise le cœur déjà lancé s'il a la bonne version, sinon le remplace (mise à jour de l'app),
  et le lance détaché (`setsid nohup`). Il n'écoute que sur 127.0.0.1.
- Le paquet `lumio-server-linux-x64-<version>.tar.gz` est construit par le job `server` de la release
  (`pnpm --filter @lumio/desktop pack:server`), publié avec l'installateur, listé dans `SHA256SUMS.txt`, copié sur le
  serveur de mises à jour par `deploy/updates/lumio-sync-updates`. À la connexion, si la version de l'app n'est pas
  installée, le **serveur le télécharge lui-même** depuis ce flux (avec son Node, SHA-256 vérifié) : rien ne transite
  par le PC. Repli si le serveur n'y arrive pas (pas d'accès au flux…) : l'app le télécharge, le vérifie, le met en
  cache puis l'envoie par SFTP. Claude Code n'y est pas : `server/install.sh` l'installe par npm (version épinglée,
  celle du SDK).
- Développement : `LUMIO_SERVER_PACKAGE=/chemin/lumio-server-linux-x64-<v>.tar.gz pnpm dev`.

## Actions

- **Déconnecter** : ferme le tunnel ; le cœur distant et ses sessions continuent.
- **Arrêter le cœur** (carré) : arrête le cœur distant et ses sessions ; il redémarre à la prochaine connexion.
- **Supprimer** : retire le serveur de Lumio et son secret ; rien n'est effacé sur le serveur
  (`rm -rf ~/.lumio-server` pour tout retirer).

## Limites

- Navigateur intégré indisponible quand l'interface affiche un serveur (la vue native est sur ce PC).
- Linux x86_64 seulement ; Node.js ≥ 22 et npm requis.
- Secrets MCP enregistrés sur le serveur : fichier 0600 (pas de trousseau système).
- Une seule machine affichée à la fois (changer recharge l'interface ; les sessions de l'autre machine continuent).
