import {
  MEMORY_IMPORT_MAX,
  MemoryExportFile,
  MemoryImportItem,
  type MemoryItemInfo,
} from '@lumio/protocol';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { CoreError, type CoreClient } from '../core/client';

export interface MemoryUiState {
  items: MemoryItemInfo[];
  loaded: boolean;
  error: string | null;
}

/** Contenu du fichier d'export : format portable (sans identifiants ni compteurs). */
export function buildMemoryExport(items: readonly MemoryItemInfo[]): string {
  const file: MemoryExportFile = {
    lumioMemory: 1,
    items: items.map((i) => ({
      content: i.content,
      scope: i.scope,
      scopeId: i.scopeId,
      pinned: i.pinned,
    })),
  };
  return JSON.stringify(file, null, 2);
}

/**
 * Lit un fichier d'import : JSON Lumio (`{ lumioMemory: 1, items }`), tableau JSON de textes ou d'objets,
 * ou texte brut (une ligne = un fait, puces `-`/`*` ignorées). Lève une erreur lisible si rien n'est exploitable.
 */
export function parseMemoryImport(raw: string): MemoryImportItem[] {
  const text = raw.trim();
  if (!text) throw new Error('Fichier vide');
  let items: MemoryImportItem[];
  if (text.startsWith('{') || text.startsWith('[')) {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error('JSON invalide');
    }
    if (Array.isArray(json)) {
      items = json.map((v) => (typeof v === 'string' ? { content: v } : (v as MemoryImportItem)));
    } else {
      const parsed = MemoryExportFile.safeParse(json);
      if (!parsed.success) throw new Error('Format non reconnu (attendu : export Lumio)');
      items = parsed.data.items;
    }
  } else {
    items = text
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
      .filter(Boolean)
      .map((content) => ({ content }));
  }
  const valid = items.filter((i) => MemoryImportItem.safeParse(i).success);
  if (!valid.length) throw new Error('Aucun fait exploitable dans ce fichier');
  if (valid.length > MEMORY_IMPORT_MAX)
    throw new Error(`Trop de faits (${valid.length}) : maximum ${MEMORY_IMPORT_MAX} par import`);
  return valid;
}

/** Mémoire persistante de Lumio : lecture, ajout, épinglage, suppression, import. */
export class MemoryController {
  readonly store: StoreApi<MemoryUiState> = createStore<MemoryUiState>(() => ({
    items: [],
    loaded: false,
    error: null,
  }));

  constructor(private readonly client: CoreClient) {}

  private set(items: MemoryItemInfo[]): void {
    this.store.setState({ items, loaded: true, error: null });
  }

  private async run<T extends { items: MemoryItemInfo[] }>(
    req: () => Promise<{ data: T } | null>,
  ): Promise<T | null> {
    try {
      const r = await req();
      if (!r) return null;
      this.set(r.data.items);
      return r.data;
    } catch (e) {
      if (!(e instanceof CoreError && e.code === 'unavailable'))
        this.store.setState({ error: e instanceof Error ? e.message : String(e) });
      return null;
    }
  }

  async refresh(): Promise<void> {
    await this.run(async () => {
      const r = await this.client.request({ type: 'memory.list' });
      return r.command === 'memory.list' ? r : null;
    });
  }

  async add(content: string, scope: 'global' | 'project' = 'global', scopeId?: string) {
    await this.run(async () => {
      const r = await this.client.request({
        type: 'memory.add',
        content,
        scope,
        ...(scopeId ? { scopeId } : {}),
      });
      return r.command === 'memory.add' ? r : null;
    });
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
  }

  async clear(): Promise<void> {
    await this.run(async () => {
      const r = await this.client.request({ type: 'memory.clear' });
      return r.command === 'memory.clear' ? r : null;
    });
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
          pinned: i.pinned ?? false,
        })),
      });
      return r.command === 'memory.import' ? r : null;
    });
    return d?.imported ?? 0;
  }
}
