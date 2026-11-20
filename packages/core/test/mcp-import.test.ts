import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silentLogger } from '../src/logger';
import { extractTopLevelKey, parseServers } from '../src/mcp/import';
import { McpRegistry } from '../src/mcp/registry';
import { ProjectService } from '../src/project-service';
import { MemorySecretStore } from '../src/secrets';
import { SessionManager } from '../src/session-manager';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';

/** Données de compte factices : aucune ne doit jamais ressortir de l'import. */
const FORBIDDEN = [
  'CANARY-OAUTH-ACCESS',
  'CANARY-OAUTH-REFRESH',
  'CANARY-USERID',
  'CANARY-PRIMARY-APIKEY',
  'CANARY-PROJECT-SERVER',
  'CANARY-HISTORY',
  'CANARY-EXTRA-FIELD',
  'CANARY-TRICKY',
];
const CLAUDE_JSON = `{
  "numStartups": 12,
  "oauthAccount": { "emailAddress": "moi@example.com", "accessToken": "CANARY-OAUTH-ACCESS", "refreshToken": "CANARY-OAUTH-REFRESH" },
  "userID": "CANARY-USERID",
  "primaryApiKey": "CANARY-PRIMARY-APIKEY",
  "tricky": "CANARY-TRICKY } \\" \\\\ \\"mcpServers\\": { \\" {",
  "mcpServers": {
    "github": { "type": "http", "url": "https://api.githubcopilot.com/mcp/", "headers": { "Authorization": "Bearer GH-HEADER-VALUE-1" } },
    "notion": { "command": "npx", "args": ["-y", "@notionhq/notion-mcp-server"], "env": { "NOTION_TOKEN": "NOTION-VALUE-2" }, "CANARY-EXTRA-FIELD": "x", "extra": "CANARY-EXTRA-FIELD" },
    "bad name!": { "command": "node", "args": ["a.js"] },
    "weird": { "type": "ws", "url": "ws://x" },
    "vide": { "command": "node", "env": { "EMPTY": "" } }
  },
  "projects": {
    "/some/project": { "mcpServers": { "local-only": { "command": "CANARY-PROJECT-SERVER" } }, "history": ["CANARY-HISTORY"] }
  }
}`;

let storage: Storage;
let repo: Repo;
let root: string;
let home: string;
let secrets: MemorySecretStore;
let projects: ProjectService;
let registry: McpRegistry;
let manager: SessionManager;

beforeEach(() => {
  storage = openStorage(':memory:');
  repo = new Repo(storage.db);
  root = mkdtempSync(path.join(tmpdir(), 'lumio-imp-'));
  home = path.join(root, 'home');
  mkdirSync(home);
  writeFileSync(path.join(home, '.claude.json'), CLAUDE_JSON);
  secrets = new MemorySecretStore();
  manager = new SessionManager(repo, {});
  projects = new ProjectService(repo, manager);
  registry = new McpRegistry(repo, secrets, projects, silentLogger, { homeDir: home });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await manager.shutdown();
  storage.close();
  rmSync(root, { recursive: true, force: true });
});

describe('extractTopLevelKey', () => {
  it('ne retourne que la valeur de la clé de premier niveau, même avec des chaînes piégées', () => {
    const text = extractTopLevelKey(CLAUDE_JSON, 'mcpServers') as string;
    const parsed = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(parsed)).toEqual(['github', 'notion', 'bad name!', 'weird', 'vide']);
    for (const f of FORBIDDEN) expect(text).not.toContain(f.replace('CANARY-EXTRA-FIELD', 'zzz'));
    expect(text).not.toContain('local-only');
  });

  it('clé absente ou fichier sans la section : undefined ; JSON invalide : erreur', () => {
    expect(extractTopLevelKey('{"a":1,"b":{"mcpServers":{}}}', 'mcpServers')).toBeUndefined();
    expect(extractTopLevelKey('{}', 'mcpServers')).toBeUndefined();
    expect(
      extractTopLevelKey('  { "a" : [1,2,{"x":"}"}] , "mcpServers" : {"k":{}} }', 'mcpServers'),
    ).toBe('{"k":{}}');
    expect(() => extractTopLevelKey('[1,2]', 'mcpServers')).toThrow();
    expect(() => extractTopLevelKey('{"a":"non terminée', 'mcpServers')).toThrow();
  });

  it('les autres sections ne sont jamais décodées (JSON.parse n’en voit aucune)', () => {
    const seen: string[] = [];
    const real = JSON.parse;
    vi.spyOn(JSON, 'parse').mockImplementation(
      (t: string, r?: Parameters<typeof JSON.parse>[1]) => {
        seen.push(String(t));
        return real(t, r);
      },
    );
    registry.importPreview('claude-global', undefined);
    const all = seen.join('\n');
    // (le champ parasite « CANARY-EXTRA-FIELD » est DANS la section mcpServers : il peut être vu, jamais copié)
    for (const f of FORBIDDEN.filter((x) => x !== 'CANARY-EXTRA-FIELD'))
      expect(all, f).not.toContain(f);
    expect(all).not.toContain('moi@example.com');
    expect(seen.length).toBeGreaterThan(0);
  });
});

