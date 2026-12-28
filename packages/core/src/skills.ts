import {
  ProtocolError,
  SkillDraft,
  SkillName,
  parseSkillMd,
  renderSkillMd,
  type SkillImportItem,
  type SkillInfo,
} from '@lumio/protocol';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

/** Préfixe des skills Lumio vus par Claude Code (nom du plugin local). */
export const PLUGIN_NAME = 'lumio';
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

const State = z.object({
  /** Skills Lumio désactivés (noms). */
  disabled: z.array(z.string()).default([]),
  /** Skills de Claude Code cochés (noms tels que vus par le modèle). */
  enabledExternal: z.array(z.string()).default([]),
  /** Skills de Claude Code découverts au démarrage des sessions. */
  discovered: z.array(z.string()).default([]),
});
type State = z.infer<typeof State>;

const lumioId = (name: string) => `${PLUGIN_NAME}:${name}`;

/** Taille totale d'un dossier ; refuse les liens symboliques (un skill importé ne doit pointer nulle part ailleurs). */
function dirSize(dir: string): number {
  let total = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (lstatSync(p).isSymbolicLink()) throw new Error(`lien symbolique refusé : ${e.name}`);
    total += e.isDirectory() ? dirSize(p) : statSync(p).size;
  }
  return total;
}

/**
 * Skills de Lumio : un dossier par skill (`<données>/skills/store/<nom>/SKILL.md`), exposés à Claude Code par un
 * plugin local reconstruit à chaque changement (`<données>/skills/plugin`, seulement les skills activés).
 * Économie de tokens (réglage `skillFilter`) : seuls les skills cochés sont proposés au modèle.
 */
export class SkillsService {
  private readonly root: string | undefined;
  private state: State = { disabled: [], enabledExternal: [], discovered: [] };
  private listCache: SkillInfo[] | null = null;

  constructor(
    dataDir: string,
    private readonly home: string = homedir(),
  ) {
    this.root = dataDir === ':memory:' ? undefined : join(dataDir, 'skills');
    if (this.root) {
      mkdirSync(this.store, { recursive: true });
      try {
        this.state = State.parse(JSON.parse(readFileSync(this.stateFile, 'utf8')));
      } catch {
        /* absent ou illisible : état par défaut */
      }
      if (!this.isPluginUpToDate()) this.rebuildPlugin();
    }
  }

  private get store() {
    return join(this.need(), 'store');
  }
  private get stateFile() {
    return join(this.need(), 'state.json');
  }
  /** Dossier du plugin passé à Claude Code. */
  get pluginDir(): string {
    return join(this.need(), 'plugin');
  }

  private need(): string {
    if (!this.root)
      throw new ProtocolError('not_implemented', 'Skills indisponibles (sans dossier de données)');
    return this.root;
  }

  private saveState(): void {
    if (this.root) writeFileSync(this.stateFile, JSON.stringify(this.state, null, 2));
  }

  private lumioNames(): string[] {
    if (!this.root) return [];
    return readdirSync(this.store, { withFileTypes: true })
      .filter((d) => d.isDirectory() && SkillName.safeParse(d.name).success)
      .filter((d) => existsSync(join(this.store, d.name, 'SKILL.md')))
      .map((d) => d.name)
      .sort();
  }

  private read(name: string): SkillDraft {
    const file = join(this.store, name, 'SKILL.md');
    if (!existsSync(file)) throw new ProtocolError('unknown_skill', `Skill inconnu : ${name}`);
    const md = parseSkillMd(readFileSync(file, 'utf8'));
    return { name, description: md.description ?? '', instructions: md.body };
  }

  private pluginSignature(): string {
    const parts: string[] = [];
    for (const name of this.enabledLumio()) {
      try {
        const st = statSync(join(this.store, name, 'SKILL.md'));
        parts.push(`${name}:${st.size}:${Math.floor(st.mtimeMs)}`);
      } catch {
        parts.push(`${name}:0:0`);
      }
    }
    return parts.join('|');
  }

