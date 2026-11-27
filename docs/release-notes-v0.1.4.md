## Lumio v0.1.4

Lumio est une application desktop (Windows d'abord) qui pilote **Claude Code** avec ton abonnement Claude : pas de clé API. Cette version permet de **piloter un serveur distant (VPS)** depuis Lumio.

### Nouveautés

- **Serveurs distants** (icône serveur dans la barre de gauche) : ajoute un VPS (SSH par clé, agent SSH ou mot de passe). Lumio s'y connecte, y installe son cœur, puis projets, sessions de code, terminal et fichiers s'exécutent **sur le serveur**. Les sessions continuent quand Lumio est fermé.
- **Sélecteur de machine** en haut à gauche (« Ce PC ▾ ») : indique toujours où s'exécutent les actions, et permet de passer d'une machine à l'autre.
- **Sécurité** : empreinte de la clé du serveur à confirmer à la première connexion, puis vérifiée à chaque fois ; mot de passe chiffré par Windows ; le cœur distant n'est joignable que par le tunnel SSH.
- **Dossiers du serveur** : ajouter un projet sur un VPS ouvre un navigateur de dossiers du serveur.

### Prérequis du serveur

Linux x86_64 (Debian, Ubuntu…), Node.js 22 ou plus avec npm, accès SSH. De préférence un utilisateur dédié plutôt que `root`. Détails : [docs/remote.md](https://github.com/BernierNoa/Lumio/blob/main/docs/remote.md).

### Mise à jour

Depuis la v0.1.1 et après, Lumio te propose cette version au démarrage (vérification toutes les 6 h). Depuis la v0.1.0 : réinstalle à la main.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.1.4.exe` (installation par utilisateur, sans droits administrateur). L'installateur n'est **pas signé** : Windows affiche « Windows a protégé votre ordinateur ». Clique sur **Informations complémentaires**, puis **Exécuter quand même**.

Vérifie l'intégrité avec `SHA256SUMS.txt` (PowerShell : `Get-FileHash .\Lumio-Setup-0.1.4.exe -Algorithm SHA256`). Le fichier `lumio-server-linux-x64-0.1.4.tar.gz` est le cœur installé automatiquement sur tes serveurs : tu n'as rien à en faire.

### Limites connues

- serveurs Linux x86_64 seulement (pas d'Alpine ni d'ARM) ; première connexion de quelques minutes (installation de Claude Code sur le serveur) ;
- navigateur intégré indisponible quand l'interface affiche un serveur ;
- sur le serveur, l'agent agit avec les droits de l'utilisateur SSH ;
- Windows vérifié par les tests automatiques seulement (installation, mise à jour et connexion à un VPS à tester à la main) ;
- installateur volumineux (~280 Mo : il embarque le binaire de Claude Code).

Liste complète : [docs/known-limits.md](https://github.com/BernierNoa/Lumio/blob/main/docs/known-limits.md).
