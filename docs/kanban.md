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
- **Taille** : une marge s'ajoute à la réserve (semaine / 5 h) : petite 1 / 5 points, moyenne 3 / 15, grosse 8 / 30. Les
  tâches en cours sur le même abonnement comptent aussi. Ces marges sont des estimations, pas une mesure.
- **Modèle** : léger pour une petite tâche, standard pour une moyenne, puissant pour une grosse ; à modèle équivalent,
  l'abonnement auquel il reste le plus. Un modèle choisi sur la carte est respecté, mais soumis à la même réserve.
- **Quota inconnu** : une seule tâche à la fois sur cet abonnement ; elle révèle le quota.
- **OpenCode** : uniquement les modèles Go et gratuits. **DeepSeek** est facturé à l'usage : décoché par défaut.

Les quotas sont relus toutes les 5 minutes tant que des cartes attendent, et à chaque annonce d'un fournisseur.

## Garder la main

- L'interrupteur du bandeau met Lumy en pause ; les agents déjà lancés continuent.
- Une carte arrêtée ou ramenée en arrière est **retenue** : Lumy n'y touche plus avant **Rendre à Lumy**.
- **Projets gérés par Lumy** exclut un projet.
- **Lancer** démarre tout de suite une carte, sans tenir compte de la réserve.
- Lumy en pause, la file par projet reste disponible (**Lancer la file**, projet filtré).

## Autonomie jusqu'à la fusion

Réglage **Décider et fusionner sans me demander**, désactivé par défaut. Lumy mène alors chaque carte jusqu'à la branche
de base :

- **Questions** : elle tranche celles des tâches petites et moyennes, au cadrage comme pendant le travail de l'agent
  (option la plus simple et réversible). Une grosse tâche ambiguë t'est encore soumise.
- **Contrôle** : si le projet n'a ni commande de vérification ni relecteur, elle fait relire la tâche par un autre de
  tes abonnements cochés (à défaut, le même), dans la limite des quotas. Sans quota, la carte attend et le dit.
- **Échec** : tests rouges ou remarques bloquantes, l'agent reprend une fois avec ce qui reste à corriger. Une relecture
  en panne est retentée une fois. Ensuite la carte te revient avec la raison ; **Rendre à Lumy** redonne un essai.

Une tâche n'est fusionnée que si les tests du projet passent ou si le relecteur l'approuve, sans
échec d'aucun côté, qu'elle a vraiment modifié quelque chose, et que le dossier du projet est sur la branche de base sans
modification en cours (fichiers non suivis compris). Un conflit rend la carte à l'utilisateur. La fusion est
**locale** : rien n'est poussé sur GitHub. Une carte qui a une PR suit son cours sur GitHub.
