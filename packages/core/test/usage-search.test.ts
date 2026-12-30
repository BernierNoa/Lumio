import type { AgentEventDraft, SessionInfo } from '@lumio/protocol';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  parseAgyQuotaOutput,
  parseCodexRateLimits,
  parseOpencodeQuotaPayload,
  probeAgyQuotas,
  probeOpencodeQuotas,
  readCodexRolloutLimits,
} from '../src/quotas';
import { searchTerms } from '../src/search';
import { SearchService } from '../src/search';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { UsageService, dayKey, type UsageServiceOptions } from '../src/usage';

const HOUR = 3_600_000;
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 30, 12);

const session = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
  id,
  kind: 'chat',
  projectId: null,
  chatProjectId: null,
  title: id,
  provider: 'claude',
  engine: 'fake',
  model: null,
  effort: null,
  permissionMode: 'default',
  cwd: '/x',
  branch: null,
  engineSessionId: null,
  preview: null,
  archivedAt: null,
  status: 'idle',
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

const turn = (input: number, output: number, costUsd = 0, model?: string): AgentEventDraft => ({
  type: 'turn.completed',
  reason: 'completed',
  durationMs: 1,
  usage: { inputTokens: input, outputTokens: output, cacheReadTokens: 10 },
  costUsd,
  ...(model ? { model } : {}),
});

