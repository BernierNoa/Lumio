import {
  ProtocolError,
  type McpImportItem,
  type McpServerInfo,
  type McpServerInput,
  type McpServerPatch,
  type McpTestResult,
  type SessionInfo,
} from '@lumio/protocol';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import type { Logger } from '../logger';
import type { SecretStore } from '../secrets';
import type { McpBindingRow, McpRow, Repo } from '../storage/repo';
import type { ProjectService } from '../project-service';
import {
  ImportPreviews,
  claudeGlobalFile,
  claudeProjectFile,
  parseServers,
  readMcpServersSection,
} from './import';
import { toSdkConfig, type ResolvedServerInput, type SdkMcpServer } from './launch';
import { redactSecrets } from './redact';
import { testConnection } from './test-connection';

export type McpChange =
  { type: 'updated'; server: McpServerInfo } | { type: 'removed'; serverId: string };

export interface McpStatusItem {
  name: string;
  status: 'connected' | 'failed' | 'needs-auth' | 'pending' | 'disabled' | 'skipped';
  error?: string;
}

/** Ce que le SessionManager injecte au lancement d'une session de code. */
export interface McpLaunch {
  servers: Record<string, SdkMcpServer>;
  statuses: McpStatusItem[];
  /** Valeurs secrètes résolues : servent à masquer les sorties, jamais journalisées ni envoyées. */
  secretValues: string[];
}

export interface McpLaunchResolver {
  resolveSession(session: SessionInfo): Promise<McpLaunch>;
}

