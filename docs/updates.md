# Mises à jour automatiques

Depuis la **v0.1.1**, Lumio vérifie au démarrage (puis toutes les 6 h) s'il existe une version plus récente. Elle est
téléchargée en arrière-plan, vérifiée (SHA-512), puis une boîte de dialogue propose de redémarrer ; sinon elle
s'installe à la fermeture. La v0.1.0 n'a pas ce mécanisme : la réinstaller une fois à la main.

## Fonctionnement

1. La CI (workflow _Release_, tag `vX.Y.Z`) crée une release **brouillon** avec `Lumio-Setup-X.Y.Z.exe`, son
   `.blockmap`, `latest.yml` et `SHA256SUMS.txt`.
2. **Publier la release** sur GitHub (c'est le geste qui déclenche la mise à jour ; les brouillons et pré-versions sont ignorés).
3. Sur le serveur, `lumio-sync-updates.timer` (toutes les 10 min) lance `deploy/updates/lumio-sync-updates` : il télécharge
   la dernière release publiée avec `gh`, contrôle le SHA-256, le SHA-512 et la version de `latest.yml`, puis copie les
   fichiers dans `/var/www/lumio-updates/` (`latest.yml` en dernier).
4. nginx sert ce dossier à l'adresse `https://server.noabernier.fr/lumio-updates/<segment>/` (celle de `publish.url` dans
   `apps/desktop/electron-builder.yml`). Les applications lisent `latest.yml` à cette adresse.

## Installation sur le serveur (déjà faite le 2026-11-23)

```bash
install -d -m 755 /var/www/lumio-updates
install -m 755 deploy/updates/lumio-sync-updates /usr/local/sbin/
sed "s/@TOKEN@/<segment de l'URL>/" deploy/updates/nginx-lumio-updates.conf > /etc/nginx/snippets/lumio-updates.conf
# + « include /etc/nginx/snippets/lumio-updates.conf; » dans le serveur server.noabernier.fr, puis nginx -t && systemctl reload nginx
cp deploy/updates/lumio-sync-updates.{service,timer} /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now lumio-sync-updates.timer
```

Forcer une synchronisation : `systemctl start lumio-sync-updates.service` (journal : `journalctl -u lumio-sync-updates`).

## Limites et sécurité

- L'adresse n'est **pas protégée par Authelia** (l'application n'a pas de session) : elle est seulement non listée.
  Toute personne qui la connaît peut télécharger l'installateur, qui embarque le binaire de Claude Code. À revoir si le
  dépôt devient public (ou protéger l'adresse par un en-tête secret).
- Installateur non signé : l'intégrité repose sur le SHA-512 de `latest.yml` (servi par le même serveur), pas sur une signature.
- Aucune donnée utilisateur n'est envoyée ; la requête révèle seulement l'adresse IP et la version courante.
- Non vérifié sur une vraie installation Windows : première mise à jour réelle à contrôler (0.1.1 → version suivante).
- Pas de bouton « Rechercher des mises à jour » dans les Réglages.