  private isPluginUpToDate(): boolean {
    if (!this.root) return true;
    const manifest = join(this.pluginDir, '.claude-plugin', 'plugin.json');
    const stampFile = join(this.pluginDir, '.stamp');
    if (!existsSync(manifest) || !existsSync(stampFile)) return false;
    try {
      return readFileSync(stampFile, 'utf8') === this.pluginSignature();
    } catch {
      return false;
    }
  }

  /** Reconstruit le plugin : manifeste + copie des skills Lumio ACTIVÉS (désactivé = invisible pour le modèle). */
  private rebuildPlugin(): void {
    const dir = this.pluginDir;
    const tmp = `${dir}.tmp`;
    const sig = this.pluginSignature();
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(join(tmp, '.claude-plugin'), { recursive: true });
    writeFileSync(
      join(tmp, '.claude-plugin', 'plugin.json'),
      JSON.stringify({
        name: PLUGIN_NAME,
        version: '1.0.0',
        description: 'Skills créés dans Lumio',
      }),
    );
    mkdirSync(join(tmp, 'skills'));
    for (const name of this.enabledLumio())
      cpSync(join(this.store, name), join(tmp, 'skills', name), { recursive: true });
    writeFileSync(join(tmp, '.stamp'), sig);
    rmSync(dir, { recursive: true, force: true });
    renameSync(tmp, dir);
  }

  private enabledLumio(): string[] {
    return this.lumioNames().filter((n) => !this.state.disabled.includes(n));
  }

  list(): SkillInfo[] {
    if (this.listCache) return this.listCache.map((s) => ({ ...s }));
    const lumio: SkillInfo[] = this.lumioNames().map((name) => ({
      id: lumioId(name),
      name,
      description: this.read(name).description,
      source: 'lumio',
      enabled: !this.state.disabled.includes(name),
    }));
    const external: SkillInfo[] = this.state.discovered
      .filter((id) => !id.startsWith(`${PLUGIN_NAME}:`))
      .sort()
      .map((id) => ({
        id,
        name: id,
        description: '',
        source: 'claude',
        enabled: this.state.enabledExternal.includes(id),
      }));
    this.listCache = [...lumio, ...external];
    return this.listCache.map((s) => ({ ...s }));
  }

  get(name: string): SkillDraft {
    return this.read(SkillName.parse(name));
  }

