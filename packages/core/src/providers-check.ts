import {
  customModelsFor,
  DEFAULT_MODELS_BY_PROVIDER,
  EFFORT_ORDER,
  type AppSettings,
  type Effort,
  type ModelTier,
  type Provider,
  type ProviderModelInfo,
  type ProviderStatus,
} from '@lumio/protocol';
import { execFile } from 'node:child_process';
import { CAPABILITIES_BY_PROVIDER } from './adapter';
import { normalizeOllamaUrl, type OllamaFetch } from './adapters/ollama';
import { checkClaude, type Runner } from './claude-check';
import { cliProbeLimit, lowerPriority } from './process-utils';

const run: Runner = (file, args, timeoutMs, extraEnv) =>
  cliProbeLimit(
    () =>
      new Promise((resolve) => {
        const env = { ...process.env };
        delete env['ANTHROPIC_API_KEY'];
        delete env['ANTHROPIC_AUTH_TOKEN'];
        delete env['OPENAI_API_KEY'];
        delete env['GEMINI_API_KEY'];
        delete env['GOOGLE_API_KEY'];
        delete env['DEEPSEEK_API_KEY'];
        Object.assign(env, extraEnv);
        try {
          const child = execFile(
            file,
            args,
            { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024, env },
            (err, stdout) => {
              const code = (err as { code?: unknown } | null)?.code;
              resolve({
                stdout: String(stdout),
                code: err ? (typeof code === 'number' ? code : null) : 0,
                ...(err ? { error: (err as { code?: string }).code ?? err.message } : {}),
              });
            },
          );
          lowerPriority(child.pid, 15);
        } catch (e) {
          // Windows : un binaire invalide fait lever `spawn` de façon synchrone.
          resolve({
            stdout: '',
            code: null,
            error: (e as { code?: string }).code ?? (e instanceof Error ? e.message : String(e)),
          });
        }
      }),
  );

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
  const configured = customModelsFor(provider, settings);
  if (configured) {
    const defaults = new Map(DEFAULT_MODELS_BY_PROVIDER[provider].map((m) => [m.id, m.label]));
    return configured.map((id) => ({ id, label: defaults.get(id) ?? id }));
  }
  return [...DEFAULT_MODELS_BY_PROVIDER[provider]];
}

export function parseOllamaTags(payload: unknown): ProviderModelInfo[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
  const rawModels = (payload as { models?: unknown }).models;
  if (!Array.isArray(rawModels)) return [];
  const out: ProviderModelInfo[] = [];
  const seen = new Set<string>();
  for (const item of rawModels) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as {
      name?: unknown;
      model?: unknown;
      details?: { parameter_size?: unknown };
    };
    const id =
      typeof obj.name === 'string' && obj.name.trim()
        ? obj.name.trim()
        : typeof obj.model === 'string' && obj.model.trim()
          ? obj.model.trim()
          : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const param =
      typeof obj.details?.parameter_size === 'string' && obj.details.parameter_size.trim()
        ? obj.details.parameter_size.trim()
        : '';
    const displayBase = id.endsWith(':latest') ? id.slice(0, -':latest'.length) : id;
    const label = param ? `${displayBase} (${param})` : displayBase;
    out.push({ id, label });
  }
  return out;
}

