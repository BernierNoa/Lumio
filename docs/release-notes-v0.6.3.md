## Lumio v0.6.3

### Améliorations — Extraction mémoire plus sobre & pills regroupées

- **Extraction automatique plus sélective et synthétique** :
  - Plafond abaissé à **0–2 faits** (3 grand maximum) par passe, avec consigne explicite de fusionner les critères d’un même sujet en un seul fait concis.
  - Détection anti-doublons élargie à **tout le transcript** (début, milieu, fin + faits `profile`/`preference`) avec vérification vectorielle et lexicale avant insertion.
  - Catégorisation plus stricte : `preference` est désormais réservé au style/règles de réponse de l’IA, afin de ne plus encombrer le bloc `<core>` avec des critères de projet ou d’objectif.
  - Enrichissement automatique des entités et catégories sur les anciens faits lors du nettoyage / consolidation (améliore `<topics>` et le graphe d’entités).
- **Pills mémoire regroupées dans le fil de conversation** :
  - Plusieurs souvenirs enregistrés en une passe sont désormais affichés dans **une seule pill compacte dépliable** (`Mémoire mise à jour · N faits [Voir] [Tout annuler]`) au lieu d’empiler plusieurs bandeaux.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.6.3.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.6.3.exe -Algorithm SHA256`).