  save(draft: SkillDraft, previousName?: string): SkillInfo[] {
    const d = SkillDraft.parse(draft);
    const target = join(this.store, d.name);
    if (previousName && previousName !== d.name) {
      if (existsSync(target))
        throw new ProtocolError('duplicate_name', `Un skill « ${d.name} » existe déjà`);
      const from = join(this.store, SkillName.parse(previousName));
      if (!existsSync(from))
        throw new ProtocolError('unknown_skill', `Skill inconnu : ${previousName}`);
      renameSync(from, target);
      if (this.state.disabled.includes(previousName)) {
        this.state.disabled = this.state.disabled.map((n) => (n === previousName ? d.name : n));
        this.saveState();
      }
    } else if (!previousName && existsSync(target)) {
      throw new ProtocolError('duplicate_name', `Un skill « ${d.name} » existe déjà`);
    }
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, 'SKILL.md'), renderSkillMd(d));
    this.listCache = null;
    this.rebuildPlugin();
    return this.list();
  }

  remove(name: string): SkillInfo[] {
    const dir = join(this.store, SkillName.parse(name));
    if (!existsSync(dir)) throw new ProtocolError('unknown_skill', `Skill inconnu : ${name}`);
    rmSync(dir, { recursive: true, force: true });
    this.state.disabled = this.state.disabled.filter((n) => n !== name);
    this.listCache = null;
    this.saveState();
    this.rebuildPlugin();
    return this.list();
  }

  setEnabled(id: string, enabled: boolean): SkillInfo[] {
    if (id.startsWith(`${PLUGIN_NAME}:`)) {
      const name = id.slice(PLUGIN_NAME.length + 1);
      if (!this.lumioNames().includes(name))
        throw new ProtocolError('unknown_skill', `Skill inconnu : ${id}`);
      this.state.disabled = enabled
        ? this.state.disabled.filter((n) => n !== name)
        : [...new Set([...this.state.disabled, name])];
      this.rebuildPlugin();
    } else {
      this.state.enabledExternal = enabled
        ? [...new Set([...this.state.enabledExternal, id])]
        : this.state.enabledExternal.filter((n) => n !== id);
    }
    this.listCache = null;
    this.saveState();
    return this.list();
  }

  /** Mémorise les skills vus par Claude Code (hors ceux de Lumio) pour pouvoir les cocher. */
  discover(names: readonly string[]): void {
    const next = [
      ...new Set([
        ...this.state.discovered,
        ...names.filter((n) => !n.startsWith(`${PLUGIN_NAME}:`) && n.length <= 200),
      ]),
    ];
    if (next.length === this.state.discovered.length) return;
    this.state.discovered = next;
    this.listCache = null;
    this.saveState();
  }

  /** Options de lancement d'une session : plugin Lumio (si un skill est actif) et filtre éventuel. */
  launch(filter: boolean): { plugins?: string[]; skills?: string[] } {
    if (!this.root) return {};
    const lumio = this.enabledLumio();
    return {
      ...(lumio.length ? { plugins: [this.pluginDir] } : {}),
      ...(filter ? { skills: [...lumio.map(lumioId), ...this.state.enabledExternal] } : {}),
    };
  }

  // ---------- import depuis ~/.claude/skills ----------

  private userSkillsDir(): string {
    return join(this.home, '.claude', 'skills');
  }

  importPreview(): { path: string; items: SkillImportItem[] } {
    const dir = this.userSkillsDir();
    const existing = this.lumioNames();
    const items: SkillImportItem[] = [];
    if (existsSync(dir)) {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (!e.isDirectory() || !SkillName.safeParse(e.name).success) continue;
        const file = join(dir, e.name, 'SKILL.md');
        if (!existsSync(file)) continue;
        const md = parseSkillMd(readFileSync(file, 'utf8'));
        items.push({
          name: e.name,
          description: md.description ?? '',
          exists: existing.includes(e.name),
        });
      }
    }
    return { path: dir, items: items.sort((a, b) => a.name.localeCompare(b.name)) };
  }

  /** Copie (dossier complet, sans lien symbolique, 2 Mo max.) ; le `name` du SKILL.md est aligné sur le dossier. */
  import(names: readonly string[]): SkillInfo[] {
    const src = this.userSkillsDir();
    for (const raw of names) {
      const name = SkillName.parse(raw);
      const from = join(src, name);
      if (!existsSync(join(from, 'SKILL.md')))
        throw new ProtocolError('unknown_skill', `Skill introuvable : ${name}`);
      let size: number;
      try {
        size = dirSize(from);
      } catch (e) {
        throw new ProtocolError(
          'import_failed',
          `${name} : ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      if (size > MAX_IMPORT_BYTES)
        throw new ProtocolError('import_failed', `${name} : dossier trop volumineux (2 Mo max.)`);
      const to = join(this.store, name);
      rmSync(to, { recursive: true, force: true });
      cpSync(from, to, { recursive: true });
      // Le reste du frontmatter (outils autorisés…) est conservé ; seul `name` est aligné sur le dossier.
      const file = join(to, 'SKILL.md');
      const text = readFileSync(file, 'utf8');
      const md = parseSkillMd(text);
      if (md.name === undefined && md.description === undefined)
        writeFileSync(file, renderSkillMd({ name, description: name, instructions: md.body }));
      else if (md.name !== name)
        writeFileSync(
          file,
          md.name === undefined
            ? text.replace(/^---\r?\n/, `---\nname: ${name}\n`)
            : text.replace(/^name:.*$/m, `name: ${name}`),
        );
    }
    this.listCache = null;
    this.rebuildPlugin();
    return this.list();
  }
}
