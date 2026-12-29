## Lumio v0.14.0

### Lumy — scènes en direct, vision et « Hey Lumy »

- **Scènes en direct** : le bouton « Projections » de l’onglet Lumy ouvre cinq panneaux alimentés par les vraies données de Lumio (système, sessions, consommation, quotas, Kanban), rafraîchis tout seuls. Lumy peut aussi les projeter à ta demande.
- **Boutons d’action** sous les scènes : ouvrir un écran, ou envoyer une demande à Lumy.
- **Historique** : les 20 dernières projections restent accessibles, et celle qui était affichée revient au redémarrage.
- **Vision** : demande « c’est quoi cette erreur ? » et Lumy propose de regarder. Tu choisis la fenêtre ou tu refuses ; une seule image est prise, puis envoyée au modèle. Le bouton en forme d’œil permet aussi de montrer ton écran de toi-même. Indisponible sur mobile.
- **Mot d’éveil « Hey Lumy »**, désactivé par défaut : « Hey Lumy, quelle heure est-il ? » envoie directement la question, et la conversation se referme après 30 secondes de silence.
  - À activer dans **Lumy → Réglages → Présence & voix**, appareil par appareil. Nécessite un modèle Whisper installé.
  - Le micro reste alors ouvert, avec un témoin sur l’orbe. La transcription se fait sur la machine où tourne Lumio ; ce qui ne s’adresse pas à Lumy est oublié.

### Corrections

- **Télémétrie (Windows)** : la charge du processeur n’est plus bloquée à 0 %.
- **Voix** : fermer la conversation pendant la demande d’autorisation du micro ne le laisse plus ouvert.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.14.0.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.14.0.exe -Algorithm SHA256`).
