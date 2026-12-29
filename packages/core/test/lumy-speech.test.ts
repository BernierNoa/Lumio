import { DEFAULT_LUMY_PRESENCE, type LumyPresenceSettings, type LumyUiAction } from '@lumio/protocol';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { FakeAdapter } from '../src/adapters/fake';
import { LumyService } from '../src/lumy';
import { isQuiet, maySpeak, mergeAnnouncements, spokenSummary } from '../src/lumy-speech';
import { startCore } from '../src/server';
import { SessionManager } from '../src/session-manager';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { fixture, waitFor } from './helpers';

const prefs = (p: Partial<LumyPresenceSettings> = {}): LumyPresenceSettings => ({
  ...DEFAULT_LUMY_PRESENCE,
  quietHours: false,
  ...p,
});
const at = (h: number, m = 0) => new Date(2026, 0, 5, h, m);

describe('Règles de parole', () => {
  it('heures de silence, y compris à travers minuit', () => {
    const night = prefs({ quietHours: true, quietStart: '22:00', quietEnd: '08:00' });
    expect([at(21, 59), at(22), at(3), at(7, 59), at(8)].map((d) => isQuiet(night, d))).toEqual([
      false,
      true,
      true,
      true,
      false,
    ]);
    const nap = prefs({ quietHours: true, quietStart: '13:00', quietEnd: '14:00' });
    expect([at(12), at(13, 30), at(14)].map((d) => isQuiet(nap, d))).toEqual([false, true, false]);
    expect(isQuiet({ ...night, quietHours: false }, at(3))).toBe(false);
  });

  it('seuil d’importance et interrupteur', () => {
    expect(maySpeak(prefs({ minImportance: 'high' }), 'medium', at(12))).toBe(false);
    expect(maySpeak(prefs({ minImportance: 'high' }), 'high', at(12))).toBe(true);
    expect(maySpeak(prefs({ speech: false }), 'high', at(12))).toBe(false);
  });

  it('résume un compte rendu Markdown en une phrase', () => {
    expect(spokenSummary('## **Bilan**\n\nTexte')).toBe('Bilan');
    expect(spokenSummary('- Deux tests échouent. Voir [la PR](https://x.y).')).toBe('Deux tests échouent.');
    expect(spokenSummary('')).toBe('');
    expect(spokenSummary('a'.repeat(300)).length).toBeLessThanOrEqual(160);
  });

  it('regroupe une rafale, l’important d’abord', () => {
    const m = mergeAnnouncements([
      { text: 'A.', importance: 'low' },
      { text: 'B.', importance: 'medium' },
      { text: 'C.', importance: 'high' },
      { text: 'D.', importance: 'low' },
    ]);
    expect(m).toEqual({ text: 'C. B. Et 2 autres nouvelles.', importance: 'high' });
  });
});

