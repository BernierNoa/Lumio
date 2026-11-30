import type { SearchHit, UsageSummary } from '@lumio/protocol';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { CoreError, type CoreClient } from '../core/client';

export interface UsageUiState {
  days: number;
  summary: UsageSummary | null;
  loading: boolean;
  error: string | null;
}

/** Tableau de bord des quotas et recherche globale : simples lectures du cœur affiché. */
export class UsageController {
  readonly store: StoreApi<UsageUiState> = createStore<UsageUiState>(() => ({
    days: 7,
    summary: null,
    loading: false,
    error: null,
  }));

  constructor(private readonly client: CoreClient) {}

  async refresh(days = this.store.getState().days): Promise<void> {
    this.store.setState({ days, loading: true });
    try {
      const r = await this.client.request({
        type: 'usage.summary',
        days,
        utcOffsetMinutes: new Date().getTimezoneOffset(),
      });
      if (r.command === 'usage.summary')
        this.store.setState({ summary: r.data.summary, loading: false, error: null });
    } catch (e) {
      this.store.setState({
        loading: false,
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
