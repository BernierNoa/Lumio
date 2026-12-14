import {
  MEMORY_IMPORT_MAX,
  parseMemoryText,
  type MemoryCategory,
  type MemoryConsolidationResult,
  type MemoryEmbeddingStatus,
  type MemoryEntityGraph,
  type MemoryExportFile,
  type MemoryHealthReport,
  type MemoryImportItem,
  type MemoryItemInfo,
  type MemoryPatch,
  type MemoryPreviewResult,
  type MemoryScope,
} from '@lumio/protocol';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { CoreError, type CoreClient } from '../core/client';

export interface MemoryUiState {
  items: MemoryItemInfo[];
  archivedItems: MemoryItemInfo[];
  health: MemoryHealthReport | null;
  preview: MemoryPreviewResult | null;
  embedding: MemoryEmbeddingStatus | null;
  graph: MemoryEntityGraph | null;
  loaded: boolean;
  busy: boolean;
  error: string | null;
}

/** Contenu du fichier d'export v2 : format portable (sans identifiants ni compteurs). */
export function buildMemoryExport(items: readonly MemoryItemInfo[]): string {
  const file: MemoryExportFile = {
    lumioMemory: 2,
    items: items
      .filter((i) => i.status === 'active')
      .map((i) => ({
        content: i.content,
        scope: i.scope,
        scopeId: i.scopeId,
        category: i.category,
        tags: i.tags,
        entities: i.entities,
        importance: i.importance,
        pinned: i.pinned,
      })),
  };
  return JSON.stringify(file, null, 2);
}

/**
 * Lit un fichier d'import : JSON Lumio v1/v2, tableau JSON, ou Markdown/Obsidian
 * (frontmatter YAML extrait en tags/catégorie, wikilinks extraits en entités, puces nettoyées).
 */
export function parseMemoryImport(raw: string, fileNameHint = ''): MemoryImportItem[] {
  return parseMemoryText(raw, fileNameHint);
}

/** Combine plusieurs fichiers importés en une seule liste bornée à MEMORY_IMPORT_MAX. */
export function parseMemoryFiles(
  files: ReadonlyArray<{ name: string; content: string }>,
): MemoryImportItem[] {
  const all: MemoryImportItem[] = [];
  for (const f of files) {
    all.push(...parseMemoryImport(f.content, f.name));
  }
  if (!all.length) throw new Error('Aucun fait exploitable dans ces fichiers');
  if (all.length > MEMORY_IMPORT_MAX) {
    throw new Error(`Trop de faits (${all.length}) : maximum ${MEMORY_IMPORT_MAX} par import`);
  }
  return all;
}

/** Mémoire persistante v2 de Lumio : CRUD, recherche, simulateur, santé, consolidation, embeddings, sync. */
export class MemoryController {
  readonly store: StoreApi<MemoryUiState> = createStore<MemoryUiState>(() => ({
    items: [],
    archivedItems: [],
    health: null,
    preview: null,
    embedding: null,
    graph: null,
    loaded: false,
    busy: false,
    error: null,
  }));

  constructor(private readonly client: CoreClient) {}

  private setActive(items: MemoryItemInfo[]): void {
    this.store.setState({ items, loaded: true, error: null });
  }

  private setAll(all: MemoryItemInfo[]): void {
    const items = all.filter((i) => i.status === 'active');
    const archivedItems = all.filter((i) => i.status !== 'active');
    this.store.setState({ items, archivedItems, loaded: true, error: null });
  }

  private handleError(e: unknown): void {
    if (!(e instanceof CoreError && e.code === 'unavailable')) {
      this.store.setState({ error: e instanceof Error ? e.message : String(e) });
    }
  }

  private async run<T extends { items: MemoryItemInfo[] }>(
    req: () => Promise<{ data: T } | null>,
    includesArchived = false,
  ): Promise<T | null> {
    try {
      const r = await req();
      if (!r) return null;
      if (includesArchived) this.setAll(r.data.items);
      else this.setActive(r.data.items);
      return r.data;
    } catch (e) {
      this.handleError(e);
      return null;
    }
  }

  async refresh(includeArchived = true): Promise<void> {
    await this.run(async () => {
      const r = await this.client.request({ type: 'memory.list', includeArchived });
      return r.command === 'memory.list' ? r : null;
    }, includeArchived);
  }

  async loadDiagnostics(): Promise<void> {
    try {
      const [h, e, g] = await Promise.all([
        this.client.request({ type: 'memory.health' }),
        this.client.request({ type: 'memory.embeddingStatus' }),
        this.client.request({ type: 'memory.graph' }),
      ]);
      this.store.setState({
        ...(h.command === 'memory.health' ? { health: h.data.health } : {}),
        ...(e.command === 'memory.embeddingStatus' ? { embedding: e.data.status } : {}),
        ...(g.command === 'memory.graph' ? { graph: g.data.graph } : {}),
      });
    } catch (err) {
      this.handleError(err);
    }
  }

  async add(
    content: string,
    opts: {
      scope?: MemoryScope;
      scopeId?: string;
      category?: MemoryCategory;
      tags?: string[];
      importance?: number;
      pinned?: boolean;
      expiresAt?: number | null;
    } = {},
  ): Promise<void> {
    await this.run(async () => {
      const r = await this.client.request({
        type: 'memory.add',
        content,
        scope: opts.scope ?? 'global',
        ...(opts.scopeId ? { scopeId: opts.scopeId } : {}),
        ...(opts.category ? { category: opts.category } : {}),
        ...(opts.tags?.length ? { tags: opts.tags } : {}),
        ...(opts.importance ? { importance: opts.importance } : {}),
        ...(opts.pinned ? { pinned: true } : {}),
        ...(opts.expiresAt !== undefined ? { expiresAt: opts.expiresAt } : {}),
      });
      return r.command === 'memory.add' ? r : null;
    });
    void this.loadDiagnostics();
  }

