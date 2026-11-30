## Lumio v0.1.7

Lumio est une application desktop (Windows d'abord) qui pilote **Claude Code** avec ton abonnement Claude : pas de clé API. Cette version ajoute les **Projets du Chat**, un **tableau de bord des quotas** et la **recherche globale**.

### Nouveautés

- **Projets du Chat** (comme sur claude.ai) : nouvel onglet « Projets » avec instructions, base de connaissances (fichiers texte, jauge de capacité) et conversations regroupées. Une conversation se range ou se déplace dans un projet depuis la liste du Chat.
- **Quotas** : nouvel onglet avec les tokens (entrée, sortie, cache), le nombre de tours et l'équivalent API, par jour, par fournisseur, par projet et par session (aujourd'hui, 7, 30 ou 90 jours). Les **limites de ton abonnement Claude** (fenêtre de 5 heures, semaine) s'affichent avec l'heure de remise à zéro, et Lumio te prévient au-delà de 80 %.
- **Recherche globale** : `Ctrl+K` ou `Ctrl+Maj+F` cherche dans les titres et les messages de toutes tes conversations et sessions de code (accents ignorés, débuts de mots), avec les passages surlignés ; un clic ouvre la conversation.
- Le coût indiqué pour chaque tour est maintenant celui du tour (il était cumulé sur la session).

### Mise à jour

Depuis la v0.1.1 et après, Lumio te propose cette version au démarrage (vérification toutes les 6 h). Depuis la v0.1.0 : réinstalle à la main. Au premier démarrage, Lumio construit l'index de recherche à partir de tes conversations existantes (quelques secondes au plus).

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.1.7.exe` (installation par utilisateur, sans droits administrateur). L'installateur n'est **pas signé** : Windows affiche « Windows a protégé votre ordinateur ». Clique sur **Informations complémentaires**, puis **Exécuter quand même**.

Vérifie l'intégrité avec `SHA256SUMS.txt` (PowerShell : `Get-FileHash .\Lumio-Setup-0.1.7.exe -Algorithm SHA256`). Le fichier `lumio-server-linux-x64-0.1.7.tar.gz` est le cœur installé automatiquement sur tes serveurs distants : tu n'as rien à en faire.

### Limites connues

- projets : connaissances en fichiers texte seulement (pas de PDF ni Word), tout le contenu est placé dans le prompt (environ 160 000 tokens au plus) ;
- quotas : calculés sur cette machine seulement (claude.ai et tes autres appareils ne sont pas comptés) ; supprimer une conversation retire sa consommation ; limites annoncées par Claude seulement, mises à jour pendant un tour ;
- recherche : messages et réponses, pas les sorties d'outils ;
- Windows vérifié par les tests automatiques seulement (installation et mise à jour à tester à la main).

Détails : [docs/known-limits.md](https://github.com/BernierNoa/Lumio/blob/main/docs/known-limits.md) · [docs/security.md](https://github.com/BernierNoa/Lumio/blob/main/docs/security.md).
