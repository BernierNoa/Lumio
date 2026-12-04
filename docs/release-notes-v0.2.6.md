## Lumio v0.2.6

Sessions de Code multi-onglets et côte à côte, et prise en charge d’Ollama en local.

### Nouveautés

- **Sessions de Code en onglets et côte à côte** : ouvre plusieurs sessions de code dans une barre d’onglets dédiée et affiche jusqu’à **3 volets côte à côte** redimensionnables. Clic simple pour ouvrir/basculer en onglet, `Ctrl+Clic`, clic molette ou icône de scission au survol pour ouvrir côte à côte, glisser-déposer d’onglets entre volets, brouillons conservés par session, colonne Projets repliable et restauration automatique au redémarrage.
- **Raccourcis clavier de l’espace Code** : `Ctrl+\` (scinder côte à côte), `Ctrl+Maj+W` (fermer l’onglet actif), `Ctrl+Tab` / `Ctrl+Maj+Tab` (naviguer entre onglets), `Alt+1…3` (focaliser un volet), et commandes associées dans la palette `Ctrl+K`. `Échap` n’interrompt que la session du volet actif.
- **Fournisseur local Ollama (desktop)** : exécute des modèles locaux via Ollama directement depuis l’application desktop (exclu du paquet `lumio-server`).
- **Agents — sélecteur de modèle** : choix du modèle via une liste adaptée au fournisseur sélectionné (au lieu d’un champ texte libre), avec réinitialisation propre si le fournisseur change.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.2.6.exe`. L'installateur n'est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.2.6.exe -Algorithm SHA256`).