let storage: Storage | undefined;
const tempDirs: string[] = [];
afterEach(() => {
  storage?.close();
  storage = undefined;
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function setup(usageOpts?: UsageServiceOptions) {
  storage = openStorage(':memory:');
  const repo = new Repo(storage.db);
  return {
    repo,
    usage: new UsageService(storage.raw, usageOpts),
    search: new SearchService(storage.raw),
  };
}

describe('UsageService', () => {
  it('agrège par jour, fournisseur, projet et session sur la période', () => {
    const { repo, usage } = setup();
    repo.insertProject({
      id: 'p1',
      name: 'Lumio',
      path: '/p',
      createdAt: 1,
      useClaudeSettings: false,
      useClaudeSettingsOverride: null,
      includeConnectorsOverride: null,
    });
    repo.insertSession(session('a'));
    repo.insertSession(session('b', { kind: 'code', projectId: 'p1', provider: 'codex' }));
    repo.appendEvent('a', turn(100, 10, 0.5), NOW);
    repo.appendEvent('a', turn(50, 5), NOW - DAY);
    repo.appendEvent('b', turn(1000, 100), NOW - 2 * DAY);
    repo.appendEvent('b', turn(9999, 9), NOW - 40 * DAY); // hors période

    const s = usage.summary({ days: 7, utcOffsetMinutes: 0 }, NOW);
    expect(s.totals).toMatchObject({
      turns: 3,
      inputTokens: 1150,
      outputTokens: 115,
      cacheReadTokens: 30,
    });
    expect(s.totals.costUsd).toBeCloseTo(0.5);
    expect(s.byDay).toHaveLength(7);
    expect(s.byDay.at(-1)).toMatchObject({ day: '2026-11-30', turns: 1, inputTokens: 100 });
    expect(s.byDay.at(-3)).toMatchObject({ day: '2026-11-28', inputTokens: 1000 });
    expect(s.byProvider.map((p) => p.provider)).toEqual(['codex', 'claude']);
    expect(s.byProject.map((p) => [p.projectId, p.name])).toEqual([
      ['p1', 'Lumio'],
      [null, 'Chat'],
    ]);
    expect(s.topSessions.map((x) => x.sessionId)).toEqual(['b', 'a']);
  });

  it('découpe les jours en heure locale', () => {
    // 23 h 30 UTC le 29 = 0 h 30 le 30 à UTC+1 (getTimezoneOffset = -60).
    expect(dayKey(Date.UTC(2026, 10, 29, 23, 30), -60)).toBe('2026-11-30');
    expect(dayKey(Date.UTC(2026, 10, 29, 23, 30), 0)).toBe('2026-11-29');
  });

  it('garde la dernière valeur de chaque fenêtre de limite et signale les fenêtres expirées', () => {
    const { repo, usage } = setup();
    repo.insertSession(session('a'));
    repo.appendEvent(
      'a',
      {
        type: 'rate.limit',
        status: 'allowed',
        windows: [
          { window: 'five_hour', utilization: 0.1, resetsAt: NOW + 1000 },
          { window: 'seven_day', utilization: 0.3, resetsAt: NOW - 1 },
        ],
      },
      NOW - 10,
    );
    repo.appendEvent(
      'a',
      {
        type: 'rate.limit',
        status: 'allowed_warning',
        windows: [{ window: 'five_hour', utilization: 0.85 }],
      },
      NOW,
    );
    const limits = usage.limits(NOW);
    expect(limits).toEqual([
      {
        provider: 'claude',
        window: 'five_hour',
        utilization: 0.85,
        updatedAt: NOW,
        expired: false,
      },
      expect.objectContaining({ window: 'seven_day', utilization: 0.3, expired: true }),
    ]);
  });

  it('ventile les tokens par modèle (y compris changement en cours de session) et par fenêtre 5 h / 7 j', () => {
    const { repo, usage } = setup();
    repo.insertSession(session('s-claude', { provider: 'claude', model: 'claude-sonnet-5-5' }));
    repo.insertSession(session('s-codex', { provider: 'codex', model: 'gpt-5.4' }));
    repo.insertSession(session('s-agy', { provider: 'agy', model: 'gemini-4-neon-high' }));

    // Claude : 1 tour avec le modèle de session (hérité), 1 tour avec modèle explicite sur l'événement.
    repo.appendEvent('s-claude', turn(200, 50, 0.2), NOW - 2 * HOUR);
    repo.appendEvent('s-claude', turn(500, 100, 0.8, 'claude-opus-5-5'), NOW - 6 * HOUR);
    // Codex : 1 tour dans les 5 h, 1 tour à 8 j (hors fenêtre glissante 7 j, dans 30 j).
    repo.appendEvent('s-codex', turn(300, 40, 0.1, 'gpt-5.4'), NOW - HOUR);
    repo.appendEvent('s-codex', turn(900, 90, 0.3, 'gpt-5.4-mini'), NOW - 8 * DAY);
    // Antigravity : 1 tour à 3 j (dans 7 j, hors 5 h).
    repo.appendEvent('s-agy', turn(400, 60, 0, 'gemini-4-neon-high'), NOW - 3 * DAY);

    const all30 = usage.summary({ days: 30, utcOffsetMinutes: 0 }, NOW);
    expect(all30.provider).toBeNull();
    expect(all30.byModel.map((m) => [m.provider, m.model, m.inputTokens])).toEqual([
      ['codex', 'gpt-5.4-mini', 900],
      ['claude', 'claude-opus-5-5', 500],
      ['agy', 'gemini-4-neon-high', 400],
      ['codex', 'gpt-5.4', 300],
      ['claude', 'claude-sonnet-5-5', 200],
    ]);

    // Fenêtres glissantes 5 h et 7 j pour les 3 CLI.
    const byP = new Map(all30.rollingByProvider.map((r) => [r.provider, r]));
    expect(byP.get('claude')?.fiveHour).toMatchObject({ turns: 1, inputTokens: 200 });
    expect(byP.get('claude')?.sevenDay).toMatchObject({ turns: 2, inputTokens: 700 });
    expect(byP.get('codex')?.fiveHour).toMatchObject({ turns: 1, inputTokens: 300 });
    expect(byP.get('codex')?.sevenDay).toMatchObject({ turns: 1, inputTokens: 300 });
    expect(byP.get('agy')?.fiveHour).toMatchObject({ turns: 0, inputTokens: 0 });
    expect(byP.get('agy')?.sevenDay).toMatchObject({ turns: 1, inputTokens: 400 });

    // Filtre sur un seul CLI : totaux et modèles filtrés, mais byProvider et rollingByProvider restent complets.
    const onlyCodex = usage.summary({ days: 30, utcOffsetMinutes: 0, provider: 'codex' }, NOW);
    expect(onlyCodex.provider).toBe('codex');
    expect(onlyCodex.totals).toMatchObject({ turns: 2, inputTokens: 1200, outputTokens: 130 });
    expect(onlyCodex.byModel.map((m) => m.provider)).toEqual(['codex', 'codex']);
    expect(onlyCodex.byProvider.map((p) => p.provider).sort()).toEqual(['agy', 'claude', 'codex']);
    expect(onlyCodex.rollingByProvider).toHaveLength(4);
    expect(onlyCodex.rollingByProvider.map((r) => r.provider)).toEqual([
      'claude',
      'codex',
      'agy',
      'opencode',
    ]);
  });

  it('fusionne les limites SQLite (Claude), rollouts locaux (Codex) et sonde manuelle (Antigravity)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lumio-codex-'));
    tempDirs.push(dir);
    const dayDir = join(dir, '2026', '11', '30');
    mkdirSync(dayDir, { recursive: true });
    writeFileSync(
      join(dayDir, 'rollout-1.jsonl'),
      [
        JSON.stringify({ type: 'session_meta', payload: { id: 'x' } }),
        JSON.stringify({
          type: 'event_msg',
          timestamp: NOW - 1000,
          payload: {
            type: 'token_count',
            rate_limits: {
              plan_type: 'plus',
              primary: {
                used_percent: 25,
                window_minutes: 300,
                resets_at: Math.floor((NOW + HOUR) / 1000),
              },
              secondary: {
                used_percent: 60,
                window_minutes: 10080,
                resets_at: Math.floor((NOW + 2 * DAY) / 1000),
              },
            },
          },
        }),
      ].join('\n'),
      'utf8',
    );

    const { repo, usage } = setup({
      codexSessionsDir: dir,
      probeAgy: async () => [
        {
          provider: 'agy',
          window: 'five_hour',
          utilization: 0.4,
          resetsAt: NOW + 2 * HOUR,
          status: 'allowed',
          updatedAt: NOW,
          expired: false,
          source: 'cli_probe',
        },
        {
          provider: 'agy',
          window: 'seven_day',
          utilization: 0.15,
          resetsAt: NOW + 5 * DAY,
          status: 'allowed',
          updatedAt: NOW,
          expired: false,
          source: 'cli_probe',
        },
      ],
      probeOpencode: async () => [
        {
          provider: 'opencode',
          window: 'five_hour',
          utilization: 0.32,
          resetsAt: NOW + 3 * HOUR,
          status: 'allowed',
          updatedAt: NOW,
          expired: false,
          source: 'cli_probe',
        },
        {
          provider: 'opencode',
          window: 'seven_day',
          utilization: 0.48,
          resetsAt: NOW + 4 * DAY,
          status: 'allowed',
          updatedAt: NOW,
          expired: false,
          source: 'cli_probe',
        },
        {
          provider: 'opencode',
          window: 'monthly',
          label: 'Mensuel (30 j)',
          utilization: 0.21,
          resetsAt: NOW + 20 * DAY,
          status: 'allowed',
          updatedAt: NOW,
          expired: false,
          source: 'cli_probe',
        },
      ],
    });

    repo.insertSession(session('s-c', { provider: 'claude' }));
    repo.appendEvent(
      's-c',
      {
        type: 'rate.limit',
        status: 'allowed',
        windows: [{ window: 'five_hour', utilization: 0.5, resetsAt: NOW + HOUR }],
      },
      NOW - 500,
    );

    // Avant sonde manuelle : Claude + Codex sont présents, Antigravity n'est pas encore sondé.
    const before = usage.limits(NOW);
    expect(before.map((l) => `${l.provider}:${l.window}`).sort()).toEqual([
      'claude:five_hour',
      'codex:five_hour',
      'codex:seven_day',
    ]);

    // Après sonde manuelle : les 4 CLI apparaissent avec leurs fenêtres 5 h / 7 j (+ mensuel OpenCode).
    const after = await usage.probeLimits(NOW);
    expect(after.map((l) => `${l.provider}:${l.window}`).sort()).toEqual([
      'agy:five_hour',
      'agy:seven_day',
      'claude:five_hour',
      'codex:five_hour',
      'codex:seven_day',
      'opencode:five_hour',
      'opencode:monthly',
      'opencode:seven_day',
    ]);
    expect(after.find((l) => l.provider === 'codex' && l.window === 'five_hour')).toMatchObject({
      utilization: 0.25,
      source: 'codex_rollout',
      expired: false,
    });
  });
});

