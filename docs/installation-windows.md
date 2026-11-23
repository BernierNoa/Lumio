# Installation sous Windows

**Prérequis** : Windows 10/11 x64, Claude Code connecté (`claude login`, abonnement Claude Pro/Max).

1. Lance `Lumio-Setup-<version>.exe` (installation par utilisateur : pas d'élévation). Choix du dossier, raccourcis bureau et menu Démarrer.
2. **SmartScreen** : l'installateur n'est pas signé. Écran « Windows a protégé votre ordinateur » → **Informations complémentaires** → **Exécuter quand même**. (Signature de code prévue plus tard.)
3. Lance Lumio : l'accueil vérifie Claude Code.

**Données** : `%APPDATA%\Lumio` (base SQLite, secrets chiffrés, logs dans `logs\`). La **désinstallation conserve tes données** sauf si tu réponds « Oui » à la question posée.

**Mises à jour** : manuelles (version affichée dans Réglages).

**Construire l'installateur** : tag `vX.Y.Z` → workflow _Release_ (artefact `Lumio-Setup`), ou `pnpm --filter @lumio/desktop pack:win` sous Windows. Non publié automatiquement.