  async update(memoryId: string, patch: MemoryPatch): Promise<void> {
    await this.run(async () => {
      const r = await this.client.request({ type: 'memory.update', memoryId, patch });
      return r.command === 'memory.update' ? r : null;
    });
    void this.loadDiagnostics();
  }

  async pin(memoryId: string, pinned: boolean): Promise<void> {
    await this.run(async () => {
      const r = await this.client.request({ type: 'memory.pin', memoryId, pinned });
      return r.command === 'memory.pin' ? r : null;
    });
  }

  async remove(memoryId: string): Promise<void> {
    await this.run(async () => {
      const r = await this.client.request({ type: 'memory.remove', memoryId });
      return r.command === 'memory.remove' ? r : null;
    });
    void this.refresh(true);
    void this.loadDiagnostics();
  }

  async restore(memoryId: string): Promise<void> {
    await this.run(async () => {
      const r = await this.client.request({ type: 'memory.restore', memoryId });
      return r.command === 'memory.restore' ? r : null;
    }, true);
    void this.loadDiagnostics();
  }

  async purge(memoryId: string): Promise<void> {
    await this.run(async () => {
      const r = await this.client.request({ type: 'memory.purge', memoryId });
      return r.command === 'memory.purge' ? r : null;
    }, true);
    void this.loadDiagnostics();
  }

  async bulkRemove(memoryIds: string[]): Promise<number> {
    if (!memoryIds.length) return 0;
    const d = await this.run(async () => {
      const r = await this.client.request({ type: 'memory.bulkRemove', memoryIds });
      return r.command === 'memory.bulkRemove' ? r : null;
    });
    void this.refresh(true);
    void this.loadDiagnostics();
    return d?.removed ?? 0;
  }

  async clear(): Promise<void> {
    await this.run(async () => {
      const r = await this.client.request({ type: 'memory.clear' });
      return r.command === 'memory.clear' ? r : null;
    }, true);
    void this.loadDiagnostics();
  }

  /** Importe des faits ; retourne le nombre traité (les doublons sont fusionnés par le cœur). */
  async import(items: MemoryImportItem[]): Promise<number> {
    const d = await this.run(async () => {
      const r = await this.client.request({
        type: 'memory.import',
        items: items.map((i) => ({
          content: i.content,
          scope: i.scope ?? 'global',
          scopeId: i.scopeId ?? '',
          category: i.category ?? 'fact',
          tags: i.tags ?? [],
          entities: i.entities ?? [],
          importance: i.importance ?? 3,
          pinned: i.pinned ?? false,
        })),
      });
      return r.command === 'memory.import' ? r : null;
    });
    void this.loadDiagnostics();
    return d?.imported ?? 0;
  }

  async previewContext(opts: {
    query?: string;
    projectId?: string | null;
    chatProjectId?: string | null;
  }): Promise<MemoryPreviewResult | null> {
    try {
      const r = await this.client.request({
        type: 'memory.preview',
        ...(opts.query ? { query: opts.query } : {}),
        ...(opts.projectId !== undefined ? { projectId: opts.projectId } : {}),
        ...(opts.chatProjectId !== undefined ? { chatProjectId: opts.chatProjectId } : {}),
      });
      if (r.command !== 'memory.preview') return null;
      this.store.setState({ preview: r.data.preview, error: null });
      return r.data.preview;
    } catch (e) {
      this.handleError(e);
      return null;
    }
  }

  async cleanup(opts: { removeYaml?: boolean; archiveExpired?: boolean } = {}): Promise<number> {
    const d = await this.run(async () => {
      const r = await this.client.request({ type: 'memory.cleanup', ...opts });
      return r.command === 'memory.cleanup' ? r : null;
    });
    void this.refresh(true);
    void this.loadDiagnostics();
    return d?.cleaned ?? 0;
  }

  async consolidate(): Promise<MemoryConsolidationResult | null> {
    this.store.setState({ busy: true, error: null });
    try {
      const r = await this.client.request({ type: 'memory.consolidate' }, { timeoutMs: 90_000 });
      if (r.command !== 'memory.consolidate') return null;
      this.setActive(r.data.items);
      void this.refresh(true);
      void this.loadDiagnostics();
      return r.data.result;
    } catch (e) {
      this.handleError(e);
      return null;
    } finally {
      this.store.setState({ busy: false });
    }
  }

  async downloadEmbeddings(): Promise<MemoryEmbeddingStatus | null> {
    this.store.setState({ busy: true, error: null });
    try {
      const r = await this.client.request(
        { type: 'memory.embeddingDownload' },
        { timeoutMs: 300_000 },
      );
      if (r.command !== 'memory.embeddingDownload') return null;
      this.store.setState({ embedding: r.data.status });
      void this.refresh(true);
      void this.loadDiagnostics();
      return r.data.status;
    } catch (e) {
      this.handleError(e);
      return null;
    } finally {
      this.store.setState({ busy: false });
    }
  }

  async syncProject(
    projectId: string,
    direction: 'export' | 'import',
  ): Promise<{ synced: number; path: string } | null> {
    try {
      const r = await this.client.request({ type: 'memory.syncProject', projectId, direction });
      if (r.command !== 'memory.syncProject') return null;
      this.setActive(r.data.items);
      void this.loadDiagnostics();
      return { synced: r.data.synced, path: r.data.path };
    } catch (e) {
      this.handleError(e);
      return null;
    }
  }
}
