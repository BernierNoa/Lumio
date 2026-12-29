import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PowerShellPc, pcEnv } from '../src/pc/host';
import { appKind, matchApps, parseShortcut, resolveTarget } from '../src/pc/targets';
import { waitFor } from './helpers';

const app = (name: string) => ({ name, id: `id-${name}` });
const names = (list: Array<{ name: string }>) => list.map((a) => a.name);

describe('Applications', () => {
  const apps = [
    'Spotify',
    'Visual Studio Code',
    'Visual Studio 2022',
    'Désinstaller Steam',
    'Steam',
    'Éditeur vidéo',
  ].map(app);
  it.each([
    ['spotify', ['Spotify']],
    ['steam', ['Steam']],
    ['editeur video', ['Éditeur vidéo']],
    ['visual studio', ['Visual Studio Code', 'Visual Studio 2022']],
    ['code', ['Visual Studio Code']],
    ['photoshop', []],
    ['  ', []],
  ])('« %s »', (q, expected) => expect(names(matchApps(apps, q))).toEqual(expected));

  it('un désinstallateur demande un accord', () => {
    expect(appKind(app('Désinstaller Steam'))).toBe('sensitive');
    expect(appKind(app('Steam'))).toBe('write');
  });
});

describe('Cibles à ouvrir', () => {
  const disk = (p: string) => (/\.\w+\.?$/.test(p) ? ('file' as const) : ('folder' as const));
  const open = (t: string) => resolveTarget(t, disk, 'C:\\Users\\moi');
  it.each([
    ['https://example.com/a?b=c&d', 'https://example.com/a?b=c&d', 'write'],
    ['ms-settings:bluetooth', 'ms-settings:bluetooth', 'write'],
    ['downloads', 'shell:Downloads', 'write'],
    ['~\\Documents', 'C:\\Users\\moi\\Documents', 'write'],
    ['C:/notes/a.PDF', 'C:\\notes\\a.PDF', 'write'],
    ['C:\\x\\setup.exe', 'C:\\x\\setup.exe', 'sensitive'],
    ['C:\\x\\a.pdf.lnk', 'C:\\x\\a.pdf.lnk', 'sensitive'],
    ['C:\\x\\setup.exe.', 'C:\\x\\setup.exe.', 'sensitive'],
  ])('%s', (input, target, kind) => expect(open(input)).toEqual({ target, kind }));

  it.each([
    '\\\\serveur\\partage\\a.pdf',
    '//serveur/partage',
    '\\\\?\\C:\\a.exe',
    'file:///C:/a.exe',
    'ms-msdt:/id',
    'javascript:alert(1)',
    'C:\\a.exe:b.pdf',
    'shell:Startup',
    'calc.exe',
    'a"b',
  ])('refuse %s', (t) => expect(() => open(t)).toThrow());

  it('refuse un fichier absent', () =>
    expect(() => resolveTarget('C:\\a.pdf', () => null)).toThrow('Introuvable'));
});

describe('Raccourcis', () => {
  it('traduit les touches', () => {
    expect(parseShortcut('Ctrl+Shift+S')).toEqual([0x11, 0x10, 0x53]);
    expect(parseShortcut('alt+f4')).toEqual([0x12, 0x73]);
    expect(parseShortcut('enter')).toEqual([0x0d]);
  });
  it.each(['win+r', 'ctrl', 'a+b', 'constructor', ''])('refuse « %s »', (s) =>
    expect(() => parseShortcut(s)).toThrow(),
  );
});

it('les applications ouvertes n’héritent ni du jeton ni des variables d’Electron', () => {
  expect(
    pcEnv({
      PATH: 'p',
      LUMIO_CORE_TOKEN: 's',
      ELECTRON_RUN_AS_NODE: '1',
      NODE_OPTIONS: 'x',
      PSModulePath: 'm',
    }),
  ).toEqual({ PATH: 'p' });
});

