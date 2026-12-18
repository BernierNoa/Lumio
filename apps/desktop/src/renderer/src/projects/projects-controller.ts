import {
  PDF_MAX_BYTES,
  type ChatProjectDocInfo,
  type ChatProjectInfo,
  type ChatProjectPatch,
  type CoreConnection,
  type Effort,
  type Provider,
  type SessionInfo,
} from '@lumio/protocol';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { fileToBase64, isPdfFile } from '../chat/media';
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

/** Fichiers acceptés dans la base de connaissances (texte + PDF). */
export const KNOWLEDGE_EXTENSIONS = [...TEXT_EXTENSIONS, '.pdf'];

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

  async addPdf(id: string, name: string, file: Blob): Promise<number> {
    if (file.size <= 0) throw new Error('PDF vide.');
    if (file.size > PDF_MAX_BYTES) {
      throw new Error(`PDF trop volumineux (${Math.round(PDF_MAX_BYTES / (1024 * 1024))} Mo max).`);
    }
    try {
      const dataBase64 = await fileToBase64(file);
      const r = await this.client.request(
        { type: 'chatProject.addPdf', chatProjectId: id, name, dataBase64 },
        { timeoutMs: 60_000 },
      );
      if (r.command !== 'chatProject.addPdf') throw new Error('Réponse inattendue');
      this.upsert(r.data.project);
      if (this.store.getState().openId === id)
        this.store.setState((s) => ({ docs: [...s.docs, r.data.doc] }));
      return r.data.pages;
    } catch (e) {
      return this.fail(e);
    }
  }

  /** Lit les fichiers choisis (texte ou PDF) et les ajoute ; renvoie les fichiers refusés avec la raison éventuelle. */
  async addFiles(id: string, files: readonly File[]): Promise<string[]> {
    const refused: string[] = [];
    for (const f of files) {
      if (isPdfFile(f)) {
        try {
          await this.addPdf(id, f.name, f);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          refused.push(msg ? `${f.name} (${msg})` : f.name);
        }
        continue;
      }
      const text = await f.text().catch(() => '');
      if (!text || text.includes('\0')) {
        refused.push(f.name);
        continue;
      }
      try {
        await this.addText(id, f.name, text);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        refused.push(msg ? `${f.name} (${msg})` : f.name);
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
  async startChat(
    chatProjectId: string,
    text: string,
    mediaIds: string[] = [],
    choice?: { provider?: Provider; model?: string; effort?: Effort | null },
  ): Promise<SessionInfo> {
    const { settings } = this.chat.getState();
    const provider = choice?.provider ?? settings.defaultChatProvider ?? 'claude';
    const model = choice?.model ?? settings.defaultChatModel;
    const effort =
      choice?.effort !== undefined ? choice.effort : (settings.defaultChatEffort ?? null);
    const r = await this.client.request({
      type: 'session.create',
      kind: 'chat',
      provider,
      engine: this.engine() === 'fake' ? 'fake' : provider,
      permissionMode: 'default',
      model,
      ...(effort ? { effort } : {}),
      chatProjectId,
    });
    if (r.command !== 'session.create') throw new Error('Réponse inattendue');
    const session = r.data.session;
    this.chat.actions.setHistory(session, []);
    this.chat.actions.select(session.id);
    await this.client.request({
      type: 'session.send',
      sessionId: session.id,
      text,
      ...(mediaIds.length ? { media: mediaIds } : {}),
    });
    return session;
  }
}
