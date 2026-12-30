import type { Options, Query, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { UsageLimit } from '@lumio/protocol';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { loadQuery, type QueryFn } from './adapters/claude';
import { createInputChannel } from './adapters/stream-input';
import { managedClaudeBinary } from './claude-cli';
import { classifyError } from './errors';
import { cliProbeLimit, lowerPriority } from './process-utils';
import { deriveLimitStatus } from './quotas';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/** Fenêtres nommées de `/usage` ; le reste de la réponse (crédits, champs internes) est ignoré. */
const WINDOWS = [
  'five_hour',
  'seven_day',
  'seven_day_opus',
  'seven_day_sonnet',
  'seven_day_oauth_apps',
] as const;

/** Arrondie à la minute : l'heure annoncée varie de quelques ms d'un appel à l'autre, et sert de clé d'alerte. */
function resetMs(v: unknown): number | undefined {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 60_000) * 60_000 : undefined;
}

function claudeLimit(window: string, raw: unknown, now: number, label?: string): UsageLimit | null {
  if (!isObj(raw)) return null;
  const pct = num(raw['utilization']);
  if (pct === undefined) return null;
  // Seul le pourcentage arrondi dit si la limite est atteinte ; le précis (à une décimale) sert à l'affichage.
  const shown = pct >= 100 ? pct : (num(raw['utilization_precise']) ?? pct);
  const utilization = Math.min(10, Math.max(0, shown / 100));
  const resetsAt = resetMs(raw['resets_at']);
  return {
    window,
    utilization,
    ...(resetsAt === undefined ? {} : { resetsAt }),
    status: deriveLimitStatus(utilization),
    provider: 'claude',
    updatedAt: now,
    expired: resetsAt !== undefined && resetsAt <= now,
    source: 'cli_probe',
    ...(label ? { label: label.slice(0, 80) } : {}),
  };
}

/** Bloc `rate_limits` de `/usage` (pourcentages de 0 à 100, dates ISO) → limites Lumio. */
export function parseClaudeRateLimits(raw: unknown, now = Date.now()): UsageLimit[] {
  if (!isObj(raw)) return [];
  const out = new Map<string, UsageLimit>();
  const put = (l: UsageLimit | null) => {
    if (l && !out.has(l.window)) out.set(l.window, l);
  };
  for (const window of WINDOWS) put(claudeLimit(window, raw[window], now));
  // Limites hebdomadaires par modèle : `seven_day_<famille>`, la forme que comprend le budget du Kanban.
  const scoped = Array.isArray(raw['model_scoped']) ? raw['model_scoped'] : [];
  for (const item of scoped) {
    if (!isObj(item) || typeof item['display_name'] !== 'string') continue;
    const name = item['display_name'].trim();
    const family = /[a-z]+/.exec(name.toLowerCase().replace(/^claude\s+/, ''))?.[0];
    if (family)
      put(claudeLimit(`seven_day_${family}`.slice(0, 64), item, now, `Semaine — ${name}`));
  }
  return [...out.values()];
}

/**
 * Lit les quotas de l'abonnement Claude par la commande `/usage` du SDK officiel : aucun message envoyé (donc aucun
 * quota consommé), aucun jeton lu par Lumio. Compte aussi l'usage fait hors de Lumio. Lève une erreur lisible en cas d'échec.
 */
export function probeClaudeQuotas(
  opts: { queryFn?: QueryFn; timeoutMs?: number; now?: number } = {},
): Promise<UsageLimit[]> {
  return cliProbeLimit(async () => {
    const abort = new AbortController();
    // Entrée gardée ouverte sans rien envoyer : seule la commande de contrôle part vers le CLI.
    const input = createInputChannel<SDKUserMessage>();
    const env = { ...process.env };
    delete env['ANTHROPIC_API_KEY'];
    delete env['ANTHROPIC_AUTH_TOKEN'];
    const executable = managedClaudeBinary();
    const options: Options = {
      cwd: tmpdir(),
      env,
      settingSources: [],
      strictMcpConfig: true,
      persistSession: false,
      permissionMode: 'default',
      tools: [],
      abortController: abort,
      ...(executable ? { pathToClaudeCodeExecutable: executable } : {}),
      spawnClaudeCodeProcess: (o) => {
        const child = spawn(o.command, o.args, {
          cwd: o.cwd,
          env: o.env,
          stdio: ['pipe', 'pipe', 'pipe'],
          signal: o.signal,
          windowsHide: true,
        });
        lowerPriority(child.pid, 15);
        return child;
      },
    };

    let q: Query | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const query = opts.queryFn ?? (await loadQuery());
      q = query({ prompt: input.iterable, options });
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Claude Code n’a pas répondu à temps.')),
          opts.timeoutMs ?? 30_000,
        );
      });
      // API expérimentale du SDK (version épinglée) : absente ou modifiée, l'échec est affiché sur la carte.
      if (typeof q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET !== 'function')
        throw new Error('Cette version de Claude Code ne donne pas les quotas.');
      const res = await Promise.race([
        q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
        timeout,
      ]);
      if (!res.rate_limits_available)
        throw new Error('Claude Code n’est pas connecté à un abonnement Claude.');
      const limits = parseClaudeRateLimits(res.rate_limits, opts.now ?? Date.now());
      if (limits.length === 0) throw new Error('Claude n’a pas renvoyé les quotas pour l’instant.');
      return limits;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const kind = classifyError(message, 'claude');
      if (kind === 'claude_not_found')
        throw new Error('Claude Code est introuvable.', { cause: e });
      if (kind === 'auth_required')
        throw new Error('Claude Code n’est pas connecté.', { cause: e });
      throw e;
    } finally {
      clearTimeout(timer);
      input.close();
      abort.abort();
      try {
        q?.close();
      } catch {
        /* processus déjà arrêté */
      }
    }
  });
}