describe('Hôte', () => {
  let dir: string;
  let file: string;
  const hosts: PowerShellPc[] = [];
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'lumio-pc-'));
    file = join(dir, 'host.cjs');
    // Même protocole que PowerShell : une ligne d'initialisation, puis une ligne par demande.
    writeFileSync(
      file,
      `let first = true;
const reply = (r) => console.log('@@lumio:' + Buffer.from(JSON.stringify(r)).toString('base64'));
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  if (first) { first = false; console.log('bruit'); return reply({ id: 0, ok: true }); }
  const r = JSON.parse(Buffer.from(/'(.+)'/.exec(l)[1], 'base64').toString());
  if (r.op === 'mute') return;
  if (r.op === 'die') process.exit(1);
  if (r.op === 'fail') return reply({ id: r.id, ok: false, error: 'non' });
  reply({ id: r.id, ok: true, value: { pid: process.pid, args: r.args } });
});`,
    );
  });
  afterEach(() => hosts.splice(0).forEach((h) => h.close()));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const host = (o = {}) => {
    const h = new PowerShellPc({ command: { file: process.execPath, args: [file] }, ...o });
    hosts.push(h);
    return h;
  };
  const pid = async (h: PowerShellPc) => ((await h.call('x')) as { pid: number }).pid;

  it('garde un seul processus et transmet les données telles quelles', async () => {
    const h = host();
    const text = `l'été "$(calc)" ; \n '@`;
    const [a, b] = (await Promise.all([h.call('x', { text }), h.call('x')])) as Array<{
      pid: number;
      args: unknown;
    }>;
    expect(a!.args).toEqual({ text });
    expect(b!.pid).toBe(a!.pid);
    await expect(h.call('fail')).rejects.toThrow('non');
    expect(await pid(h)).toBe(a!.pid);
  });

  it('repart après un plantage ou un blocage', async () => {
    const h = host({ callTimeoutMs: 1_500 });
    const first = await pid(h);
    await expect(h.call('die')).rejects.toThrow('arrêté');
    const second = await pid(h);
    expect(second).not.toBe(first);
    await expect(h.call('mute')).rejects.toThrow('ne répond pas');
    expect(await pid(h)).not.toBe(second);
  });

  it('s’arrête quand il ne sert plus, et refuse tout après la fermeture', async () => {
    const h = host({ idleMs: 50 });
    const first = await pid(h);
    await waitFor(() => {
      try {
        process.kill(first, 0);
        return false;
      } catch {
        return true;
      }
    });
    expect(await pid(h)).not.toBe(first);
    h.close();
    await expect(h.call('x')).rejects.toThrow('s’arrête');
  });

  it('signale un PowerShell introuvable', async () => {
    const h = host({ command: { file: join(dir, 'absent'), args: [] } });
    await expect(h.call('x')).rejects.toThrow('introuvable');
  });
});

/** Vrai PowerShell : vérifie que le script se compile et que chaque lecture répond (CI Windows). */
describe.runIf(process.platform === 'win32')('Windows réel', () => {
  const pc = new PowerShellPc();
  afterAll(() => pc.close());

  it('lit l’état, les applications et les fenêtres', { timeout: 90_000 }, async () => {
    const status = (await pc.call('status')) as Record<string, unknown>;
    expect(Array.isArray(status['windows'])).toBe(true);
    // Une machine de CI n'a pas forcément de carte son : l'un ou l'autre, jamais un échec global.
    expect(typeof status['volume'] === 'number' || typeof status['audioError'] === 'string').toBe(
      true,
    );
    const { apps } = (await pc.call('apps')) as { apps: Array<{ name: string; id: string }> };
    expect(apps.length).toBeGreaterThan(3);
    expect(apps.every((a) => a.name && a.id)).toBe(true);
    await expect(pc.call('window', { id: '1', action: 'focus' })).rejects.toThrow('existe plus');
    await expect(pc.call('inconnue')).rejects.toThrow('inconnue');
  });

  it('copie un texte accentué puis le relit', { timeout: 60_000 }, async () => {
    const text = `été ’ "$(whoami)" 🎧`;
    await pc.call('clipboardWrite', { text });
    expect(((await pc.call('clipboardRead')) as { text: string }).text.trimEnd()).toBe(text);
  });
});