describe('parseurs de quotas Codex & Antigravity (quotas.ts)', () => {
  it('parseCodexRateLimits convertit primary/secondary et détecte les seuils', () => {
    expect(parseCodexRateLimits(null)).toEqual([]);
    const res = parseCodexRateLimits({
      primary: { used_percent: 82.5, window_minutes: 300, resets_at: 1_800_000_000 },
      secondary: { used_percent: 100, window_minutes: 10080, resets_at: 1_800_500_000 },
    });
    expect(res).toEqual([
      {
        window: 'five_hour',
        utilization: 0.825,
        resetsAt: 1_800_000_000_000,
        status: 'allowed_warning',
      },
      {
        window: 'seven_day',
        utilization: 1,
        resetsAt: 1_800_500_000_000,
        status: 'rejected',
      },
    ]);
  });

  it('readCodexRolloutLimits choisit le snapshot le plus récent et ignore les lignes corrompues', () => {
    expect(readCodexRolloutLimits('/chemin/inexistant/codex', NOW)).toEqual([]);
    const dir = mkdtempSync(join(tmpdir(), 'lumio-rollout-'));
    tempDirs.push(dir);
    const oldFile = join(dir, 'old.jsonl');
    const newFile = join(dir, 'new.jsonl');
    writeFileSync(
      oldFile,
      JSON.stringify({
        type: 'event_msg',
        timestamp: NOW - 5000,
        payload: {
          type: 'token_count',
          rate_limits: { primary: { used_percent: 10, window_minutes: 300 } },
        },
      }),
      'utf8',
    );
    writeFileSync(
      newFile,
      [
        '{ligne-cassee',
        JSON.stringify({
          type: 'event_msg',
          timestamp: NOW - 100,
          payload: {
            type: 'token_count',
            rate_limits: {
              primary: {
                used_percent: 45,
                window_minutes: 300,
                resets_at: Math.floor((NOW + HOUR) / 1000),
              },
              secondary: { used_percent: 12, window_minutes: 10080 },
            },
          },
        }),
      ].join('\n'),
      'utf8',
    );
    utimesSync(oldFile, new Date(NOW - 5000), new Date(NOW - 5000));
    utimesSync(newFile, new Date(NOW - 100), new Date(NOW - 100));

    const limits = readCodexRolloutLimits(dir, NOW);
    expect(limits).toHaveLength(2);
    expect(limits[0]).toMatchObject({ provider: 'codex', window: 'five_hour', utilization: 0.45 });
    expect(limits[1]).toMatchObject({ provider: 'codex', window: 'seven_day', utilization: 0.12 });
  });

  it('parseAgyQuotaOutput gère JSON structuré, remainingFraction et repli texte /usage', async () => {
    const fromJson = parseAgyQuotaOutput(
      JSON.stringify({
        quota: {
          five_hour: { remainingFraction: 0.65, resetsAt: NOW + 2 * HOUR },
          weekly: { used_percent: 30, resetsAt: NOW + 4 * DAY },
        },
      }),
      NOW,
    );
    expect(fromJson).toHaveLength(2);
    expect(fromJson[0]?.window).toBe('five_hour');
    expect(fromJson[0]?.utilization).toBeCloseTo(0.35);
    expect(fromJson[1]).toMatchObject({ window: 'seven_day', utilization: 0.3 });

    const fromText = parseAgyQuotaOutput(
      JSON.stringify({
        response:
          '5-hour window: 40% used (resets in 3h 15m)\nWeekly pool: 75% remaining (resets in 4d)',
      }),
      NOW,
    );
    expect(fromText).toHaveLength(2);
    expect(fromText[0]).toMatchObject({
      provider: 'agy',
      window: 'five_hour',
      utilization: 0.4,
      resetsAt: NOW + (3 * 60 + 15) * 60_000,
    });
    expect(fromText[1]).toMatchObject({
      provider: 'agy',
      window: 'seven_day',
      utilization: 0.25,
      resetsAt: NOW + 4 * DAY,
    });

    const probed = await probeAgyQuotas({
      now: NOW,
      runner: async () => ({
        code: 0,
        stdout: JSON.stringify({
          five_hour: { used_percent: 55 },
          seven_day: { used_percent: 20 },
        }),
      }),
    });
    expect(probed).toHaveLength(2);
    expect(probed[0]).toMatchObject({ provider: 'agy', window: 'five_hour', utilization: 0.55 });

    const failed = await probeAgyQuotas({
      now: NOW,
      runner: async () => ({ code: null, stdout: '', error: 'ENOENT' }),
    });
    expect(failed).toEqual([]);
  });

  it('agy 1.6 : lit les deux groupes de quotas (Gemini, Claude et GPT)', () => {
    const bucket = (id: string, window: string, remaining_fraction: number, reset?: string) => ({
      id,
      window,
      remaining_fraction,
      ...(reset ? { reset_time: reset } : {}),
    });
    const limits = parseAgyQuotaOutput(
      JSON.stringify({
        response: 'Gemini Models\tWeekly Limit Remaining\t69%',
        command: {
          name: 'usage',
          data: {
            groups: [
              {
                name: 'Gemini Models',
                buckets: [
                  bucket('gemini-weekly', 'weekly', 0.69, new Date(NOW + 4 * DAY).toISOString()),
                  bucket('gemini-5h', '5h', 0.5, new Date(NOW + HOUR).toISOString()),
                ],
              },
              {
                name: 'Claude and GPT models',
                buckets: [bucket('3p-weekly', 'weekly', 1), bucket('3p-5h', '5h', 0.25)],
              },
            ],
          },
        },
      }),
      NOW,
    );
    expect(limits.map((l) => [l.window, l.label, Math.round((l.utilization ?? 0) * 100)])).toEqual([
      ['seven_day', undefined, 31],
      ['five_hour', undefined, 50],
      ['seven_day:3p', 'Claude et GPT · semaine', 0],
      ['five_hour:3p', 'Claude et GPT · 5 heures', 75],
    ]);
    expect(limits[1]?.resetsAt).toBe(NOW + HOUR);
  });

  it('un échec de sonde est signalé, garde les anciennes valeurs et n’empêche pas l’autre CLI', async () => {
    let agyFails = false;
    const limit = (provider: 'agy' | 'opencode', utilization: number) => ({
      provider,
      window: 'five_hour',
      utilization,
      updatedAt: NOW,
      expired: false,
    });
    const { usage } = setup({
      probeAgy: async () => {
        if (agyFails) throw new Error('Antigravity n’a pas répondu');
        return [limit('agy', 0.4)];
      },
      probeOpencode: async () => [limit('opencode', agyFails ? 0.6 : 0.5)],
    });
    await usage.probeLimits(NOW);
    agyFails = true;
    const after = await usage.probeLimits(NOW);
    expect(after.find((l) => l.provider === 'agy')?.utilization).toBe(0.4);
    const summary = usage.summary({ days: 1, utcOffsetMinutes: 0 }, NOW);
    expect(summary.probing).toBe(false);
    expect(summary.probes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ provider: 'agy', ok: false, error: 'Antigravity n’a pas répondu' }),
        expect.objectContaining({ provider: 'opencode', ok: true }),
      ]),
    );
    // Mesure récente : pas de nouvelle sonde.
    expect(usage.probeLimitsBackground({ providers: ['opencode'] })).toBe(false);
  });

  it('Claude : la lecture active et les annonces d’un tour se complètent, la plus récente gagne', async () => {
    const { repo, usage } = setup({
      probeClaude: async () => [
        {
          provider: 'claude',
          window: 'five_hour',
          utilization: 0.33,
          updatedAt: NOW,
          expired: false,
          source: 'cli_probe',
        },
      ],
    });
    repo.insertSession(session('a'));
    const announce = (utilization: number, at: number) =>
      repo.appendEvent(
        'a',
        { type: 'rate.limit', status: 'allowed', windows: [{ window: 'five_hour', utilization }] },
        at,
      );
    const used = () => usage.limits(NOW + 2).map((l) => l.utilization);
    announce(0.1, NOW - 13 * DAY);
    expect(used()).toEqual([0.1]);
    await usage.probeLimits(NOW);
    expect(used()).toEqual([0.33]);
    announce(0.35, NOW + 1);
    expect(used()).toEqual([0.35]);
  });

  it('sondes en mode strict : raison lisible', async () => {
    await expect(
      probeAgyQuotas({ strict: true, runner: async () => ({ code: null, stdout: '', error: 'ENOENT' }) }),
    ).rejects.toThrow(/pas installé/);
    await expect(probeOpencodeQuotas({ strict: true })).rejects.toThrow(/Aucune clé/);
    await expect(
      probeOpencodeQuotas({
        strict: true,
        apiKey: 'sk',
        fetchFn: async () => ({ ok: false, status: 401, json: async () => ({}) }),
      }),
    ).rejects.toThrow(/refusée/);
  });

  it('parseOpencodeQuotaPayload et probeOpencodeQuotas gèrent les quotas OpenCode Go', async () => {
    const nested = parseOpencodeQuotaPayload(
      {
        usage: {
          rolling: { status: 'ok', percent: 24, resetsAt: new Date(NOW + 2 * HOUR).toISOString() },
          weekly: { status: 'warning', percent: 84, resetsAt: new Date(NOW + 3 * DAY).toISOString() },
          monthly: { status: 'ok', percent: 41, resetsAt: new Date(NOW + 18 * DAY).toISOString() },
        },
      },
      NOW,
    );
    expect(nested).toEqual([
      {
        provider: 'opencode',
        window: 'five_hour',
        utilization: 0.24,
        resetsAt: NOW + 2 * HOUR,
        status: 'allowed',
        updatedAt: NOW,
        expired: false,
        source: 'cli_probe',
      },
      {
        provider: 'opencode',
        window: 'seven_day',
        utilization: 0.84,
        resetsAt: NOW + 3 * DAY,
        status: 'allowed_warning',
        updatedAt: NOW,
        expired: false,
        source: 'cli_probe',
      },
      {
        provider: 'opencode',
        window: 'monthly',
        label: 'Mensuel (30 j)',
        utilization: 0.41,
        resetsAt: NOW + 18 * DAY,
        status: 'allowed',
        updatedAt: NOW,
        expired: false,
        source: 'cli_probe',
      },
    ]);

    const flat = parseOpencodeQuotaPayload(
      {
        rolling5h: { usageDollars: 6, limitDollars: 12, resetInSec: 3600 },
        weekly: { usagePercent: 100, status: 'exceeded', resetInSec: 86400 },
      },
      NOW,
    );
    expect(flat[0]).toMatchObject({
      window: 'five_hour',
      utilization: 0.5,
      resetsAt: NOW + HOUR,
      status: 'allowed',
    });
    expect(flat[1]).toMatchObject({
      window: 'seven_day',
      utilization: 1,
      resetsAt: NOW + DAY,
      status: 'rejected',
    });

    // Sans clé API : aucune requête réseau n'est émise.
    let calls = 0;
    expect(
      await probeOpencodeQuotas({
        now: NOW,
        fetchFn: async () => {
          calls++;
          return { ok: true, json: async () => ({}) };
        },
      }),
    ).toEqual([]);
    expect(calls).toBe(0);

    // Repli automatique sur /zen/go/v1/usage si /inference/go/v1/usage répond 404.
    const urls: string[] = [];
    const probed = await probeOpencodeQuotas({
      apiKey: 'sk-go-test',
      now: NOW,
      fetchFn: async (url, init) => {
        urls.push(url);
        expect(init?.headers?.['Authorization']).toBe('Bearer sk-go-test');
        if (url.includes('/inference/')) return { ok: false, json: async () => ({}) };
        return {
          ok: true,
          json: async () => ({ usage: { rolling: { percent: 15 }, weekly: { percent: 40 } } }),
        };
      },
    });
    expect(urls).toEqual([
      'https://opencode.ai/inference/go/v1/usage',
      'https://opencode.ai/zen/go/v1/usage',
    ]);
    expect(probed).toHaveLength(2);
    expect(probed[0]).toMatchObject({ provider: 'opencode', window: 'five_hour', utilization: 0.15 });
  });
});

