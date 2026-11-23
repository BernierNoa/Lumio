## Lumio v0.1.2

Lumio est une application desktop (Windows d'abord) qui pilote **Claude Code** avec ton abonnement Claude : pas de clé API.

### Corrections

- **Connexion de Claude Code** : le terminal de Lumio trouve maintenant la commande `claude` (Lumio embarque Claude Code). Avant, l'accueil disait de lancer `claude login` alors que la commande n'existait pas dans le terminal (« terme non reconnu »). L'accueil indique désormais d'utiliser le terminal de Lumio.

### Mise à jour

Si tu as la v0.1.1, Lumio doit te proposer cette version au prochain démarrage (vérification toutes les 6 h). Depuis la v0.1.0 : réinstalle à la main.

### Inclus

Chat, Code (sessions avec permissions validées dans l'interface), diff, terminal, commit, registre MCP, mise à jour automatique.

### Prérequis

- Windows 10/11 x64 ;
- aucune installation séparée de Claude Code : connecte-toi avec `claude login` dans le terminal de Lumio (abonnement Claude Pro/Max).

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.1.2.exe` (installation par utilisateur, sans droits administrateur). L'installateur n'est **pas signé** : Windows affiche « Windows a protégé votre ordinateur ». Clique sur **Informations complémentaires**, puis **Exécuter quand même**.

Vérifie l'intégrité avec `SHA256SUMS.txt` (PowerShell : `Get-FileHash .\Lumio-Setup-0.1.2.exe -Algorithm SHA256`).

### Limites connues

- Windows non vérifié en conditions réelles par l'auteur (installation, SmartScreen, désinstallation, terminal PowerShell, notifications, **première mise à jour automatique**) ;
- `claude` n'existe que dans le terminal de Lumio, pas dans un PowerShell externe, sauf si Claude Code est installé à part ;
- installateur volumineux (~280 Mo : il embarque le binaire de Claude Code) ;
- pas de bouton « Annuler » (`git restore`) dans l'onglet Code ;
- le texte en streaming n'est pas expurgé des secrets MCP ; args et URL des serveurs MCP stockés en clair.

Liste complète : [docs/known-limits.md](https://github.com/BernierNoa/Lumio/blob/main/docs/known-limits.md).
