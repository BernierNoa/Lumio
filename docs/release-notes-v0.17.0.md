## Lumio v0.17.0

### File de messages

- Dans le **Chat**, le **Code** et les conversations de **Lumy**, écris la suite pendant que l’agent travaille : un message part à la **fin de chaque tour**, dans l’ordre (20 au maximum), avec ses images, PDF et fichiers `@`.
- Chaque message en attente reste **modifiable** et **supprimable** ; il ne part pas pendant que tu le modifies.
- Après un arrêt, une erreur, un quota épuisé ou un redémarrage, la file est conservée et se met **en pause** : clique sur **Reprendre**.
- Elle continue fenêtre fermée ou sur un serveur distant, tant que le cœur tourne.

### Relais entre abonnements

- Quota atteint : continue chez un **autre fournisseur**, avec un résumé de la conversation et les messages en attente.
- La file Kanban reprend **seule** à la remise à zéro du quota. Le relais automatique vers un autre abonnement est désactivé par défaut (Réglages).

### Relecture croisée (Kanban)

- Un **autre modèle** relit le travail d’une carte avant « À relire » et renvoie ses remarques à l’agent (2 relectures au plus). À activer par projet.

### Notifications du téléphone

- **Autoriser** ou **Refuser** directement depuis la notification, pour les agents, Lumy et les workflows. « Autoriser » n’est pas proposé si la demande est tronquée ou risquée.

### Corrections

- Codex : un message envoyé juste après la fin d’un tour pouvait être perdu sans erreur.
- Kanban : file bloquée après un redémarrage ou un plantage du moteur.
- Serveurs distants : le serveur télécharge et vérifie lui-même son paquet ; l’installation ne dépend plus de l’accès du PC au flux de mises à jour.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.17.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.17.0.exe -Algorithm SHA256`).
