import {
  DEFAULT_MODELS_BY_PROVIDER,
  type AppSettings,
  type Provider,
  type ProviderModelInfo,
  type ProviderStatus,
} from '@lumio/protocol';
import { execFile } from 'node:child_process';
import { CAPABILITIES_BY_PROVIDER } from './adapter';
import { checkClaude, type Runner } from './claude-check';

const run: Runner = (file, args, timeoutMs) =>
  new Promise((resolve) => {
    const env = { ...process.env };
    delete env['ANTHROPIC_API_KEY'];
    delete env['ANTHROPIC_AUTH_TOKEN'];
    delete env['OPENAI_API_KEY'];
    delete env['GEMINI_API_KEY'];
    delete env['GOOGLE_API_KEY'];
    execFile(file, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 512 * 1024, env }, (err, stdout) => {
      const code = (err as { code?: unknown } | null)?.code;
      resolve({
        stdout: String(stdout),
        code: err ? (typeof code === 'number' ? code : null) : 0,
        ...(err ? { error: (err as { code?: string }).code ?? err.message } : {}),
      });
    });
  });

export function parseAgyModels(stdout: string): ProviderModelInfo[] {
  const models: ProviderModelInfo[] = [];
  for (const raw of stdout.split('\n')) {
    const line = raw.trim();
    if (!line || !line.includes('\t')) continue;
    const [id, ...rest] = line.split('\t');
    const cleanId = id?.trim();
    const label = rest.join('\t').trim() || cleanId;
    if (cleanId && label) models.push({ id: cleanId, label });
  }
  return models;
}

export function staticModelsFor(provider: Provider, settings?: AppSettings): ProviderModelInfo[] {
  const configured = settings?.customModels?.[provider];
  if (configured && configured.length > 0) {
    const defaults = new Map(DEFAULT_MODELS_BY_PROVIDER[provider].map((m) => [m.id, m.label]));
    return configured.map((id) => ({ id, label: defaults.get(id) ?? id }));
  }
  return [...DEFAULT_MODELS_BY_PROVIDER[provider]];
}

export interface ProviderCheckOptions {
  runner?: Runner;
  timeoutMs?: number;
  settings?: AppSettings;
  claudeCheck?: () => Promise<{ state: ProviderStatus['state']; version?: string; message?: string }>;
  codexBinary?: string;
  agyBinary?: string;
}

/** Vérifie Codex CLI via `codex --version` et `codex login status` (aucun jeton lu). */
export async function checkCodex(opts: ProviderCheckOptions = {}): Promise<ProviderStatus> {
  const runner = opts.runner ?? run;
  const binary = opts.codexBinary ?? process.env['LUMIO_CODEX_BIN'] ?? 'codex';
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const models = staticModelsFor('codex', opts.settings);
  const base = {
    provider: 'codex' as const,
    loginCommand: 'codex login',
    capabilities: CAPABILITIES_BY_PROVIDER.codex,
    models,
  };

  const version = await runner(binary, ['--version'], timeoutMs);
  if (version.error === 'ENOENT') {
    return { ...base, state: 'not_found', message: 'Codex CLI introuvable : installe @openai/codex.' };
  }
  const v = /\d+\.\d+\.\d+/.exec(version.stdout)?.[0];
  const status = await runner(binary, ['login', 'status'], timeoutMs);
  if (status.error === 'ENOENT') {
    return { ...base, state: 'not_found', ...(v ? { version: v } : {}) };
  }
  if (status.code === 0 && /\blogged in\b/i.test(status.stdout) && !/not logged in/i.test(status.stdout)) {
    return { ...base, state: 'ok', ...(v ? { version: v } : {}) };
  }
  if (status.code !== 0 && /not logged in|login/i.test(status.stdout + (status.error ?? ''))) {
    return {
      ...base,
      state: 'not_logged_in',
      ...(v ? { version: v } : {}),
      message: 'Connecte ton compte ChatGPT avec `codex login`.',
    };
  }
  return {
    ...base,
    state: status.code === 0 ? 'not_logged_in' : 'error',
    ...(v ? { version: v } : {}),
    message: 'Connexion Codex CLI non détectée : lance `codex login`.',
  };
}

/** Vérifie Antigravity CLI (`agy`) via `agy --version` et `agy models` (aucun jeton lu). */
export async function checkAgy(opts: ProviderCheckOptions = {}): Promise<ProviderStatus> {
  const runner = opts.runner ?? run;
  const binary = opts.agyBinary ?? process.env['LUMIO_AGY_BIN'] ?? 'agy';
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const fallbackModels = staticModelsFor('agy', opts.settings);
  const base = {
    provider: 'agy' as const,
    loginCommand: 'agy',
    capabilities: CAPABILITIES_BY_PROVIDER.agy,
  };

  const version = await runner(binary, ['--version'], timeoutMs);
  if (version.error === 'ENOENT') {
    return {
      ...base,
      state: 'not_found',
      models: fallbackModels,
      message: 'Antigravity CLI (agy) introuvable.',
    };
  }
  const v = /\d+\.\d+\.\d+/.exec(version.stdout)?.[0];
  const modelsRes = await runner(binary, ['models'], timeoutMs);
  const parsed = parseAgyModels(modelsRes.stdout);
  if (modelsRes.code === 0 && parsed.length > 0) {
    return { ...base, state: 'ok', ...(v ? { version: v } : {}), models: parsed };
  }
  const combined = `${modelsRes.stdout} ${modelsRes.error ?? ''}`;
  if (/login|auth|unauthenticated|sign in|credential/i.test(combined)) {
    return {
      ...base,
      state: 'not_logged_in',
      ...(v ? { version: v } : {}),
      models: fallbackModels,
      message: 'Connecte ton compte Google en lançant `agy` dans un terminal.',
    };
  }
  return {
    ...base,
    state: 'error',
    ...(v ? { version: v } : {}),
    models: fallbackModels,
    message: 'Impossible de vérifier la connexion Antigravity CLI.',
  };
}

export async function checkAllProviders(opts: ProviderCheckOptions = {}): Promise<ProviderStatus[]> {
  const [claudeRaw, codex, agy] = await Promise.all([
    opts.claudeCheck ? opts.claudeCheck() : checkClaude({ ...(opts.runner ? { runner: opts.runner } : {}) }),
    checkCodex(opts),
    checkAgy(opts),
  ]);
  const claude: ProviderStatus = {
    provider: 'claude',
    state: claudeRaw.state,
    ...(claudeRaw.version ? { version: claudeRaw.version } : {}),
    ...(claudeRaw.message ? { message: claudeRaw.message } : {}),
    loginCommand: 'claude login',
    capabilities: CAPABILITIES_BY_PROVIDER.claude,
    models: staticModelsFor('claude', opts.settings),
  };
  return [claude, codex, agy];
}

export async function listProviderModels(
  provider: Provider,
  opts: ProviderCheckOptions = {},
): Promise<{ models: ProviderModelInfo[]; dynamic: boolean }> {
  if (provider === 'agy') {
    const status = await checkAgy(opts);
    return { models: status.models, dynamic: status.state === 'ok' };
  }
  return { models: staticModelsFor(provider, opts.settings), dynamic: false };
}
