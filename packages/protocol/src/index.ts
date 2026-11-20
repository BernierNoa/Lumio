import { z } from 'zod';

/** Placeholder Phase 1 : les vrais schémas (PLAN §6) arrivent en Phase 2. */
export const PingSchema = z.object({ type: z.literal('ping'), ts: z.number().int() });
export type Ping = z.infer<typeof PingSchema>;
