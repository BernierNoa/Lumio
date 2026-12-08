## Lumio v0.4.2

### Corrections

- **Voix (Linux et macOS)** : « Installer Whisper » compile maintenant whisper.cpp sur place (cmake et un compilateur C++ requis ; le message indique quoi installer s’ils manquent) au lieu d’échouer faute de binaire précompilé.
- **Téléchargements vocaux** : après une erreur, le bouton affiche « Réessayer » au lieu de rester bloqué à « 0 % ».

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.4.2.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.4.2.exe -Algorithm SHA256`).
