# Politique de sécurité

## Signaler une vulnérabilité

N'ouvre **pas** d'issue publique. Utilise le signalement privé de GitHub : onglet **Security → Report a vulnerability** du dépôt ([lien direct](https://github.com/BernierNoa/Lumio/security/advisories/new)).

Indique la version de Lumio, le système, les étapes de reproduction et l'impact estimé. Je répondrai dès que possible et te tiendrai informé·e de la correction.

## Périmètre

Sont particulièrement concernés : l'isolation du renderer, l'authentification du WebSocket du cœur et de l'interface web, le stockage des secrets MCP, la validation des chemins et les permissions des agents. Le modèle de sécurité est décrit dans [docs/security.md](docs/security.md).

## Versions prises en charge

Seule la dernière version publiée reçoit des correctifs (projet en 0.x).
