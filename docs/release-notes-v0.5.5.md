## Lumio v0.5.5

### Nouveautés — OpenCode (modèles filtrables, sélecteur repensé et quotas)

- **Filtrage des modèles OpenCode** : dans **Réglages → Fournisseurs → OpenCode**, choisis quelles catégories de modèles apparaissent dans l’interface avec compteurs en direct : **OpenCode Go** et **Modèles gratuits** sont activés par défaut ; **API OpenCode** (pay-as-you-go) et **Autres comptes** sont masqués par défaut et activables en un clic.
- **Noms lisibles et efforts automatiques** : Lumio lit les métadonnées complètes d’OpenCode (`opencode models --verbose`) pour afficher les vrais noms de modèles (fini les identifiants bruts `opencode/…`) et proposer automatiquement la barre d’effort sur les modèles qui supportent plusieurs niveaux de réflexion.
- **Sélecteur de modèles repensé** : liste groupée par section (**OpenCode Go**, **Modèles gratuits**…), pastilles sémantiques aux couleurs du thème (`Go`, `Gratuit`, `API`) et champ de recherche intégré dès que la liste dépasse 10 modèles.
- **OpenCode dans l’onglet Quotas** : carte dédiée aux côtés de Claude, ChatGPT et Gemini (fenêtres glissantes 5 h et 7 j, filtres et détail par CLI/modèle), avec suivi en direct des quotas **OpenCode Go** (5 h, hebdomadaire et mensuel 30 j) lorsqu’une clé API OpenCode Go est renseignée dans **Réglages → Fournisseurs** (stockée dans le trousseau local).

### Limites

- Le suivi des pourcentages officiels OpenCode Go (5 h / semaine / mois) nécessite d’enregistrer ta clé API OpenCode Go dans Lumio (Réglages → Fournisseurs) ; sans clé enregistrée, Lumio affiche les tokens mesurés localement.
- Les modèles gratuits OpenCode sont sans facturation au jeton mais soumis aux limites journalières d’OpenCode.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.5.5.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.5.5.exe -Algorithm SHA256`).
