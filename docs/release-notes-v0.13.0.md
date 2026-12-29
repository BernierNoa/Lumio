## Lumio v0.13.0

### Lumy — présente partout, et proactive

- **Orbe flottante** sur tous les écrans : parle à Lumy ou coupe-la d’un clic. La conversation vocale continue quand tu changes d’onglet, et tu peux l’interrompre en parlant.
- **Parole spontanée** : Lumy annonce une mission finie ou en échec, une longue session de code terminée ou une demande d’accord. Seuil d’importance et heures de silence réglables (22 h – 8 h par défaut).
- **Réactions aux événements**, sans consommer de tokens :
  - session de code en erreur : elle propose de la relancer ; permission sans réponse : elle la rappelle une fois après 10 minutes ;
  - CI en échec sur une PR créée depuis le Kanban : elle propose de lancer la correction, puis signale le retour au vert (nécessite `gh` connecté) ;
  - quota d’abonnement à 80 %, puis atteint.
- **Répondre « oui » ou « non » à la voix** aux demandes de permission, ou avec les boutons de l’orbe. Les commandes destructives ou trop longues se valident toujours à l’écran.
- Tout se règle dans **Lumy → Réglages → Présence & voix**. Hors conversation, le micro ne s’ouvre que sur un clic, sauf si tu actives l’option.

### Sécurité et fiabilité

- **Autonomie imposée par le code** : les actions sensibles de Lumy (push, terminal, réglages, lancement d’agents…) passent par une approbation selon le niveau choisi, y compris dans les missions de fond.
- **Limites** : 3 missions en parallèle, 60 minutes par mission, et plus de mission automatique au-delà de 10 $ par jour.
- Les missions coupées par un arrêt de Lumio ne bloquent plus leur routine, un échec signalé n’est plus affiché comme une réussite, et les briefings ne se chevauchent plus.

### Corrections

- **Réglages** : modifier un réglage n’en réinitialise plus d’autres.
- **Interface web** : la voix Piper n’est plus muette dans le navigateur.
- **Voix** : le micro ne reste plus bloqué après une erreur du moteur.
- **Terminal (Windows)** : quitter Lumio ne laisse plus de PowerShell ouvert en arrière-plan.
- Mises à jour de Lumy beaucoup plus légères : seuls les changements sont envoyés à l’interface.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.13.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.13.0.exe -Algorithm SHA256`).
