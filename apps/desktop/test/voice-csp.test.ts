import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** La voix Piper est lue depuis une URL `blob:` : sans `media-src blob:`, Lumy est muette sans la moindre erreur visible. */
describe('CSP et lecture de la voix', () => {
  it.each(['vite.web.config.ts', 'electron.vite.config.ts'])('%s autorise l’audio blob:', (file) => {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    const policies = source.split('\n').filter((l) => l.includes("default-src 'self'"));
    expect(policies.length).toBeGreaterThan(0);
    for (const policy of policies) expect(policy).toMatch(/media-src [^;]*\bblob:/);
  });
});