export interface ProviderCheckOptions {
  runner?: Runner;
  timeoutMs?: number;
  settings?: AppSettings;
  claudeCheck?: () => Promise<{
    state: ProviderStatus['state'];
    version?: string;
    message?: string;
  }>;
  /** Liste des modèles annoncés par le CLI Claude (absente : liste statique). */
  claudeModels?: () => Promise<ProviderModelInfo[]>;
  codexBinary?: string;
  agyBinary?: string;
  /** Binaire OpenCode (défaut : installation gérée par Lumio, sinon `opencode` du PATH). */
  opencodeBinary?: string;
  /** Une clé API OpenCode / OpenCode Go facultative est-elle enregistrée ? */
  hasOpencodeKey?: boolean;
  opencodeEnv?: Record<string, string>;
  /** Une clé API DeepSeek est-elle enregistrée ? Sa valeur passe par `deepseekEnv`, jamais par le statut. */
  hasDeepseekKey?: boolean;
  deepseekEnv?: Record<string, string>;
  /** Inclure Ollama local dans `checkAllProviders` (faux en mode `--server` et par défaut en tests isolés). */
  includeOllama?: boolean;
  /** Adresse Ollama explicite (défaut : `settings.ollamaUrl` ou `http://127.0.0.1:11434`). */
  ollamaUrl?: string;
  /** `fetch` injectable pour tester `checkOllama` sans réseau. */
  fetchFn?: OllamaFetch;
  /** Résultat pré-calculé de `opencode --version` (évite de le lancer 2 fois entre OpenCode et DeepSeek). */
  opencodeVersion?: Promise<{ stdout: string; code: number | null; error?: string }>;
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
    canInstall: false,
    needsKey: false,
    hasKey: false,
    models,
  };

  const version = await runner(binary, ['--version'], timeoutMs);
  if (version.error === 'ENOENT') {
    return {
      ...base,
      state: 'not_found',
      message: 'Codex CLI introuvable : installe @openai/codex.',
    };
  }
  const v = /\d+\.\d+\.\d+/.exec(version.stdout)?.[0];
  const status = await runner(binary, ['login', 'status'], timeoutMs);
  if (status.error === 'ENOENT') {
    return { ...base, state: 'not_found', ...(v ? { version: v } : {}) };
  }
  if (
    status.code === 0 &&
    /\blogged in\b/i.test(status.stdout) &&
    !/not logged in/i.test(status.stdout)
  ) {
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
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const fallbackModels = staticModelsFor('agy', opts.settings);
  const base = {
    provider: 'agy' as const,
    loginCommand: 'agy',
    capabilities: CAPABILITIES_BY_PROVIDER.agy,
    canInstall: false,
    needsKey: false,
    hasKey: false,
  };

  const [version, modelsRes] = await Promise.all([
    runner(binary, ['--version'], timeoutMs),
    runner(binary, ['models'], timeoutMs),
  ]);
  if (version.error === 'ENOENT') {
    return {
      ...base,
      state: 'not_found',
      models: fallbackModels,
      message: 'Antigravity CLI (agy) introuvable.',
    };
  }
  const v = /\d+\.\d+\.\d+/.exec(version.stdout)?.[0];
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

/** Vérifie le serveur Ollama local (`GET /api/version` et `GET /api/tags`). Uniquement en local, jamais sur `--server`. */
export async function checkOllama(opts: ProviderCheckOptions = {}): Promise<ProviderStatus> {
  const fetchFn = opts.fetchFn ?? fetch;
  const baseUrl = normalizeOllamaUrl(opts.ollamaUrl ?? opts.settings?.ollamaUrl);
  const timeoutMs = opts.timeoutMs ?? 4_000;
  const fallbackModels = staticModelsFor('ollama', opts.settings);
  const base = {
    provider: 'ollama' as const,
    loginCommand: 'ollama serve',
    capabilities: CAPABILITIES_BY_PROVIDER.ollama,
    canInstall: false,
    needsKey: false,
    hasKey: false,
  };

  const fetchJson = async (path: string): Promise<{ ok: boolean; data?: unknown }> => {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      const res = await fetchFn(`${baseUrl}${path}`, { signal: abort.signal });
      if (!res.ok) return { ok: false };
      return { ok: true, data: (await res.json()) as unknown };
    } catch {
      return { ok: false };
    } finally {
      clearTimeout(timer);
    }
  };

  const [verRes, tagsRes] = await Promise.all([fetchJson('/api/version'), fetchJson('/api/tags')]);
  if (!tagsRes.ok && !verRes.ok) {
    return {
      ...base,
      state: 'not_found',
      models: fallbackModels,
      message: `Ollama introuvable sur ${baseUrl} : lance \`ollama serve\`.`,
    };
  }
  const versionObj =
    verRes.ok && verRes.data && typeof verRes.data === 'object'
      ? (verRes.data as { version?: unknown })
      : undefined;
  const v = typeof versionObj?.version === 'string' ? versionObj.version.trim() : undefined;
  const models = tagsRes.ok ? parseOllamaTags(tagsRes.data) : [];
  if (models.length > 0) {
    return { ...base, state: 'ok', ...(v ? { version: v } : {}), models };
  }
  return {
    ...base,
    state: 'error',
    ...(v ? { version: v } : {}),
    models: fallbackModels,
    message: 'Ollama est démarré mais aucun modèle n’est installé : lance `ollama pull llama3.2`.',
  };
}

const EFFORT_SET = new Set<string>(EFFORT_ORDER);

const MODEL_BRAND_MAP: Record<string, string> = {
  gpt: 'GPT',
  glm: 'GLM',
  vl: 'VL',
  ai: 'AI',
  deepseek: 'DeepSeek',
  mimo: 'MiMo',
  minimax: 'MiniMax',
  qwen: 'Qwen',
  claude: 'Claude',
  gemini: 'Gemini',
  grok: 'Grok',
  kimi: 'Kimi',
  subq: 'SubQ',
  hy3: 'Hy3',
  hy4: 'Hy4',
  longcat: 'LongCat',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  openrouter: 'OpenRouter',
  xai: 'xAI',
  mistral: 'Mistral',
};

