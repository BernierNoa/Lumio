import { AppSettings, DEFAULT_SETTINGS, type AgentEvent } from '@lumio/protocol';
import { describe, expect, it } from 'vitest';
import type { AdapterStartOptions, AgentAdapter } from '../src/adapter';
import { CLAUDE_CAPABILITIES, CODEX_CAPABILITIES } from '../src/adapter';
import { agyErrorSignature } from '../src/adapters/agy';
import { AgentService } from '../src/agents';
import { detectImageMime } from '../src/browser/mcp-server';
import {
  compactStagedDiff,
  fastCommitModel,
  isNoisyDiffPath,
  suggestCommitMessage,
} from '../src/commit-message';
import { SessionManager } from '../src/session-manager';
import { openStorage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import {
  buildTranscriptForSummary,
  fallbackExtractiveSummary,
  formatCompactedContext,
} from '../src/summarize';

describe('Vague 1 — économie de tokens (@lumio/core)', () => {
  it('filtre lockfiles et fichiers générés puis tronque les gros diffs dans compactStagedDiff', () => {
    expect(isNoisyDiffPath('pnpm-lock.yaml')).toBe(true);
    expect(isNoisyDiffPath('apps/desktop/dist/bundle.min.js')).toBe(true);
    expect(isNoisyDiffPath('graphify-out/graph.json')).toBe(true);
    expect(isNoisyDiffPath('packages/core/src/commit-message.ts')).toBe(false);

    const raw = [
      'diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml\n' + '+ligne\n'.repeat(500),
      'diff --git a/src/app.ts b/src/app.ts\n+export const ok = true;\n',
      'diff --git a/graphify-out/graph.json b/graphify-out/graph.json\n+{"nodes":[]}\n',
    ].join('');

    const compact = compactStagedDiff(raw, 400);
    expect(compact).toContain('[fichier généré ou verrouillage omis : pnpm-lock.yaml]');
    expect(compact).toContain('[fichier généré ou verrouillage omis : graphify-out/graph.json]');
    expect(compact).toContain('+export const ok = true;');
    expect(compact).not.toContain('+ligne\n+ligne');

    const huge = `diff --git a/src/big.ts b/src/big.ts\n${'+x'.repeat(2000)}\n`;
    const truncated = compactStagedDiff(huge, 300);
    expect(truncated.length).toBeLessThan(400);
    expect(truncated).toContain('diff tronqué');
  });

  it('fastCommitModel choisit le modèle léger de chaque moteur', () => {
    expect(fastCommitModel('claude')).toBe('claude-haiku-5-5');
    expect(fastCommitModel('codex')).toBe('gpt-5.4-mini');
    expect(fastCommitModel('agy')).toBe('gemini-3.8-flash-low');
    expect(fastCommitModel('ollama')).toBeUndefined();
    expect(fastCommitModel('fake')).toBeUndefined();
  });

  it('suggestCommitMessage passe effort=low, modèle rapide et diff compacté', async () => {
    let seenOpts: AdapterStartOptions | undefined;
    let seenPrompt = '';
    const stubAdapter: AgentAdapter = {
      engine: 'claude',
      capabilities: CLAUDE_CAPABILITIES,
      start(opts, sink) {
        seenOpts = opts;
        return {
          send(text) {
            seenPrompt = text;
            sink.emit({ type: 'message.completed', messageId: 'm1', text: 'feat: test' });
            sink.emit({ type: 'turn.completed', reason: 'completed', durationMs: 5 });
          },
          interrupt: async () => undefined,
          setMode: async () => undefined,
          setModel: async () => undefined,
          respondPermission: () => undefined,
          close: async () => undefined,
        };
      },
    };
    const msg = await suggestCommitMessage(
      stubAdapter,
      '/repo',
      'diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml\n+huge\ndiff --git a/src/a.ts b/src/a.ts\n+const x = 1;\n',
    );
    expect(msg).toBe('feat: test');
    expect(seenOpts?.effort).toBe('low');
    expect(seenOpts?.model).toBe('claude-haiku-5-5');
    expect(seenOpts?.restrictTools).toBe(true);
    expect(seenPrompt).toContain('fichier généré ou verrouillage omis : pnpm-lock.yaml');
    expect(seenPrompt).toContain('+const x = 1;');
  });

  it('detectImageMime distingue JPEG et PNG depuis base64', () => {
    const jpegB64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64');
    const pngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
    expect(detectImageMime(jpegB64)).toBe('image/jpeg');
    expect(detectImageMime(pngB64)).toBe('image/png');
  });

  it('agyErrorSignature normalise outil et message pour dédupliquer les relances', () => {
    expect(agyErrorSignature(' Run_Command ', 'Permission Denied ')).toBe(
      agyErrorSignature('run_command', 'permission denied'),
    );
    expect(agyErrorSignature('run_command', 'a').length).toBeLessThan(150);
  });

  it('AppSettings valide defaultChatEffort et defaultCodeEffort', () => {
    expect(DEFAULT_SETTINGS.defaultChatEffort).toBeNull();
    expect(DEFAULT_SETTINGS.defaultCodeEffort).toBeNull();
    const parsed = AppSettings.parse({
      ...DEFAULT_SETTINGS,
      defaultChatEffort: 'low',
      defaultCodeEffort: 'medium',
      autoCompactRatio: 0.7,
    });
    expect(parsed.defaultChatEffort).toBe('low');
    expect(parsed.defaultCodeEffort).toBe('medium');
    expect(parsed.autoCompactRatio).toBe(0.7);
  });
});

describe('Vague 2 — compaction universelle, auto-compaction, continuation fraîche, cron léger et outils par session', () => {
  function makeEchoAdapter(
    engine: 'claude' | 'codex',
    opts: { contextTokens?: number; contextWindow?: number; summaryText?: string } = {},
  ) {
    const starts: AdapterStartOptions[] = [];
    const sent: string[] = [];
    const adapter: AgentAdapter = {
      engine,
      capabilities: engine === 'claude' ? CLAUDE_CAPABILITIES : CODEX_CAPABILITIES,
      start(startOpts, sink) {
        starts.push(startOpts);
        sink.setEngineSessionId(`${engine}-sess-${starts.length}`);
        return {
          send(text) {
            sent.push(text);
            const isSummaryPrompt = text.startsWith('Résume cette conversation');
            sink.emit({
              type: 'message.completed',
              messageId: `m-${sent.length}`,
              text: isSummaryPrompt
                ? (opts.summaryText ?? 'Résumé synthétique court.')
                : `Réponse: ${text.slice(0, 40)}`,
            });
            sink.emit({
              type: 'turn.completed',
              reason: 'completed',
              durationMs: 10,
              ...(isSummaryPrompt
                ? {}
                : {
                    contextTokens: opts.contextTokens ?? 40_000,
                    contextWindow: opts.contextWindow ?? 200_000,
                  }),
            });
          },
          interrupt: async () => undefined,
          setMode: async () => undefined,
          setModel: async () => undefined,
          respondPermission: () => undefined,
          close: async () => undefined,
        };
      },
    };
    return { adapter, starts, sent };
  }

  it('buildTranscriptForSummary et fallbackExtractiveSummary respectent la dernière compaction', () => {
    const ev = (seq: number, type: AgentEvent['type'], rest: Record<string, unknown>): AgentEvent =>
      ({ type, sessionId: 's', seq, ts: seq, ...rest }) as unknown as AgentEvent;
    const events: AgentEvent[] = [
      ev(0, 'message.user', { text: 'Ancien message avant compaction' }),
      ev(1, 'context.compacted', { trigger: 'manual', preTokens: 10_000, postTokens: 1000 }),
      ev(2, 'message.user', { text: 'Nouveau sujet post-compaction' }),
      ev(3, 'tool.call', { id: 't1', name: 'Edit', input: { file_path: '/repo/src/a.ts' } }),
      ev(4, 'message.completed', { messageId: 'm1', text: 'Modification appliquée.' }),
    ];
    const tr = buildTranscriptForSummary(events);
    expect(tr).not.toContain('Ancien message');
    expect(tr).toContain('Nouveau sujet post-compaction');
    expect(tr).toContain('/repo/src/a.ts');

    const fb = fallbackExtractiveSummary(events);
    expect(fb).toContain('Fichiers modifiés : /repo/src/a.ts');
    expect(formatCompactedContext('Point clé')).toContain('<conversation_summary>');
  });

  it('compaction universelle sur Codex : résume, réinitialise engineSessionId et injecte le résumé au tour suivant', async () => {
    const storage = openStorage(':memory:');
    try {
      const repo = new Repo(storage.db);
      const { adapter, sent } = makeEchoAdapter('codex', {
        contextTokens: 50_000,
        summaryText: 'Objectif: migrer API. Décision: REST.',
      });
      const mgr = new SessionManager(repo, { codex: adapter });
      const s = mgr.create({
        kind: 'chat',
        provider: 'codex',
        engine: 'codex',
        permissionMode: 'default',
      });
      mgr.send(s.id, 'Aide-moi à migrer API');
      expect(repo.getSession(s.id)?.engineSessionId).toBe('codex-sess-1');

      await mgr.compact(s.id);
      expect(repo.getSession(s.id)?.engineSessionId).toBeNull();
      expect(repo.getCompactedSummary(s.id)).toContain('migrer API');
      const compacted = repo.replay(s.id).find((e) => e.type === 'context.compacted');
      expect(compacted).toMatchObject({
        type: 'context.compacted',
        trigger: 'manual',
        preTokens: 50_000,
      });

      // Au prochain tour, le résumé est préfixé sur Codex.
      mgr.send(s.id, 'On passe aux tests');
      expect(sent.at(-1)).toContain('<conversation_summary>');
      expect(sent.at(-1)).toContain('migrer API');
      expect(sent.at(-1)).toContain('On passe aux tests');
      await mgr.shutdown();
    } finally {
      storage.close();
    }
  });

  it('auto-compaction se déclenche automatiquement lorsque le ratio atteint le seuil configuré', async () => {
    const storage = openStorage(':memory:');
    try {
      const repo = new Repo(storage.db);
      const { adapter } = makeEchoAdapter('codex', {
        contextTokens: 150_000,
        contextWindow: 200_000,
        summaryText: 'Résumé auto.',
      });
      const mgr = new SessionManager(repo, { codex: adapter }, undefined, {
        autoCompactRatio: () => 0.7,
      });
      const s = mgr.create({
        kind: 'chat',
        provider: 'codex',
        engine: 'codex',
        permissionMode: 'default',
      });
      mgr.send(s.id, 'Gros travail');
      // L'auto-compaction tourne en asynchrone juste après `turn.completed`.
      await new Promise((r) => setTimeout(r, 30));
      const compacted = repo.replay(s.id).find((e) => e.type === 'context.compacted');
      expect(compacted).toMatchObject({
        type: 'context.compacted',
        trigger: 'auto',
        preTokens: 150_000,
      });
      expect(repo.getCompactedSummary(s.id)).toBe('Résumé auto.');
      await mgr.shutdown();
    } finally {
      storage.close();
    }
  });

  it('continueFresh crée une nouvelle session avec le résumé et conserve les options outils', async () => {
    const storage = openStorage(':memory:');
    try {
      const repo = new Repo(storage.db);
      const { adapter, starts } = makeEchoAdapter('claude', {
        contextTokens: 60_000,
        summaryText: 'Suite prête.',
      });
      const mgr = new SessionManager(repo, { claude: adapter });
      const src = mgr.create({
        kind: 'chat',
        provider: 'claude',
        engine: 'claude',
        permissionMode: 'default',
        toolsEnabled: false,
        browserEnabled: false,
        title: 'Refacto',
      });
      mgr.send(src.id, 'Planifie la refacto');

      const { session: next, summary } = await mgr.continueFresh(src.id);
      expect(next.id).not.toBe(src.id);
      expect(next.title).toBe('Refacto (suite)');
      expect(next.toolsEnabled).toBe(false);
      expect(next.browserEnabled).toBe(false);
      expect(summary).toBe('Suite prête.');
      expect(repo.replay(next.id).some((e) => e.type === 'context.compacted')).toBe(true);

      // Le prochain message sur la nouvelle session injecte le résumé en systemPromptAppend (Claude).
      mgr.send(next.id, 'Continue');
      expect(starts.at(-1)?.systemPromptAppend).toContain('Suite prête.');

      // setTools met à jour les surcharges par session.
      const updated = await mgr.setTools(next.id, { toolsEnabled: true, browserEnabled: true });
      expect(updated.toolsEnabled).toBe(true);
      expect(updated.browserEnabled).toBe(true);
      await mgr.shutdown();
    } finally {
      storage.close();
    }
  });

  it('AgentService (freshSessionOnCron) réinitialise le contexte moteur sur exécution planifiée', async () => {
    const storage = openStorage(':memory:');
    try {
      const repo = new Repo(storage.db);
      const { adapter, starts } = makeEchoAdapter('claude', { contextTokens: 45_000 });
      const mgr = new SessionManager(repo, { claude: adapter });
      const agents = new AgentService(storage.db, mgr, { engineFor: () => 'claude' });
      const agent = agents.create({
        name: 'Veille',
        role: 'Veilleur',
        instructions: '',
        mission: 'Faire le point.',
        context: '',
        provider: 'claude',
        model: null,
        effort: null,
        mcp: false,
        talk: false,
        projectId: null,
        schedule: '0 8 * * *',
        scheduleEnabled: true,
        freshSessionOnCron: true,
      });

      // 1er run manuel → crée la session et pose engineSessionId.
      const first = await agents.run(agent.id, 'manual');
      expect(repo.getSession(first.session.id)?.engineSessionId).toBe('claude-sess-1');

      // 2e run planifié (cron) → repart d'un contexte moteur neuf avec uniquement le dernier rapport.
      await agents.run(agent.id, 'schedule');
      const events = repo.replay(first.session.id);
      expect(events.some((e) => e.type === 'context.compacted' && e.trigger === 'auto')).toBe(true);
      expect(starts.at(-1)?.resume).toBeNull();
      expect(starts.at(-1)?.systemPromptAppend).toContain('Dernier compte rendu précédent');
      await mgr.shutdown();
    } finally {
      storage.close();
    }
  });
});
