import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  configureClaudeCli,
  listClaudeModels,
  managedClaudeBinary,
  toClaudeModels,
  updateClaudeCli,
} from '../src/claude-cli';
import { checkAllProviders } from '../src/providers-check';
import { DEFAULT_SETTINGS } from '@lumio/protocol';

const INFOS = [
  { value: 'default', resolvedModel: 'claude-sonnet-5-5', displayName: 'Default' },
  {
    value: 'opus',
    resolvedModel: 'claude-opus-5-6',
    displayName: 'Opus 5.6',
    supportedEffortLevels: ['low', 'high'],
  },
  { value: 'claude-opus-5-5', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5' },
  { value: 'sonnet', resolvedModel: 'claude-sonnet-5-6', displayName: 'Sonnet 5.6' },
];

function tar(name: string, body: Buffer): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0);
  header.write(body.length.toString(8).padStart(11, '0'), 124);
  header.write('0', 156);
  const pad = Buffer.alloc((512 - (body.length % 512)) % 512);
  return Buffer.concat([header, body, pad, Buffer.alloc(1024)]);
}

describe('CLI Claude géré', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'lumio-cli-'));
    configureClaudeCli(dir);
  });
  afterEach(() => {
    configureClaudeCli(undefined);
    rmSync(dir, { recursive: true, force: true });
  });

  const update = (version: string, integrity?: string) => {
    const data = gzipSync(tar('package/claude', Buffer.from('bin')));
    const sri = integrity ?? `sha512-${createHash('sha512').update(data).digest('base64')}`;
    const tarball = 'https://registry.npmjs.org/x.tgz';
    return updateClaudeCli({
      platform: 'linux',
      arch: 'x64',
      musl: false,
      bundledVersion: '0.3.358',
      smokeTest: async () => true,
      fetchFn: async (url) =>
        url === tarball
          ? new Response(new Uint8Array(data))
          : Response.json({ version, dist: { tarball, integrity: sri } }),
    });
  };

  it('installe une version plus récente, une seule fois', async () => {
    expect(await update('0.3.999')).toBe('0.3.999');
    const bin = managedClaudeBinary('linux');
    expect(bin && readFileSync(bin, 'utf8')).toBe('bin');
    expect(await update('0.3.999')).toBeUndefined();
  });

  it('ignore une version déjà embarquée et refuse une empreinte fausse', async () => {
    expect(await update('0.3.358')).toBeUndefined();
    await expect(update('0.3.999', 'sha512-faux')).rejects.toThrow('empreinte');
    expect(managedClaudeBinary('linux')).toBeUndefined();
  });

  it('liste les alias et les préfère à l’ancienne liste par défaut', async () => {
    expect(toClaudeModels(INFOS)).toEqual([
      { id: 'claude-sonnet-5-6', label: 'Sonnet 5.6' },
      { id: 'claude-opus-5-6', label: 'Opus 5.6', efforts: ['low', 'high'] },
    ]);
    const claude = async (ids: string[]) => {
      const list = await checkAllProviders({
        settings: {
          ...DEFAULT_SETTINGS,
          customModels: { ...DEFAULT_SETTINGS.customModels, claude: ids },
        },
        runner: async () => ({ stdout: '', code: null, error: 'ENOENT' }),
        claudeCheck: async () => ({ state: 'ok' }),
        claudeModels: () => listClaudeModels(async () => INFOS),
      });
      return list[0]!.models.map((m) => m.id);
    };
    expect(await claude(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'])).toEqual([
      'claude-sonnet-5-6',
      'claude-opus-5-6',
    ]);
    expect(await claude(['claude-opus-5-5'])).toEqual(['claude-opus-5-5']);
  });
});
