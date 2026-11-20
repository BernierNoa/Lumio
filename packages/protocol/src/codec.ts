import type { z } from 'zod';
import { ClientMessageSchema, type ClientMessage } from './commands';
import type { ErrorCode, WireError } from './server-messages';
import { ServerMessageSchema, type ServerMessage } from './server-messages';

/** Erreur typée du protocole ; se sérialise en `WireError`. */
export class ProtocolError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ProtocolError';
  }
  toWire(): WireError {
    return this.details === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, details: this.details };
  }
}

function issues(error: z.ZodError): unknown {
  return error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
}

/** Décode un message client brut (entrée) : lève `ProtocolError` s'il est invalide. */
export function decodeClientMessage(raw: string): ClientMessage {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new ProtocolError('invalid_json', 'Message non JSON');
  }
  const parsed = ClientMessageSchema.safeParse(json);
  if (!parsed.success)
    throw new ProtocolError('invalid_message', 'Message client invalide', issues(parsed.error));
  return parsed.data;
}

/** Encode un message serveur (sortie) après validation : un bug du core ne fuit jamais vers le client. */
export function encodeServerMessage(message: ServerMessage): string {
  const parsed = ServerMessageSchema.safeParse(message);
  if (!parsed.success)
    throw new ProtocolError('internal_error', 'Message serveur invalide', issues(parsed.error));
  return JSON.stringify(parsed.data);
}

/** Décode un message serveur côté client (CLI, futur renderer). */
export function decodeServerMessage(raw: string): ServerMessage {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new ProtocolError('invalid_json', 'Message serveur non JSON');
  }
  const parsed = ServerMessageSchema.safeParse(json);
  if (!parsed.success)
    throw new ProtocolError('invalid_message', 'Message serveur invalide', issues(parsed.error));
  return parsed.data as ServerMessage;
}

/** Encode une commande côté client (validée avant envoi). */
export function encodeClientMessage(message: ClientMessage): string {
  const parsed = ClientMessageSchema.safeParse(message);
  if (!parsed.success)
    throw new ProtocolError('invalid_message', 'Commande client invalide', issues(parsed.error));
  return JSON.stringify(parsed.data);
}
