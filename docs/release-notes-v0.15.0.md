## Lumio v0.15.0

### Lumy — contrôle du PC (Windows)

- Demande à Lumy de **lancer une application**, d’**ouvrir** un site, un dossier, un document ou une page de réglages Windows, de régler le **son** et la **luminosité**, de piloter la **musique** et les **fenêtres**.
- Elle peut aussi taper au clavier dans une fenêtre, utiliser le presse-papiers, verrouiller, mettre en veille, éteindre ou redémarrer le PC (60 s pour annuler un arrêt ou un redémarrage).
- **Ton niveau d’autonomie s’applique.** En mode équilibré, la saisie au clavier, la lecture du presse-papiers, l’ouverture d’un exécutable, la veille et l’arrêt demandent ton accord. En mode supervisé, toute action le demande ; en mode autonome, aucune.
- Actif par défaut, à couper dans **Lumy → Réglages → Contrôle du PC**. Jamais proposé sur un serveur distant ni dans l’interface web.
- Luminosité d’un écran externe : le DDC/CI doit être activé dans le menu de l’écran.

### Interface mobile

- **Gestes** : glisser depuis le bord gauche pour revenir à la liste, glisser vers le bas pour fermer le menu « Plus ».
- **Menu « Plus »** en grille, avec la recherche ; un second appui sur l’onglet actif revient à la liste.
- **Terminal** : barre de touches Échap, Tab, Ctrl+C, flèches…
- **Code** : l’Orchestrateur et les tâches s’ouvrent dans un panneau, jusqu’ici absent sur téléphone.
- Boutons et champs plus grands, fenêtres de confirmation en bas de l’écran, encoche respectée.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.15.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.15.0.exe -Algorithm SHA256`).
