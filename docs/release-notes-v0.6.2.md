## Lumio v0.6.2

### Correctif — Défilement des conversations

- **Ouverture et changement de conversation toujours en bas** :
  - Correction du défilement dans les vues **Chat**, **Code**, **Projets du Chat** et **Agents** via un hook unifié (`useStickToBottom`).
  - L’ouverture d’une conversation (y compris déjà chargée ou après avoir remonté dans une autre) repart désormais systématiquement en bas du fil, tout en absorbant les recalcs de hauteur asynchrones (`content-visibility: auto`, coloration Shiki, images) et en rendant la main dès que tu remontes manuellement.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.6.2.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.6.2.exe -Algorithm SHA256`).
