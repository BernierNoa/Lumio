import type { AgentEvent } from '@lumio/protocol';
import { DEFAULT_SETTINGS } from '@lumio/protocol';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildDiagnostic, maskUser } from '../src/renderer/src/app/diagnostic';
import { welcomeView } from '../src/renderer/src/app/welcome-logic';
import { CoreClient, type SocketLike } from '../src/renderer/src/core/client';
import { sanitizeEnv } from '../src/main/env';
import { RotatingLog, redactLine } from '../src/main/log-file';
import {
  SHORTCUTS,
  displayKeys,
  filterCommands,
  findShortcut,
  matchesShortcut,
  normalize,
  type PaletteCommand,
} from '../src/renderer/src/shortcuts';
import { buildOffsets, computeWindow } from '../src/renderer/src/shell/virtual';
import { createChatStore } from '../src/renderer/src/store';

describe('accueil : quand l’afficher', () => {
  const ok = { phase: 'done', check: { state: 'ok' } } as const;
  it('masqué quand tout va bien ou quand le cœur est indisponible (les bandeaux parlent)', () => {
    expect(welcomeView('open', 'ready', ok)).toEqual({ kind: 'hidden' });
    expect(
      welcomeView('closed', 'ready', { phase: 'done', check: { state: 'not_logged_in' } }),
    ).toEqual({ kind: 'hidden' });
    expect(welcomeView('open', 'failed', { phase: 'unknown' })).toEqual({ kind: 'hidden' });
    expect(welcomeView('open', 'restarting', { phase: 'unknown' })).toEqual({ kind: 'hidden' });
  });
  it('masqué quand un autre CLI (Codex, Gemini) est connecté, même sans Claude', () => {
    const bad = { phase: 'done', check: { state: 'not_found' } } as const;
    expect(welcomeView('open', 'ready', bad, true)).toEqual({ kind: 'hidden' });
    expect(welcomeView('open', 'ready', { phase: 'unknown' }, true)).toEqual({ kind: 'hidden' });
    expect(welcomeView('open', 'ready', bad, false).kind).toBe('problem');
  });
  it('première vérification, puis problème, puis revérification sans clignotement', () => {
    expect(welcomeView('open', 'ready', { phase: 'unknown' })).toEqual({ kind: 'checking' });
    expect(welcomeView('open', 'ready', { phase: 'checking' })).toEqual({ kind: 'checking' });
    const bad = { state: 'not_logged_in' } as const;
    expect(welcomeView('open', 'ready', { phase: 'done', check: bad })).toEqual({
      kind: 'problem',
      check: bad,
      rechecking: false,
    });
    expect(welcomeView('open', 'ready', { phase: 'checking', previous: bad })).toEqual({
      kind: 'problem',
      check: bad,
      rechecking: true,
    });
    // revérification d'un état connecté : l'app reste affichée
    expect(welcomeView('open', 'ready', { phase: 'checking', previous: { state: 'ok' } })).toEqual({
      kind: 'hidden',
    });
  });
});

describe('diagnostic : aucun secret', () => {
  it('versions et états seulement ; nom d’utilisateur masqué', () => {
    const text = buildDiagnostic({
      app: {
        version: '0.1.0',
        electron: '45.0.0',
        packaged: true,
        dataDir: 'C:\\Users\\Noa\\AppData\\Roaming\\Lumio',
      },
      core: {
        version: '0.1.0',
        protocol: 1,
        engine: 'claude',
        node: 'v22',
        platform: 'win32',
        sessions: 3,
        projects: 2,
        mcpServers: 1,
      },
      coreStatus: { state: 'ready', restarts: 0 },
      link: 'open',
      settings: { ...DEFAULT_SETTINGS },
      claude: { state: 'ok', version: '2.1.9' },
      platform: 'win32',
    });
    expect(text).toContain('Lumio 0.1.0');
    expect(text).toContain('Claude Code : ok 2.1.9');
    expect(text).toContain('3 sessions');
    expect(text).not.toContain('Noa');
    expect(text).toContain('C:\\Users\\<utilisateur>\\AppData');
    expect(maskUser('/home/noa/.config/Lumio')).toBe('/home/<utilisateur>/.config/Lumio');
    expect(text).not.toMatch(/token|secret|password|sk-|@/i);
  });
});

