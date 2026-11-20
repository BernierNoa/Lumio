import type {
  McpImportItem,
  McpServerInfo,
  McpServerInput,
  McpServerPatch,
  McpTestResult,
} from '@lumio/protocol';
import type { CoreClient } from '../core/client';
import type { ChatStore } from '../store';

export interface ImportPreview {
  previewId: string;
  source: 'claude-global' | 'claude-project';
  path: string;
  items: McpImportItem[];
}

/**
 * Actions de l'onglet MCP. Les méthodes qui modifient le registre lèvent l'erreur du cœur (message clair) :
 * le formulaire l'affiche à l'endroit voulu. Les valeurs secrètes ne font qu'un aller (envoi) : jamais relues.
 */
export class McpController {
  constructor(
    private readonly client: CoreClient,
    private readonly store: ChatStore,
  ) {}

  select(id: string | 'new' | null): void {
    this.store.actions.selectMcp(id);
  }

  async add(server: McpServerInput): Promise<McpServerInfo> {
    const r = await this.client.request({ type: 'mcp.add', server });
    if (r.command !== 'mcp.add') throw new Error('Réponse inattendue');
    this.store.actions.upsertMcp(r.data.server);
    this.store.actions.selectMcp(r.data.server.id);
    return r.data.server;
  }

  async update(serverId: string, patch: McpServerPatch): Promise<McpServerInfo> {
    const r = await this.client.request({ type: 'mcp.update', serverId, patch });
    if (r.command !== 'mcp.update') throw new Error('Réponse inattendue');
    this.store.actions.upsertMcp(r.data.server);
    return r.data.server;
  }

  async remove(serverId: string): Promise<void> {
    await this.client.request({ type: 'mcp.remove', serverId });
    this.store.actions.removeMcp(serverId);
  }

  async test(serverId: string): Promise<McpTestResult | null> {
    this.store.actions.setMcpTesting(serverId, true);
    try {
      const r = await this.client.request({ type: 'mcp.test', serverId });
      if (r.command !== 'mcp.test') return null;
      this.store.actions.upsertMcp(r.data.server);
      return r.data.result;
    } catch (e) {
      this.store.actions.addNotice('request', e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      this.store.actions.setMcpTesting(serverId, false);
    }
  }

  async bind(serverId: string, projectId: string, enabled: boolean | null): Promise<void> {
    const r = await this.client.request({ type: 'mcp.bind', serverId, projectId, enabled });
    if (r.command === 'mcp.bind') this.store.actions.upsertMcp(r.data.server);
    await this.loadActive(projectId);
  }

  async importPreview(
    source: 'claude-global' | 'claude-project',
    projectId?: string,
  ): Promise<ImportPreview> {
    const r = await this.client.request({
      type: 'mcp.importPreview',
      source,
      ...(projectId ? { projectId } : {}),
    });
    if (r.command !== 'mcp.importPreview') throw new Error('Réponse inattendue');
    return { previewId: r.data.previewId, source, path: r.data.path, items: r.data.items };
  }

  async import(
    previewId: string,
    names: string[],
    enabledGlobal: boolean,
  ): Promise<McpServerInfo[]> {
    const r = await this.client.request({ type: 'mcp.import', previewId, names, enabledGlobal });
    if (r.command !== 'mcp.import') throw new Error('Réponse inattendue');
    for (const s of r.data.servers) this.store.actions.upsertMcp(s);
    const first = r.data.servers[0];
    if (first) this.store.actions.selectMcp(first.id);
    return r.data.servers;
  }

  /** Serveurs effectivement injectés pour un projet (indicateur de l'onglet Code). */
  async loadActive(projectId: string): Promise<void> {
    try {
      const r = await this.client.request({ type: 'mcp.active', projectId });
      if (r.command === 'mcp.active') this.store.actions.setMcpActive(projectId, r.data.servers);
    } catch {
      /* indicateur facultatif */
    }
  }
}
