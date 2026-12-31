## Lumio v0.20.0

### Kanban : consignes, champ libre et 100 % des quotas à l’activation de Lumy

- **Fenêtre d’activation de Lumy** : activer l’interrupteur du bandeau Kanban ouvre désormais un dialogue permettant de définir les droits de Lumy, son budget de quotas et des consignes libres avant qu’elle ne démarre les tâches.
- **Champ libre (comme moi)** : nouveau niveau de droits donnant carte blanche à Lumy. Elle tranche toutes les ambiguïtés — y compris sur les grosses tâches —, approuve les plans et demandes de permission en attente, transmet ce mandat aux agents, relance jusqu’à 3 fois en cas d’échec et fusionne dans la branche principale sans demander.
- **100 % des quotas** : option permettant à Lumy d’utiliser l’intégralité des quotas disponibles sans réserve ni marge par taille, jusqu’à épuisement réel (`0 %` ou refus fournisseur).
- **Instructions libres et suivi visuel** : les consignes saisies sont relayées au cadrage, aux agents de code et au relecteur ; le bandeau affiche les badges actifs (*Champ libre*, *100 % quotas*, *Consignes actives*).

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.20.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.20.0.exe -Algorithm SHA256`).
