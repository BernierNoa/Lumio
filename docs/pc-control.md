# Contrôle du PC par Lumy

Dans l'application Windows, Lumy agit sur le PC : « lance Spotify », « monte le son », « mets en pause », « ferme cette fenêtre », « ouvre mes téléchargements ». Réglage : **Lumy → Réglages → Contrôle du PC** (actif par défaut ; Lumy ne peut pas le changer elle-même).

| Outil                        | Effet                                                                        | Mode équilibré                          |
| ---------------------------- | ---------------------------------------------------------------------------- | --------------------------------------- |
| `pc_status`, `pc_list_apps`  | Volume, luminosité, batterie, fenêtres ouvertes, applications installées     | libre                                   |
| `pc_launch_app`              | Lance une application du menu Démarrer                                       | libre (accord pour un désinstallateur)  |
| `pc_open`                    | Site, dossier, document, page de réglages Windows                            | libre (accord si exécutable ou inconnu) |
| `pc_volume`, `pc_brightness` | Volume général, luminosité (écran intégré ou externe compatible DDC/CI)      | libre                                   |
| `pc_media`                   | Lecture/pause, suivant, précédent, stop                                      | libre                                   |
| `pc_window`                  | Premier plan, réduire, agrandir, restaurer, fermer                           | libre                                   |
| `pc_type`                    | Texte et raccourcis dans une fenêtre précise                                 | accord                                  |
| `pc_clipboard`               | Écrire (libre) ou lire (accord) le presse-papiers                            | selon le sens                           |
| `pc_power`                   | Verrouiller (libre), veille, arrêt, redémarrage ; 60 s pour annuler un arrêt | accord                                  |

En mode **supervisé**, toute action demande un accord ; en mode **autonome**, aucune.

## Fonctionnement

Le cœur garde un Windows PowerShell 5.1 ouvert (`packages/core/src/pc/`), arrêté après 5 minutes sans demande. Le script est fixe ; les demandes sont des données JSON encodées, jamais du code. Les applications ouvertes n'héritent d'aucune variable interne de Lumio.

## Limites

- Windows seulement. Rien n'est proposé par un cœur `--server` ou `--web` : ce serait le serveur, pas ton PC.
- Refusés : chemins réseau (ils exposeraient les identifiants Windows), protocoles hors liste, touche Windows.
- Windows ignore la saisie dans une fenêtre lancée en administrateur.
- `pc_type` s'arrête si la fenêtre visée perd le premier plan.
- Un antivirus ou une stratégie d'entreprise peut bloquer PowerShell ; l'outil renvoie alors l'erreur.