describe('aperçu et import', () => {
  it('aperçu : noms seulement, valeurs absentes, entrées inutilisables signalées', () => {
    const prev = registry.importPreview('claude-global', undefined);
    const wire = JSON.stringify(prev);
    for (const f of [...FORBIDDEN, 'GH-HEADER-VALUE-1', 'NOTION-VALUE-2', 'Bearer'])
      expect(wire, f).not.toContain(f);
    const by = Object.fromEntries(prev.items.map((i) => [i.name, i]));
    expect(by['github']).toMatchObject({
      transport: 'http',
      headerKeys: ['Authorization'],
      duplicate: null,
      invalid: null,
    });
    expect(by['notion']).toMatchObject({
      transport: 'stdio',
      command: 'npx',
      envKeys: ['NOTION_TOKEN'],
    });
    expect(by['bad-name-']?.invalid).toBeNull(); // nom assaini
    expect(by['weird']?.invalid).toMatch(/non pris en charge/);
    expect(by['vide']?.invalid).toMatch(/env/);
    expect(prev.path).toBe(path.join(home, '.claude.json'));
  });

  it('import : valeurs directement dans le SecretStore, rien d’autre n’est copié, base sans secret', async () => {
    const prev = registry.importPreview('claude-global', undefined);
    const done = await registry.import(prev.previewId, ['github', 'notion', 'weird'], false);
    expect(done.map((d) => d.name).sort()).toEqual(['github', 'notion']); // « weird » est invalide : ignoré
    expect(done.every((d) => !d.enabledGlobal && d.enabled)).toBe(true);
    const github = done.find((d) => d.name === 'github')!;
    expect(await secrets.get(`mcp:${github.id}:header:Authorization`)).toBe(
      'Bearer GH-HEADER-VALUE-1',
    );
    const db = JSON.stringify([repo.listMcp(), repo.listMcpBindings()]);
    for (const f of [...FORBIDDEN, 'GH-HEADER-VALUE-1', 'NOTION-VALUE-2'])
      expect(db, f).not.toContain(f);
    const stored = await Promise.all((await secrets.keys()).map((k) => secrets.get(k)));
    for (const f of FORBIDDEN) expect(stored.join('\n')).not.toContain(f);
    // l'aperçu est à usage unique
    await expect(registry.import(prev.previewId, ['notion'], false)).rejects.toMatchObject({
      code: 'import_failed',
    });
  });

  it('doublons : même nom et configuration identique détectés, non réimportés', async () => {
    const first = registry.importPreview('claude-global', undefined);
    await registry.import(first.previewId, ['github'], true);
    expect(registry.list()[0]?.enabledGlobal).toBe(true);
    await registry.add({
      name: 'notion',
      description: '',
      enabled: true,
      enabledGlobal: false,
      transport: 'stdio',
      command: 'autre',
      args: [],
      env: {},
    });
    const second = registry.importPreview('claude-global', undefined);
    const by = Object.fromEntries(second.items.map((i) => [i.name, i]));
    expect(by['github']?.duplicate).toBe('identical');
    expect(by['notion']?.duplicate).toBe('name');
    const done = await registry.import(second.previewId, ['github', 'notion'], false);
    expect(done).toEqual([]);
    expect(registry.list()).toHaveLength(2);
  });

  it('fichier absent ou illisible : erreur typée sans extrait du contenu', () => {
    rmSync(path.join(home, '.claude.json'));
    expect(() => registry.importPreview('claude-global', undefined)).toThrowError(/introuvable/);
    writeFileSync(
      path.join(home, '.claude.json'),
      '{ "oauthAccount": { "accessToken": "CANARY-OAUTH-ACCESS" ',
    );
    try {
      registry.importPreview('claude-global', undefined);
      expect.unreachable();
    } catch (e) {
      expect((e as { code: string }).code).toBe('import_failed');
      expect((e as Error).message).not.toContain('CANARY');
    }
  });

  it('.mcp.json d’un projet : importé et lié au projet ; lien symbolique sortant refusé', async () => {
    const dir = path.join(root, 'proj');
    mkdirSync(dir);
    const p = projects.add(dir);
    writeFileSync(
      path.join(dir, '.mcp.json'),
      JSON.stringify({
        mcpServers: { local: { command: 'node', args: ['s.js'], env: { K: 'valeur-k-123' } } },
        autre: 'CANARY-HISTORY',
      }),
    );
    const prev = registry.importPreview('claude-project', p.id);
    expect(prev.items.map((i) => i.name)).toEqual(['local']);
    const done = await registry.import(prev.previewId, ['local'], true);
    expect(done[0]?.bindings).toEqual([{ projectId: p.id, enabled: true }]);
    expect(done[0]?.enabledGlobal).toBe(false); // un .mcp.json ne devient jamais global
    expect(registry.active(p.id).map((s) => s.name)).toEqual(['local']);

    rmSync(path.join(dir, '.mcp.json'));
    const outside = path.join(root, 'ailleurs.json');
    writeFileSync(outside, JSON.stringify({ mcpServers: { x: { command: 'y' } } }));
    symlinkSync(outside, path.join(dir, '.mcp.json'));
    expect(() => registry.importPreview('claude-project', p.id)).toThrowError(/sort du dossier/);
    expect(() => registry.importPreview('claude-project', 'inconnu')).toThrow();
  });

  it('parseServers : n’invente rien et copie uniquement les champs de configuration', () => {
    const [item] = parseServers(
      '{"a":{"command":"node","args":["x",1],"env":{"K":"v-1234","N":3},"oauth":"CANARY-EXTRA-FIELD"}}',
      [],
    );
    expect(item?.input).toMatchObject({
      transport: 'stdio',
      command: 'node',
      args: ['x'],
      env: { K: 'v-1234' },
    });
    expect(JSON.stringify(item)).not.toContain('CANARY');
  });
});
