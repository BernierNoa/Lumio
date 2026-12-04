import { AppSettings, DEFAULT_SETTINGS } from '@lumio/protocol';
import { describe, expect, it } from 'vitest';
import type { AdapterStartOptions, AgentAdapter } from '../src/adapter';
import { CLAUDE_CAPABILITIES } from '../src/adapter';
import { agyErrorSignature } from '../src/adapters/agy';
import { detectImageMime } from '../src/browser/mcp-server';
import {
  compactStagedDiff,
  fastCommitModel,
  isNoisyDiffPath,
  suggestCommitMessage,
} from '../src/commit-message';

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
    });
    expect(parsed.defaultChatEffort).toBe('low');
    expect(parsed.defaultCodeEffort).toBe('medium');
  });
});
