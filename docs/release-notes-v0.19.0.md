## Lumio v0.19.0

### Kanban : autonomie jusqu’à la fusion

- **Décider et fusionner sans me demander** (réglage désactivé par défaut) : Lumy mène chaque carte jusqu’à la branche de base.
- **Trancher les ambiguïtés** : pour les tâches petites et moyennes, Lumy choisit l’option la plus simple et réversible au cadrage comme pendant le travail de l’agent (les grosses tâches ambiguës restent soumises à l’utilisateur).
- **Relecture et reprises automatiques** : si le projet n’a ni commande de vérification ni relecteur, Lumy fait relire la tâche par un autre abonnement coché ; en cas de tests rouges ou de remarques bloquantes, l’agent reprend une fois avant de te rendre la carte.

### Voix et transcription (Whisper)

- **Whisper Small par défaut** : meilleure précision en français (avec repli automatique sur un modèle déjà installé tant que Small n’est pas téléchargé).
- **Contexte vocal adapté à Lumio** : `whisper-cli` reçoit la langue configurée, un vocabulaire d’amorce (Lumy, Lumio, Kanban, etc.) et une fenêtre audio ajustée à la durée réelle de l’énoncé.
- **Début de phrase préservé** : pré-tampon audio de 300 ms avant le déclenchement de la voix pour ne plus couper la première syllabe, et filtrage de la ponctuation isolée produite sur les silences.

### Quotas Claude

- **Lecture à la demande** : le bouton « Vérifier les quotas » interroge désormais Claude Code (`/usage`) directement sans consommer de quota ni attendre un tour de conversation, et alimente aussi le suivi du Kanban.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.19.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.19.0.exe -Algorithm SHA256`).
