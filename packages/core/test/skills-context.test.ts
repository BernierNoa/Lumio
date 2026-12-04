import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SdkEventMapper } from '../src/adapters/claude-mapper';
import { FakeAdapter } from '../src/adapters/fake';
import { SessionManager } from '../src/session-manager';
import { SkillsService } from '../src/skills';
import { openStorage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { fixture, record, waitFor } from './helpers';

const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));

describe('skills Lumio', () => {
  it('crée, renomme, désactive, supprime ; le plugin ne contient que les skills actifs', () => {
    const data = tmp('lumio-skills-');
    const s = new SkillsService(data, tmp('lumio-home-'));
    s.save({ name: 'revue', description: 'Relire un diff', instructions: 'Lis le diff.' });
    s.save({ name: 'deploy', description: 'Déployer', instructions: 'Lance le script.' });
    const plugin = s.pluginDir;
    expect(
      JSON.parse(readFileSync(join(plugin, '.claude-plugin', 'plugin.json'), 'utf8')).name,
    ).toBe('lumio');
    expect(readdirSync(join(plugin, 'skills')).sort()).toEqual(['deploy', 'revue']);
    expect(readFileSync(join(plugin, 'skills', 'revue', 'SKILL.md'), 'utf8')).toContain(
      'name: revue',
    );

    expect(() => s.save({ name: 'revue', description: 'x', instructions: '' })).toThrow(
      /existe déjà/,
    );
    s.save({ name: 'relecture', description: 'Relire un diff', instructions: 'Lis.' }, 'revue');
    expect(s.get('relecture').instructions).toBe('Lis.');
    expect(existsSync(join(plugin, 'skills', 'revue'))).toBe(false);

    s.setEnabled('lumio:deploy', false);
    expect(readdirSync(join(plugin, 'skills'))).toEqual(['relecture']);
    expect(s.list().find((x) => x.id === 'lumio:deploy')?.enabled).toBe(false);
    // Persisté.
    expect(new SkillsService(data).list().find((x) => x.name === 'deploy')?.enabled).toBe(false);

    s.remove('relecture');
    expect(s.list().map((x) => x.name)).toEqual(['deploy']);
    expect(s.launch(true)).toEqual({ skills: [] }); // plus aucun skill actif : pas de plugin
  });

  it('filtre (économie de tokens) : skills Lumio actifs + skills de Claude Code cochés', () => {
    const s = new SkillsService(tmp('lumio-skills-'));
    s.save({ name: 'revue', description: 'd', instructions: 'i' });
    s.discover(['simplify', 'code-review', 'lumio:revue']);
    expect(
      s
        .list()
        .filter((x) => x.source === 'claude')
        .map((x) => x.id),
    ).toEqual(['code-review', 'simplify']);
    s.setEnabled('simplify', true);
    expect(s.launch(true)).toEqual({ plugins: [s.pluginDir], skills: ['lumio:revue', 'simplify'] });
    expect(s.launch(false)).toEqual({ plugins: [s.pluginDir] }); // sans filtre : tous les skills
    expect(new SkillsService(':memory:').launch(true)).toEqual({});
  });

  it('import depuis ~/.claude/skills : copie, garde le frontmatter, refuse les liens symboliques', () => {
    const home = tmp('lumio-home-');
    const dir = join(home, '.claude', 'skills');
    mkdirSync(join(dir, 'pdf', 'scripts'), { recursive: true });
    writeFileSync(
      join(dir, 'pdf', 'SKILL.md'),
      '---\nname: autre-nom\ndescription: Lire des PDF\nallowed-tools: Read\n---\n\nUtilise scripts/x.py\n',
    );
    writeFileSync(join(dir, 'pdf', 'scripts', 'x.py'), 'print(1)');
    mkdirSync(join(dir, 'piege'));
    writeFileSync(join(dir, 'piege', 'SKILL.md'), '---\nname: piege\ndescription: x\n---\n');
    symlinkSync('/etc/passwd', join(dir, 'piege', 'lien'));
    mkdirSync(join(dir, 'sans-skill'));

    const s = new SkillsService(tmp('lumio-skills-'), home);
    expect(s.importPreview().items.map((i) => i.name)).toEqual(['pdf', 'piege']);
    s.import(['pdf']);
    const md = readFileSync(join(s.pluginDir, 'skills', 'pdf', 'SKILL.md'), 'utf8');
    expect(md).toContain('name: pdf');
    expect(md).toContain('allowed-tools: Read');
    expect(existsSync(join(s.pluginDir, 'skills', 'pdf', 'scripts', 'x.py'))).toBe(true);
    expect(() => s.import(['piege'])).toThrow(/lien symbolique/);
    expect(s.importPreview().items.find((i) => i.name === 'pdf')?.exists).toBe(true);
  });

  it('refuse les noms dangereux', () => {
    const s = new SkillsService(tmp('lumio-skills-'));
    expect(() => s.save({ name: '../x', description: 'd', instructions: '' })).toThrow();
    expect(() => s.get('../../etc')).toThrow();
  });
});

