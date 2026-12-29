import type { Provider, SearchHit, UsageSummary } from '@lumio/protocol';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { CoreError, type CoreClient } from '../core/client';

export interface UsageUiState {
  days: number;
  provider: Provider | null;
  summary: UsageSummary | null;
  loading: boolean;
  probing: boolean;
  error: string | null;
}

/** Tableau de bord des quotas et recherche globale : simples lectures du cœur affiché. */
export class UsageController {
  readonly store: StoreApi<UsageUiState> = createStore<UsageUiState>(() => ({
    days: 7,
    provider: null,
    summary: null,
    loading: false,
    probing: false,
    error: null,
  }));

  private poll: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly client: CoreClient) {
    this.client.subscribe?.((m) => {
      if (m.type !== 'usage.limitsUpdated') return;
      const cur = this.store.getState().summary;
      if (!cur) return;
      this.store.setState({ summary: { ...cur, limits: m.limits } });
      // Relit l'état des sondes (une autre peut encore tourner, ou avoir échoué).
      void this.refresh(undefined, undefined, { silent: true });
    });
  }

  async refresh(
    days = this.store.getState().days,
    provider: Provider | null = this.store.getState().provider,
    opts?: { probe?: boolean; silent?: boolean },
  ): Promise<void> {
    const probing = opts?.probe === true;
    this.store.setState({
      days,
      provider,
      ...(opts?.silent ? {} : { loading: true }),
      ...(probing ? { probing: true } : {}),
    });
    try {
      const request = {
        type: 'usage.summary' as const,
        days,
        utcOffsetMinutes: new Date().getTimezoneOffset(),
        ...(provider ? { provider } : {}),
        ...(probing ? { probe: true } : {}),
      };
      // Sonder les quotas lance des CLI : bien plus long que le délai standard.
      const r = await (probing
        ? this.client.request(request, { timeoutMs: 90_000 })
        : this.client.request(request));
      if (r.command !== 'usage.summary') return;
      const { summary } = r.data;
      const cur = this.store.getState();
      // Réponse d'une relecture silencieuse alors que la période ou le filtre a changé entre-temps.
      if (cur.days !== days || cur.provider !== provider) return;
      this.store.setState({
        summary,
        loading: false,
        probing: summary.probing ?? false,
        error: null,
      });
      // Le cœur répond tout de suite et sonde en arrière-plan : on suit jusqu'à la fin, même sans notification.
      clearTimeout(this.poll);
      if (summary.probing)
        this.poll = setTimeout(
          () => void this.refresh(undefined, undefined, { silent: true }),
          3_000,
        );
    } catch (e) {
      this.store.setState({
        loading: false,
        probing: false,
        error:
          e instanceof CoreError && e.code === 'unavailable'
            ? null
            : e instanceof Error
              ? e.message
              : String(e),
      });
    }
  }

  /** Recherche globale ; erreurs avalées (la palette affiche simplement « aucun résultat »). */
  async search(query: string, limit = 20): Promise<SearchHit[]> {
    if (query.trim().length < 2) return [];
    try {
      const r = await this.client.request({ type: 'search.query', query, limit });
      return r.command === 'search.query' ? r.data.hits : [];
    } catch {
      return [];
    }
  }
}