describe('raccourcis et palette', () => {
  const key = (k: string, extra: Partial<KeyboardEvent> = {}) => ({
    key: k,
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...extra,
  });
  it('Ctrl+K, Ctrl+/, Ctrl+1…9 sont reconnus ; Alt et Maj non', () => {
    expect(findShortcut(key('k'))?.id).toBe('palette');
    expect(findShortcut(key('K'))?.id).toBe('palette');
    expect(findShortcut(key('/'))?.id).toBe('help');
    expect(findShortcut(key('6'))?.id).toBe('go-tools');
    expect(findShortcut(key('3'))?.id).toBe('go-agents');
    expect(findShortcut(key('4'))?.id).toBe('go-code');
    expect(findShortcut(key('k', { ctrlKey: false, metaKey: true }))?.id).toBe('palette');
    expect(findShortcut(key('k', { altKey: true }))).toBeUndefined();
    expect(findShortcut(key('k', { shiftKey: true }))).toBeUndefined();
    expect(findShortcut(key('k', { ctrlKey: false }))).toBeUndefined();
    expect(
      matchesShortcut(
        key('j'),
        SHORTCUTS.find((s) => s.id === 'panel')!,
      ),
    ).toBe(false); // indicatif : géré par le panneau
  });
  it('identifiants uniques, touches affichées (⌘ sur macOS)', () => {
    expect(new Set(SHORTCUTS.map((s) => s.id)).size).toBe(SHORTCUTS.length);
    expect(displayKeys('Ctrl+Maj+C', 'darwin')).toBe('⌘⇧C');
    expect(displayKeys('Ctrl+K', 'win32')).toBe('Ctrl+K');
  });
  it('filtre insensible aux accents et à la casse, tous les mots requis', () => {
    const cmds: PaletteCommand[] = [
      { id: 'a', label: 'Aller à Réglages', run: () => {} },
      { id: 'b', label: 'Ouvrir le terminal', keywords: 'shell', run: () => {} },
      { id: 'c', label: 'Nouvelle conversation', run: () => {} },
    ];
    expect(filterCommands(cmds, 'reglages').map((c) => c.id)).toEqual(['a']);
    expect(filterCommands(cmds, 'OUVRIR term').map((c) => c.id)).toEqual(['b']);
    expect(filterCommands(cmds, 'shell').map((c) => c.id)).toEqual(['b']);
    expect(filterCommands(cmds, 'zzz')).toEqual([]);
    expect(filterCommands(cmds, '  ').length).toBe(3);
    expect(normalize('Éàç')).toBe('eac');
  });
});

describe('liste virtualisée : fenêtre visible', () => {
  const heights = Array.from({ length: 1000 }, (_, i) => (i % 10 === 0 ? 32 : 58));
  const offsets = buildOffsets(heights);
  it('ne garde que quelques dizaines d’éléments sur 1000', () => {
    const w = computeWindow(offsets, 0, 600);
    expect(w.start).toBe(0);
    expect(w.end).toBeLessThan(30);
    expect(w.total).toBe(offsets.at(-1));
    const mid = computeWindow(offsets, 20_000, 600);
    expect(mid.end - mid.start).toBeLessThan(30);
    expect(offsets[mid.start]!).toBeLessThanOrEqual(20_000);
    expect(offsets[mid.end]!).toBeGreaterThanOrEqual(20_600);
  });
  it('bords : liste vide, défilement au-delà de la fin', () => {
    expect(computeWindow(buildOffsets([]), 0, 600)).toEqual({ start: 0, end: 0, total: 0 });
    const end = computeWindow(offsets, 10_000_000, 600);
    expect(end.end).toBe(1000);
  });
});

