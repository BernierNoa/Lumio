import type { ArtifactDetail, ArtifactInfo } from '@lumio/protocol';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { CoreClient } from '../core/client';
import type { ChatStore } from '../store';

export interface ArtifactsUiState {
  artifacts: Record<string, ArtifactInfo>;
  loaded: boolean;
  selectedId: string | null;
  detail: ArtifactDetail | null;
  detailLoading: boolean;
  busy: boolean;
  error: string | null;
}

const infoOf = (d: ArtifactDetail): ArtifactInfo => ({
  id: d.id,
  sessionId: d.sessionId,
  title: d.title,
  kind: d.kind,
  version: d.version,
  shared: d.shared,
  sharePath: d.sharePath,
  createdAt: d.createdAt,
  updatedAt: d.updatedAt,
});

/** Artéfacts persistants : liste, lecture, suppression, partage par lien public révocable. */
export class ArtifactsController {
  readonly store: StoreApi<ArtifactsUiState> = createStore<ArtifactsUiState>(() => ({
    artifacts: {},
    loaded: false,
    selectedId: null,
    detail: null,
    detailLoading: false,
    busy: false,
    error: null,
  }));

  constructor(
    private readonly client: CoreClient,
    private readonly chat: ChatStore,
  ) {}

  start(): () => void {
    const offMsg = this.client.subscribe((m) => {
      if (m.type === 'artifact.updated') {
        this.upsert(m.artifact);
        // Le message ne porte pas le contenu : si l'artéfact ouvert a changé, on relit sa dernière version.
        const { selectedId, detail } = this.store.getState();
        if (selectedId === m.artifact.id && detail) void this.reloadDetail(m.artifact.id);
      } else if (m.type === 'artifact.removed') {
        this.drop(m.artifactId);
      }
    });
    const offLink = this.chat.subscribe((s, prev) => {
      if (s.link === 'open' && prev.link !== 'open') void this.refresh();
    });
    if (this.chat.getState().link === 'open') void this.refresh();
    return () => {
      offMsg();
      offLink();
    };
  }

  /** Adresse publique d'un artéfact partagé (préfixée par l'adresse du cœur, sous-chemin web compris). */
  shareUrl(info: Pick<ArtifactInfo, 'sharePath'> | null | undefined): string | null {
    if (!info?.sharePath) return null;
    const base = this.client.httpBase.replace(/\/+$/, '');
    return base ? `${base}${info.sharePath}` : info.sharePath;
  }

  private upsert(artifact: ArtifactInfo): void {
    this.store.setState((s) => ({ artifacts: { ...s.artifacts, [artifact.id]: artifact } }));
  }

  private applyDetail(detail: ArtifactDetail): void {
    this.store.setState((s) => ({
      artifacts: { ...s.artifacts, [detail.id]: infoOf(detail) },
      ...(s.selectedId === detail.id ? { detail } : {}),
    }));
  }

  private drop(id: string): void {
    this.store.setState((s) => {
      const artifacts = { ...s.artifacts };
      delete artifacts[id];
      const selected = s.selectedId === id;
      return {
        artifacts,
        ...(selected ? { selectedId: null, detail: null, detailLoading: false } : {}),
      };
    });
  }

  private fail(e: unknown): never {
    const message = e instanceof Error ? e.message : String(e);
    this.store.setState({ error: message, busy: false, detailLoading: false });
    throw e instanceof Error ? e : new Error(message);
  }

  async refresh(): Promise<void> {
    try {
      const r = await this.client.request({ type: 'artifact.list' });
      if (r.command !== 'artifact.list') return;
      this.store.setState((s) => {
        const artifacts = Object.fromEntries(r.data.artifacts.map((a) => [a.id, a]));
        const selectedId = s.selectedId && artifacts[s.selectedId] ? s.selectedId : null;
        return {
          artifacts,
          loaded: true,
          error: null,
          selectedId,
          ...(selectedId ? {} : { detail: null, detailLoading: false }),
        };
      });
    } catch (e) {
      this.store.setState({ error: e instanceof Error ? e.message : String(e) });
    }
  }

  private async reloadDetail(id: string): Promise<void> {
    try {
      const r = await this.client.request({ type: 'artifact.get', artifactId: id });
      if (r.command !== 'artifact.get') return;
      const { selectedId } = this.store.getState();
      if (selectedId !== id) return;
      this.applyDetail(r.data.artifact);
    } catch {
      /* artéfact supprimé entre-temps : le message artifact.removed nettoie l'état */
    }
  }

  async open(id: string): Promise<void> {
    this.store.setState({ selectedId: id, detail: null, detailLoading: true, error: null });
    try {
      const r = await this.client.request({ type: 'artifact.get', artifactId: id });
      if (r.command !== 'artifact.get') return;
      if (this.store.getState().selectedId !== id) return;
      this.store.setState((s) => ({
        detail: r.data.artifact,
        detailLoading: false,
        artifacts: { ...s.artifacts, [r.data.artifact.id]: infoOf(r.data.artifact) },
        error: null,
      }));
    } catch (e) {
      if (this.store.getState().selectedId === id)
        this.store.setState({
          detail: null,
          detailLoading: false,
          error: e instanceof Error ? e.message : String(e),
        });
    }
  }

  close(): void {
    this.store.setState({ selectedId: null, detail: null, detailLoading: false, error: null });
  }

  async remove(id: string): Promise<void> {
    this.store.setState({ busy: true, error: null });
    try {
      const r = await this.client.request({ type: 'artifact.delete', artifactId: id });
      if (r.command !== 'artifact.delete') return;
      this.drop(id);
      this.store.setState({ busy: false });
    } catch (e) {
      this.fail(e);
    }
  }

  async share(id: string): Promise<void> {
    this.store.setState({ busy: true, error: null });
    try {
      const r = await this.client.request({ type: 'artifact.share', artifactId: id });
      if (r.command !== 'artifact.share') return;
      this.applyDetail(r.data.artifact);
      this.store.setState({ busy: false });
    } catch (e) {
      this.fail(e);
    }
  }

  async unshare(id: string): Promise<void> {
    this.store.setState({ busy: true, error: null });
    try {
      const r = await this.client.request({ type: 'artifact.unshare', artifactId: id });
      if (r.command !== 'artifact.unshare') return;
      this.applyDetail(r.data.artifact);
      this.store.setState({ busy: false });
    } catch (e) {
      this.fail(e);
    }
  }
}
