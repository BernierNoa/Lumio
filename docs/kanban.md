# Kanban supervisé par Lumy

Page **Kanban** de la barre principale. Elle réunit les cartes de tous les projets ; le filtre en haut à gauche en isole un.

## Parcours d'une carte

| Colonne  | Ce qui s'y passe |
| -------- | ---------------- |
| Idées    | Tu écris une phrase. Lumy lit le projet (lecture seule), rédige un cadrage et estime la taille. Si la demande est ambiguë, elle pose sa question sur la carte et attend ta réponse dans la description (sauf en [autonomie](#autonomie-jusquà-la-fusion)). |
| Prêt     | La carte attend un quota suffisant et une place. |
| En cours | Un agent travaille dans son propre worktree ; vérification et relecture du projet s'appliquent. |
| À relire | Tu fusionnes, ou Lumy le fait si tu l'as autorisée. |
| Livré    | Fusionnée dans la branche de base (`main` ou `master`), ou classée par toi. |

Ta demande n'est jamais réécrite : le cadrage est ajouté à côté, et ta demande prime.

## Quand Lumy lance une tâche

Un modèle fait le cadrage. Le lancement et la fusion suivent des règles fixes, dans le code, qu'aucune réponse d'IA ne
contourne ; Lumy ne peut pas non plus modifier ces réglages.

- **Réserve** : 20 % de la semaine et 15 % des 5 heures par défaut. Un abonnement à ce niveau ne reçoit plus rien de
  nouveau, cadrage compris. Si tous y sont, Lumy attend et le dit. Les tâches en cours se terminent.
- **100 % des quotas** : en activant ce mode (à l'activation de Lumy ou dans ses réglages), aucune réserve ni marge par
  taille ne sont appliquées. Lumy lance les tâches tant qu'il reste du quota (> 0 %) et ne s'arrête que si le quota est
  réellement épuisé ou refusé par le fournisseur.
- **Taille** : une marge s'ajoute à la réserve (semaine / 5 h) : petite 1 / 5 points, moyenne 3 / 15, grosse 8 / 30. Les
  tâches en cours sur le même abonnement comptent aussi. Ces marges sont des estimations, pas une mesure.
- **Modèle** : léger pour une petite tâche, standard pour une moyenne, puissant pour une grosse ; à modèle équivalent,
  l'abonnement auquel il reste le plus. Un modèle choisi sur la carte est respecté, mais soumis à la même réserve.
- **Quota inconnu** : une seule tâche à la fois sur cet abonnement ; elle révèle le quota.
- **OpenCode** : uniquement les modèles Go et gratuits. **DeepSeek** est facturé à l'usage : décoché par défaut.

Les quotas sont relus toutes les 5 minutes tant que des cartes attendent, et à chaque annonce d'un fournisseur.

## Garder la main

- Activer Lumy depuis l'interrupteur du bandeau ouvre la fenêtre de lancement pour choisir ses **droits**, son **budget
  de quotas** (avec réserve ou **100 % des quotas**) et lui donner des **instructions libres** (relayées au cadrage, aux
  agents de code et au relecteur).
- Couper l'interrupteur met Lumy en pause immédiatement ; les agents déjà lancés continuent.
- Une carte arrêtée ou ramenée en arrière est **retenue** : Lumy n'y touche plus avant **Rendre à Lumy**.
- **Projets gérés par Lumy** exclut un projet.
- **Lancer** démarre tout de suite une carte, sans tenir compte de la réserve.
- Lumy en pause, la file par projet reste disponible (**Lancer la file**, projet filtré).

## Droits et autonomie jusqu'à la fusion

Trois niveaux de droits, modifiables à l'activation et dans les réglages de Lumy :

- **Supervisé** (défaut) : Lumy cadre et lance les tâches, pose ses questions en cas d'ambiguïté et te laisse valider
  dans **À relire**.
- **Autonome** : Lumy tranche les questions des tâches petites et moyennes (au cadrage comme pendant le travail de
  l'agent), fait relire les cartes sans tests, relance une fois en cas d'échec et fusionne dans la branche de base. Une
  grosse tâche ambiguë t'est encore soumise.
- **Champ libre (comme moi)** : carte blanche totale. Lumy tranche toutes les questions — y compris sur les grosses
  tâches — approuve les plans et permissions en attente, transmet le mandat de champ libre aux agents, relance jusqu'à
  3 fois en cas d'échec et fusionne dans la branche de base sans demander.

Dans les modes **Autonome** et **Champ libre** :

- **Contrôle** : si le projet n'a ni commande de vérification ni relecteur, elle fait relire la tâche par un autre de
  tes abonnements cochés (à défaut, le même), dans la limite des quotas. Sans quota, la carte attend et le dit.
- **Échec** : tests rouges ou remarques bloquantes, l'agent reprend (1 fois en Autonome, 3 fois en Champ libre) avec ce
  qui reste à corriger. Ensuite la carte te revient avec la raison ; **Rendre à Lumy** redonne droit aux essais.

Une tâche n'est fusionnée que si les tests du projet passent ou si le relecteur l'approuve, sans
échec d'aucun côté, qu'elle a vraiment modifié quelque chose, et que le dossier du projet est sur la branche de base sans
modification en cours (fichiers non suivis compris). Un conflit rend la carte à l'utilisateur. La fusion est
**locale** : rien n'est poussé sur GitHub. Une carte qui a une PR suit son cours sur GitHub.
