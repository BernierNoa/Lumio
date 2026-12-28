## Lumio v0.11.0

### Refonte structurelle & visuelle radicale (« Lumio Studio »)

- **Disparition du rail latéral de 13 icônes → Barre de commande supérieure unifiée (52 px)** :
  - Navigation principale déplacée au centre de la barre supérieure dans un dock segmenté en pilules avec icônes et libellés complets (**Chat**, **Projets**, **Code**, **Lumy**, **Agents**).
  - Nouveau **lanceur Bento « Outils »** en grille 2 colonnes avec descriptions, pastilles d’activité et raccourcis (`Workflows`, `Artéfacts`, `Mémoire`, `MCP & Skills`, `Navigateur`, `Quotas`, `Serveurs`).
  - Recherche Spotlight `Ctrl+K`, indicateur d’activité globale en direct et accès direct **Réglages** (`Ctrl+,`) à droite ; +60 px d’espace horizontal récupérés dans toute l’application.
- **Architecture « Bento flottant » & identité typographique** :
  - Fin des panneaux plats séparés par des traits de 1 px : chaque colonne latérale et chaque zone de travail flotte désormais en carte arrondie (`18 px`) au-dessus d’une scène profonde animée d’un halo directionnel doux lié à l’espace actif (ambre solaire en Chat, azur électrique en Code).
  - Nouvelle police d’affichage **Bricolage Grotesque** auto-hébergée (WOFF2 dans `@lumio/ui`) associée à **Geist** et **Geist Mono**, avec contrastes WCAG AA/AAA vérifiés.
- **Nouveau Launchpad Chat centré & lecture éditoriale** :
  - À l’ouverture d’une nouvelle conversation, la zone de saisie **Hero** se place directement au centre de l’écran avec titre d’accueil, statut modèle/outils, pilules d’actions rapides et cartes de **reprise rapide des conversations récentes**.
  - Bulles utilisateur teintées à l’accent, et barre d’actions permanente **Copier / Écouter** sous chaque réponse de Lumio.
- **Espace Code & vues secondaires** :
  - En-tête redondant allégé en ruban de contexte compact (projet, branche Git, Orchestrateur, MCP, jauge contexte) et établi **Diff / Historique / Terminal / Aperçu** détaché en carte flottante.
  - Toutes les vues (Réglages, Apparence, Projets, Agents, Workflows, Artéfacts, MCP & Skills, Mémoire, Quotas, Serveurs, Lumy) harmonisées en cartes Bento flottantes.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.11.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.11.0.exe -Algorithm SHA256`).
