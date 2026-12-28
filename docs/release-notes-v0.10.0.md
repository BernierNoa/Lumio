## Lumio v0.10.0

### Refonte graphique & ergonomique

- **Nouvelle identité visuelle « Atelier Lumina »** :
  - Surfaces ardoise carbone étagées (chrome, canevas enchâssé arrondi, panneaux, contrôles élevés) et duo d’accents **Ambre Lumina** (Chat / création) et **Azur** (Code / outils), tous conformes WCAG AA/AAA.
  - Refonte complète des primitives `@lumio/ui` (boutons tactiles, sélections en pilules pleines, onglets segmentés, touches `Kbd`, marque vectorielle nette sans halos flous).
- **Cadre applicatif & barre de titre unifiée (44 px)** :
  - Barre de titre restructurée en 3 zones : logo + sélecteur de machine + pastille de vue active à gauche, barre Spotlight `Ctrl+K` centrée, et indicateur d’activité globale cliquable (tâches en cours / validations en attente), action `+` et aide `?` à droite.
  - Barre latérale réorganisée par groupes (*Espace*, *Autonomie*, *Outils*, dock système) et palette `Ctrl+K` / aide `Ctrl+/` (grille 2 colonnes) modernisées.
- **Intégration desktop Electron native** :
  - **Mémorisation de la fenêtre** : sauvegarde et restauration de la position, taille, état maximisé et plein écran, avec validation multi-écrans.
  - **Menu natif d’application** (Fichier, Édition, Affichage, Fenêtre, Aide), **icône de zone de notification (System Tray)** avec menu rapide, et **menu contextuel natif** sur clic droit (Couper, Copier, Coller, Tout sélectionner).
- **Espaces Chat, Code et vues secondaires** :
  - Colonne **Conversations** repliable dans le Chat, nouvel écran d’accueil avec suggestions illustrées, composer flottant avec fondu progressif et blocs de code encadrés.
  - Espace **Code** épuré (barre d’onglets, switcher `Sessions | Kanban`, liste Projets sans troncature des noms, cartes d’outils et tiroir Diff/Terminal harmonisés) et mise au même niveau de toutes les vues secondaires (Réglages, Apparence, Agents, Workflows, Artéfacts, MCP & Skills, Serveurs, Lumy, Voix, Notifications).

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.10.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.10.0.exe -Algorithm SHA256`).
