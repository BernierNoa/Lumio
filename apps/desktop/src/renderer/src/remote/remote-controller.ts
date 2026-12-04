import { isWeb } from '../host/web-host';
import type {
  DirListing,
  HostKeyDetails,
  RemoteHostInfo,
  RemoteHostForm,
  RemoteHostPatch,
  RemoteStatus,
} from '@lumio/protocol';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { CoreError, type CoreClient } from '../core/client';
import { setActiveMachine } from './machine';

/** Une installation sur un serveur peut durer (téléchargement de Claude Code par le serveur). */
export const CONNECT_TIMEOUT_MS = 10 * 60_000;

export interface HostKeyPrompt {
  remoteId: string;
  fingerprint: string;
  /** Présente si la clé a CHANGÉ depuis la dernière connexion. */
  expected?: string;
}

export interface RemoteUiState {
  remotes: RemoteHostInfo[];
  statuses: Record<string, RemoteStatus>;
  /** Machine affichée par l'interface (`null` : ce PC). */
  active: string | null;
  /** Clé d'hôte à confirmer par l'utilisateur. */
  hostKey: HostKeyPrompt | null;
  error: string | null;
  /** Sélecteur de dossier distant ouvert. */
  picker: boolean;
}

/**
 * Serveurs distants côté interface. Les commandes `remote.*` vont TOUJOURS au cœur local (`local`) ; le sélecteur
 * de dossier interroge la machine active (`active`), qui peut être le serveur.
 */
export class RemoteController {
  readonly store: StoreApi<RemoteUiState>;
  private resolvePick: ((path: string | null) => void) | undefined;

  constructor(
    private readonly local: CoreClient,
    private readonly activeClient: CoreClient,
    active: string | null,
    private readonly reload: () => void = () => window.location.reload(),
  ) {
    this.store = createStore<RemoteUiState>(() => ({
      remotes: [],
      statuses: {},
      active,
      hostKey: null,
      error: null,
      picker: false,
    }));
  }

  /** Suit les changements d'état diffusés par le cœur local. */
  start(): () => void {
    return this.local.subscribe((m) => {
      if (m.type === 'remote.status')
        this.store.setState((s) => ({ statuses: { ...s.statuses, [m.status.id]: m.status } }));
    });
  }

  private fail(e: unknown): void {
    this.store.setState({ error: e instanceof Error ? e.message : String(e) });
  }

  clearError(): void {
    this.store.setState({ error: null });
  }

  async refresh(): Promise<void> {
    // Interface web : le cœur `--server` ne gère pas d'autres serveurs.
    if (isWeb()) return;
    try {
      const r = await this.local.request({ type: 'remote.list' });
      if (r.command !== 'remote.list') return;
      this.store.setState({
        remotes: r.data.remotes,
        statuses: Object.fromEntries(r.data.statuses.map((s) => [s.id, s])),
      });
    } catch (e) {
      // Cœur local pas encore joint : la liste sera relue à l'ouverture du lien.
      if (!(e instanceof CoreError && e.code === 'unavailable')) this.fail(e);
    }
  }

  async add(input: RemoteHostForm): Promise<RemoteHostInfo | null> {
    try {
      const r = await this.local.request({ type: 'remote.add', remote: input });
      if (r.command !== 'remote.add') return null;
      await this.refresh();
      return r.data.remote;
    } catch (e) {
      this.fail(e);
      return null;
    }
  }

  async update(remoteId: string, patch: RemoteHostPatch): Promise<boolean> {
    try {
      await this.local.request({ type: 'remote.update', remoteId, patch });
      await this.refresh();
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }

  async remove(remoteId: string): Promise<void> {
    try {
      await this.local.request({ type: 'remote.remove', remoteId });
      if (this.store.getState().active === remoteId) this.switchTo(null);
      await this.refresh();
    } catch (e) {
      this.fail(e);
    }
  }

  /**
   * Connexion (installation et démarrage au besoin). Clé d'hôte inconnue ou changée : demande de confirmation,
   * rien n'est accepté sans l'utilisateur. Renvoie `true` si la connexion est établie.
   */
  async connect(remoteId: string, trustFingerprint?: string): Promise<boolean> {
    this.store.setState({ error: null, hostKey: null });
    try {
      await this.local.request(
        {
          type: 'remote.connect',
          remoteId,
          ...(trustFingerprint ? { trustFingerprint } : {}),
        },
        { timeoutMs: CONNECT_TIMEOUT_MS },
      );
      await this.refresh();
      return true;
    } catch (e) {
      if (
        e instanceof CoreError &&
        (e.code === 'host_key_unknown' || e.code === 'host_key_changed')
      ) {
        const d = e.details as HostKeyDetails | undefined;
        if (d?.fingerprint) {
          this.store.setState({
            hostKey: {
              remoteId,
              fingerprint: d.fingerprint,
              ...(d.expected ? { expected: d.expected } : {}),
            },
          });
          return false;
        }
      }
      // Échec pendant la connexion : déjà affiché sur la carte du serveur (état `error`).
      if (!(e instanceof CoreError && e.code === 'remote_error')) this.fail(e);
      return false;
    }
  }

  dismissHostKey(): void {
    this.store.setState({ hostKey: null });
  }

  /** Connecte puis bascule l'interface sur cette machine (rechargement : tout l'état vient de son cœur). */
  async use(remoteId: string, trustFingerprint?: string): Promise<boolean> {
    if (!(await this.connect(remoteId, trustFingerprint))) return false;
    this.switchTo(remoteId);
    return true;
  }

  /** Accepte l'empreinte affichée, puis reprend la connexion (et la bascule si elle était demandée). */
  async trustAndUse(switchAfter: boolean): Promise<boolean> {
    const k = this.store.getState().hostKey;
    if (!k) return false;
    return switchAfter
      ? this.use(k.remoteId, k.fingerprint)
      : this.connect(k.remoteId, k.fingerprint);
  }

  switchTo(remoteId: string | null): void {
    setActiveMachine(remoteId);
    this.store.setState({ active: remoteId });
    this.reload();
  }

  async disconnect(remoteId: string): Promise<void> {
    try {
      if (this.store.getState().active === remoteId) return this.switchTo(null);
      await this.local.request({ type: 'remote.disconnect', remoteId });
      await this.refresh();
    } catch (e) {
      this.fail(e);
    }
  }

  async stopServer(remoteId: string): Promise<void> {
    try {
      await this.local.request(
        { type: 'remote.stopServer', remoteId },
        { timeoutMs: CONNECT_TIMEOUT_MS },
      );
      if (this.store.getState().active === remoteId) return this.switchTo(null);
      await this.refresh();
    } catch (e) {
      this.fail(e);
    }
  }

  // ---------- sélecteur de dossier sur la machine active ----------

  /** Ouvre le sélecteur ; résout avec le chemin choisi, ou `null` si annulé. */
  pickFolder(): Promise<string | null> {
    this.resolvePick?.(null);
    this.store.setState({ picker: true });
    return new Promise((resolve) => (this.resolvePick = resolve));
  }

  finishPick(path: string | null): void {
    this.store.setState({ picker: false });
    this.resolvePick?.(path);
    this.resolvePick = undefined;
  }

  async listDirs(path?: string): Promise<DirListing> {
    const r = await this.activeClient.request({
      type: 'fs.listDirs',
      ...(path ? { path } : {}),
    });
    if (r.command !== 'fs.listDirs') throw new Error('Réponse inattendue');
    return r.data;
  }
}
