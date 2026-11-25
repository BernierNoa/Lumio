## Lumio v0.1.3

Lumio est une application desktop (Windows d'abord) qui pilote **Claude Code** avec ton abonnement Claude : pas de clé API. Cette version ajoute un **navigateur intégré** que l'agent peut piloter, et une interface entièrement revue.

### Nouveautés

- **Navigateur intégré** (icône globe dans la barre de gauche) : barre d'adresse (`localhost:5173` suffit), précédent / suivant, recharger, ouvrir dans ton navigateur habituel.
- **Aperçu** dans l'onglet Code : le même navigateur à côté de ta session ; les adresses de serveurs de développement repérées dans le terminal sont proposées en un clic.
- **L'agent pilote le navigateur** (Claude, Codex, Antigravity) : ouvrir une page, la lire, cliquer, taper, capture d'écran, console. Ces actions suivent le mode de permission de la session ; une pastille « Agent » s'allume quand il s'en sert. Réglable dans Réglages → Navigateur (avec « Effacer les données »).
- **Interface revue** : navigation en rail d'icônes, plus de place pour le contenu, sélecteur de mode intégré à la zone de saisie, dialogues plus sobres, actions des projets au survol.

### Mise à jour

Depuis la v0.1.1 ou la v0.1.2, Lumio te propose cette version au démarrage (vérification toutes les 6 h). Depuis la v0.1.0 : réinstalle à la main.

### Prérequis

- Windows 10/11 x64 ;
- connexion à Claude : `claude login` dans le terminal de Lumio (abonnement Claude Pro/Max).

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.1.3.exe` (installation par utilisateur, sans droits administrateur). L'installateur n'est **pas signé** : Windows affiche « Windows a protégé votre ordinateur ». Clique sur **Informations complémentaires**, puis **Exécuter quand même**.

Vérifie l'intégrité avec `SHA256SUMS.txt` (PowerShell : `Get-FileHash .\Lumio-Setup-0.1.3.exe -Algorithm SHA256`).

### Limites connues

- L'agent agit avec les connexions du navigateur intégré : ne t'y connecte qu'à des sites que tu acceptes de lui confier ; le contenu des pages peut tenter de le manipuler (garde le mode « Demander » pour les sessions sensibles) ;
- un seul onglet, pas de téléchargement dans le navigateur intégré ;
- Windows vérifié par les tests automatiques seulement (installation, SmartScreen, navigateur, mise à jour à tester à la main) ;
- installateur volumineux (~280 Mo : il embarque le binaire de Claude Code) ;
- pas de bouton « Annuler » (`git restore`) dans l'onglet Code.

Liste complète : [docs/known-limits.md](https://github.com/BernierNoa/Lumio/blob/main/docs/known-limits.md).
