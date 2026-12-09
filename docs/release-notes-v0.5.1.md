## Lumio v0.5.1

### Nouveautés

- **Refonte complète des thèmes (15 thèmes)** : ajout de 12 nouveaux thèmes sombres et clairs (`CyberNéon`, `Aurore Boréale`, `Forêt Profonde`, `Abysse Océan`, `Crépuscule Chaud`, `Graphite Studio`, `Terminal Rétro`, `Haut Contraste Sombre`, `Encre & Lin`, `Brume Pastel`, `Jardin Matcha`, `Haut Contraste Clair`) aux côtés de `Néon`, `Catppuccin` et `Papier`. Tous les thèmes sont vérifiés WCAG AA (≥ 4.5:1).
- **Sélecteur de thèmes amélioré** : grille classée par thèmes sombres et clairs, aperçu en direct au survol ou au focus, et transition douce respectant `prefers-reduced-motion`.
- **Onglet unifié MCP & Skills** : regroupement des pages MCP et Skills sous un seul onglet de navigation avec sous-onglets.

### Corrections

- **Tokens & ombres** : remplacement des ombres codées en dur par le token `--shadow-card` (rendu nettement plus propre sur les thèmes clairs), ajout des tokens `--color-fg-muted`, `--color-selection` et `--color-scrollbar`, et repli automatique vers `Néon` si un ancien thème supprimé était sélectionné.

### Installation et avertissement SmartScreen

Lance `Lumio-Setup-0.5.1.exe`. L’installateur n’est **pas signé** : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Intégrité : `SHA256SUMS.txt` (`Get-FileHash .\Lumio-Setup-0.5.1.exe -Algorithm SHA256`).
