# Lumio 0.9.3

## Corrections

- **Fournisseurs bloqués sur « Vérification… »** : vérifier tous les CLI prend 10 à 20 s, l'interface abandonnait au bout de 15 s sans rien dire. Elle attend désormais jusqu'à 90 s et affiche l'erreur s'il y en a une.

## Nouveautés

- **Nouveaux modèles Claude détectés automatiquement** (Opus 5.6, Sonnet 5.6, Fable 5.2…) : la liste vient du CLI Claude Code. Une liste de modèles saisie à la main reste prioritaire ; l'ancienne liste par défaut est remplacée par la détection.
- **Mise à jour automatique des CLI**, au démarrage puis une fois par jour : Claude Code (téléchargé depuis npm, empreinte vérifiée) et Antigravity (`agy update`). Désactivable avec `LUMIO_CLI_AUTOUPDATE=0`. OpenCode reste sur la version testée avec Lumio.
- Claude Agent SDK 0.3.358.
