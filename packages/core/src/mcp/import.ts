import { ProtocolError, McpServerInput, type McpImportItem } from '@lumio/protocol';
import { randomUUID } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { isInside } from '../projects';

/** Au-delà, le fichier n'est pas lu (`~/.claude.json` peut grossir, mais pas à ce point). */
const MAX_FILE_BYTES = 16 * 1024 * 1024;

class Scanner {
  constructor(private readonly t: string) {}
  i = 0;
  ws(): void {
    while (this.i < this.t.length && /\s/.test(this.t[this.i] as string)) this.i++;
  }
  /** Lit une chaîne JSON (ouvrante incluse) et retourne son contenu décodé. Utilisé seulement pour les CLÉS. */
  readString(): string {
    const start = this.i;
    this.skipString();
    return JSON.parse(this.t.slice(start, this.i)) as string;
  }
  skipString(): void {
    if (this.t[this.i] !== '"') throw new SyntaxError('chaîne attendue');
    this.i++;
    while (this.i < this.t.length) {
      const c = this.t[this.i++];
      if (c === '\\') this.i++;
      else if (c === '"') return;
    }
    throw new SyntaxError('chaîne non terminée');
  }
  /** Saute une valeur JSON SANS l'interpréter (les champs sensibles d'autres sections ne sont jamais décodés). */
  skipValue(): void {
    this.ws();
    const c = this.t[this.i];
    if (c === '"') return this.skipString();
    if (c === '{' || c === '[') {
      let depth = 0;
      while (this.i < this.t.length) {
        const ch = this.t[this.i];
        if (ch === '"') {
          this.skipString();
          continue;
        }
        if (ch === '{' || ch === '[') depth++;
        else if (ch === '}' || ch === ']') {
          depth--;
          if (depth === 0) {
            this.i++;
            return;
          }
        }
        this.i++;
      }
      throw new SyntaxError('structure non terminée');
    }
    while (this.i < this.t.length && !/[,}\]\s]/.test(this.t[this.i] as string)) this.i++;
  }
}

/**
 * Extrait le texte de la valeur d'UNE clé de premier niveau d'un objet JSON, sans parser le reste du
 * document. Garantie de la phase 6 : rien d'autre que `mcpServers` n'est décodé, retenu ou journalisé
 * (`~/.claude.json` contient aussi des données de compte). Retourne `undefined` si la clé est absente.
 */
export function extractTopLevelKey(text: string, key: string): string | undefined {
  const s = new Scanner(text);
  s.ws();
  if (text[s.i] !== '{') throw new SyntaxError('objet JSON attendu');
  s.i++;
  for (;;) {
    s.ws();
    if (text[s.i] === '}' || s.i >= text.length) return undefined;
    if (text[s.i] === ',') {
      s.i++;
      continue;
    }
    const k = s.readString();
    s.ws();
    if (text[s.i] !== ':') throw new SyntaxError('« : » attendu');
    s.i++;
    s.ws();
    const start = s.i;
    s.skipValue();
    if (k === key) return text.slice(start, s.i);
  }
}

