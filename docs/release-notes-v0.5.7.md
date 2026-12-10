## Lumio v0.5.7

### Correctifs — OpenCode (agents en mode Auto et réponses vides dans le Chat)

- **Agents OpenCode en mode Auto** : les agents sans projet (exécutés en mode restreint) ne sont plus forcés sur `--agent plan` ; ils tournent désormais bien en mode `--auto`, avec refus ciblé (`deny`) des outils shell et d’édition (`bash`, `edit`, `write`, `external_directory`, `doom_loop`, `question`) afin que les outils MCP s’exécutent automatiquement sans basculer en mode planification ni interrompre brutalement la boucle.
- **Fin des arrêts sans réponse dans le Chat** :
  - Activation de `--thinking` sur `opencode run --format json` et repli automatique sur le contenu `reasoning` lorsqu’un modèle termine son tour sans émettre de bloc `text` final (observé sur certains modèles gratuits OpenCode).
  - Affichage d’un message d’erreur clair (`opencode_empty_turn`) si un modèle s’arrête malgré tout sans produire ni texte ni raisonnement.
- **Suivi du modèle en cours de session** : un changement de modèle OpenCode au fil d’une conversation met bien à jour le modèle enregistré sur les tours suivants dans l’onglet Quotas.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.5.7.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.5.7.exe -Algorithm SHA256`).
