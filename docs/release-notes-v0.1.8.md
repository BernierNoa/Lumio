## Lumio v0.1.8

Version centrée sur la **vitesse de démarrage** : le cœur de Lumio démarrait en 30 s à 1 min sous Windows, voire jamais.

### Changements

- **Cœur ~5× plus rapide à démarrer** (mesuré : ~4 s → ~0,75 s sous Linux ; l'écart est plus grand sous Windows) : les dépendances JavaScript pures sont embarquées dans un seul fichier au lieu de centaines de petits fichiers (antivirus, résolution de modules), et les composants lourds (SDK Claude, MCP navigateur, SSH) ne se chargent qu'au moment où ils servent. Le SDK Claude est réchauffé en arrière-plan une fois le cœur prêt.
- Le cœur est lancé **en parallèle** de la fenêtre, dès le début de l'amorçage.
- **Cache de compilation** du cœur : les démarrages suivants évitent de recompiler le code.
- Le délai d'attente du cœur passe de 20 s à 90 s : sur une machine lente, il n'était plus tué puis relancé en boucle (cause probable des « ne démarre jamais »).

### Mise à jour

Lumio te propose cette version au démarrage (vérification toutes les 6 h).

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.1.8.exe`. L'installateur n'est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.1.8.exe -Algorithm SHA256`).
