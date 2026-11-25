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

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Actions du panneau Git / Terminal : orchestre le client WebSocket, le store et les terminaux. */
export class PanelController {
  private readonly seq = new Map<string, number>();
  private readonly diffSeq = new Map<string, number>();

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

  show(tab: 'diff' | 'terminal' | 'preview'): void {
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
      });
      if (r.command !== 'git.commit') return;
      actions.patchGit(projectId, {
        committing: false,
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
