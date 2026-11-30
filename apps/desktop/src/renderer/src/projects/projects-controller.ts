import type {
  ChatProjectDocInfo,
  ChatProjectInfo,
  ChatProjectPatch,
  CoreConnection,
  SessionInfo,
} from '@lumio/protocol';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { CoreClient } from '../core/client';
import type { ChatStore } from '../store';

export interface ProjectsUiState {
  projects: Record<string, ChatProjectInfo>;
  loaded: boolean;
  /** Projet ouvert (page du projet) ; null = liste des projets. */
  openId: string | null;
  /** Documents du projet ouvert. */
  docs: ChatProjectDocInfo[];
  error: string | null;
}

/** Fichiers acceptés dans la base de connaissances : du texte (le cœur refuse le binaire). */
export const TEXT_EXTENSIONS = [
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.tsv',
  '.json',
  '.jsonl',
  '.yaml',
  '.yml',
  '.xml',
  '.html',
  '.htm',
  '.css',
  '.js',
  '.jsx',
  '.ts',
  '.tsx',
  '.py',
  '.java',
  '.c',
  '.h',
  '.cpp',
  '.cs',
  '.go',
  '.rs',
  '.rb',
  '.php',
  '.sh',
  '.ps1',
  '.sql',
  '.toml',
  '.ini',
  '.log',
  '.tex',
  '.rtf',
  '.srt',
  '.vtt',
];

/**
 * Projets du Chat (comme sur claude.ai) : liste, page d'un projet, instructions et connaissances. Tout passe par le
 * WebSocket ; les fichiers importés sont lus ici (API File du navigateur) puis envoyés en texte au cœur.
 */
export class ProjectsController {
  readonly store: StoreApi<ProjectsUiState> = createStore<ProjectsUiState>(() => ({
    projects: {},
    loaded: false,
    openId: null,
    docs: [],
    error: null,
  }));

  constructor(
    private readonly client: CoreClient,
    private readonly chat: ChatStore,
    private readonly engine: () => CoreConnection['engine'],
  ) {}

  /** Écoute les diffusions du cœur et recharge à chaque (re)connexion. */
  start(): () => void {
    const offMsg = this.client.subscribe((m) => {
      if (m.type === 'chatProject.updated') this.upsert(m.project);
      else if (m.type === 'chatProject.removed') {
        const projects = { ...this.store.getState().projects };
        delete projects[m.chatProjectId];
        this.store.setState({ projects });
        if (this.store.getState().openId === m.chatProjectId) this.store.setState({ openId: null });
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

  private upsert(project: ChatProjectInfo): void {
    this.store.setState((s) => ({ projects: { ...s.projects, [project.id]: project } }));
  }

  private fail(e: unknown): never {
    const message = e instanceof Error ? e.message : String(e);
    this.store.setState({ error: message });
    throw e instanceof Error ? e : new Error(message);
  }

  async refresh(): Promise<void> {
    try {
      const r = await this.client.request({ type: 'chatProject.list' });
      if (r.command !== 'chatProject.list') return;
      this.store.setState({
        projects: Object.fromEntries(r.data.projects.map((p) => [p.id, p])),
        loaded: true,
        error: null,
      });
      const open = this.store.getState().openId;
      if (open) await this.loadDocs(open);
    } catch (e) {
      this.store.setState({ error: e instanceof Error ? e.message : String(e) });
    }
  }

  async open(id: string | null): Promise<void> {
    this.store.setState({ openId: id, docs: [] });
    if (id) await this.loadDocs(id);
  }

  private async loadDocs(id: string): Promise<void> {
    const r = await this.client.request({ type: 'chatProject.get', chatProjectId: id });
    if (r.command !== 'chatProject.get') return;
    this.upsert(r.data.project);
    if (this.store.getState().openId === id) this.store.setState({ docs: r.data.docs });
  }

  async create(name: string, description: string): Promise<ChatProjectInfo> {
    try {
      const r = await this.client.request({ type: 'chatProject.create', name, description });
      if (r.command !== 'chatProject.create') throw new Error('Réponse inattendue');
      this.upsert(r.data.project);
      return r.data.project;
    } catch (e) {
      return this.fail(e);
    }
  }

  async update(id: string, patch: ChatProjectPatch): Promise<void> {
    try {
      const r = await this.client.request({ type: 'chatProject.update', chatProjectId: id, patch });
      if (r.command === 'chatProject.update') this.upsert(r.data.project);
    } catch (e) {
      this.fail(e);
    }
  }

  async remove(id: string): Promise<void> {
    try {
      await this.client.request({ type: 'chatProject.remove', chatProjectId: id });
      if (this.store.getState().openId === id) this.store.setState({ openId: null });
    } catch (e) {
      this.fail(e);
    }
  }

  async addText(id: string, name: string, content: string): Promise<void> {
    try {
      const r = await this.client.request({
        type: 'chatProject.addDoc',
        chatProjectId: id,
        name,
        content,
      });
      if (r.command !== 'chatProject.addDoc') return;
      this.upsert(r.data.project);
      if (this.store.getState().openId === id)
        this.store.setState((s) => ({ docs: [...s.docs, r.data.doc] }));
    } catch (e) {
      this.fail(e);
    }
  }

  /** Lit les fichiers choisis (texte seulement) et les ajoute ; renvoie les noms refusés. */
  async addFiles(id: string, files: readonly File[]): Promise<string[]> {
    const refused: string[] = [];
    for (const f of files) {
      const text = await f.text().catch(() => '');
      if (!text || text.includes('\0')) {
        refused.push(f.name);
        continue;
      }
      try {
        await this.addText(id, f.name, text);
      } catch {
        refused.push(f.name);
      }
    }
    return refused;
  }

  async readDoc(docId: string): Promise<string> {
    const r = await this.client.request({ type: 'chatProject.getDoc', docId });
    if (r.command !== 'chatProject.getDoc') throw new Error('Réponse inattendue');
    return r.data.content;
  }

  async removeDoc(docId: string): Promise<void> {
    try {
      const r = await this.client.request({ type: 'chatProject.removeDoc', docId });
      if (r.command !== 'chatProject.removeDoc') return;
      this.upsert(r.data.project);
      this.store.setState((s) => ({ docs: s.docs.filter((d) => d.id !== docId) }));
    } catch (e) {
      this.fail(e);
    }
  }

  /** Range un chat dans un projet (null : l'en sort). */
  async moveChat(sessionId: string, chatProjectId: string | null): Promise<void> {
    try {
      const r = await this.client.request({
        type: 'session.setChatProject',
        sessionId,
        chatProjectId,
      });
      if (r.command === 'session.setChatProject') this.chat.actions.upsertSession(r.data.session);
    } catch (e) {
      this.chat.actions.addNotice('request', e instanceof Error ? e.message : String(e));
    }
  }

  /** Démarre une conversation dans le projet avec un premier message ; renvoie la session (à afficher dans Chat). */
  async startChat(chatProjectId: string, text: string): Promise<SessionInfo> {
    const { settings } = this.chat.getState();
    const provider = settings.defaultChatProvider ?? 'claude';
    const model = settings.defaultChatModel;
    const r = await this.client.request({
      type: 'session.create',
      kind: 'chat',
      provider,
      engine: this.engine() === 'fake' ? 'fake' : provider,
      permissionMode: 'default',
      model,
      chatProjectId,
    });
    if (r.command !== 'session.create') throw new Error('Réponse inattendue');
    const session = r.data.session;
    this.chat.actions.setHistory(session, []);
    this.chat.actions.select(session.id);
    await this.client.request({ type: 'session.send', sessionId: session.id, text });
    return session;
  }
}
