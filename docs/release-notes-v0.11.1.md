## Lumio v0.11.1

### Corrections

- **Fournisseurs bloqués sur « Vérification… »** : l'état des CLI est gardé 10 minutes et les demandes simultanées partagent la même vérification. « Revérifier » et « Vérifier les quotas » forcent une vérification fraîche.
- **« Le cœur ne répond pas » sur la page Quotas** : la sonde des quotas dispose de 90 s au lieu de 15 s.
- **Gemini sur un serveur chargé** : les commandes `agy` sont lancées en parallèle, avec un délai de 30 s.