const TIER_ORDER: Record<ModelTier, number> = { go: 0, free: 1, other: 2, api: 3 };

function formatOpencodeProviderLabel(prefix: string): string {
  const lower = prefix.toLowerCase();
  return MODEL_BRAND_MAP[lower] ?? prefix.charAt(0).toUpperCase() + prefix.slice(1);
}

/** Transforme un slug brut (`deepseek-v4.1-flash-free`) en nom lisible (`DeepSeek V4.1 Flash`). */
function humanizeModelSlug(slug: string, stripFree: boolean): string {
  const clean = stripFree ? slug.replace(/-free$/i, '') : slug;
  const parts = clean.split(/[-_]+/).filter(Boolean);
  if (parts.length === 0) return slug;
  return parts
    .map((part) => {
      const lower = part.toLowerCase();
      if (MODEL_BRAND_MAP[lower]) return MODEL_BRAND_MAP[lower];
      if (/^v\d/.test(lower)) return `V${part.slice(1)}`;
      if (/^\d/.test(part)) return part;
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(' ');
}

function cleanOpencodeLabel(name: string, tier: ModelTier): string {
  let out = name.trim();
  if (tier === 'free') {
    out = out.replace(/\s*\bfree\b\s*$/i, '').trim() || out;
  }
  out = out.replace(/\bflash\b/g, 'Flash').replace(/\bpreview\b/g, 'Preview');
  return out;
}

function extractBalancedJson(
  lines: readonly string[],
  startIndex: number,
): {
  parsed: Record<string, unknown> | null;
  nextIndex: number;
} {
  let depth = 0;
  let inString = false;
  let escaped = false;
  const chunks: string[] = [];
  for (let i = startIndex; i < lines.length; i++) {
    const line = lines[i]!;
    chunks.push(line);
    for (let j = 0; j < line.length; j++) {
      const ch = line[j]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
      } else if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          try {
            const raw: unknown = JSON.parse(chunks.join('\n'));
            return {
              parsed:
                typeof raw === 'object' && raw !== null && !Array.isArray(raw)
                  ? (raw as Record<string, unknown>)
                  : null,
              nextIndex: i + 1,
            };
          } catch {
            return { parsed: null, nextIndex: i + 1 };
          }
        }
      }
    }
  }
  return { parsed: null, nextIndex: startIndex + 1 };
}

function inferOpencodeTier(
  prefix: string,
  slug: string,
  meta: Record<string, unknown> | null,
): ModelTier {
  if (prefix === 'opencode-go') return 'go';
  if (prefix === 'opencode') {
    const cost = meta?.['cost'];
    if (typeof cost === 'object' && cost !== null && !Array.isArray(cost)) {
      const c = cost as Record<string, unknown>;
      if (typeof c['input'] === 'number' && typeof c['output'] === 'number') {
        return c['input'] === 0 && c['output'] === 0 ? 'free' : 'api';
      }
    }
    return /-free$/i.test(slug) || slug === 'big-pickle' ? 'free' : 'api';
  }
  return 'other';
}

function extractOpencodeEfforts(meta: Record<string, unknown> | null): Effort[] | undefined {
  const variants = meta?.['variants'];
  if (typeof variants !== 'object' || variants === null || Array.isArray(variants))
    return undefined;
  const keys = Object.keys(variants).filter((k): k is Effort => EFFORT_SET.has(k));
  if (keys.length < 2) return undefined;
  return keys.sort((a, b) => EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b));
}

/**
 * Analyse la sortie de `opencode models --verbose` (ou `opencode models` en repli) en modèles
 * enrichis : nom lisible, catégorie (`go`, `free`, `api`, `other`), groupe, badge et efforts.
 */