describe('Annonces de Lumy', () => {
  let storage: Storage;
  let dir: string;
  let manager: SessionManager;
  let lumy: LumyService;
  let spoken: Array<Extract<LumyUiAction, { type: 'speak' }>>;
  let p: LumyPresenceSettings;

  const build = (lines: string | Record<string, unknown>[] = fixture('fake-chat.jsonl')) => {
    manager = new SessionManager(
      new Repo(storage.db),
      { fake: new FakeAdapter({ fixture: lines }) },
      undefined,
      { chatsDir: dir },
    );
    lumy = new LumyService(storage.db, manager, {
      engineFor: () => 'fake',
      presence: () => p,
      announceDelayMs: 10,
      onAction: (a) => a.type === 'speak' && spoken.push(a),
    });
  };
  beforeEach(() => {
    storage = openStorage(':memory:');
    dir = mkdtempSync(join(tmpdir(), 'lumio-speech-'));
    spoken = [];
    p = prefs();
  });
  afterEach(async () => {
    lumy.stopScheduler();
    await manager.shutdown();
    storage.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const settle = () => new Promise((r) => setTimeout(r, 60));
  const done = (id: string) => waitFor(() => lumy.getTask(id).status === 'completed');

  it('annonce une mission finie, mais pas une routine au seuil par défaut', async () => {
    build();
    const t = lumy.createTask({ title: 'Veille', prompt: 'p' });
    await done(t.id);
    await waitFor(() => spoken.length === 1);
    expect(spoken[0]!.text).toContain('« Veille » est terminé.');
    expect(spoken[0]!.sessionId).toBe(lumy.getTask(t.id).sessionId);
    const r = lumy.createRoutine({ name: 'R', prompt: 'p', schedule: '0 0 1 1 *' });
    await done(lumy.runRoutine(r.id).task.id);
    await settle();
    expect(spoken).toHaveLength(1);
  });

  it('annonce une demande d’accord ; reste muette si la parole est coupée', async () => {
    build();
    lumy.requestApproval({ title: 'Pousser main', action: 'git push' });
    await waitFor(() => spoken.length === 1);
    expect(spoken[0]!.text).toContain('ton accord : Pousser main');
    p = prefs({ speech: false });
    lumy.requestApproval({ title: 'Autre', action: 'x' });
    await settle();
    expect(spoken).toHaveLength(1);
    expect(lumy.announce({ text: 'x', importance: 'high' })).toContain('désactivée');
  });

  it('sessions de code : long tour et permission annoncés, tour court ignoré', async () => {
    const turn = (ms: number) => [
      { type: 'result', subtype: 'success', is_error: false, duration_ms: ms, usage: { input_tokens: 1, output_tokens: 1 } },
    ];
    const run = async (lines: Record<string, unknown>[], expected = 0) => {
      const before = spoken.length;
      build(lines);
      const s = manager.create({ kind: 'code', provider: 'claude', engine: 'fake', cwd: dir, title: 'Refonte', permissionMode: 'default' });
      manager.send(s.id, 'go');
      if (expected) await vi.waitFor(() => expect(spoken.length).toBe(before + expected), 5_000);
      else await settle();
      lumy.stopScheduler();
      return s.id;
    };
    await run(turn(5_000));
    expect(spoken).toHaveLength(0);
    const id = await run(turn(90_000), 1);
    expect(spoken).toEqual([
      { type: 'speak', text: 'La session « Refonte » a terminé.', sessionId: id },
    ]);
    await run([{ $fake: 'permission', tool: 'Bash', input: {} }], 1);
    expect(spoken.at(-1)!.text).toContain('Réponds à l’écran.');
  });
});

describe('Choix de l’appareil', () => {
  it('seul le dernier appareil utilisé parle', async () => {
    const token = 'lumy-speech-token-1234567890';
    const core = await startCore({
      dataDir: ':memory:',
      token,
      providersCheck: async () => [],
      adapters: { fake: new FakeAdapter({ fixture: fixture('fake-chat.jsonl') }) },
    });
    const sockets: WebSocket[] = [];
    try {
      const connect = async () => {
        const ws = new WebSocket(`${core.url}?token=${token}`);
        sockets.push(ws);
        const got: string[] = [];
        ws.on('message', (d) => got.push(String(d)));
        await new Promise((r) => ws.once('open', r));
        const call = async (type: string, body = {}) => {
          const id = `${type}-${got.length}`;
          ws.send(JSON.stringify({ id, type, ...body }));
          await waitFor(() => got.some((m) => m.includes(`"id":"${id}"`)));
        };
        return { got, call, speaks: () => got.filter((m) => m.includes('"speak"')).length };
      };
      const pc = await connect();
      const phone = await connect();
      await pc.call('settings.update', {
        patch: { lumyPresence: prefs() },
      });
      await phone.call('lumy.task.create', { draft: { title: 'T', prompt: 'p' } });
      await waitFor(() => phone.speaks() === 1);
      expect(pc.speaks()).toBe(0);
    } finally {
      for (const s of sockets) s.close();
      await core.close();
    }
  });
});
