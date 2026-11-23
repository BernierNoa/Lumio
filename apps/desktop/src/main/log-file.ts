import { existsSync, mkdirSync, renameSync, rmSync, statSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

/** Motifs de secrets masqués dans les logs (en plus du jeton du cœur, passé à `redact`). */
const SECRET_PATTERNS: RegExp[] = [
  /sk-[A-Za-z0-9_-]{10,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /("?(?:token|secret|password|authorization|api[_-]?key)"?\s*[:=]\s*)"?[^\s",}]{4,}"?/gi,
];

export function redactLine(line: string, extra: readonly string[] = []): string {
  let out = line;
  for (const s of extra) if (s.length >= 4) out = out.split(s).join('[REDACTED]');
  for (const re of SECRET_PATTERNS)
    out = out.replace(re, (_m, p1: string | undefined) => `${p1 ?? ''}[REDACTED]`);
  return out;
}

/** Journal `lumio.log` avec rotation par taille : `lumio.log` → `lumio.1.log` → … (`keep` fichiers au plus). */
export class RotatingLog {
  private readonly file: string;
  private size = 0;

  constructor(
    private readonly dir: string,
    private readonly options: { maxBytes?: number; keep?: number; secrets?: () => string[] } = {},
  ) {
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, 'lumio.log');
    this.size = existsSync(this.file) ? statSync(this.file).size : 0;
  }

  get path(): string {
    return this.file;
  }

  write(line: string): void {
    const text = `${new Date().toISOString()} ${redactLine(line, this.options.secrets?.() ?? [])}\n`;
    const max = this.options.maxBytes ?? 1024 * 1024;
    if (this.size + text.length > max) this.rotate();
    try {
      appendFileSync(this.file, text, { mode: 0o600 });
      this.size += text.length;
    } catch {
      /* disque plein ou verrou : le journal ne doit jamais faire planter l'app */
    }
  }

  private rotate(): void {
    const keep = this.options.keep ?? 5;
    try {
      rmSync(join(this.dir, `lumio.${keep - 1}.log`), { force: true });
      for (let i = keep - 2; i >= 1; i--) {
        const from = join(this.dir, `lumio.${i}.log`);
        if (existsSync(from)) renameSync(from, join(this.dir, `lumio.${i + 1}.log`));
      }
      if (existsSync(this.file)) renameSync(this.file, join(this.dir, 'lumio.1.log'));
    } catch {
      /* rotation impossible : on continue d'écrire dans le fichier courant */
    }
    this.size = 0;
  }
}
