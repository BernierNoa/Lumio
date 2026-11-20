import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkArchitecture, checkSource, extractSpecifiers } from '../src/check';

const R = 'apps/desktop/src/renderer/src';

describe('règles d’architecture (PLAN §2)', () => {
  it('le dépôt respecte toutes les règles', () => {
    const root = resolve(import.meta.dirname, '../../..');
    expect(checkArchitecture(root)).toEqual([]);
  });

  it('extrait les imports statiques, dynamiques, require et re-export', () => {
    const src = `import a from 'a'; import type { B } from "b"; import 'side'; export * from 'c'; const d = await import('d'); const e = require('e');`;
    expect(extractSpecifiers(src)).toEqual(['a', 'b', 'side', 'c', 'd', 'e']);
  });

  it('refuse @lumio/core dans le renderer', () => {
    const v = checkSource(`${R}/App.tsx`, `import { startCore } from '@lumio/core';`);
    expect(v).toHaveLength(1);
    expect(v[0]?.rule).toMatch(/WebSocket/);
  });

  it('refuse electron et les modules Node dans le renderer', () => {
    expect(checkSource(`${R}/x.ts`, `import { ipcRenderer } from 'electron';`)).toHaveLength(1);
    expect(checkSource(`${R}/x.ts`, `import fs from 'node:fs';`)).toHaveLength(1);
    expect(checkSource(`${R}/x.ts`, `import { join } from 'path';`)).toHaveLength(1);
  });

  it('refuse un import relatif qui sort du renderer vers le main ou le core', () => {
    expect(checkSource(`${R}/x.ts`, `import '../../main/index';`)).not.toHaveLength(0);
    expect(
      checkSource(`${R}/x.ts`, `import '../../../../../packages/core/src/index';`),
    ).not.toHaveLength(0);
  });

  it('refuse electron dans le core, même en relatif vers apps/', () => {
    expect(checkSource('packages/core/src/a.ts', `import { app } from 'electron';`)).toHaveLength(
      1,
    );
    expect(
      checkSource('packages/core/src/a.ts', `import '../../../apps/desktop/src/main/index';`),
    ).toHaveLength(1);
  });

  it('autorise @lumio/ui et @lumio/protocol dans le renderer, et node dans le core', () => {
    expect(
      checkSource(
        `${R}/x.ts`,
        `import { Button } from '@lumio/ui'; import { z } from '@lumio/protocol';`,
      ),
    ).toEqual([]);
    expect(checkSource('packages/core/src/a.ts', `import { join } from 'node:path';`)).toEqual([]);
  });

  it('le preload n’accepte que electron', () => {
    expect(
      checkSource('apps/desktop/src/preload/index.ts', `import { contextBridge } from 'electron';`),
    ).toEqual([]);
    expect(
      checkSource('apps/desktop/src/preload/index.ts', `import fs from 'node:fs';`),
    ).not.toHaveLength(0);
  });
});