describe('coalescence des événements (rendu non bloquant)', () => {
  it('plusieurs événements d’une image = un seul changement d’état, ordre conservé', () => {
    const store = createChatStore();
    store.actions.setHistory({ id: 's', kind: 'chat' } as never, []);
    let renders = 0;
    store.subscribe(() => renders++);
    const ev = (seq: number) =>
      ({
        type: 'message.delta',
        sessionId: 's',
        seq,
        ts: 1,
        messageId: 'm',
        text: 'x',
      }) as AgentEvent;
    store.actions.pushEvents([ev(0), ev(1), ev(2), ev(2), ev(5)]); // doublon ignoré, trou signalé
    expect(renders).toBe(1);
    expect(store.getState().events['s']?.map((e) => e.seq)).toEqual([0, 1, 2]);
    expect(store.getState().stale['s']).toBe(true);
  });

  it('le client applique les événements en lot à l’image suivante, et avant tout autre message', async () => {
    const frames: Array<() => void> = [];
    (globalThis as Record<string, unknown>)['requestAnimationFrame'] = (cb: () => void) =>
      frames.push(cb);
    (globalThis as Record<string, unknown>)['cancelAnimationFrame'] = () => undefined;
    try {
      const store = createChatStore();
      store.actions.setHistory({ id: 's', kind: 'chat' } as never, []);
      let socket!: {
        onmessage: ((e: { data: unknown }) => void) | null;
        onopen: (() => void) | null;
      };
      const client = new CoreClient({
        store,
        getConnection: () => Promise.resolve({ url: 'ws://x', token: 't', engine: 'fake' }),
        createSocket: () => {
          const s = {
            readyState: 1,
            send: () => undefined,
            close: () => undefined,
            onopen: null,
            onclose: null,
            onerror: null,
            onmessage: null,
          } as unknown as SocketLike;
          socket = s as never;
          return s;
        },
      });
      client.connect();
      await new Promise((r) => setTimeout(r, 5));
      const send = (m: unknown) => socket.onmessage?.({ data: JSON.stringify(m) });
      const delta = (seq: number) => ({
        type: 'event',
        event: { type: 'message.delta', sessionId: 's', seq, ts: 1, messageId: 'm', text: 'x' },
      });
      send(delta(0));
      send(delta(1));
      expect(store.getState().events['s'] ?? []).toHaveLength(0); // en attente de l'image
      expect(frames).toHaveLength(1); // une seule image demandée
      frames[0]!();
      expect(store.getState().events['s']).toHaveLength(2);
      send(delta(2));
      send({ type: 'session.removed', sessionId: 'zzz' }); // autre message : l'événement en attente est appliqué avant
      expect(store.getState().events['s']).toHaveLength(3);
      client.close();
    } finally {
      delete (globalThis as Record<string, unknown>)['requestAnimationFrame'];
      delete (globalThis as Record<string, unknown>)['cancelAnimationFrame'];
    }
  });
});

describe('production : variables de test retirées', () => {
  const env = {
    PATH: '/bin',
    HOME: '/h',
    LUMIO_ENGINE: 'fake',
    LUMIO_USER_DATA: '/t',
    LUMIO_E2E_HOOKS: '1',
    LUMIO_E2E_SECRET_STORE: 'memory',
    LUMIO_FAKE_DELAY: '1',
    LUMIO_CORE_ENTRY: '/x',
    LUMIO_CLAUDE_HOME: '/c',
    LUMIO_SQLITE_NATIVE: '/n',
    LUMIO_E2E_CLAUDE_STATE_FILE: '/f',
  };
  it('empaqueté : aucune variable LUMIO_* de test ne survit', () => {
    const { env: out, removed } = sanitizeEnv(env, true);
    expect(Object.keys(out).sort()).toEqual(['HOME', 'PATH']);
    expect(removed).toContain('LUMIO_E2E_HOOKS');
    expect(removed).toHaveLength(9);
  });
  it('développement : environnement inchangé', () => {
    expect(sanitizeEnv(env, false)).toEqual({ env, removed: [] });
  });
});

