## Lumio v0.16.0

### OpenCode Go et DeepSeek — sessions bien plus rapides

- Lumio garde OpenCode **ouvert entre les messages** au lieu de le relancer à chaque fois. Sur un serveur chargé, une réponse d’un mot passe d’environ 21 s à 1 à 1,5 s dès le deuxième message (parfois un peu plus). Le premier reste plus lent.
- Le texte s’affiche **au fil de l’eau** et les outils apparaissent dès leur lancement.
- **Moins de quota consommé** : tes skills Claude ne sont plus ajoutés à chaque requête dans le Chat, Lumy et les agents sans projet (environ 23 000 jetons par requête avec 140 skills). Dans Code, ils restent disponibles et suivent le filtre de skills de Lumio.
- Un quota épuisé est signalé tout de suite, au lieu de laisser la session figée.
- Un OpenCode ouvert occupe environ 400 Mo ; il se ferme après 5 minutes d’inactivité.

### Quotas

- Une vérification qui échoue est **affichée** avec sa raison ; les dernières valeurs connues restent visibles.
- Nouvelles jauges : quota **mensuel** OpenCode Go, et groupe **Claude et GPT** d’Antigravity.
- **Projection** : Lumio indique quand une limite sera atteinte au rythme actuel, et pour quel fournisseur.
- Le quota Go se met à jour après chaque tour Go (au plus une fois par minute).

### Vrais logos des modèles

- Claude, GPT, Gemini, DeepSeek, Kimi, GLM, Qwen, Grok, MiniMax… : chaque modèle a son logo dans les sélecteurs, les conversations, le Kanban, l’Orchestrateur, les réglages et les quotas.

### Lumy — mode réactif

- Lumy reste préchauffée, limite la réflexion inutile et utilise un **modèle rapide** pour les échanges et actions simples ; les demandes complexes gardent ton modèle habituel.
- Actif par défaut. Le mode et le modèle rapide se règlent dans **Lumy → Réglages**.

### Voix HD

- **Supertonic 3** : dix voix HD **locales**, féminines et masculines, avec finesse de rendu réglable. C’est le nouveau moteur par défaut ; il se télécharge depuis les réglages.
- Moteurs en ligne facultatifs, avec ta propre clé API : **OpenAI** et **ElevenLabs** (le texte lu leur est envoyé et l’usage est facturé par eux).
- **Serveur vocal compatible OpenAI** (ex. Kokoro sur ta carte graphique).
- Réglages Voix réorganisés, avec écoute des voix et suppression des modèles téléchargés.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.16.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.16.0.exe -Algorithm SHA256`).
