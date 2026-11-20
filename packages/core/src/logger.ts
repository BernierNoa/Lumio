export interface Logger {
  debug(msg: string, data?: unknown): void;
  info(msg: string, data?: unknown): void;
  warn(msg: string, data?: unknown): void;
  error(msg: string, data?: unknown): void;
}

const SENSITIVE_KEY = /token|secret|password|passwd|api[-_]?key|authorization|credential|cookie/i;

/** Remplace par `[REDACTED]` les clés sensibles et toute valeur secrète connue, récursivement. */
export function redact(value: unknown, secrets: readonly string[] = [], depth = 0): unknown {
  if (depth > 6) return '[…]';
  if (typeof value === 'string') {
    let out = value;
    for (const s of secrets) if (s.length >= 4) out = out.split(s).join('[REDACTED]');
    return out;
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, secrets, depth + 1));
  if (value && typeof value === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value))
      o[k] = SENSITIVE_KEY.test(k) ? '[REDACTED]' : redact(v, secrets, depth + 1);
    return o;
  }
  return value;
}

export type LogSink = (line: string) => void;

/** Logger JSON-lines avec redaction systématique. `secrets` : valeurs à masquer (ex. le token WS). */
export function createLogger(
  options: {
    sink?: LogSink;
    secrets?: readonly string[];
    level?: 'debug' | 'info' | 'warn' | 'error' | 'silent';
  } = {},
): Logger {
  const order = { debug: 0, info: 1, warn: 2, error: 3, silent: 4 } as const;
  const min = order[options.level ?? 'info'];
  const sink = options.sink ?? ((l: string) => process.stderr.write(l + '\n'));
  const emit = (level: keyof typeof order, msg: string, data?: unknown) => {
    if (order[level] < min) return;
    const entry = {
      t: new Date().toISOString(),
      level,
      msg: redact(msg, options.secrets) as string,
      ...(data === undefined ? {} : { data: redact(data, options.secrets) }),
    };
    sink(JSON.stringify(entry));
  };
  return {
    debug: (m, d) => emit('debug', m, d),
    info: (m, d) => emit('info', m, d),
    warn: (m, d) => emit('warn', m, d),
    error: (m, d) => emit('error', m, d),
  };
}

export const silentLogger: Logger = createLogger({ level: 'silent' });
