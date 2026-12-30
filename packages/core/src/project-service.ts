import { ProtocolError, type ProjectInfo } from '@lumio/protocol';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  detectGit,
  listProjectFiles,
  listProjectFilesAsync,
  pathKey,
  validateProjectDir,
  type GitInfo,
} from './projects';
import { SettingsService, fromTriState, triState } from './settings';
import type { SessionManager } from './session-manager';
import type { ProjectRow, Repo } from './storage/repo';

export type ProjectChange =
  { type: 'updated'; project: ProjectInfo } | { type: 'removed'; projectId: string };

/** Projets = dossiers locaux. Tous les chemins sont validés ici (le renderer n'a aucun accès fichier). */
export class ProjectService {
  private readonly listeners = new Set<(c: ProjectChange) => void>();
  private readonly diskCache = new Map<string, { at: number; available: boolean; git: GitInfo }>();
  private static readonly DISK_TTL_MS = 5_000;

  constructor(
    private readonly repo: Repo,
    private readonly manager: SessionManager,
    private readonly settings: SettingsService = new SettingsService(repo),
  ) {}

  subscribe(l: (c: ProjectChange) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private emit(c: ProjectChange): void {
    for (const l of this.listeners) l(c);
  }

  private diskInfo(dir: string): { available: boolean; git: GitInfo } {
    const cached = this.diskCache.get(dir);
    if (cached && Date.now() - cached.at < ProjectService.DISK_TTL_MS) return cached;
    const available = existsSync(dir);
    const git = available ? detectGit(dir) : { isGit: false, branch: null };
    const entry = { at: Date.now(), available, git };
    this.diskCache.set(dir, entry);
    return entry;
  }

  /** Fiche d'un projet : branche et disponibilité relues sur le disque (cache court 5 s). */
  toInfo(row: ProjectRow): ProjectInfo {
    const eff = this.settings.effective(row);
    const { available, git } = this.diskInfo(row.path);
    return {
      id: row.id,
      name: row.name,
      path: row.path,
      createdAt: row.createdAt,
      useClaudeSettings: eff.useClaudeSettings,
      claudeSettings: triState(row.useClaudeSettingsOverride),
      connectors: triState(row.includeConnectorsOverride),
      includeConnectors: eff.includeConnectors,
      isGit: git.isGit,
      branch: git.branch,
      available,
      verifyCommand: row.verifyCommand ?? null,
      maxConcurrentTasks: row.maxConcurrentTasks ?? 2,
      queueActive: Boolean(row.queueActive),
      kanbanWebhookConfigured: Boolean(row.kanbanWebhookDigest),
    };
  }

  /** Rediffuse toutes les fiches (les valeurs effectives dépendent des réglages globaux). */
  refreshAll(): void {
    this.diskCache.clear();
    for (const p of this.list()) this.emit({ type: 'updated', project: p });
  }

  list(): ProjectInfo[] {
    return this.repo.listProjects().map((r) => this.toInfo(r));
  }

  add(inputPath: string, name?: string): ProjectInfo {
    const real = validateProjectDir(inputPath);
    const key = pathKey(real);
    const existing = this.repo.listProjects().find((p) => pathKey(p.path) === key);
    if (existing) return this.toInfo(existing); // déjà ajouté : idempotent
    const row: ProjectRow = {
      id: randomUUID(),
      name: name?.trim() || path.basename(real) || real,
      path: real,
      createdAt: Date.now(),
      useClaudeSettings: false,
      useClaudeSettingsOverride: null,
      includeConnectorsOverride: null,
      verifyCommand: null,
      reviewProvider: null,
      reviewModel: null,
      maxConcurrentTasks: 2,
      queueActive: false,
      kanbanWebhookDigest: null,
    };
    this.repo.insertProject(row);
    const info = this.toInfo(row);
    this.emit({ type: 'updated', project: info });
    return info;
  }

  private require(projectId: string): ProjectRow {
    const p = this.repo.getProject(projectId);
    if (!p) throw new ProtocolError('unknown_project', `Projet inconnu : ${projectId}`);
    return p;
  }

  /** Dossier d'un projet, revérifié sur le disque (git et terminal n'acceptent jamais un chemin du client). */
  pathOf(projectId: string): string {
    const p = this.require(projectId);
    if (!existsSync(p.path))
      throw new ProtocolError('invalid_path', `Dossier introuvable : ${p.path}`);
    return p.path;
  }

  update(
    projectId: string,
    patch: {
      name?: string | undefined;
      useClaudeSettings?: boolean | undefined;
      claudeSettings?: 'inherit' | 'on' | 'off' | undefined;
      connectors?: 'inherit' | 'on' | 'off' | undefined;
    },
  ): ProjectInfo {
    this.require(projectId);
    const set: Partial<Omit<ProjectRow, 'id'>> = {};
    if (patch.name !== undefined) set.name = patch.name.trim();
    // Ancien booléen (Phase 4) : « activé » = surcharge `on`, « désactivé » = hérite du global.
    if (patch.useClaudeSettings !== undefined)
      set.useClaudeSettingsOverride = patch.useClaudeSettings ? true : null;
    if (patch.claudeSettings !== undefined)
      set.useClaudeSettingsOverride = fromTriState(patch.claudeSettings);
    if (patch.connectors !== undefined)
      set.includeConnectorsOverride = fromTriState(patch.connectors);
    if (Object.keys(set).length) this.repo.updateProject(projectId, set);
    const info = this.toInfo(this.require(projectId));
    this.emit({ type: 'updated', project: info });
    return info;
  }

  /** Supprime le projet et ses sessions ; les fichiers du dossier ne sont jamais touchés. */
  async remove(projectId: string): Promise<void> {
    this.require(projectId);
    for (const id of this.repo.sessionIdsOfProject(projectId)) await this.manager.delete(id);
    this.repo.deleteProject(projectId);
    this.emit({ type: 'removed', projectId });
  }

  files(projectId: string, query: string, limit: number): { files: string[]; truncated: boolean } {
    const p = this.require(projectId);
    if (!existsSync(p.path))
      throw new ProtocolError('invalid_path', `Dossier introuvable : ${p.path}`);
    return listProjectFiles(p.path, query, limit);
  }

  async filesAsync(
    projectId: string,
    query: string,
    limit: number,
  ): Promise<{ files: string[]; truncated: boolean }> {
    const p = this.require(projectId);
    if (!existsSync(p.path))
      throw new ProtocolError('invalid_path', `Dossier introuvable : ${p.path}`);
    return listProjectFilesAsync(p.path, query, limit);
  }
}
