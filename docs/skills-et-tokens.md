# Skills et économie de tokens

## Mesures (Claude Code, novembre 2026)

Requêtes minimales (« Réponds juste : ok », Haiku), lancées par le SDK comme le fait Lumio :

| Configuration                                 | Tokens du 1er tour                                     | Coût indicatif        |
| --------------------------------------------- | ------------------------------------------------------ | --------------------- |
| Chat (aucun outil)                            | ~600                                                   | 0,00024 $             |
| Session de code, réglages par défaut          | ~13 500 (dont ~9 400 lus en cache partagé)             | 0,00104 $             |
| Session de code, **liste des skills filtrée** | ~11 100                                                | 0,00056 $ (**−46 %**) |
| Session de code, outils intégrés réduits      | ~15 200 au 1er lancement (cache partagé perdu)         | 0,00316 $             |
| + serveur MCP de 8 outils                     | +113 (outils MCP chargés à la demande par Claude Code) | ≈                     |

Conclusions appliquées :

- le chat est déjà minimal (aucun outil) ;
- la liste des skills intégrés de Claude Code (~2 400 tokens non mis en cache au 1er tour) est le principal levier :
  **Économie de tokens** (page Skills, activée par défaut) ne présente à l'agent que les skills cochés ;
- réduire la liste des outils intégrés est contre-productif (le préfixe partagé en cache ne sert plus) : non retenu ;
- les outils MCP sont déjà chargés à la demande : rien à faire.

## Contexte et compaction

Chaque tour renvoie toute la conversation au modèle. La **jauge de contexte** (en-tête du chat et des sessions de
code) montre la part de la fenêtre du modèle utilisée au dernier tour ; au clic : tours, entrée lue en cache, entrée
plein tarif, sortie, équivalent API. À partir de 60 % elle passe en orange : **Compacter la conversation** la résume
(`/compact` de Claude Code ; mesuré : 13,8 k → 2,4 k tokens) et allège tous les tours suivants. Un repère
« Conversation compactée » apparaît dans le fil (aussi quand Claude Code compacte automatiquement). Claude seulement.

## Skills

Page **Skills** (rail de gauche) :

- **Mes skills** : créer (nom, « quand l'utiliser », instructions), modifier, renommer, activer/désactiver,
  supprimer ; **Importer** depuis `~/.claude/skills` de la machine affichée (copie du dossier, 2 Mo max., liens
  symboliques refusés, frontmatter conservé). Seule la description est envoyée à chaque session ; l'agent charge les
  instructions quand il en a besoin (`lumio:<nom>`).
- **Skills de Claude Code** : intégrés (ou venant de tes réglages Claude Code), découverts au démarrage des sessions ;
  à cocher quand l'économie de tokens est activée.

Fonctionnement : le cœur range les skills dans `<données>/skills/store/<nom>/SKILL.md` et reconstruit à chaque
changement un plugin local `<données>/skills/plugin` (seulement les skills actifs) passé à Claude Code (`plugins`) ;
le filtre passe par l'option `skills` du SDK. Sessions de code avec Claude uniquement (le chat n'a pas d'outil ;
Codex et Antigravity n'ont pas de skills). Sur un serveur distant, ce sont les skills du serveur.