describe('journal avec rotation, sans secret', () => {
  it('tourne à la taille limite, garde N fichiers, masque jeton et motifs de secrets', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lumio-log-'));
    try {
      const log = new RotatingLog(dir, {
        maxBytes: 400,
        keep: 3,
        secrets: () => ['jeton-du-coeur-123'],
      });
      for (let i = 0; i < 60; i++)
        log.write(
          `ligne ${i} avec jeton-du-coeur-123 et Bearer abcdef123456789 et sk-ant-api03-ABCDEFGHIJKLMNOP`,
        );
      const files = readdirSync(dir).sort();
      expect(files).toEqual(['lumio.1.log', 'lumio.2.log', 'lumio.log']);
      for (const f of files) {
        expect(statSync(join(dir, f)).size).toBeLessThanOrEqual(600);
        const text = readFileSync(join(dir, f), 'utf8');
        expect(text).not.toMatch(/jeton-du-coeur-123|abcdef123456789|sk-ant-api03/);
        expect(text).toContain('[REDACTED]');
      }
      expect(readFileSync(join(dir, 'lumio.log'), 'utf8')).toContain('ligne 59');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(redactLine('{"token":"abcd1234","msg":"ok"}')).not.toContain('abcd1234');
  });
});

describe('accessibilité : boutons-icônes nommés', () => {
  const root = resolve(import.meta.dirname, '../src/renderer/src');
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : p.endsWith('.tsx') ? [p] : [];
    });
  it('chaque <button> qui ne contient qu’une icône a un nom accessible', () => {
    const offenders: string[] = [];
    for (const file of walk(root)) {
      const src = readFileSync(file, 'utf8');
      for (const m of src.matchAll(/<button\b([^>]*)>\s*<Icon\w+\s*\/>\s*<\/button>/g)) {
        if (!/aria-label=|title=|aria-labelledby=/.test(m[1] ?? ''))
          offenders.push(`${file}: ${m[0].slice(0, 80)}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('navigation ergonomique', () => {
  it('Ctrl+1…9 suivent l’ordre du rail ; chaque page a son raccourci', async () => {
    const { NAV_PAGES, keysOfRoute } = await import('../src/renderer/src/shortcuts');
    NAV_PAGES.slice(0, 9).forEach((p, i) => expect(keysOfRoute(p.route)).toBe(`Ctrl+${i + 1}`));
    // Pages au-delà de Ctrl+9 : Artéfacts, Mémoire, Kanban et Lumy (sans raccourci numérique) ; Réglages garde Ctrl+,.
    expect(NAV_PAGES.map((p) => p.route).slice(9)).toEqual([
      'artifacts',
      'memory',
      'kanban',
      'lumy',
      'settings',
    ]);
    expect(keysOfRoute('settings')).toBe('Ctrl+,');
  });
  it('la palette propose les sessions récentes, la plus récente d’abord', async () => {
    const { recentSessions } = await import('../src/renderer/src/shortcuts');
    const mk = (id: string, updatedAt: number) => ({
      id,
      title: `T${id}`,
      kind: 'chat',
      updatedAt,
    });
    const cmds = recentSessions(
      { sessions: { a: mk('a', 1), b: mk('b', 3), c: mk('c', 2) } as never },
      () => {},
      2,
    );
    expect(cmds.map((c) => c.label)).toEqual(['Ouvrir : Tb', 'Ouvrir : Tc']);
  });
});

describe('pastilles d’activité du rail', () => {
  it('compte les sessions en attente et en cours, par type de page', async () => {
    const { activityOf } = await import('../src/renderer/src/shell/rail-state');
    const sessions = [
      { id: 'c1', kind: 'chat', status: 'waiting' },
      { id: 'c2', kind: 'chat', status: 'working' },
      { kind: 'code', status: 'working' },
      { kind: 'code', status: 'working' },
      { kind: 'code', status: 'idle' },
    ];
    expect(activityOf(sessions, 'chat')).toEqual({ waiting: 1, working: 1 });
    expect(activityOf(sessions, 'code')).toEqual({ waiting: 0, working: 2 });
    expect(activityOf(sessions, 'tools')).toEqual({ waiting: 0, working: 0 });
    // Conversations d'agents : comptées dans Agents, plus dans Chat.
    const agentIds = new Set(['c1', 'c2']);
    expect(activityOf(sessions, 'agents', agentIds)).toEqual({ waiting: 1, working: 1 });
    expect(activityOf(sessions, 'chat', agentIds)).toEqual({ waiting: 0, working: 0 });
  });
});
