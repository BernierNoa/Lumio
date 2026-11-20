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

  it('le preload reste minimal : uniquement contextBridge', () => {
    const src = readFileSync(resolve(import.meta.dirname, '../src/preload/index.ts'), 'utf8');
    expect(src).not.toMatch(/ipcRenderer|require\(|child_process|fs/);
    expect(src.match(/exposeInMainWorld/g)).toHaveLength(1);
  });
});