export function parseOpencodeModels(stdout: string): ProviderModelInfo[] {
  const lines = stdout.split(/\r?\n/);
  const out: ProviderModelInfo[] = [];
  const seen = new Set<string>();
  let i = 0;

  while (i < lines.length) {
    const id = lines[i]?.trim() ?? '';
    i++;
    if (!/^[\w.-]+\/[^\s]+$/.test(id)) continue;

    let meta: Record<string, unknown> | null = null;
    while (i < lines.length && lines[i]?.trim() === '') i++;
    if (i < lines.length && lines[i]?.trim().startsWith('{')) {
      const block = extractBalancedJson(lines, i);
      meta = block.parsed;
      i = block.nextIndex;
    }

    if (seen.has(id)) continue;
    seen.add(id);

    const slash = id.indexOf('/');
    const prefix = id.slice(0, slash);
    const slug = id.slice(slash + 1);
    const tier = inferOpencodeTier(prefix, slug, meta);
    const rawName = typeof meta?.['name'] === 'string' && meta['name'].trim() ? meta['name'] : '';
    const label = rawName
      ? cleanOpencodeLabel(rawName, tier)
      : humanizeModelSlug(slug, tier === 'free');
    const efforts = extractOpencodeEfforts(meta);

    const group =
      tier === 'go'
        ? 'OpenCode Go'
        : tier === 'free'
          ? 'Modèles gratuits'
          : tier === 'api'
            ? 'OpenCode API'
            : formatOpencodeProviderLabel(prefix);
    const badge =
      tier === 'go'
        ? 'Go'
        : tier === 'free'
          ? 'Gratuit'
          : tier === 'api'
            ? 'API'
            : formatOpencodeProviderLabel(prefix);

    out.push({
      id,
      label,
      ...(efforts ? { efforts } : {}),
      group,
      badge,
      tier,
    });
  }

  out.sort((a, b) => {
    const ta = TIER_ORDER[a.tier ?? 'other'];
    const tb = TIER_ORDER[b.tier ?? 'other'];
    if (ta !== tb) return ta - tb;
    const ga = a.group ?? '';
    const gb = b.group ?? '';
    if (ga !== gb) return ga.localeCompare(gb, 'fr', { numeric: true, sensitivity: 'base' });
    return a.label.localeCompare(b.label, 'fr', { numeric: true, sensitivity: 'base' });
  });
  return out;
}

const quote = (p: string) => (/\s/.test(p) ? `"${p}"` : p);

/** Vérifie OpenCode (`opencode --version` + `opencode models --verbose`) ; aucun identifiant n'est lu. */
export async function checkOpencode(opts: ProviderCheckOptions = {}): Promise<ProviderStatus> {
  const runner = opts.runner ?? run;
  const binary = opts.opencodeBinary ?? process.env['LUMIO_OPENCODE_BIN'] ?? 'opencode';
  const timeoutMs = opts.timeoutMs ?? 35_000;
  const fallback = staticModelsFor('opencode', opts.settings);
  const base = {
    provider: 'opencode' as const,
    loginCommand: `${quote(binary)} auth login`,
    capabilities: CAPABILITIES_BY_PROVIDER.opencode,
    canInstall: true,
    needsKey: false,
    hasKey: Boolean(opts.hasOpencodeKey),
  };
  const version = opts.opencodeVersion
    ? await opts.opencodeVersion
    : await runner(binary, ['--version'], timeoutMs);
  if (version.error === 'ENOENT') {
    return {
      ...base,
      state: 'not_found',
      models: fallback,
      message: 'OpenCode introuvable : installe-le depuis Lumio.',
    };
  }
  const v = /\d+\.\d+\.\d+/.exec(version.stdout)?.[0];
  let res = await runner(binary, ['models', '--verbose'], timeoutMs, opts.opencodeEnv);
  let models = res.code === 0 ? parseOpencodeModels(res.stdout) : [];
  // Ne relance pas `opencode models` si `--verbose` a expiré (timeout = `code === null` et erreur).
  if (models.length === 0 && res.code !== null) {
    res = await runner(binary, ['models'], timeoutMs, opts.opencodeEnv);
    models = res.code === 0 ? parseOpencodeModels(res.stdout) : [];
  }
  if (res.code === 0 && models.length > 0) {
    return { ...base, state: 'ok', ...(v ? { version: v } : {}), models };
  }
  return {
    ...base,
    state: 'error',
    ...(v ? { version: v } : {}),
    models: fallback,
    message: 'Impossible de lister les modèles OpenCode.',
  };
}

