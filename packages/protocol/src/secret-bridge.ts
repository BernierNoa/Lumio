import { z } from 'zod';

/**
 * Messages du pont de secrets entre le core (utilityProcess) et le processus principal d'Electron (safeStorage).
 * Canal privé parent ↔ enfant : le renderer n'y a aucun accès. Les valeurs ne transitent que sur ce canal.
 */
export const SECRET_REQUEST = 'lumio:secret';
export const SECRET_REPLY = 'lumio:secret-reply';

/** Clés admises : secrets MCP (`mcp:<id>:env|header:<nom>`), serveurs distants (`remote:<id>`) et clés API de fournisseurs (`provider:<id>:apiKey`). */
export const SecretKey = z
  .string()
  .regex(
    /^(mcp:[A-Za-z0-9-]{1,64}:(env|header):[^\s:]{1,200}|remote:[A-Za-z0-9-]{1,64}|provider:[a-z0-9-]{1,32}:apiKey)$/,
  );

export const SecretRequestSchema = z.discriminatedUnion('op', [
  z.object({
    type: z.literal(SECRET_REQUEST),
    id: z.number().int(),
    op: z.literal('get'),
    key: SecretKey,
  }),
  z.object({
    type: z.literal(SECRET_REQUEST),
    id: z.number().int(),
    op: z.literal('set'),
    key: SecretKey,
    value: z.string().min(1).max(16_384),
  }),
  z.object({
    type: z.literal(SECRET_REQUEST),
    id: z.number().int(),
    op: z.literal('delete'),
    key: SecretKey,
  }),
  z.object({ type: z.literal(SECRET_REQUEST), id: z.number().int(), op: z.literal('keys') }),
]);
export type SecretRequest = z.infer<typeof SecretRequestSchema>;

export interface SecretReply {
  type: typeof SECRET_REPLY;
  id: number;
  ok: boolean;
  value?: string;
  keys?: string[];
  error?: string;
}
