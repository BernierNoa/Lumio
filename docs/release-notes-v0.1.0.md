## Lumio v0.1.0

Lumio est une application desktop (Windows d'abord) qui pilote **Claude Code** avec ton abonnement Claude : pas de clé API. Elle réunit un chat en streaming et des sessions de code dont les permissions se valident dans l'interface.

### Inclus

- **Chat** en streaming ;
- **Code** : sessions de code avec permissions validées dans l'interface ;
- **Diff**, **terminal** et **commit** intégrés ;
- **Registre MCP** central de serveurs.

### Prérequis

- Windows 10/11 x64 ;
- Claude Code installé et connecté au préalable : `claude login` (abonnement Claude Pro/Max).

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.1.0.exe` (installation par utilisateur, sans droits administrateur). L'installateur n'est **pas signé** : Windows affiche « Windows a protégé votre ordinateur ». Clique sur **Informations complémentaires**, puis **Exécuter quand même**.

Vérifie l'intégrité avec `SHA256SUMS.txt` (PowerShell : `Get-FileHash .\Lumio-Setup-0.1.0.exe -Algorithm SHA256`).

### Limites connues

- Windows non vérifié en conditions réelles par l'auteur (installation, SmartScreen, désinstallation, terminal PowerShell, notifications) ;
- installateur volumineux (~280 Mo : il embarque le binaire de Claude Code) ;
- un seul moteur : Claude ; pas de worktrees ni de workflows ;
- pas de bouton « Annuler » (`git restore`) dans l'onglet Code ;
- les connecteurs du compte Claude sont désactivés par défaut ; MCP absent des chats ;
- le texte en streaming n'est pas expurgé des secrets MCP ; args et URL des serveurs MCP stockés en clair.

Liste complète : [docs/known-limits.md](https://github.com/BernierNoa/Lumio/blob/main/docs/known-limits.md).

### Mises à jour

**Pas de mise à jour automatique** : pour changer de version, réinstalle la nouvelle.
