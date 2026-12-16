import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { webPreferences, windowOptions } from '../src/main/window-options';

describe('@lumio/desktop — isolation du renderer (PLAN §2)', () => {
  it('contexte isolé, sans nodeIntegration, sandboxé', () => {
    const p = webPreferences('/x/preload.cjs');
    expect(p.contextIsolation).toBe(true);
    expect(p.nodeIntegration).toBe(false);
    expect(p.sandbox).toBe(true);
    expect(p.webSecurity).toBe(true);
    expect(p.preload).toBe('/x/preload.cjs');
  });

  it('fenêtre sans cadre natif, fond sombre', () => {
    const o = windowOptions('/x');
    expect(o.titleBarStyle).toBe('hidden');
    expect(o.backgroundColor).toBe('#07070B');
  });

  it('le preload reste minimal : amorçage du core uniquement, aucun IPC métier', () => {
    const src = readFileSync(resolve(import.meta.dirname, '../src/preload/index.ts'), 'utf8');
    expect(src).not.toMatch(/require\(|child_process|\bfs\b/);
    expect(src.match(/exposeInMainWorld/g)).toHaveLength(1);
    // Seuls canaux autorisés : amorçage du core, sélecteur de dossier, notifications et MISE EN PAGE de la vue du
    // navigateur intégré (ses actions passent par le core), habillage de la fenêtre selon le thème — aucun IPC métier.
    const channels = [...src.matchAll(/ipcRenderer\.\w+\(\s*'([^']+)'/g)].map((m) => m[1]);
    expect(channels.length).toBeGreaterThan(0);
    for (const c of channels)
      expect(c).toMatch(
        /^lumio:(core-(connection|status)|pick-folder|app-info|open-data-dir|new-window|update-(state|check|install)|notify|notification-click|browser-bounds|browser-open-external|window-theme)$/,
      );
  });
});
