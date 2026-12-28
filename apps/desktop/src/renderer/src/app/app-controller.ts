import type { AppSettings, Provider } from '@lumio/protocol';
import type { CoreClient } from '../core/client';
import type { ChatStore } from '../store';

/** Réglages globaux, état de connexion à Claude Code et informations du cœur. Aucun identifiant ne passe ici. */
export class AppController {
  private checkingProviders: Promise<void> | null = null;
  constructor(
    private readonly client: CoreClient,
    private readonly store: ChatStore,
  ) {}

  async updateSettings(patch: Partial<AppSettings>): Promise<void> {
    try {
      const r = await this.client.request({ type: 'settings.update', patch });
      if (r.command === 'settings.update') this.store.actions.setSettings(r.data.settings);
    } catch (e) {
      this.store.actions.addNotice('request', e instanceof Error ? e.message : String(e));
    }
  }

  /** Vérifie que Claude Code est utilisable et connecté (le cœur lance le binaire officiel). */
  async checkClaude(): Promise<void> {
    const current = this.store.getState().claude;
    const previous =
      current.phase === 'done'
        ? current.check
        : current.phase === 'checking'
          ? current.previous
          : undefined;
    this.store.actions.setClaude({ phase: 'checking', ...(previous ? { previous } : {}) });
    try {
      const r = await this.client.request({ type: 'claude.check' });
      if (r.command === 'claude.check')
        this.store.actions.setClaude({ phase: 'done', check: r.data.check });
    } catch (e) {
      this.store.actions.setClaude({
        phase: 'done',
        check: { state: 'error', message: e instanceof Error ? e.message : String(e) },
      });
    }
  }

  async checkProviders(refresh = false): Promise<void> {
    if (!refresh && this.checkingProviders) return this.checkingProviders;
    const run = (async () => {
      try {
        // Vérifier tous les CLI prend 10 à 20 s : bien au-delà du délai standard.
        const r = await this.client.request(
          { type: 'providers.status', ...(refresh ? { refresh } : {}) },
          { timeoutMs: 90_000 },
        );
        if (r.command === 'providers.status') {
          this.store.actions.setProviders(r.data.providers);
        }
      } catch (e) {
        this.store.actions.addNotice('request', e instanceof Error ? e.message : String(e));
      }
    })();
    if (!refresh) {
      this.checkingProviders = run.finally(() => {
        if (this.checkingProviders === run) this.checkingProviders = null;
      });
      return this.checkingProviders;
    }
    return run;
  }

  /** Télécharge et installe un fournisseur sur la machine du cœur (PC local ou serveur distant). */
  async installProvider(provider: Provider): Promise<void> {
    try {
      await this.client.request({ type: 'providers.install', provider });
      await this.checkProviders();
    } catch (e) {
      this.store.actions.addNotice('request', e instanceof Error ? e.message : String(e));
    }
  }

  /** Enregistre (ou supprime, clé vide) la clé API d'un fournisseur ; la clé reste sur la machine du cœur. */
  async setProviderKey(provider: Provider, key: string): Promise<boolean> {
    try {
      await this.client.request({ type: 'providers.setKey', provider, key });
      await this.checkProviders();
      return true;
    } catch (e) {
      this.store.actions.addNotice('request', e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  async refreshModels(provider: Provider): Promise<void> {
    try {
      const r = await this.client.request({ type: 'providers.models', provider });
      if (r.command === 'providers.models') {
        const current = this.store.getState().providers;
        const next = current.map((p) =>
          p.provider === provider ? { ...p, models: r.data.models } : p,
        );
        this.store.actions.setProviders(next);
      }
    } catch (e) {
      this.store.actions.addNotice('request', e instanceof Error ? e.message : String(e));
    }
  }

  async loadCoreInfo(): Promise<void> {
    try {
      const r = await this.client.request({ type: 'core.info' });
      if (r.command === 'core.info') this.store.actions.setCoreInfo(r.data.info);
    } catch {
      /* informations facultatives */
    }
  }
}