/** DeepSeek : même binaire qu'OpenCode, clé API DeepSeek enregistrée dans Lumio (variable `DEEPSEEK_API_KEY`). */
export async function checkDeepseek(opts: ProviderCheckOptions = {}): Promise<ProviderStatus> {
  const runner = opts.runner ?? run;
  const binary = opts.opencodeBinary ?? process.env['LUMIO_OPENCODE_BIN'] ?? 'opencode';
  const timeoutMs = opts.timeoutMs ?? 35_000;
  const fallback = staticModelsFor('deepseek', opts.settings);
  const hasKey = Boolean(opts.hasDeepseekKey);
  const base = {
    provider: 'deepseek' as const,
    loginCommand: 'Clé API DeepSeek (platform.deepseek.com)',
    capabilities: CAPABILITIES_BY_PROVIDER.deepseek,
    canInstall: true,
    needsKey: true,
    hasKey,
  };
  const version = opts.opencodeVersion
    ? await opts.opencodeVersion
    : await runner(binary, ['--version'], timeoutMs);
  if (version.error === 'ENOENT') {
    return {
      ...base,
      state: 'not_found',
      models: fallback,
      message: 'DeepSeek utilise OpenCode : installe-le depuis Lumio.',
    };
  }
  const v = /\d+\.\d+\.\d+/.exec(version.stdout)?.[0];
  if (version.code !== 0) {
    return {
      ...base,
      state: 'error',
      models: fallback,
      message: 'Le binaire OpenCode ne démarre pas : réinstalle-le depuis Lumio.',
    };
  }
  if (!hasKey) {
    return {
      ...base,
      state: 'not_logged_in',
      ...(v ? { version: v } : {}),
      models: fallback,
      message: 'Colle ta clé API DeepSeek pour te connecter.',
    };
  }
  let res = await runner(binary, ['models', 'deepseek', '--verbose'], timeoutMs, opts.deepseekEnv);
  let parsed = res.code === 0 ? parseOpencodeModels(res.stdout) : [];
  if (parsed.length === 0 && res.code !== null) {
    res = await runner(binary, ['models', 'deepseek'], timeoutMs, opts.deepseekEnv);
    parsed = res.code === 0 ? parseOpencodeModels(res.stdout) : [];
  }
  const models: ProviderModelInfo[] = parsed
    .filter((m) => m.id.startsWith('deepseek/'))
    .map(({ id, label, efforts }) => ({ id, label, ...(efforts ? { efforts } : {}) }));
  return {
    ...base,
    state: 'ok',
    ...(v ? { version: v } : {}),
    models: models.length ? models : fallback,
  };
}

async function claudeModelList(opts: ProviderCheckOptions): Promise<ProviderModelInfo[]> {
  if (!customModelsFor('claude', opts.settings)) {
    const detected = await opts.claudeModels?.();
    if (detected?.length) return detected;
  }
  return staticModelsFor('claude', opts.settings);
}

export async function checkAllProviders(
  opts: ProviderCheckOptions = {},
): Promise<ProviderStatus[]> {
  const runner = opts.runner ?? run;
  const opencodeBin = opts.opencodeBinary ?? process.env['LUMIO_OPENCODE_BIN'] ?? 'opencode';
  const opencodeVersion =
    opts.opencodeVersion ?? runner(opencodeBin, ['--version'], opts.timeoutMs ?? 35_000);
  const sharedOpts: ProviderCheckOptions = { ...opts, opencodeVersion };

  const [claudeRaw, claudeModels, codex, agy, ollama, opencode, deepseek] = await Promise.all([
    opts.claudeCheck
      ? opts.claudeCheck()
      : checkClaude({ ...(opts.runner ? { runner: opts.runner } : {}) }),
    claudeModelList(opts),
    checkCodex(opts),
    checkAgy(opts),
    opts.includeOllama ? checkOllama(opts) : Promise.resolve(null),
    checkOpencode(sharedOpts),
    checkDeepseek(sharedOpts),
  ]);
  const claude: ProviderStatus = {
    provider: 'claude',
    state: claudeRaw.state,
    ...(claudeRaw.version ? { version: claudeRaw.version } : {}),
    ...(claudeRaw.message ? { message: claudeRaw.message } : {}),
    loginCommand: 'claude login',
    capabilities: CAPABILITIES_BY_PROVIDER.claude,
    canInstall: false,
    needsKey: false,
    hasKey: false,
    models: claudeModels,
  };
  const all = ollama ? [claude, codex, agy, ollama] : [claude, codex, agy];
  return [...all, opencode, deepseek];
}

export async function listProviderModels(
  provider: Provider,
  opts: ProviderCheckOptions = {},
): Promise<{ models: ProviderModelInfo[]; dynamic: boolean }> {
  if (provider === 'agy') {
    const status = await checkAgy(opts);
    return { models: status.models, dynamic: status.state === 'ok' };
  }
  if (provider === 'ollama') {
    const status = await checkOllama(opts);
    return { models: status.models, dynamic: status.state === 'ok' };
  }
  if (provider === 'opencode' || provider === 'deepseek') {
    const status = await (provider === 'opencode' ? checkOpencode(opts) : checkDeepseek(opts));
    return { models: status.models, dynamic: status.state === 'ok' };
  }
  if (provider === 'claude')
    return { models: await claudeModelList(opts), dynamic: Boolean(opts.claudeModels) };
  return { models: staticModelsFor(provider, opts.settings), dynamic: false };
}
