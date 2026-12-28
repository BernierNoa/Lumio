import { AppSettings, DEFAULT_SETTINGS } from '@lumio/protocol';
import type { ProjectRow, Repo } from './storage/repo';

export interface EffectiveClaude {
  /** Charger les réglages Claude Code de l'utilisateur (settingSources user/project/local). */
  useClaudeSettings: boolean;
  /** Inclure les connecteurs du compte Claude ; faux = `strictMcpConfig` (seuls les serveurs du registre Lumio). */
  includeConnectors: boolean;
}

/** Réglages globaux (base SQLite) et résolution des surcharges par projet. */
export class SettingsService {
  private readonly listeners = new Set<(s: AppSettings) => void>();
  private cache: { version: number; value: AppSettings } | null = null;
  constructor(private readonly repo: Repo) {}

  subscribe(l: (s: AppSettings) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  get(): AppSettings {
    if (this.cache && this.cache.version === this.repo.settingsVersion) {
      return { ...this.cache.value };
    }
    const stored = this.repo.listSettings();
    // Une valeur invalide en base ne casse jamais l'app : le défaut du champ s'applique.
    const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    for (const [k, v] of Object.entries(stored)) {
      const field = AppSettings.shape[k as keyof AppSettings];
      const parsed = field?.safeParse(v);
      if (parsed?.success) out[k] = parsed.data;
    }
    this.cache = { version: this.repo.settingsVersion, value: out as AppSettings };
    return { ...this.cache.value };
  }

  update(patch: Partial<AppSettings>): AppSettings {
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) this.repo.setSetting(k, v);
    this.cache = null;
    const next = this.get();
    for (const l of this.listeners) l(next);
    return next;
  }

  /** Valeurs effectives pour un projet (ou aucun, ex. chat) : surcharge du projet, sinon réglage global. */
  effective(project: ProjectRow | undefined): EffectiveClaude {
    const g = this.get();
    return {
      useClaudeSettings: project?.useClaudeSettingsOverride ?? g.useClaudeSettings,
      includeConnectors: project?.includeConnectorsOverride ?? g.includeAccountConnectors,
    };
  }
}

export const triState = (v: boolean | null): 'inherit' | 'on' | 'off' =>
  v === null ? 'inherit' : v ? 'on' : 'off';
export const fromTriState = (v: 'inherit' | 'on' | 'off'): boolean | null =>
  v === 'inherit' ? null : v === 'on';
