import { describe, expect, it } from 'vitest';
import { createLogger, redact } from '../src/logger';
import { MemorySecretStore } from '../src/secrets';
import { openStorage } from '../src/storage/db';

describe('secrets', () => {
  it('SecretStore injectable : get/set/delete/keys', async () => {
    const s = new MemorySecretStore();
    await s.set('NOTION_TOKEN', 'ntn_abcdef123456');
    expect(await s.get('NOTION_TOKEN')).toBe('ntn_abcdef123456');
    expect(await s.keys()).toEqual(['NOTION_TOKEN']);
    await s.delete('NOTION_TOKEN');
    expect(await s.get('NOTION_TOKEN')).toBeUndefined();
  });

  it('le logger masque clés sensibles et valeurs secrètes connues', () => {
    const lines: string[] = [];
    const log = createLogger({ sink: (l) => lines.push(l), secrets: ['super-secret-token-value'] });
    log.info('connexion avec super-secret-token-value', {
      token: 'x',
      nested: { apiKey: 'k', note: 'ok super-secret-token-value' },
      authorization: 'Bearer z',
    });
    const out = lines.join('\n');
    expect(out).not.toContain('super-secret-token-value');
    expect(out).not.toContain('Bearer z');
    expect(out).toContain('[REDACTED]');
    expect(out).toContain('"note":"ok [REDACTED]"');
  });

  it('redact est récursif et borné', () => {
    const deep: Record<string, unknown> = {};
    let cur = deep;
    for (let i = 0; i < 20; i++) cur = (cur['n'] = {}) as Record<string, unknown>;
    expect(() => redact(deep)).not.toThrow();
  });

  it('le schéma SQLite ne contient aucune colonne de valeur secrète', () => {
    const storage = openStorage(':memory:');
    const cols = storage.raw
      .prepare(
        "select m.name t, p.name c from sqlite_master m, pragma_table_info(m.name) p where m.type='table'",
      )
      .all() as { t: string; c: string }[];
    const names = cols.map((c) => `${c.t}.${c.c}`);
    expect(names).toContain('mcp_servers.env_keys'); // noms seulement
    expect(
      names.filter(
        (n) =>
          n !== 'artifacts.share_token' &&
          /secret|token|password|api_?key|env_values?/i.test(n.split('.')[1] ?? ''),
      ),
    ).toEqual([]);
    storage.close();
  });
});
