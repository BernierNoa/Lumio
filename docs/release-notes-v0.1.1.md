## Lumio v0.1.1

Lumio est une application desktop (Windows d'abord) qui pilote **Claude Code** avec ton abonnement Claude : pas de clé API. Cette version apporte une interface allégée et la **mise à jour automatique**.

### Nouveautés

- **Mise à jour automatique** : Lumio vérifie au démarrage si une version plus récente est publiée, la télécharge en arrière-plan et propose de redémarrer pour l'installer (sinon, installation à la fermeture). La v0.1.0 n'a pas ce mécanisme : **réinstalle une fois à la main**.
- **Interface retravaillée** : surfaces et contrastes plus lisibles, boutons de permission réorganisés (« Autoriser une fois » / « Refuser »), zone de saisie plus claire, sélecteurs discrets, barre latérale simplifiée, panneau des tâches affiché seulement quand l'agent a un plan.
- Correctifs de compatibilité Windows (chemins courts, terminal, MCP).

### Inclus

Chat, Code (sessions avec permissions validées dans l'interface), diff, terminal, commit, registre MCP.

### Prérequis

- Windows 10/11 x64 ;
- Claude Code installé et connecté au préalable : `claude login` (abonnement Claude Pro/Max).

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.1.1.exe` (installation par utilisateur, sans droits administrateur). L'installateur n'est **pas signé** : Windows affiche « Windows a protégé votre ordinateur ». Clique sur **Informations complémentaires**, puis **Exécuter quand même**.

Vérifie l'intégrité avec `SHA256SUMS.txt` (PowerShell : `Get-FileHash .\Lumio-Setup-0.1.1.exe -Algorithm SHA256`).

### Limites connues

- Windows non vérifié en conditions réelles par l'auteur (installation, SmartScreen, désinstallation, terminal PowerShell, notifications, **première mise à jour automatique**) ;
- installateur volumineux (~280 Mo : il embarque le binaire de Claude Code) ;
- un seul moteur par session ; pas de worktrees ni de workflows ;
- pas de bouton « Annuler » (`git restore`) dans l'onglet Code ;
- le texte en streaming n'est pas expurgé des secrets MCP ; args et URL des serveurs MCP stockés en clair.

Liste complète : [docs/known-limits.md](https://github.com/BernierNoa/Lumio/blob/main/docs/known-limits.md).
