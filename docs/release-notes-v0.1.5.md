## Lumio v0.1.5

Lumio est une application desktop (Windows d'abord) qui pilote **Claude Code** avec ton abonnement Claude : pas de clé API. Cette version réduit la **consommation de tokens** et ajoute les **skills** directement dans Lumio.

### Nouveautés

- **Économie de tokens** (activée par défaut) : seuls les skills que tu coches sont présentés à l'agent. Mesuré : **−46 %** sur le premier tour d'une session de code. Les skills intégrés de Claude Code sont décochés par défaut : réactive ceux qui te servent dans la page Skills.
- **Jauge de contexte** dans l'en-tête du chat et des sessions de code : la part de la mémoire du modèle utilisée par la conversation. Au clic : tours, part lue en cache, sortie, coût équivalent API. Elle passe en orange à 60 %.
- **Compacter la conversation** : résume une longue conversation pour alléger tous les tours suivants (mesuré : 13,8 k → 2,4 k tokens). Un repère apparaît dans le fil, aussi quand Claude compacte tout seul.
- **Page Skills** (icône étincelle dans la barre de gauche) : crée tes propres skills (nom, quand l'utiliser, instructions), modifie-les, active-les ou importe ceux de `~/.claude/skills`. L'agent ne charge les instructions qu'au moment où il en a besoin.

### Mise à jour

Depuis la v0.1.1 et après, Lumio te propose cette version au démarrage (vérification toutes les 6 h). Depuis la v0.1.0 : réinstalle à la main.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.1.5.exe` (installation par utilisateur, sans droits administrateur). L'installateur n'est **pas signé** : Windows affiche « Windows a protégé votre ordinateur ». Clique sur **Informations complémentaires**, puis **Exécuter quand même**.

Vérifie l'intégrité avec `SHA256SUMS.txt` (PowerShell : `Get-FileHash .\Lumio-Setup-0.1.5.exe -Algorithm SHA256`). Le fichier `lumio-server-linux-x64-0.1.5.tar.gz` est le cœur installé automatiquement sur tes serveurs distants : tu n'as rien à en faire.

### Limites connues

- skills et compaction : Claude seulement, skills dans les sessions de code uniquement ; un changement de skill s'applique aux nouvelles sessions ;
- la jauge n'apparaît qu'après le premier tour d'une conversation ;
- Windows vérifié par les tests automatiques seulement (installation et mise à jour à tester à la main) ;
- installateur volumineux (~280 Mo : il embarque le binaire de Claude Code).

Détails : [docs/skills-et-tokens.md](https://github.com/BernierNoa/Lumio/blob/main/docs/skills-et-tokens.md) · limites : [docs/known-limits.md](https://github.com/BernierNoa/Lumio/blob/main/docs/known-limits.md).
