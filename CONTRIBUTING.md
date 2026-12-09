# Contribuer à Lumio

Merci de l'intérêt ! Lumio est un projet personnel : les issues et pull requests sont les bienvenues, mais le périmètre reste volontairement resserré (voir [PLAN.md](PLAN.md)). Pour une grosse évolution, ouvre d'abord une issue.

## Mise en route

Prérequis : Node.js ≥ 22, pnpm 12 (sous Linux, `g++` pour compiler `node-pty`).

```bash
pnpm install
pnpm dev:fake       # moteur factice : aucun CLI ni abonnement requis
pnpm lint && pnpm typecheck && pnpm test
```

## Règles du projet

- **Architecture** : le renderer ne parle au cœur que par WebSocket ; `@lumio/core` n'importe jamais Electron. `pnpm lint` fait échouer le build en cas de violation (`tools/arch-check`).
- **Protocole** : tout message WebSocket et tout événement d'agent est défini et validé par zod dans `@lumio/protocol`.
- **Secrets** : jamais en clair dans SQLite ni dans les logs ; jamais de jeton OAuth lu ou réutilisé (on passe par les CLI/SDK officiels).
- **Tests** : toute fonctionnalité du cœur a ses tests Vitest (utilise `FakeAdapter` et les fixtures).
- **Style** : TypeScript strict, Prettier (`pnpm format`), tokens Tailwind plutôt que couleurs en dur.
- **Windows** : cible principale ; pense aux chemins Windows et à ConPTY.

## Pull requests

1. Une branche par sujet, des commits courts au format `type(portée): message` (`feat`, `fix`, `docs`, `test`, `refactor`…).
2. `pnpm lint`, `pnpm typecheck` et `pnpm test` doivent passer (la CI les relance sous Windows).
3. Décris le comportement changé et comment tu l'as vérifié ; ajoute une capture si l'interface bouge.

## Sécurité

Ne signale pas de vulnérabilité dans une issue publique : voir [SECURITY.md](SECURITY.md).
