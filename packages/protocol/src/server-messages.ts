import { z } from 'zod';
import { type AgentEvent, AgentEventSchema } from './events';
import { Id, SessionInfo } from './common';

/** Codes d'erreur typés : un message invalide n'est jamais ignoré en silence. */
export const ErrorCode = z.enum([
  'invalid_json',
  'invalid_message',
  'unauthorized',
  'unknown_session',
  'unknown_request',
  'session_busy',
  'session_not_running',
  'not_implemented',
  'adapter_error',
  'internal_error',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const WireError = z.object({
  code: ErrorCode,
  message: z.string(),
  details: z.unknown().optional(),
});
export type WireError = z.infer<typeof WireError>;

const reply = <C extends string, D extends z.ZodType>(command: C, data: D) =>
  z.object({ type: z.literal('reply'), id: Id, command: z.literal(command), data });

const Ok = z.object({});

export const ReplySchema = z.discriminatedUnion('command', [
  reply('session.create', z.object({ session: SessionInfo })),
  reply('session.list', z.object({ sessions: z.array(SessionInfo) })),
  reply('session.get', z.object({ session: SessionInfo, events: z.array(AgentEventSchema) })),
  reply('session.send', Ok),
  reply('session.interrupt', Ok),
  reply('session.setMode', Ok),
  reply('session.setModel', Ok),
  reply('permission.respond', Ok),
  reply('session.rename', Ok),
  reply('session.delete', Ok),
  reply('session.resume', Ok),
  reply('session.close', Ok),
]);

export const ServerMessageSchema = z.union([
  z.object({ type: z.literal('event'), event: AgentEventSchema }),
  ReplySchema,
  /** `id` présent si l'erreur répond à une commande identifiable. */
  z.object({ type: z.literal('error'), id: Id.optional(), error: WireError }),
  z.object({ type: z.literal('ready'), protocol: z.literal(1) }),
  /** Synchronisation de la liste : une session créée, renommée, changée de statut… */
  z.object({ type: z.literal('session.updated'), session: SessionInfo }),
  z.object({ type: z.literal('session.removed'), sessionId: Id }),
]);
export type ServerMessage =
  | { type: 'event'; event: AgentEvent }
  | z.infer<typeof ReplySchema>
  | { type: 'error'; id?: string; error: WireError }
  | { type: 'ready'; protocol: 1 }
  | { type: 'session.updated'; session: z.infer<typeof SessionInfo> }
  | { type: 'session.removed'; sessionId: string };
