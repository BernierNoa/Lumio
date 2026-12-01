## Lumio v0.2.1

Arrivée des **agents** : des IA autonomes qui ont leur rôle, leur mission et leur mémoire, utilisent tes outils, se parlent entre elles et agissent seules à l'heure que tu choisis.

### Nouveautés

- **Onglet Agents** (Ctrl+3) : liste des agents avec leur état (au repos, au travail, en attente) et leur prochaine exécution ; création en un clic ou à partir d'un modèle (Veille quotidienne, Revue de fin de journée, Coordinateur).
- **Un agent = une IA avec** :
  - un **rôle**, des **instructions**, une **mission** et un **contexte** (connaissances, notes) injectés dans son prompt système ;
  - sa **propre conversation**, qui garde la mémoire de ses exécutions (onglet Conversation de l'agent, à part de la liste du Chat) ;
  - l'**accès aux serveurs MCP** globaux et au navigateur intégré (outils acceptés automatiquement, mode Auto) — désactivable par agent ;
  - la **discussion avec les autres agents** : outils `list_agents` et `ask_agent` (MCP interne `lumio_agents`, jeton propre à chaque agent) ; le message arrive dans la conversation du destinataire, sa réponse revient à l'expéditeur ; chaînes limitées à 3 niveaux pour éviter les boucles ;
  - une **planification cron** (préréglages ou expression personnalisée, heure locale) : l'agent se réveille et accomplit sa mission sans qu'on le lui demande.
- **Lancer maintenant**, avec une consigne ponctuelle facultative.
- **Notification système** quand un agent termine un tour hors de ta vue ; un clic ouvre l'agent.

### Ergonomie

- Rail : entrée **Agents** avec pastille d'activité ; les conversations d'agents ne gonflent plus la pastille du Chat.
- Raccourcis : Ctrl+1…9 suivent le rail (Agents en 3ᵉ position), **Réglages** reste sur Ctrl+, ; « Aller à Agents » dans la palette (Ctrl+K).
- Formulaire d'agent avec enregistrement explicite, aperçu lisible de la planification (« les jours ouvrés à 9 h 00 ») et date de la prochaine exécution.

### Limites

Voir `docs/known-limits.md`, section Agents.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.2.1.exe`. L'installateur n'est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.2.1.exe -Algorithm SHA256`).
