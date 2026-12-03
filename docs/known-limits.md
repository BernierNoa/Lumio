# Limites connues

- **Windows non vérifié en conditions réelles** par l'auteur de cette phase (développement sous Linux) : installation, SmartScreen, désinstallation, ConPTY/PowerShell, `cmd /c npx`, `safeStorage` (DPAPI), notifications système, barre de titre. Voir [mvp-checklist.md](mvp-checklist.md).
- **Installateur non signé** (avertissement SmartScreen) et **volumineux** (~280 Mo : le binaire de Claude Code du SDK pèse ~380 Mo décompressé).
- Mise à jour automatique depuis la v0.1.1 (serveur personnel, adresse non listée, jamais éprouvée sur une vraie installation Windows) ; la v0.1.0 se réinstalle à la main. Voir [updates.md](updates.md).
- Multi-fournisseurs (Claude, ChatGPT/Codex, Gemini/Antigravity) : Codex et Antigravity n'ont que des permissions statiques en mode non interactif, pas de mode Chat « 0 outil » natif (limités à `read-only`/`plan`), et Antigravity ne permet pas de changer de modèle en cours de session ni d'isoler strictement les MCP globaux (`docs/providers.md`). Pas de worktrees, workflows, serveur VPS.
- Bouton « Annuler » (`git restore`) du PLAN §7 Phase 5 non implémenté (aucune commande Git destructive).
- Les connecteurs du compte Claude ne sont chargés que si le réglage est activé. Le Chat reçoit les serveurs MCP de portée globale (pas ceux liés à un projet) et le navigateur intégré si le réglage « Outils dans le Chat » est actif ; il n'a toujours ni fichiers ni terminal.
- Aperçu HTML du Chat : les scripts s'exécutent mais la page n'a aucun accès réseau (ni requêtes, ni formulaires, ni fenêtres) ; les images, styles, polices et scripts distants doivent être en `https`. Effort : Claude (paramètre `effort`, absent sur Haiku), Codex (`model_reasoning_effort`) et Gemini (variantes de modèle).
- Skills et compaction : Claude seulement (pas Codex ni Antigravity) ; skills dans les sessions de code uniquement ; un changement de skill s'applique aux nouvelles sessions. La jauge de contexte n'apparaît qu'après un tour mesuré. Voir [skills-et-tokens.md](skills-et-tokens.md).
- Serveurs distants : Linux x64 avec Node.js ≥ 22 et npm seulement (pas d'Alpine/musl ni ARM) ; navigateur intégré indisponible quand l'interface affiche un serveur ; secrets MCP du serveur dans un fichier 0600 (pas de trousseau) ; l'agent agit avec les droits de l'utilisateur SSH. Voir [remote.md](remote.md).
- Navigateur intégré : l'agent agit avec les connexions du profil du navigateur ; le contenu des pages entre dans son contexte (injection de prompt possible) ; un seul onglet, pas de téléchargement. Voir [browser.md](browser.md).
- Le texte en streaming n'est pas expurgé des secrets MCP (seuls les messages complets et sorties d'outils le sont).
- Args et URL des serveurs MCP stockés en clair.
- Longs transcripts : `content-visibility` (pas de fenêtrage JS) ; liste des sessions d'un projet non virtualisée (seule la liste des conversations l'est).
- Linux : `node-pty` se compile (aucun préconstruit) ; `safeStorage` y exige un trousseau (sinon refus d'enregistrer un secret).
- Le dossier de données est `%APPDATA%\Lumio` (nom de produit) : différent de l'ancien dossier de `pnpm dev`.

## Projets du Chat

- Connaissances : fichiers **texte** (md, txt, code, csv, json…) et **PDF** (extraction de texte ; les PDF scannés sans texte ou protégés par mot de passe sont refusés). Word (`.docx`) n'est pas encore lu.
- Tout le contenu est injecté dans le prompt (pas de recherche RAG comme claude.ai au-delà de la capacité) : capacité ≈ 160 000 tokens estimés (4 caractères/token).
- Claude : instructions + documents dans le prompt système. Codex / Gemini : placés devant le premier message après chaque démarrage de la session.
- Une modification du projet s'applique aux conversations au repos dès leur prochain message ; une conversation en plein tour garde l'ancien contexte jusqu'à son redémarrage.
- Quotas : calculés depuis le journal local (supprimer une session retire sa consommation ; les autres appareils et claude.ai ne sont pas comptés) ; limites de l'abonnement annoncées par Claude seulement (pas Codex ni Gemini), mises à jour pendant un tour ; le coût est l'équivalent API indiqué par le moteur.
- Recherche globale : messages utilisateur et réponses complètes seulement (pas les sorties d'outils) ; jours découpés selon le fuseau de l'interface.

## Agents

- Les exécutions planifiées n'ont lieu que si le cœur tourne (app ouverte, ou cœur lancé sur un serveur) ; une échéance manquée n'est pas rattrapée. Une échéance qui tombe pendant un tour de l'agent est ignorée.
- Les outils MCP d'un agent sont acceptés sans demander (mode Auto) : ne donne l'accès MCP qu'aux agents de confiance. Un agent n'a ni fichiers ni terminal (comme le Chat).
- `ask_agent` attend la réponse jusqu'à 10 minutes ; un agent occupé refuse le message (« déjà occupé »). Profondeur d'échange limitée à 3.
- Contexte : texte seulement (≈ 200 000 caractères), injecté en entier dans le prompt système (Claude) ou devant le premier message (Codex, Antigravity).
- Changer de fournisseur repart d'une conversation neuve ; changer les instructions, la mission ou le contexte s'applique au prochain message.
