import type {
  AgentEvent,
  ArtifactInfo,
  MediaRef,
  MemoryCategory,
  PermissionDecision,
  SessionStatus,
} from '@lumio/protocol';

export interface MemoryTranscriptEntry {
  seq: number;
  action: 'added' | 'updated' | 'superseded' | 'forgotten';
  memoryId: string;
  content: string;
  category?: MemoryCategory;
  source: 'mcp' | 'auto_extract';
}

/** Éléments affichés dans la conversation, dérivés du journal d'événements (source de vérité). */
export type TranscriptItem =
  | { kind: 'user'; seq: number; text: string; media?: MediaRef[] }
  | { kind: 'assistant'; id: string; seq: number; text: string; streaming: boolean }
  | {
      kind: 'permission';
      requestId: string;
      seq: number;
      tool: string;
      input: Record<string, unknown>;
      state: 'pending' | PermissionDecision;
    }
  | {
      kind: 'tool';
      id: string;
      seq: number;
      name: string;
      input: Record<string, unknown>;
      result?: { output: string; isError: boolean };
    }
  | { kind: 'error'; seq: number; code: string; message: string }
  | { kind: 'interrupted'; seq: number }
  | {
      kind: 'compacted';
      seq: number;
      trigger: 'manual' | 'auto';
      preTokens: number;
      postTokens?: number;
    }
  | {
      kind: 'memory';
      seq: number;
      entries: MemoryTranscriptEntry[];
    }
  | {
      kind: 'artifact';
      seq: number;
      action: 'created' | 'updated' | 'deleted';
      artifact: ArtifactInfo;
    };

export function buildTranscript(events: readonly AgentEvent[]): TranscriptItem[] {
  const items: TranscriptItem[] = [];
  const assistant = new Map<string, Extract<TranscriptItem, { kind: 'assistant' }>>();
  const permissions = new Map<string, Extract<TranscriptItem, { kind: 'permission' }>>();
  const tools = new Map<string, Extract<TranscriptItem, { kind: 'tool' }>>();

  for (const e of events) {
    switch (e.type) {
      case 'message.user':
        items.push({
          kind: 'user',
          seq: e.seq,
          text: e.text,
          ...(e.media?.length ? { media: e.media } : {}),
        });
        break;
      case 'message.delta': {
        let item = assistant.get(e.messageId);
        if (!item) {
          item = { kind: 'assistant', id: e.messageId, seq: e.seq, text: '', streaming: true };
          assistant.set(e.messageId, item);
          items.push(item);
        }
        item.text += e.text;
        break;
      }
      case 'message.completed': {
        let item = assistant.get(e.messageId);
        if (!item) {
          item = { kind: 'assistant', id: e.messageId, seq: e.seq, text: e.text, streaming: false };
          assistant.set(e.messageId, item);
          items.push(item);
        }
        item.text = e.text; // le texte complet fait foi sur les deltas cumulés
        item.streaming = false;
        break;
      }
      case 'tool.call': {
        const item: Extract<TranscriptItem, { kind: 'tool' }> = {
          kind: 'tool',
          id: e.id,
          seq: e.seq,
          name: e.name,
          input: e.input,
        };
        tools.set(e.id, item);
        items.push(item);
        break;
      }
      case 'tool.result': {
        const t = tools.get(e.id);
        if (t) t.result = { output: e.output, isError: e.isError };
        break;
      }
      case 'permission.request': {
        const item: Extract<TranscriptItem, { kind: 'permission' }> = {
          kind: 'permission',
          requestId: e.requestId,
          seq: e.seq,
          tool: e.tool,
          input: e.input,
          state: 'pending',
        };
        permissions.set(e.requestId, item);
        items.push(item);
        break;
      }
      case 'permission.response': {
        const p = permissions.get(e.requestId);
        if (p) p.state = e.decision;
        break;
      }
      case 'turn.completed':
        // Un tour terminé : plus rien ne « streame » (même si le message.completed n'est jamais venu).
        for (const a of assistant.values()) a.streaming = false;
        if (e.reason === 'interrupted') items.push({ kind: 'interrupted', seq: e.seq });
        break;
      case 'error':
        items.push({ kind: 'error', seq: e.seq, code: e.code, message: e.message });
        break;
      case 'context.compacted':
        items.push({
          kind: 'compacted',
          seq: e.seq,
          trigger: e.trigger,
          preTokens: e.preTokens,
          ...(e.postTokens === undefined ? {} : { postTokens: e.postTokens }),
        });
        break;
      case 'memory.updated': {
        const entry: MemoryTranscriptEntry = {
          seq: e.seq,
          action: e.action,
          memoryId: e.memoryId,
          content: e.content,
          ...(e.category ? { category: e.category } : {}),
          source: e.source,
        };
        const prev = items.at(-1);
        if (prev?.kind === 'memory') {
          prev.entries.push(entry);
        } else {
          items.push({ kind: 'memory', seq: e.seq, entries: [entry] });
        }
        break;
      }
      case 'artifact.updated': {
        // Un même artéfact itéré plusieurs fois reste sur une seule carte, mise à jour sur place.
        const existing = items.find(
          (i): i is Extract<TranscriptItem, { kind: 'artifact' }> =>
            i.kind === 'artifact' && i.artifact.id === e.artifact.id,
        );
        if (e.action === 'deleted') {
          if (existing) items.splice(items.indexOf(existing), 1);
          break;
        }
        if (existing) {
          existing.artifact = e.artifact;
          existing.action = e.action;
        } else {
          items.push({
            kind: 'artifact',
            seq: e.seq,
            action: e.action,
            artifact: e.artifact,
          });
        }
        break;
      }
      default:
        break; // session.status, plan.update : pas d'élément de conversation
    }
  }
  return items;
}

/** « Réflexion » : un tour est en cours mais aucun texte de réponse n'est encore arrivé. */
export function isThinking(
  items: readonly TranscriptItem[],
  status: SessionStatus | undefined,
): boolean {
  if (status !== 'working') return false;
  const last = items.at(-1);
  if (!last) return true;
  if (last.kind === 'user') return true;
  return last.kind === 'assistant' && last.streaming && last.text.length === 0;
}

/** Une demande de permission en attente, s'il y en a une. */
export function pendingPermission(
  items: readonly TranscriptItem[],
): Extract<TranscriptItem, { kind: 'permission' }> | undefined {
  return items.find(
    (i): i is Extract<TranscriptItem, { kind: 'permission' }> =>
      i.kind === 'permission' && i.state === 'pending',
  );
}