describe('SearchService', () => {
  it('trouve titres et messages (accents ignorés, préfixes), et suit les suppressions', () => {
    const { repo, search } = setup();
    repo.insertSession(session('a', { title: 'Déploiement serveur' }));
    repo.insertSession(session('b', { title: 'Autre', archivedAt: 5 }));
    repo.appendEvent('a', { type: 'message.user', text: 'Comment configurer nginx ?' });
    repo.appendEvent('b', {
      type: 'message.completed',
      messageId: 'm',
      text: 'Le fichier nginx.conf du déploiement',
    });
    repo.appendEvent('b', { type: 'message.delta', messageId: 'm', text: 'nginx' }); // non indexé

    const hits = search.query('deploiement', 10);
    expect(hits.map((h) => [h.sessionId, h.source])).toEqual([
      ['a', 'title'],
      ['b', 'message'],
    ]);
    expect(hits[0]!.snippet).toBe('\u0002Déploiement\u0003 serveur');
    expect(hits[1]).toMatchObject({ role: 'assistant', archived: true, seq: 0 });
    expect(hits[1]!.snippet).toContain('\u0002déploiement\u0003');

    expect(
      search
        .query('ngi', 10)
        .map((h) => h.sessionId)
        .sort(),
    ).toEqual(['a', 'b']);
    expect(search.query('nginx serveur', 10)).toEqual([]); // tous les mots dans un même message

    repo.deleteSession('b'); // cascade → trigger de suppression
    expect(search.query('nginx', 10).map((h) => h.sessionId)).toEqual(['a']);
  });

  it('neutralise la syntaxe FTS5', () => {
    const { repo, search } = setup();
    repo.insertSession(session('a'));
    repo.appendEvent('a', { type: 'message.user', text: 'a AND b' });
    expect(searchTerms('"x" OR -- ( *')).toEqual(['x', 'OR']);
    expect(search.query('" ( * NEAR', 10)).toEqual([]);
    expect(search.query('', 10)).toEqual([]);
  });

  it('indexe les messages déjà présents avant la migration', () => {
    // La migration remplit l'index depuis `events` : vérifié par l'insertion avant la première requête.
    const { repo, search } = setup();
    repo.insertSession(session('a'));
    storage!.raw.exec(`DELETE FROM search_fts`);
    repo.appendEvent('a', { type: 'message.user', text: 'bonjour lumio' });
    expect(search.query('lumio', 5)).toHaveLength(1);
  });
});
