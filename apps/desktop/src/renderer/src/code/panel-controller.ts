import { HOME_TERMINAL_ID, type ServerMessage, type TerminalInfo } from '@lumio/protocol';
import type { CoreClient } from '../core/client';
import type { ChatStore } from '../store';
import { clampPanelHeight, loadPanelPrefs, savePanelPrefs } from './panel-logic';

/** Surface d'affichage des terminaux (xterm côté UI, factice en test) : le contrôleur ne connaît pas le DOM. */
export interface TerminalHost {
  create(
    info: Pick<TerminalInfo, 'id' | 'history'>,
    handlers: { onInput(data: string): void; onResize(cols: number, rows: number): void },
  ): void;
  has(id: string): boolean;
  write(id: string, data: string): void;
  /** Remplace l'écran par l'historique renvoyé par le core (resynchronisation après reconnexion). */
  reset(id: string, history: string): void;
  dispose(id: string): void;
  /** Taille (colonnes, lignes) à demander pour un nouveau terminal. */
  size(): { cols: number; rows: number };
}

/** Durée d'affichage d'un message de succès Git. */
const INFO_TTL_MS = 5000;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Actions du panneau Git / Terminal : orchestre le client WebSocket, le store et les terminaux. */
export class PanelController {
  private readonly seq = new Map<string, number>();
  private readonly diffSeq = new Map<string, number>();
  private readonly infoTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly client: CoreClient,
    private readonly store: ChatStore,
    private readonly host: TerminalHost,
  ) {
    store.actions.setPanel(loadPanelPrefs());
  }

  /** Branche les flux poussés par le core et la resynchronisation à la (re)connexion. */
  start(): () => void {
    const offMsg = this.client.subscribe((m) => this.onMessage(m));
    let wasOpen = this.store.getState().link === 'open';
    const offStore = this.store.subscribe((s, prev) => {
      if (s.panel !== prev.panel) savePanelPrefs(s.panel);
      const open = s.link === 'open';
      if (open && !wasOpen) void this.resyncTerminals();
      wasOpen = open;
    });
    if (wasOpen) void this.resyncTerminals();
    return () => {
      offMsg();
      offStore();
    };
  }

  private onMessage(m: ServerMessage): void {
    if (m.type === 'terminal.data') this.host.write(m.terminalId, m.data);
    else if (m.type === 'terminal.exit') {
      this.host.write(
        m.terminalId,
        `\r\n[processus terminé${m.code === null ? '' : ` (code ${m.code})`}]\r\n`,
      );
    } else if (m.type === 'event' && m.event.type === 'turn.completed') {
      const projectId = this.store.getState().sessions[m.event.sessionId]?.projectId;
      if (projectId && this.store.getState().git[projectId]?.status) void this.refresh(projectId);
    }
  }

  // ───────── panneau ─────────

  toggle(): void {
    const { open } = this.store.getState().panel;
    this.store.actions.setPanel({ open: !open });
  }

  show(tab: 'diff' | 'history' | 'terminal' | 'preview'): void {
    this.store.actions.setPanel({ open: true, tab });
  }

  setViewMode(viewMode: 'unified' | 'split'): void {
    this.store.actions.setPanel({ viewMode });
  }

  resize(height: number): void {
    this.store.actions.setPanel({ height: clampPanelHeight(height, window.innerHeight) });
  }

  // ───────── Git ─────────

  /** Charge le statut une fois par projet (pastille de l'onglet Diff). */
  async ensureLoaded(projectId: string): Promise<void> {
    if (!this.store.getState().git[projectId]?.status) await this.refresh(projectId);
  }

  async refresh(projectId: string): Promise<void> {
    const n = (this.seq.get(projectId) ?? 0) + 1;
    this.seq.set(projectId, n);
    const { actions } = this.store;
    actions.patchGit(projectId, { loading: true, error: null });
    try {
      const r = await this.client.request({ type: 'git.status', projectId });
      if (this.seq.get(projectId) !== n) return; // une réponse plus récente existe
      if (r.command !== 'git.status') return;
      const status = r.data.status;
      const g = this.store.getState().git[projectId];
      const keep = g?.selected && status.files.some((f) => f.path === g.selected);
      const selected = keep ? g.selected : (status.files[0]?.path ?? null);
      actions.patchGit(projectId, {
        status,
        loading: false,
        selected,
        ...(selected ? {} : { diff: null, diffError: null }),
      });
      if (selected) await this.loadDiff(projectId, selected);
    } catch (e) {
      if (this.seq.get(projectId) === n)
        actions.patchGit(projectId, { loading: false, error: message(e) });
    }
  }

  async selectFile(projectId: string, path: string): Promise<void> {
    this.store.actions.patchGit(projectId, { selected: path });
    await this.loadDiff(projectId, path);
  }

  private async loadDiff(projectId: string, path: string): Promise<void> {
    const n = (this.diffSeq.get(projectId) ?? 0) + 1;
    this.diffSeq.set(projectId, n);
    const { actions } = this.store;
    actions.patchGit(projectId, { diffLoading: true, diffError: null });
    try {
      const r = await this.client.request({ type: 'git.diff', projectId, path });
      if (this.diffSeq.get(projectId) !== n || r.command !== 'git.diff') return;
      actions.patchGit(projectId, { diff: r.data.diff, diffLoading: false });
    } catch (e) {
      if (this.diffSeq.get(projectId) === n)
        actions.patchGit(projectId, { diff: null, diffLoading: false, diffError: message(e) });
    }
  }

  private async mutate(
    projectId: string,
    type: 'git.stage' | 'git.unstage',
    paths: string[],
  ): Promise<void> {
    try {
      const r = await this.client.request({ type, projectId, paths });
      if (r.command !== 'git.stage' && r.command !== 'git.unstage') return;
      this.store.actions.patchGit(projectId, {
        status: r.data.status,
        error: null,
        commitError: null,
      });
      await this.refresh(projectId);
    } catch (e) {
      this.store.actions.patchGit(projectId, { error: message(e) });
    }
  }

  stage(projectId: string, paths: string[]): Promise<void> {
    return this.mutate(projectId, 'git.stage', paths);
  }

  unstage(projectId: string, paths: string[]): Promise<void> {
    return this.mutate(projectId, 'git.unstage', paths);
  }

  setCommitMessage(projectId: string, text: string): void {
    this.store.actions.patchGit(projectId, { commitMessage: text });
  }

  async commit(projectId: string): Promise<void> {
    const { actions } = this.store;
    const g = this.store.getState().git[projectId];
    if (!g || g.committing) return;
    actions.patchGit(projectId, { committing: true, commitError: null, lastCommit: null });
    try {
      const r = await this.client.request({
        type: 'git.commit',
        projectId,
        message: g.commitMessage,
        ...(g.amend ? { amend: true } : {}),
      });
      if (r.command !== 'git.commit') return;
      actions.patchGit(projectId, {
        committing: false,
        amend: false,
        commitMessage: '',
        lastCommit: r.data.commit,
        status: r.data.status,
      });
      await this.refresh(projectId);
    } catch (e) {
      actions.patchGit(projectId, { committing: false, commitError: message(e) });
    }
  }

  async suggest(projectId: string): Promise<void> {
    const { actions } = this.store;
    actions.patchGit(projectId, { suggesting: true, commitError: null });
    try {
      const r = await this.client.request({ type: 'git.suggestMessage', projectId });
      if (r.command !== 'git.suggestMessage') return;
      actions.patchGit(projectId, { suggesting: false, commitMessage: r.data.message });
    } catch (e) {
      actions.patchGit(projectId, { suggesting: false, commitError: message(e) });
    }
  }

  /** Jamais appelé automatiquement : uniquement depuis le bouton « Initialiser le dépôt ». */
  async init(projectId: string): Promise<void> {
    try {
      const r = await this.client.request({ type: 'git.init', projectId });
      if (r.command !== 'git.init') return;
      this.store.actions.patchGit(projectId, { status: r.data.status, error: null });
      await this.refresh(projectId);
    } catch (e) {
      this.store.actions.patchGit(projectId, { error: message(e) });
    }
  }

  setAmend(projectId: string, amend: boolean): void {
    this.store.actions.patchGit(projectId, { amend });
  }

  clearInfo(projectId: string): void {
    this.store.actions.patchGit(projectId, { info: null, error: null });
  }

  /**
   * Opération Git « longue » (une à la fois par projet) : libellé affiché pendant l'exécution, erreur ou résumé
   * ensuite, puis rafraîchissement du statut, des branches et de l'historique déjà chargés.
   */
  private async op<T>(
    projectId: string,
    label: string,
    run: () => Promise<T>,
    after?: (result: T) => string | null | void,
  ): Promise<T | undefined> {
    const { actions } = this.store;
    if (this.store.getState().git[projectId]?.busy) return undefined;
    actions.patchGit(projectId, { busy: label, error: null, info: null });
    try {
      const result = await run();
      const info = after?.(result) ?? null;
      await this.reloadAll(projectId);
      actions.patchGit(projectId, { busy: null, info });
      // Un succès s'efface seul ; une erreur reste jusqu'à ce qu'on la ferme.
      if (info) {
        clearTimeout(this.infoTimers.get(projectId));
        this.infoTimers.set(
          projectId,
          setTimeout(() => {
            if (this.store.getState().git[projectId]?.info === info)
              actions.patchGit(projectId, { info: null });
          }, INFO_TTL_MS),
        );
      }
      return result;
    } catch (e) {
      // Rafraîchir d'abord (l'état a pu changer, ex. conflit) : `refresh` efface l'erreur précédente.
      await this.reloadAll(projectId).catch(() => undefined);
      actions.patchGit(projectId, { busy: null, error: message(e) });
      return undefined;
    }
  }

  private async reloadAll(projectId: string): Promise<void> {
    const g = this.store.getState().git[projectId];
    await this.refresh(projectId);
    if (g?.branches) await this.loadBranches(projectId);
    if (g?.log.length) await this.loadLog(projectId);
  }

  async loadBranches(projectId: string): Promise<void> {
    try {
      const [b, s] = await Promise.all([
        this.client.request({ type: 'git.branches', projectId }),
        this.client.request({ type: 'git.stashList', projectId }),
      ]);
      if (b.command === 'git.branches')
        this.store.actions.patchGit(projectId, {
          branches: { branches: b.data.branches, remotes: b.data.remotes },
        });
      if (s.command === 'git.stashList')
        this.store.actions.patchGit(projectId, { stashes: s.data.stashes });
    } catch (e) {
      this.store.actions.patchGit(projectId, { error: message(e) });
    }
  }

  async checkout(projectId: string, branch: string): Promise<void> {
    await this.op(
      projectId,
      `Bascule sur ${branch}…`,
      () => this.client.request({ type: 'git.checkout', projectId, branch }),
      (r) =>
        r.command === 'git.checkout' ? `Branche ${r.data.status.branch ?? branch} active.` : null,
    );
  }

  async createBranch(projectId: string, name: string, from?: string): Promise<boolean> {
    const r = await this.op(
      projectId,
      `Création de ${name}…`,
      () =>
        this.client.request({
          type: 'git.createBranch',
          projectId,
          name,
          checkout: true,
          ...(from ? { from } : {}),
        }),
      () => `Branche ${name} créée.`,
    );
    return r !== undefined;
  }

  async deleteBranch(projectId: string, name: string, force = false): Promise<void> {
    await this.op(
      projectId,
      `Suppression de ${name}…`,
      () => this.client.request({ type: 'git.deleteBranch', projectId, name, force }),
      () => `Branche ${name} supprimée.`,
    );
  }

  async merge(projectId: string, branch: string): Promise<void> {
    await this.op(
      projectId,
      `Fusion de ${branch}…`,
      () => this.client.request({ type: 'git.merge', projectId, branch }),
      (r) =>
        r.command === 'git.merge' && r.data.status.operation
          ? `Conflits pendant la fusion de ${branch} : résous-les puis Continue.`
          : `${branch} fusionnée.`,
    );
  }

  async fetch(projectId: string): Promise<void> {
    await this.op(
      projectId,
      'Récupération…',
      () => this.client.request({ type: 'git.fetch', projectId }),
      (r) =>
        r.command === 'git.fetch'
          ? r.data.status.behind
            ? `${r.data.status.behind} commit(s) à tirer.`
            : 'À jour avec le distant.'
          : null,
    );
  }

  async pull(
    projectId: string,
    strategy: 'ff-only' | 'merge' | 'rebase' = 'ff-only',
  ): Promise<void> {
    await this.op(
      projectId,
      'Tirage…',
      () => this.client.request({ type: 'git.pull', projectId, strategy }),
      (r) =>
        r.command === 'git.pull' && r.data.status.operation
          ? 'Conflits pendant le tirage : résous-les puis Continue.'
          : 'Branche mise à jour.',
    );
  }

  async push(projectId: string, forceWithLease = false): Promise<void> {
    await this.op(
      projectId,
      forceWithLease ? 'Envoi forcé…' : 'Envoi…',
      () => this.client.request({ type: 'git.push', projectId, forceWithLease }),
      (r) =>
        r.command === 'git.push' ? `Poussé vers ${r.data.status.upstream ?? 'le distant'}.` : null,
    );
  }

  async continueOperation(projectId: string): Promise<void> {
    await this.op(
      projectId,
      'Finalisation…',
      () => this.client.request({ type: 'git.continue', projectId }),
      () => 'Opération terminée.',
    );
  }

  async abortOperation(projectId: string): Promise<void> {
    await this.op(
      projectId,
      'Abandon…',
      () => this.client.request({ type: 'git.abort', projectId }),
      () => 'Opération abandonnée : retour à l’état précédent.',
    );
  }

  /** Abandon de modifications : appelé seulement après confirmation dans l'interface. */
  async discard(projectId: string, paths: string[]): Promise<void> {
    await this.op(
      projectId,
      'Abandon des modifications…',
      () => this.client.request({ type: 'git.discard', projectId, paths }),
      () => (paths.length > 1 ? `${paths.length} fichiers restaurés.` : `${paths[0]} restauré.`),
    );
  }

  async stash(projectId: string, msg?: string): Promise<void> {
    await this.op(
      projectId,
      'Remise…',
      () =>
        this.client.request({
          type: 'git.stash',
          projectId,
          includeUntracked: true,
          ...(msg?.trim() ? { message: msg.trim() } : {}),
        }),
      (r) => {
        if (r.command === 'git.stash')
          this.store.actions.patchGit(projectId, { stashes: r.data.stashes });
        return 'Modifications remisées.';
      },
    );
  }

  async stashApply(projectId: string, index: number, pop: boolean): Promise<void> {
    await this.op(
      projectId,
      pop ? 'Restauration de la remise…' : 'Application de la remise…',
      () => this.client.request({ type: 'git.stashApply', projectId, index, pop }),
      (r) => {
        if (r.command === 'git.stashApply')
          this.store.actions.patchGit(projectId, { stashes: r.data.stashes });
        return pop ? 'Remise restaurée et retirée.' : 'Remise appliquée.';
      },
    );
  }

  async stashDrop(projectId: string, index: number): Promise<void> {
    await this.op(
      projectId,
      'Suppression de la remise…',
      () => this.client.request({ type: 'git.stashDrop', projectId, index }),
      (r) => {
        if (r.command === 'git.stashDrop')
          this.store.actions.patchGit(projectId, { stashes: r.data.stashes });
        return 'Remise supprimée.';
      },
    );
  }

  // ───────── historique ─────────

  private logSeq = new Map<string, number>();

  /** Charge (ou recharge) la première page de l'historique ; `more` ajoute la page suivante. */
  async loadLog(projectId: string, more = false): Promise<void> {
    const n = (this.logSeq.get(projectId) ?? 0) + 1;
    this.logSeq.set(projectId, n);
    const { actions } = this.store;
    const g = this.store.getState().git[projectId];
    const skip = more ? (g?.log.length ?? 0) : 0;
    actions.patchGit(projectId, { logLoading: true, logError: null });
    try {
      const r = await this.client.request({ type: 'git.log', projectId, limit: 100, skip });
      if (this.logSeq.get(projectId) !== n || r.command !== 'git.log') return;
      const log = more ? [...(g?.log ?? []), ...r.data.commits] : r.data.commits;
      actions.patchGit(projectId, { log, logHasMore: r.data.hasMore, logLoading: false });
      const selected = this.store.getState().git[projectId]?.selectedCommit;
      if (!more && (!selected || !log.some((c) => c.hash === selected)) && log[0])
        await this.selectCommit(projectId, log[0].hash);
    } catch (e) {
      if (this.logSeq.get(projectId) === n)
        actions.patchGit(projectId, { logLoading: false, logError: message(e) });
    }
  }

  private showSeq = new Map<string, number>();

  async selectCommit(projectId: string, hash: string): Promise<void> {
    const n = (this.showSeq.get(projectId) ?? 0) + 1;
    this.showSeq.set(projectId, n);
    const { actions } = this.store;
    actions.patchGit(projectId, {
      selectedCommit: hash,
      commitDetailLoading: true,
      commitFile: null,
    });
    try {
      const r = await this.client.request({ type: 'git.show', projectId, commit: hash });
      if (this.showSeq.get(projectId) !== n || r.command !== 'git.show') return;
      actions.patchGit(projectId, { commitDetail: r.data.commit, commitDetailLoading: false });
    } catch (e) {
      if (this.showSeq.get(projectId) === n)
        actions.patchGit(projectId, {
          commitDetail: null,
          commitDetailLoading: false,
          logError: message(e),
        });
    }
  }

  selectCommitFile(projectId: string, path: string | null): void {
    this.store.actions.patchGit(projectId, { commitFile: path });
  }

  // ───────── terminal ─────────

  private attach(info: TerminalInfo): void {
    if (this.host.has(info.id)) return;
    this.host.create(info, {
      onInput: (data) => {
        void this.client
          .request({ type: 'terminal.write', terminalId: info.id, data })
          .catch(() => undefined);
      },
      onResize: (cols, rows) => {
        void this.client
          .request({ type: 'terminal.resize', terminalId: info.id, cols, rows })
          .catch(() => undefined);
      },
    });
  }

  async openTerminal(projectId: string): Promise<void> {
    try {
      const { cols, rows } = this.host.size();
      // Terminal « accueil » (`claude login`) : aucun projectId, le cœur choisit le dossier personnel.
      const r = await this.client.request({
        type: 'terminal.open',
        ...(projectId === HOME_TERMINAL_ID ? {} : { projectId }),
        cols,
        rows,
      });
      if (r.command !== 'terminal.open') return;
      const t = r.data.terminal;
      this.attach(t);
      this.store.actions.addTerminal(projectId, {
        id: t.id,
        title: t.title,
        exited: t.exited,
        exitCode: t.exitCode,
      });
      if (projectId !== HOME_TERMINAL_ID) this.show('terminal');
    } catch (e) {
      this.store.actions.addNotice('request', message(e));
    }
  }

  selectTerminal(projectId: string, id: string): void {
    this.store.actions.setActiveTerminal(projectId, id);
  }

  async closeTerminal(projectId: string, id: string): Promise<void> {
    try {
      await this.client.request({ type: 'terminal.close', terminalId: id });
    } catch (e) {
      // Terminal déjà inconnu du core : on nettoie quand même l'onglet.
      if (!(e instanceof Error) || !/inconnu/i.test(e.message)) {
        this.store.actions.addNotice('request', message(e));
        return;
      }
    }
    this.host.dispose(id);
    this.store.actions.removeTerminal(projectId, id);
  }

  /** Terminaux d'un projet (après rechargement de l'UI ou reconnexion) : l'historique du core est rejoué. */
  async loadTerminals(projectId: string): Promise<void> {
    try {
      const r = await this.client.request({ type: 'terminal.list', projectId });
      if (r.command !== 'terminal.list') return;
      for (const t of r.data.terminals) {
        if (this.host.has(t.id)) this.host.reset(t.id, t.history);
        else this.attach(t);
      }
      this.store.actions.setTerminals(
        projectId,
        r.data.terminals.map((t) => ({
          id: t.id,
          title: t.title,
          exited: t.exited,
          exitCode: t.exitCode,
        })),
      );
    } catch {
      /* la reconnexion relancera la synchronisation */
    }
  }

  private async resyncTerminals(): Promise<void> {
    for (const projectId of Object.keys(this.store.getState().projects))
      await this.loadTerminals(projectId);
  }
}
