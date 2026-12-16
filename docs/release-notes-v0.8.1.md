## Lumio v0.8.1

### Améliorations — Refonte complète de l’ergonomie et du design

- **Navigation et chrome global clarifiés** :
  - **Barre latérale structurée en 3 groupes** (*Espace* : Chat, Code, Projets · *Autonomie & Outils* : Agents, Workflows, Mémoire, MCP & Skills, Navigateur · *Système* en bas : Quotas, Serveurs, Réglages) avec séparateurs visuels en mode compact et titres discrets en mode déplié.
  - **Accès rapide à la recherche et aux commandes (`Ctrl+K`)** directement dans la barre de titre, avec palette de commandes enrichie (icône de recherche, compteur et repères clavier).
- **Chat désencombré (barre de commande intégrée au composer)** :
  - L’en-tête de conversation est ramené à une seule ligne épurée (titre + jauge de contexte discrète).
  - Les réglages du tour (fournisseur, modèle, effort de réflexion, mode de permission, toggles Mémoire / MCP / Web) sont regroupés sous la zone de saisie dans le composer, avec un nouvel indicateur d’effort compact en barres d’intensité.
  - Messages utilisateur plus sobres, écran d’accueil recentré autour du logo Lumio et **Résumé du jour** replié par défaut en bandeau synthétique (sur l’interface web).
- **Espace Code plus lisible et mieux hiérarchisé** :
  - Fusion du sélecteur **Sessions / Kanban** directement dans la barre d’onglets pour supprimer une barre horizontale redondante.
  - En-tête de session allégé sur une seule ligne (titre, branche, Orchestrateur, MCP, contexte) et réglages du tour (CLI, modèle, effort, mode, toggles MCP/Web) regroupés dans la barre basse du composer.
  - Cartes d’appels d’outils plus discrètes en ligne de timeline, accès directs *Diff / Terminal / Aperçu* dans le panneau inférieur même replié, et correction d’un bouton Kanban dupliqué/imbriqué dans la liste des projets.
- **Design system et vues secondaires unifiés** :
  - Surfaces, bordures, ombres, scrollbars fines, tableaux et citations Markdown affinés dans `@lumio/ui` (contraste WCAG AA préservé sur les 15 thèmes).
  - **Réglages** organisés en 3 catégories (*Application*, *IA & Moteurs*, *Intégrations*) et géométrie harmonisée (largeur de colonne `264 px`, en-têtes `44 px` alignés) sur Chat, Code, Agents, Workflows, MCP & Skills, Mémoire, Quotas et Projets.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.8.1.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.8.1.exe -Algorithm SHA256`).
