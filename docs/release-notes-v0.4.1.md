## Lumio v0.4.1

### Nouveautés

- **Quotas** : chaque jauge (session de 5 h et semaine) affiche un repère « Maintenant » avec l’avancement dans la fenêtre, ainsi que l’heure de réinitialisation. Un message en haut de page indique si le rythme actuel permet d’atteindre la réinitialisation avec de la marge. Les CLI sont revérifiés automatiquement à l’ouverture de la page.

### Corrections

- **Mises à jour** : une recherche qui ne répondait pas pouvait rester « en cours » indéfiniment et bloquer le bouton « Rechercher ». Elle est maintenant abandonnée après 45 s. Les erreurs ne sont plus comptées en double, la recherche reprend après une veille, et les messages d’erreur sont plus clairs.
- **Application iPhone (PWA)** : le manifeste et les icônes sont complétés pour que l’ajout à l’écran d’accueil affiche l’icône Lumio et s’ouvre en plein écran.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.4.1.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.4.1.exe -Algorithm SHA256`).