const envKey = (id: string, name: string) => `mcp:${id}:env:${name}`;
const headerKey = (id: string, name: string) => `mcp:${id}:header:${name}`;
const parseList = (s: string | null): string[] => {
  if (!s) return [];
  try {
    const v: unknown = JSON.parse(s);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

export interface McpRegistryOptions {
  /** Dossier personnel (défaut : celui de l'utilisateur) : `~/.claude.json` y est lu pour l'import. */
  homeDir?: string;
  platform?: NodeJS.Platform;
  hostEnv?: NodeJS.ProcessEnv;
  testTimeoutMs?: number;
}

function secretFailure(e: unknown): ProtocolError {
  if (e instanceof ProtocolError) return e;
  return new ProtocolError(
    'secret_store_unavailable',
    `Stockage des secrets indisponible : ${e instanceof Error ? e.message : String(e)}`,
  );
}

/**
 * Registre des serveurs MCP. SQLite ne reçoit que des NOMS de variables/en-têtes ; toutes les valeurs vont
 * dans le SecretStore. Aucune méthode ne renvoie une valeur secrète au renderer.
 */
export class McpRegistry implements McpLaunchResolver {
  private readonly listeners = new Set<(c: McpChange) => void>();
  private readonly previews = new ImportPreviews();

  constructor(
    private readonly repo: Repo,
    private readonly secrets: SecretStore,
    private readonly projects: ProjectService,
    private readonly logger: Logger,
    private readonly options: McpRegistryOptions = {},
  ) {}

  subscribe(l: (c: McpChange) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private emit(c: McpChange): void {
    for (const l of this.listeners) l(c);
  }

  // ───────── lecture ─────────

  private info(row: McpRow, bindings: readonly McpBindingRow[]): McpServerInfo {
    let lastTest: McpTestResult | null = null;
    if (row.lastTestAt !== null && row.lastTestOk !== null) {
      let tools: McpTestResult['tools'] = [];
      try {
        tools = JSON.parse(row.lastTestTools ?? '[]') as McpTestResult['tools'];
      } catch {
        /* test illisible : on affiche sans outils */
      }
      lastTest = {
        ok: row.lastTestOk,
        ms: row.lastTestMs ?? 0,
        tools,
        ...(row.lastTestError ? { error: row.lastTestError } : {}),
        at: row.lastTestAt,
      };
    }
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      transport: row.transport,
      command: row.command,
      args: parseList(row.args),
      url: row.url,
      envKeys: parseList(row.envKeys),
      headerKeys: parseList(row.headerKeys),
      enabled: row.enabled,
      enabledGlobal: row.enabledGlobal,
      bindings: bindings
        .filter((b) => b.mcpServerId === row.id && b.projectId !== null)
        .map((b) => ({ projectId: b.projectId as string, enabled: b.enabled })),
      createdAt: row.createdAt,
      lastTest,
    };
  }

  list(): McpServerInfo[] {
    const bindings = this.repo.listMcpBindings();
    return this.repo.listMcp().map((r) => this.info(r, bindings));
  }

  private require(id: string): McpRow {
    const row = this.repo.getMcp(id);
    if (!row) throw new ProtocolError('unknown_mcp', `Serveur MCP inconnu : ${id}`);
    return row;
  }

  private infoOf(id: string): McpServerInfo {
    return this.info(this.require(id), this.repo.listMcpBindings());
  }

  private assertNameFree(name: string, exceptId?: string): void {
    const clash = this.repo
      .listMcp()
      .find((r) => r.id !== exceptId && r.name.toLowerCase() === name.toLowerCase());
    if (clash)
      throw new ProtocolError('duplicate_name', `Un serveur MCP nommé « ${name} » existe déjà`);
  }

  // ───────── écriture ─────────

  async add(input: McpServerInput): Promise<McpServerInfo> {
    this.assertNameFree(input.name);
    const id = randomUUID();
    const values = input.transport === 'stdio' ? input.env : input.headers;
    const keyOf = input.transport === 'stdio' ? envKey : headerKey;
    const written: string[] = [];
    try {
      for (const [name, value] of Object.entries(values)) {
        await this.secrets.set(keyOf(id, name), value);
        written.push(keyOf(id, name));
      }
    } catch (e) {
      await Promise.all(written.map((k) => this.secrets.delete(k).catch(() => undefined)));
      throw secretFailure(e);
    }
    const names = JSON.stringify(Object.keys(values));
    const row: McpRow = {
      id,
      name: input.name,
      description: input.description,
      transport: input.transport,
      command: input.transport === 'stdio' ? input.command : null,
      args: input.transport === 'stdio' ? JSON.stringify(input.args) : null,
      url: input.transport === 'stdio' ? null : input.url,
      envKeys: input.transport === 'stdio' ? names : null,
      headerKeys: input.transport === 'stdio' ? null : names,
      enabled: input.enabled,
      enabledGlobal: input.enabledGlobal,
      createdAt: Date.now(),
      lastTestAt: null,
      lastTestOk: null,
      lastTestMs: null,
      lastTestTools: null,
      lastTestError: null,
    };
    this.repo.insertMcp(row);
    const info = this.infoOf(id);
    this.emit({ type: 'updated', server: info });
    return info;
  }

  async update(id: string, patch: McpServerPatch): Promise<McpServerInfo> {
    const row = this.require(id);
    const stdio = row.transport === 'stdio';
    if (
      (stdio && (patch.url || patch.headers || patch.unsetHeaders)) ||
      (!stdio && (patch.command || patch.args || patch.env || patch.unsetEnv))
    ) {
      throw new ProtocolError(
        'invalid_message',
        `Champs incompatibles avec un serveur ${row.transport}`,
      );
    }
    if (patch.name !== undefined && patch.name !== row.name) this.assertNameFree(patch.name, id);

    const keyOf = stdio ? envKey : headerKey;
    const set = (stdio ? patch.env : patch.headers) ?? {};
    const unset = (stdio ? patch.unsetEnv : patch.unsetHeaders) ?? [];
    const names = new Set(parseList(stdio ? row.envKeys : row.headerKeys));
    try {
      for (const [name, value] of Object.entries(set)) {
        await this.secrets.set(keyOf(id, name), value);
        names.add(name);
      }
      for (const name of unset) {
        await this.secrets.delete(keyOf(id, name));
        names.delete(name);
      }
    } catch (e) {
      throw secretFailure(e);
    }

    const changes: Partial<Omit<McpRow, 'id'>> = {};
    if (patch.name !== undefined) changes.name = patch.name;
    if (patch.description !== undefined) changes.description = patch.description;
    if (patch.enabled !== undefined) changes.enabled = patch.enabled;
    if (patch.enabledGlobal !== undefined) changes.enabledGlobal = patch.enabledGlobal;
    if (patch.command !== undefined) changes.command = patch.command;
    if (patch.args !== undefined) changes.args = JSON.stringify(patch.args);
    if (patch.url !== undefined) changes.url = patch.url;
    if (Object.keys(set).length || unset.length) {
      if (stdio) changes.envKeys = JSON.stringify([...names]);
      else changes.headerKeys = JSON.stringify([...names]);
    }
    // Toute modification de la connexion invalide le dernier test.
    if (
      patch.command !== undefined ||
      patch.args !== undefined ||
      patch.url !== undefined ||
      Object.keys(set).length ||
      unset.length
    ) {
      Object.assign(changes, {
        lastTestAt: null,
        lastTestOk: null,
        lastTestMs: null,
        lastTestTools: null,
        lastTestError: null,
      });
    }
    if (Object.keys(changes).length) this.repo.updateMcp(id, changes);
    const info = this.infoOf(id);
    this.emit({ type: 'updated', server: info });
    return info;
  }

  /** Supprime le serveur, ses liaisons (cascade SQL) et toutes ses valeurs secrètes. */
  async remove(id: string): Promise<void> {
    const row = this.require(id);
    try {
      for (const n of parseList(row.envKeys)) await this.secrets.delete(envKey(id, n));
      for (const n of parseList(row.headerKeys)) await this.secrets.delete(headerKey(id, n));
    } catch (e) {
      throw secretFailure(e);
    }
    this.repo.deleteMcp(id);
    this.emit({ type: 'removed', serverId: id });
  }

  bind(
    id: string,
    target: { projectId?: string | undefined; sessionId?: string | undefined },
    enabled: boolean | null,
  ): McpServerInfo {
    this.require(id);
    if (!!target.projectId === !!target.sessionId)
      throw new ProtocolError('invalid_message', 'Indique un projet OU une session');
    if (target.projectId) {
      this.projects.pathOf(target.projectId); // refuse un projet inconnu
      this.repo.setMcpBinding(id, { projectId: target.projectId }, enabled);
    } else {
      if (!this.repo.getSession(target.sessionId as string))
        throw new ProtocolError('unknown_session', `Session inconnue : ${target.sessionId}`);
      this.repo.setMcpBinding(id, { sessionId: target.sessionId as string }, enabled);
    }
    const info = this.infoOf(id);
    this.emit({ type: 'updated', server: info });
    return info;
  }

  // ───────── secrets résolus (usage interne : test et lancement) ─────────

  private async resolve(
    row: McpRow,
  ): Promise<{ server: ResolvedServerInput; values: string[]; missing: string[] }> {
    const stdio = row.transport === 'stdio';
    const names = parseList(stdio ? row.envKeys : row.headerKeys);
    const out: Record<string, string> = {};
    const missing: string[] = [];
    const values: string[] = [];
    for (const n of names) {
      const v = await this.secrets.get((stdio ? envKey : headerKey)(row.id, n));
      if (v === undefined) missing.push(n);
      else {
        out[n] = v;
        values.push(v);
      }
    }
    return {
      server: {
        transport: row.transport,
        command: row.command,
        args: parseList(row.args),
        url: row.url,
        env: stdio ? out : {},
        headers: stdio ? {} : out,
      },
      values,
      missing,
    };
  }

  async test(id: string): Promise<{ server: McpServerInfo; result: McpTestResult }> {
    const row = this.require(id);
    let resolved: Awaited<ReturnType<McpRegistry['resolve']>>;
    try {
      resolved = await this.resolve(row);
    } catch (e) {
      throw secretFailure(e);
    }
    const result: McpTestResult = resolved.missing.length
      ? {
          ok: false,
          ms: 0,
          tools: [],
          error: `Valeur manquante pour : ${resolved.missing.join(', ')}. Saisis-la de nouveau dans le formulaire.`,
          at: Date.now(),
        }
      : await testConnection(resolved.server, {
          secrets: resolved.values,
          ...(this.options.testTimeoutMs ? { timeoutMs: this.options.testTimeoutMs } : {}),
          ...(this.options.platform ? { platform: this.options.platform } : {}),
          ...(this.options.hostEnv ? { hostEnv: this.options.hostEnv } : {}),
        });
    this.repo.updateMcp(id, {
      lastTestAt: result.at,
      lastTestOk: result.ok,
      lastTestMs: result.ms,
      lastTestTools: JSON.stringify(result.tools),
      lastTestError: result.error ?? null,
    });
    const server = this.infoOf(id);
    this.emit({ type: 'updated', server });
    return { server, result };
  }

  // ───────── portée ─────────

  /** Serveur actif pour cette session ? Liaison session > liaison projet > portée globale ; `enabled` est maître. */
  private selected(
    session: Pick<SessionInfo, 'id' | 'projectId'>,
    rows: McpRow[],
    bindings: McpBindingRow[],
  ): McpRow[] {
    return rows.filter((r) => {
      if (!r.enabled) return false;
      const mine = bindings.filter((b) => b.mcpServerId === r.id);
      const bySession = mine.find((b) => b.sessionId === session.id);
      if (bySession) return bySession.enabled;
      const byProject = session.projectId
        ? mine.find((b) => b.projectId === session.projectId)
        : undefined;
      if (byProject) return byProject.enabled;
      return r.enabledGlobal;
    });
  }

  active(projectId: string): Array<{ name: string; transport: McpServerInfo['transport'] }> {
    this.projects.pathOf(projectId);
    return this.selected(
      { id: '', projectId },
      this.repo.listMcp(),
      this.repo.listMcpBindings(),
    ).map((r) => ({ name: r.name, transport: r.transport }));
  }

  /** Construit `mcpServers` d'une session de code. Un serveur défaillant ne bloque jamais la session. */
  async resolveSession(session: SessionInfo): Promise<McpLaunch> {
    const launch: McpLaunch = { servers: {}, statuses: [], secretValues: [] };
    if (session.kind !== 'code') return launch;
    const chosen = this.selected(session, this.repo.listMcp(), this.repo.listMcpBindings());
    for (const row of chosen) {
      try {
        const r = await this.resolve(row);
        launch.secretValues.push(...r.values);
        if (r.missing.length) {
          launch.statuses.push({
            name: row.name,
            status: 'skipped',
            error: `Valeur manquante pour ${r.missing.join(', ')} : ressaisis-la dans l'onglet MCP.`,
          });
          continue;
        }
        launch.servers[row.name] = toSdkConfig(
          r.server,
          this.options.platform,
          this.options.hostEnv,
        );
        launch.statuses.push({ name: row.name, status: 'pending' });
      } catch (e) {
        this.logger.warn('serveur MCP ignoré au lancement', { server: row.name });
        launch.statuses.push({
          name: row.name,
          status: 'skipped',
          error: redactSecrets(
            `Secrets indisponibles : ${e instanceof Error ? e.message : String(e)}`,
            launch.secretValues,
          ),
        });
      }
    }
    return launch;
  }

  // ───────── import depuis Claude Code (lecture seule de la section mcpServers) ─────────

  importPreview(
    source: 'claude-global' | 'claude-project',
    projectId: string | undefined,
  ): { previewId: string; source: string; path: string; items: McpImportItem[] } {
    let file: string;
    let section: string | undefined;
    if (source === 'claude-global') {
      file = claudeGlobalFile(this.options.homeDir ?? homedir());
      section = readMcpServersSection(file);
    } else {
      if (!projectId) throw new ProtocolError('invalid_message', 'projectId requis');
      const dir = this.projects.pathOf(projectId);
      file = claudeProjectFile(dir);
      section = readMcpServersSection(file, dir);
    }
    const parsed = section === undefined ? [] : parseServers(section, this.list());
    const previewId = this.previews.create(source, projectId, parsed);
    return { previewId, source, path: file, items: parsed.map((p) => p.item) };
  }

  async import(
    previewId: string,
    names: string[],
    enabledGlobal: boolean,
  ): Promise<McpServerInfo[]> {
    const preview = this.previews.take(previewId);
    const wanted = new Set(names);
    const done: McpServerInfo[] = [];
    for (const p of preview.servers) {
      if (!wanted.has(p.item.name) || !p.input || p.item.invalid || p.item.duplicate) continue;
      const added = await this.add({
        ...p.input,
        enabledGlobal: preview.source === 'claude-global' ? enabledGlobal : false,
      });
      done.push(
        preview.source === 'claude-project' && preview.projectId
          ? this.bind(added.id, { projectId: preview.projectId }, true)
          : added,
      );
    }
    return done;
  }
}
