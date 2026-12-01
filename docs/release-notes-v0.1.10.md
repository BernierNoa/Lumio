## Lumio v0.1.10

Correctif des serveurs distants et contournement des réseaux qui filtrent le SSH.

### Corrections

- **Serveur distant obsolète réutilisé** : l'app acceptait un serveur Lumio d'une ancienne version « 0.1.x » déjà installé (ex. 0.1.5) ; il rejetait les nouveaux messages (`invalid_message`, « Le cœur ne répond pas »). Seule la version exacte est maintenant réutilisée, sinon la bonne version est installée et remplace l'ancien cœur.

### Nouveautés

- **Ports de repli par serveur** (Serveurs → champ « Ports de repli », ex. `443, 2222`) : si le port principal est filtré par le réseau (université, entreprise), Lumio essaie les autres ports et utilise le premier qui répond. Le serveur doit écouter sur ce port.
- **Message d'erreur clair** à la place de « Timed out while waiting for handshake » : « Port 22 injoignable depuis ce réseau… » avec la marche à suivre.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.1.10.exe`. L'installateur n'est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.1.10.exe -Algorithm SHA256`).