export interface ParsedServer {
  item: McpImportItem;
  /** Entrée prête pour `McpServerInput` (valeurs incluses) : reste en mémoire du cœur, jamais envoyée. */
  input: McpServerInput | null;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
const stringMap = (v: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (isObj(v)) for (const [k, val] of Object.entries(v)) if (typeof val === 'string') out[k] = val;
  return out;
};

/** Ne copie QUE les champs de configuration d'un serveur MCP ; tout autre champ de l'entrée est ignoré. */
export function parseServers(
  mcpServersJson: string,
  existing: ReadonlyArray<{
    name: string;
    transport: string;
    command: string | null;
    args: string[];
    url: string | null;
  }>,
): ParsedServer[] {
  const root: unknown = JSON.parse(mcpServersJson);
  if (!isObj(root)) throw new ProtocolError('import_failed', 'La section mcpServers est invalide');
  const out: ParsedServer[] = [];
  for (const [rawName, entry] of Object.entries(root)) {
    const name = rawName.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 40);
    const empty = {
      name: name || rawName.slice(0, 40),
      transport: 'stdio' as const,
      command: null,
      args: [],
      url: null,
      envKeys: [],
      headerKeys: [],
      duplicate: null,
    };
    if (!name || !isObj(entry)) {
      out.push({ item: { ...empty, invalid: 'Entrée illisible' }, input: null });
      continue;
    }
    const declared = typeof entry['type'] === 'string' ? entry['type'] : undefined;
    const transport =
      declared === 'sse'
        ? 'sse'
        : declared === 'http' || declared === 'streamable-http'
          ? 'http'
          : declared === undefined || declared === 'stdio'
            ? typeof entry['url'] === 'string' && typeof entry['command'] !== 'string'
              ? 'http'
              : 'stdio'
            : null;
    if (transport === null) {
      out.push({
        item: { ...empty, invalid: `Type non pris en charge : ${declared}` },
        input: null,
      });
      continue;
    }
    const base = {
      name,
      description: 'Importé depuis Claude Code',
      enabled: true,
      enabledGlobal: false,
    };
    const candidate =
      transport === 'stdio'
        ? {
            ...base,
            transport,
            command: entry['command'],
            args: strings(entry['args']),
            env: stringMap(entry['env']),
          }
        : { ...base, transport, url: entry['url'], headers: stringMap(entry['headers']) };
    const parsed = McpServerInput.safeParse(candidate);
    const input = parsed.success ? parsed.data : null;
    // Message d'invalidité : chemins et messages de validation uniquement, jamais de valeur.
    const invalid = parsed.success
      ? null
      : parsed.error.issues
          .slice(0, 2)
          .map((i) => `${i.path.join('.') || 'entrée'} : ${i.message}`)
          .join(' ; ');
    const same = existing.find((e) => e.name.toLowerCase() === name.toLowerCase());
    const identical =
      same !== undefined &&
      input !== null &&
      same.transport === input.transport &&
      (input.transport === 'stdio'
        ? same.command === input.command && JSON.stringify(same.args) === JSON.stringify(input.args)
        : same.url === input.url);
    out.push({
      item: {
        name,
        transport,
        command: input?.transport === 'stdio' ? input.command : null,
        args: input?.transport === 'stdio' ? input.args : [],
        url: input && input.transport !== 'stdio' ? input.url : null,
        envKeys: input?.transport === 'stdio' ? Object.keys(input.env) : [],
        headerKeys: input && input.transport !== 'stdio' ? Object.keys(input.headers) : [],
        duplicate: same ? (identical ? 'identical' : 'name') : null,
        invalid,
      },
      input,
    });
  }
  return out;
}

/** Lecture seule de la section `mcpServers` d'un fichier de configuration Claude Code. */
export function readMcpServersSection(file: string, within?: string): string | undefined {
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    throw new ProtocolError('import_failed', `Fichier introuvable : ${file}`);
  }
  if (within && !isInside(realpathSync(within), real))
    throw new ProtocolError('import_failed', 'Le fichier sort du dossier du projet');
  const st = statSync(real);
  if (!st.isFile() || st.size > MAX_FILE_BYTES)
    throw new ProtocolError('import_failed', 'Fichier trop volumineux ou invalide');
  try {
    return extractTopLevelKey(readFileSync(real, 'utf8'), 'mcpServers');
  } catch (e) {
    // Message générique : jamais d'extrait du fichier (il peut contenir des données de compte).
    throw new ProtocolError(
      'import_failed',
      `Fichier JSON illisible (${e instanceof SyntaxError ? 'syntaxe' : 'lecture'})`,
    );
  }
}

interface Preview {
  source: 'claude-global' | 'claude-project';
  projectId: string | undefined;
  servers: ParsedServer[];
  expires: number;
}

/** Aperçus en mémoire du cœur (TTL 5 min) : les valeurs secrètes n'en sortent jamais. */
export class ImportPreviews {
  private readonly map = new Map<string, Preview>();
  constructor(private readonly ttlMs = 5 * 60_000) {}

  create(
    source: Preview['source'],
    projectId: string | undefined,
    servers: ParsedServer[],
  ): string {
    this.sweep();
    const id = randomUUID();
    this.map.set(id, { source, projectId, servers, expires: Date.now() + this.ttlMs });
    return id;
  }

  take(id: string): Preview {
    this.sweep();
    const p = this.map.get(id);
    if (!p) throw new ProtocolError('import_failed', "Aperçu expiré : relance l'import");
    this.map.delete(id);
    return p;
  }

  private sweep(): void {
    const now = Date.now();
    for (const [k, v] of this.map) if (v.expires < now) this.map.delete(k);
  }
}

export const claudeGlobalFile = (home: string) => path.join(home, '.claude.json');
export const claudeProjectFile = (projectDir: string) => path.join(projectDir, '.mcp.json');
