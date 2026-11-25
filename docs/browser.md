# Navigateur intégré et Aperçu (Phase 9)

Lumio embarque un navigateur, utilisable **à la main** et **par l'agent** :

- **Onglet Navigateur** (rail de gauche, icône globe) : barre d'adresse (`localhost:5173`, `exemple.fr`…), précédent,
  suivant, recharger / arrêter, ouvrir la page dans le navigateur du système.
- **Aperçu** (panneau du bas de l'onglet Code) : le même navigateur, à côté de la session. Les adresses de serveurs de
  développement repérées dans le terminal ou dans les sorties d'outils de l'agent (`http://localhost:5173`…) sont
  proposées en un clic.
- **Agent** : dans les sessions de code, l'agent (Claude, Codex, Antigravity) reçoit le serveur MCP intégré
  `lumio_browser` : `browser_navigate`, `browser_snapshot` (page lue en texte, éléments interactifs numérotés
  `[e12]`), `browser_click`, `browser_type`, `browser_press_key`, `browser_back`, `browser_screenshot`,
  `browser_console`. Ces outils suivent le **mode de permission de la session**, comme tout outil MCP. Une pastille
  « Agent » s'allume quand il s'en sert.

Réglages → Navigateur : « Proposer le navigateur à l'agent » (activé par défaut) et « Effacer les données du navigateur ».

## Architecture

```
renderer ──WS browser.*──▶ cœur ──pont privé (parentPort)──▶ processus principal ──▶ WebContentsView
   ▲  IPC mise en page seulement                 │ MCP HTTP 127.0.0.1 /mcp/browser (jeton)
   └──────────────── browser.state ◀─────────────┘◀── agent (Claude / Codex / Antigravity)
```

- Une **seule vue native** (`WebContentsView`), possédée par le processus principal (`apps/desktop/src/main/browser.ts`),
  partagée entre l'onglet Navigateur et l'Aperçu, utilisable par l'agent même masquée (spike : `docs/spikes.md` §11).
- Le **cœur** relaie les commandes de l'interface et sert le MCP (`packages/core/src/browser/`) ; sans Electron
  (`lumio-core` seul), pas de navigateur et le MCP n'est pas injecté.
- La seule IPC ajoutée est la **mise en page** (rectangle de la zone / masquage) et « ouvrir à l'extérieur » (l'URL vient
  du processus principal, jamais du renderer). La vue est masquée quand un dialogue (`aria-modal`) est ouvert : une vue
  native passe toujours au-dessus du HTML.

## Sécurité

- Profil **séparé et persistant** `persist:lumio-browser` : isolé de l'app et du navigateur habituel ; pages en
  `sandbox`, `contextIsolation`, sans Node ni preload.
- Seules les pages `http(s)` (et `about:blank`) s'ouvrent ; `file:`, `javascript:`, `chrome:`… sont refusés à la saisie,
  dans le protocole, à la navigation et aux redirections. `window.open` s'ouvre dans la même vue.
- Permissions des sites (caméra, micro, géolocalisation, notifications…) refusées ; téléchargements annulés.
- MCP local : 127.0.0.1, jeton Bearer aléatoire à chaque démarrage, distinct de celui de l'interface, masqué dans les
  journaux et les sorties.
- Lectures (`browser_snapshot`) : les valeurs des champs mot de passe ne sont jamais lues.

## Limites

- **L'agent agit avec les connexions du profil** : ne te connecte dans ce navigateur qu'à des sites que tu acceptes de
  lui confier.
- **Injection de prompt** : le contenu des pages arrive dans le contexte de l'agent ; une page peut tenter de le
  manipuler. Les actions restent soumises au mode de permission de la session (« Demander » recommandé).
- Un seul onglet ; pas de téléchargement ; pas d'outils de développement intégrés.
- Validé sous Linux (tests + tour réel Claude) ; **à valider sous Windows** et avec Codex / Antigravity réels.
