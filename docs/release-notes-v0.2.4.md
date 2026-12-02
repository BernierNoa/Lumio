## Lumio v0.2.4

Thèmes visuels, serveur distant plus autonome et Gemini plus à l'aise dans l'onglet Code.

### Nouveautés

- **Thèmes** (Réglages › Apparence, ou palette Ctrl+K « Thème ») : Néon, Obsidian, Mocha, Nord, Clair, Papier, ou suivre le système. La fenêtre (fond, boutons de la barre de titre) suit le thème.
- **Serveur distant : il télécharge lui-même** la nouvelle version du cœur depuis le flux de mises à jour (SHA-256 vérifié) ; rien ne transite plus par le PC. Repli automatique sur l'envoi SFTP si le serveur n'y arrive pas.
- **Gemini dans Code : commandes shell en mode Auto** (ex. `git commit`, `git push`). Dans les autres modes, elles restent refusées, et Gemini l'explique au lieu de s'arrêter. Le changement de mode s'applique au message suivant.
- **Modèle modifiable avant le premier message**, même pour Gemini (qui fixe ensuite le modèle pour la session).
- **Avertissements de fournisseur fermables** : une croix, et ils ne reviennent plus.

### Corrections

- **Terminal du serveur distant** : node-pty était compilé pour une glibc trop récente (« GLIBC_2.42 not found ») ; le paquet serveur est désormais construit pour glibc 2.35 et refusé s'il exige plus.
- La fenêtre ne perd plus le focus clavier quand le thème est réappliqué.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.2.4.exe`. L'installateur n'est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.2.4.exe -Algorithm SHA256`).
