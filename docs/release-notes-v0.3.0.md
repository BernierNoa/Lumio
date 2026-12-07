## Lumio v0.3.0

Nouvelle fonctionnalité majeure : **multi-voix et Chat vocal direct**, 100 % local et gratuit (Piper TTS + whisper.cpp), sans clé API.

### Nouveautés

- **Différentes voix pour Lumio** : 7 voix neurales locales Piper (FR : _Siwis_, _UPMC_, _Tom_, _Gilles_ ; EN : _Lessac_, _Ryan_, _Alba_) téléchargeables à la demande avec barre de progression, pré-écoute, vitesse réglable (`0.6×` à `1.6×`) et repli immédiat sur les voix système de l’OS.
- **Chat vocal direct** : vue dédiée accessible depuis la barre de saisie du Chat avec orbe néon réactif, sous-titres temps réel, sélecteur de voix à la volée, mode **Mains-libres (VAD)** ou **Appuyer pour parler (Espace)** et interruption instantanée (_barge-in_).
- **Lecture streamée faible latence** : les réponses de Lumio sont nettoyées du Markdown (blocs de code, URLs, tableaux) et découpées phrase par phrase au fil du streaming pour démarrer la lecture sans attendre la fin du tour.
- **Dictée vocale & écoute de messages** : bouton micro dans le compositeur pour dicter un message (Whisper local `tiny` / `base` / `small`, zéro `ffmpeg`), bouton d’écoute sur chaque réponse de l’assistant et option de lecture automatique.
- **Réglages → Voix** : gestion centralisée des moteurs locaux (Piper et whisper.cpp), du catalogue de voix, des modèles Whisper, du microphone et du style oral concis.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.3.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.3.0.exe -Algorithm SHA256`).