describe('contexte et compaction (Claude)', () => {
  it('turn.completed porte le contexte du dernier appel (hors sous-agent) et la fenêtre du modèle', () => {
    const m = new SdkEventMapper();
    const usage = (input: number, read: number, create: number) => ({
      input_tokens: input,
      cache_read_input_tokens: read,
      cache_creation_input_tokens: create,
      output_tokens: 10,
    });
    m.map({ type: 'assistant', message: { id: 'a', content: [], usage: usage(2, 9000, 1000) } });
    m.map({
      type: 'assistant',
      parent_tool_use_id: 'sub',
      message: { id: 'b', content: [], usage: usage(1, 90_000, 0) },
    });
    m.map({ type: 'assistant', message: { id: 'c', content: [], usage: usage(3, 12_000, 500) } });
    const out = m.map({
      type: 'result',
      subtype: 'success',
      duration_ms: 5,
      usage: usage(5, 21_000, 1500),
      modelUsage: { 'claude-sonnet-5-5': { contextWindow: 200_000 } },
    });
    expect(out.at(-1)).toMatchObject({
      type: 'turn.completed',
      contextTokens: 12_503,
      contextWindow: 200_000,
    });
  });

  it('compact_boundary devient context.compacted', () => {
    const m = new SdkEventMapper();
    expect(
      m.map({
        type: 'system',
        subtype: 'compact_boundary',
        compact_metadata: { trigger: 'auto', pre_tokens: 150_000, post_tokens: 9000 },
      }),
    ).toEqual([
      { type: 'context.compacted', trigger: 'auto', preTokens: 150_000, postTokens: 9000 },
    ]);
  });

  it(
    'session.compact : refusée sur une conversation vide, natif sur Claude et synthétique sur Codex',
    { timeout: 20_000 },
    async () => {
      const storage = openStorage(':memory:');
      const repo = new Repo(storage.db);
      const manager = new SessionManager(repo, {
        fake: new FakeAdapter({ fixture: fixture('fake-chat.jsonl') }),
      });
      const rec = record(manager);
      const s = manager.create({
        kind: 'code',
        engine: 'fake',
        cwd: tmpdir(),
        provider: 'claude',
        permissionMode: 'default',
      });
      await expect(manager.compact(s.id)).rejects.toThrow(/vide/);
      manager.send(s.id, 'bonjour');
      await waitFor(() => rec.types(s.id).includes('turn.completed'), 5000, 'premier tour');
      const turn = rec.of(s.id).find((e) => e.type === 'turn.completed');
      expect(turn).toMatchObject({ contextTokens: 23_202, contextWindow: 200_000 });
      await manager.compact(s.id);
      await waitFor(() => rec.types(s.id).includes('context.compacted'), 5000, 'compaction');
      await waitFor(() => manager.get(s.id).session.status === 'idle', 5000, 'retour au repos');

      // Sur Codex (sans `/compact` natif) : refusé si vide, puis compaction synthétique après un échange.
      const codex = manager.create({
        kind: 'code',
        engine: 'fake',
        cwd: tmpdir(),
        provider: 'codex',
        permissionMode: 'default',
      });
      await expect(manager.compact(codex.id)).rejects.toThrow(/vide/);
      manager.send(codex.id, 'salut codex');
      await waitFor(() => rec.types(codex.id).includes('turn.completed'), 5000, 'tour codex');
      await manager.compact(codex.id);
      expect(rec.types(codex.id)).toContain('context.compacted');
      await manager.shutdown();
      storage.close();
    },
  );

  it('options de lancement : plugin et filtre de skills pour le code, rien pour le chat', () => {
    const storage = openStorage(':memory:');
    const repo = new Repo(storage.db);
    const fake = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
    const starts: Array<Record<string, unknown>> = [];
    const discovered: string[][] = [];
    const manager = new SessionManager(
      repo,
      {
        fake: {
          engine: 'fake',
          capabilities: fake.capabilities,
          start: (o, sink) => {
            starts.push(o as unknown as Record<string, unknown>);
            sink.reportSkills?.(['simplify']);
            return fake.start(o, sink);
          },
        },
      },
      undefined,
      {
        skills: {
          launch: () => ({ plugins: ['/p'], skills: ['lumio:revue'] }),
          discover: (n) => discovered.push(n),
        },
      },
    );
    const code = manager.create({
      kind: 'code',
      engine: 'fake',
      cwd: tmpdir(),
      permissionMode: 'default',
    });
    manager.start(code.id);
    const chat = manager.create({ kind: 'chat', engine: 'fake', permissionMode: 'default' });
    manager.start(chat.id);
    expect(starts[0]).toMatchObject({ plugins: ['/p'], skills: ['lumio:revue'] });
    expect(starts[1]).not.toHaveProperty('plugins');
    expect(starts[1]).not.toHaveProperty('skills');
    expect(discovered).toEqual([['simplify'], ['simplify']]);
    storage.close();
  });
});
