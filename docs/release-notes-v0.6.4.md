## Lumio v0.6.4

### Correctif — Suppression de l’erreur « internal_error : Message serveur invalide »

- **Checkpoints Git initiaux (`eventSeq = -1`)** :
  - Correction du schéma `CheckpointInfo` qui refusait `eventSeq = -1` (checkpoint capturé avant le tout premier message `seq = 0` d’une session de code), provoquant le bandeau `internal_error : Message serveur invalide` à chaque tour et empêchant l’affichage des checkpoints/Rewind.
  - Ajout des détails de validation Zod dans les logs serveur en cas de message invalide pour faciliter tout diagnostic futur.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.6.4.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.6.4.exe -Algorithm SHA256`).
