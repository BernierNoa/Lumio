## Lumio v0.1.9

Version ergonomie : navigation plus rapide, mode Auto pour les outils MCP et mises à jour automatiques repensées.

### Nouveautés

- **Mode Auto** : dans le Chat (sélecteur « Demander / Auto (MCP) ») et dans Code (Maj+Tab, réglages), les outils MCP sont acceptés automatiquement ; le reste (Bash, éditions…) continue de demander ton accord.
- **Mises à jour automatiques repensées** : vérification peu après le démarrage, toutes les 2 h et au retour sur la fenêtre ; téléchargement en arrière-plan avec une barre de progression, puis un bandeau « Redémarrer maintenant / Plus tard » (sinon installation à la fermeture) ; en cas d'échec, nouvelles tentatives espacées au lieu d'attendre 6 h. Réglages → Général affiche l'état et un bouton **Rechercher**.
- **Raccourcis** : `Ctrl+1` à `Ctrl+9` suivent l'ordre du menu latéral (Chat, Projets, Code, Navigateur, MCP, Skills, Quotas, Serveurs, Réglages) ; `Ctrl+B` déplie ou réduit le menu. Attention : `Ctrl+3` ouvre maintenant Code et MCP passe sur `Ctrl+5`.
- **Menu latéral dépliable** (icônes + noms + raccourcis), choix mémorisé. Des pastilles signalent les conversations et sessions de code **en attente de ta réponse** (nombre) ou **en cours**.
- **Palette (Ctrl+K)** : toutes les pages (« Aller à… ») et les 8 conversations ou sessions les plus récentes (« Ouvrir : … »).
- Infobulles du menu avec le raccourci de chaque page.

### Performance (rappel v0.1.8)

Le cœur démarre environ 5× plus vite (dépendances embarquées, imports différés, cache de compilation).

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.1.9.exe`. L'installateur n'est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.1.9.exe -Algorithm SHA256`).

La mise à jour automatique depuis la v0.1.8 ou antérieure utilise l'ancien mécanisme (boîte de dialogue native) ; le nouveau prend le relais à partir de la v0.1.9.
