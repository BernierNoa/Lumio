# Secrets MCP : comment le cœur les obtient (Phase 6)

**Problème.** Le cœur est un processus séparé, sans Electron ; `safeStorage` n'existe que dans le processus principal.
Les valeurs sensibles (variables d'environnement, en-têtes d'authentification) ne doivent jamais être en clair dans
SQLite, les logs, les événements ni le renderer.

**Mécanisme.**

1. **Saisie.** Le renderer envoie la valeur une seule fois (`mcp.add` / `mcp.update`, WebSocket loopback + jeton).
   Il n'a ni accès disque, ni accès aux secrets : il ne peut ensuite ni la relire, ni la lister.
2. **Rangement.** Le cœur (`McpRegistry`) écrit la valeur dans son `SecretStore` sous la clé
   `mcp:<id>:env:<NOM>` ou `mcp:<id>:header:<Nom>`. SQLite ne garde que les **noms**.
3. **Pont.** Dans Electron, le `SecretStore` du cœur est un `RemoteSecretStore` : chaque `get/set/delete/keys` est un
   message sur le canal **privé parent ↔ enfant** du `utilityProcess` (`process.parentPort` ↔ `child.postMessage`).
   Ni le renderer ni le réseau n'y ont accès. Le processus principal valide chaque requête (zod,
   `@lumio/protocol` → `secret-bridge.ts`) : seules les clés `mcp:…` bien formées passent.
4. **Chiffrement.** Le processus principal (`SafeStorageSecretStore`) chiffre avec `safeStorage` (DPAPI sous Windows)
   et écrit `userData/secrets.json` (valeurs chiffrées en base64, droits 600, écriture atomique). Si le chiffrement
   n'est pas disponible (ou n'est qu'une façade, `basic_text` sous Linux), l'écriture échoue avec un message clair :
   **jamais de clair sur disque**.
5. **Utilisation.** À la création/reprise d'une session de code, le cœur lit les secrets nécessaires (`get`), les place
   dans `mcpServers` (env / en-têtes) du SDK Claude et les garde en mémoire le temps de la session pour masquer toute
   sortie (`redactSecrets` : sorties d'outils, erreurs, statuts, résultats de test). Le processus Claude Code les
   reçoit par son environnement / ses en-têtes : c'est inévitable et limité à ce processus.
6. **Hors Electron** (CLI, tests) : `MemorySecretStore`, rien n'est persisté.

**Limites assumées.**

- Les `args` et l'`URL` d'un serveur sont stockés en clair (l'UI avertit : utiliser variables et en-têtes).
- Le texte en streaming (`message.delta`) n'est pas expurgé (seuls les messages complets le sont) : un serveur qui
  ferait imprimer un secret par le modèle pourrait le laisser apparaître dans la conversation.
- Tout code du cœur peut lire tous les secrets `mcp:*` (même processus) ; le renderer, non.
- Test de bout en bout : `LUMIO_E2E_SECRET_STORE=memory` remplace `safeStorage` (xvfb n'a pas de trousseau) ;
  réservé aux tests.
- Test de fuite (échec de la phase s'il casse) : `packages/core/test/mcp-leak.test.ts` cherche des valeurs factices
  dans SQLite (+WAL), les logs, tous les messages WebSocket, l'historique de session et les erreurs de test.
