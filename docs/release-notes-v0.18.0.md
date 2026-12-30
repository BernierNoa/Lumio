## Lumio v0.18.0

### Kanban supervisé par Lumy

- Le Kanban quitte l’onglet Code et devient une **page à part**, avec tous tes projets : Idées, Prêt, En cours, À relire, Livré.
- Écris une **idée** en une ligne. Lumy lit le projet, prépare la tâche et estime sa taille ; si la demande est ambiguë, elle pose sa question sur la carte.
- Elle choisit l’**abonnement et le modèle** selon la taille de la tâche et le quota qu’il te reste. Un modèle imposé sur la carte est respecté.
- **Réserve de quota** : à 20 % de la semaine ou 15 % des 5 heures restants (réglable), un abonnement ne reçoit plus rien de nouveau. Si tous y sont, Lumy attend et dit pourquoi. Les tâches en cours se terminent.
- **Tu gardes la main** : une carte que tu arrêtes reste à toi jusqu’à **Rendre à Lumy**. Un journal montre ses dernières décisions, et tu peux exclure un projet.
- **Fusion automatique** facultative : seulement si les tests passent ou si le relecteur approuve, et jamais par-dessus des modifications en cours. Elle reste locale, rien n’est poussé sur GitHub.

La supervision et la fusion automatique sont **désactivées par défaut**. Une fois activée, Lumy peut lancer les cartes déjà dans « Prêt » : le code de ces projets est envoyé aux abonnements cochés dans ses réglages. Détails : [docs/kanban.md](https://github.com/BernierNoa/Lumio/blob/main/docs/kanban.md).

### Interface

- Fenêtre étroite : la barre du haut n’affiche que l’icône des onglets inactifs, pour laisser la place au sélecteur de machine.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.18.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.18.0.exe -Algorithm SHA256`).
