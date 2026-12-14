## Lumio v0.6.1

### Nouveautés — Mémoire cognitive v2 (3 couches, embeddings locaux FR/EN, extraction auto et mémoire épisodique)

- **Architecture mémoire en 3 couches & injection dynamique** :
  - **Couche Core** (profil synthétisé, préférences, faits épinglés), **Couche Sémantique** (faits typés par catégorie, tags, entités, importance, temporalité, graphe léger d’entités et cycle de vie non destructif `superseded` / corbeille restaurable), et **Couche Épisodique** (résumés et recherche dans les conversations passées via `recall_sessions`).
  - Injection **Just-in-Time** calculée à partir du premier message de la session dans un bloc `<lumio_memory>` borné avec carte des thèmes (`<topics>`).
- **Embeddings locaux multilingues FR/EN (< 500 Mo RAM)** :
  - Moteur local Model2Vec (`minishlab/blink-multilingual-64M-int8`, ~75 Mo sur disque, ~55 Mo RAM en pic, 0 Mo au repos, ~2,5 ms/requête, zéro dépendance native) fusionné avec FTS5 v2 (sans stop-words), expansion graphe 1-hop, décroissance temporelle et anti-redondance MMR.
- **Extraction automatique façon ChatGPT & consolidation** :
  - Extraction asynchrone des faits durables en fin de discussion / compaction avec filtre anti-secrets et pills discrètes dans le fil de conversation (bouton **Annuler** en 1 clic).
  - Consolidation (« Dreaming ») : nettoyage des artefacts YAML et faits expirés, fusion des doublons, résolution de contradictions et synthèse du profil Core.
- **Outils MCP, Agents, Mode privé & Page Mémoire refondue** :
  - Nouveaux outils `update` et `recall_sessions`, `forget` sécurisé (soft-delete), `lumio_memory` découplé de `chatTools`, accès mémoire configurable par agent (`none` / `read` / `read_write` + portée `agent`), et bouton **Mémoire / Sans mémoire** par conversation.
  - Page Mémoire avec édition inline, filtres par catégorie, sélection multiple, **Simulateur (« Que voit l’IA ? »)**, onglet Corbeille & historique, onglet Graphe & santé, sync `.lumio/memory.md` et import multi-fichiers Markdown/Obsidian (nettoyage frontmatter YAML & `[[wikilinks]]`).

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.6.1.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.6.1.exe -Algorithm SHA256`).
