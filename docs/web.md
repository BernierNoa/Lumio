# Interface web (utiliser Lumio depuis un navigateur)

Le cœur d'un serveur (`lumio-core --server`, voir [remote.md](remote.md)) peut aussi servir l'interface de Lumio
à un navigateur : PC sans l'app, tablette, téléphone. Les sessions, projets, terminal et fichiers sont ceux du serveur.

```
Navigateur ──HTTPS/WSS──▶ reverse proxy (Caddy, nginx) ──▶ 127.0.0.1:<port> cœur (--server --web)
```

## Mise en place (sur le serveur)

1. Le cœur doit déjà être installé (première connexion depuis l'app, ou paquet `lumio-server-linux-x64-<v>.tar.gz`
   extrait dans `~/.lumio-server/<v>/`).
2. Mot de passe (12 caractères minimum, lu sur l'entrée standard, jamais dans `argv`) :
   ```sh
   node ~/.lumio-server/<v>/dist/bin.js web-password --data-dir ~/.lumio-server/data
   ```
   Le changer déconnecte toutes les sessions ouvertes.
3. `~/.lumio-server/data/web.env` (lu ligne à ligne par `start.sh`, jamais exécuté) :
   ```sh
   LUMIO_PUBLIC_ORIGIN=https://lumio.exemple.fr
   LUMIO_WEB_PORT=8417
   ```
   Si le proxy authentifie déjà l'utilisateur (Authelia, voir plus bas), ajoute
   `LUMIO_WEB_PROXY_SECRET_FILE=<fichier 0600 d'au moins 32 caractères>` : pas de mot de passe Lumio à saisir.
4. Reverse proxy HTTPS : exemple prêt à l'emploi dans [`deploy/web/Caddyfile`](../deploy/web/Caddyfile)
   (certificat Let's Encrypt automatique, WebSocket relayé).
5. Redémarrer le cœur : bouton **Arrêter le cœur** dans l'app (page Serveurs) puis reconnexion, ou
   `sh ~/.lumio-server/<v>/server/start.sh "$(command -v node)"` après avoir arrêté le processus en cours.

Lancement manuel (développement) :

```sh
pnpm --filter @lumio/core build && pnpm --filter @lumio/desktop build:web
printf 'un-mot-de-passe-long\n' | node packages/core/dist/bin.js web-password --data-dir /tmp/lumio
LUMIO_ENGINE=fake node packages/core/dist/bin.js --data-dir /tmp/lumio --port 8417 \
  --web --public-origin http://127.0.0.1:8417
```

## Sécurité

- Le cœur **n'écoute que sur 127.0.0.1** ; seul le reverse proxy l'expose, en HTTPS. N'utilise jamais
  `http://` pour une origine publique (le cookie de session n'est `Secure` qu'en HTTPS).
- Mot de passe haché par scrypt dans `~/.lumio-server/data/web-auth.json` (0600). Connexions limitées à 10 échecs
  par client et par 15 minutes (client = dernière adresse de `X-Forwarded-For` posée par le proxy).
- Session : cookie aléatoire de 256 bits, `HttpOnly; SameSite=Strict`, expiration après 7 jours d'inactivité,
  gardé en mémoire (un redémarrage du cœur déconnecte).
- Le navigateur ne reçoit **jamais** le jeton maître du cœur : le WebSocket utilise un jeton dérivé de la session
  (HMAC), accepté seulement avec le cookie et un en-tête `Origin` égal à l'origine publique (anti-CSWSH).
  `login`/`logout` vérifient aussi `Origin`.
- CSP stricte en en-tête HTTP (`script-src 'self'`, `frame-ancestors 'none'`), `X-Frame-Options: DENY`.
- Les aperçus HTML (artefacts) restent isolés (`sandbox`, origine opaque) ; les médias sont servis sous des adresses
  aléatoires non devinables.
- Quiconque a le mot de passe pilote les agents **avec les droits de l'utilisateur du serveur** : choisis un mot de
  passe fort et, de préférence, un utilisateur dédié (pas `root`).

## Derrière un portail (Authelia) et sous un sous-chemin

L'interface peut être servie sous un préfixe (`https://hôte/lumio/`) : le proxy le retire avant de relayer au cœur.
Avec `LUMIO_WEB_PROXY_SECRET_FILE`, le cœur ouvre la session sans mot de passe quand la requête porte l'en-tête
`X-Lumio-Proxy-Auth` égal au secret ; une telle session n'est valable que tant que l'en-tête suit (un cookie copié
hors du proxy est refusé). Le proxy doit **toujours** écraser cet en-tête et n'exposer `/lumio/` qu'après le portail :

```nginx
location ^~ /lumio/ {
    auth_request /internal/authelia/authz;           # portail d'abord
    proxy_pass http://127.0.0.1:8417/;                # « / » final : retire le préfixe
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Lumio-Proxy-Auth "<secret>";   # fichier nginx en 0600
}
```

## Autoriser ou refuser depuis la notification

Une fois les notifications activées sur l'appareil (Réglages → Notifications), une demande d'accord d'un agent, de Lumy
ou d'un workflow arrive avec les boutons **Autoriser** et **Refuser**. Pour un agent, elle ne part qu'après 10 secondes
sans réponse à l'écran.

- **Autoriser** n'apparaît que si la notification montre la demande en entier et qu'elle n'est pas jugée risquée (mêmes
  règles qu'à la voix). Sinon : **Refuser**, ou toucher la notification pour ouvrir Lumio. Une question ou un plan
  s'ouvre toujours dans Lumio.
- Chaque notification porte un jeton aléatoire à usage unique, valable 24 h, transmis dans le contenu chiffré et gardé
  en mémoire. Il ne suffit pas seul : le cœur exige aussi la session web du navigateur.
- Si la décision n'a pas pu être transmise (session expirée, serveur injoignable, demande déjà traitée), une
  notification le dit.
- iOS n'affiche pas ces boutons : toucher la notification ouvre Lumio.

## Limites

- Pas de navigateur intégré ni d'Aperçu (vue native d'Electron), pas de mise à jour automatique, pas de gestion
  d'autres serveurs : ces entrées sont masquées.
- Un seul compte (celui de Claude Code / Codex / Antigravity sur le serveur).
- Notifications : celles du navigateur (autorisation demandée au premier tour terminé hors de l'onglet).
- Interface pensée pour un écran large : utilisable sur mobile, pas optimisée.
