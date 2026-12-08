# Mises à jour automatiques

Depuis la **v0.1.1**, Lumio vérifie au démarrage (puis toutes les 2 h et au retour sur la fenêtre) s'il existe une version plus récente. Elle est téléchargée en arrière-plan, vérifiée (SHA-512), puis une boîte de dialogue propose de redémarrer ; sinon elle s'installe à la fermeture.

## Fonctionnement (GitHub Releases)

1. La CI (workflow _Release_, tag `vX.Y.Z`) crée une release **brouillon** avec `Lumio-Setup-X.Y.Z.exe`, son `.blockmap`, `latest.yml`, `lumio-server-linux-x64-X.Y.Z.tar.gz` et `SHA256SUMS.txt`.
2. **Publier la release** sur GitHub déclenche la disponibilité de la mise à jour (les brouillons et pré-versions sont ignorés).
3. `electron-updater` lit `latest.yml` depuis `https://github.com/BernierNoa/Lumio/releases/latest/download/` (défini par `publish.url` dans `apps/desktop/electron-builder.yml`).
4. Les serveurs distants récupèrent de même `SHA256SUMS.txt` et `lumio-server-linux-x64-X.Y.Z.tar.gz` à cette adresse et contrôlent le SHA-256 avant extraction.

## Miroir auto-hébergé optionnel (dépôt privé)

Si tu forkes Lumio en dépôt privé, le dossier `deploy/updates/` fournit un script (`lumio-sync-updates`), un timer systemd et un extrait nginx pour synchroniser la dernière release publiée dans `/var/www/lumio-updates/` :

```bash
install -d -m 755 /var/www/lumio-updates
install -m 755 deploy/updates/lumio-sync-updates /usr/local/sbin/
sed "s/@TOKEN@/<segment-aleatoire>/" deploy/updates/nginx-lumio-updates.conf > /etc/nginx/snippets/lumio-updates.conf
# Ajouter « include /etc/nginx/snippets/lumio-updates.conf; » dans votre vhost nginx, puis :
nginx -t && systemctl reload nginx
cp deploy/updates/lumio-sync-updates.{service,timer} /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now lumio-sync-updates.timer
```

Adapter ensuite `publish.url` dans `apps/desktop/electron-builder.yml` et `SERVER_FEED_URL` dans `apps/desktop/src/main/server-feed.ts`.

## Limites et sécurité

- Installateur non signé : l'intégrité repose sur le SHA-512 de `latest.yml` et le `SHA256SUMS.txt` servis en HTTPS par GitHub Releases, pas sur une signature Authenticode.
- Aucune donnée utilisateur n'est envoyée lors de la vérification.
