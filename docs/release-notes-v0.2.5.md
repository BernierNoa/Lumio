## Lumio v0.2.5

Images collées, import de PDF et page Quotas multi-CLI.

### Nouveautés

- **Coller des images et joindre des PDF** (Chat, Code, Agents et Projets) : colle une capture d’écran avec `Ctrl+V`, glisse-dépose ou utilise le bouton trombone pour joindre jusqu’à 6 images (PNG, JPEG, WebP, GIF, 5 Mo max) ou PDF (15 Mo max). Les images s’affichent en vignettes cliquables dans le fil ; les fichiers sont stockés hors SQLite dans le cœur. Pris en charge par Claude (blocs image et PDF natifs), Codex (`-i` pour les images, extraction texte pour les PDF) et Gemini.
- **Import de PDF dans les Projets du Chat** : glisse ou importe des fichiers `.pdf` directement dans la base de connaissances d’un projet (extraction de texte multi-pages avec vérification de la capacité).
- **Page Quotas multi-CLI** : suivi des fenêtres 5 h et hebdomadaire pour tous les CLI connectés, avec détail des tokens par CLI et par modèle.

### Corrections

- **Agents** : la création d’un agent attend que le cœur soit joignable au démarrage, évitant une erreur prématurée.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.2.5.exe`. L'installateur n'est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.2.5.exe -Algorithm SHA256`).
