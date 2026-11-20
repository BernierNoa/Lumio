import { z } from 'zod';

export const SessionKind = z.enum(['chat', 'code']);
export type SessionKind = z.infer<typeof SessionKind>;

/** `fake` n'existe que pour les tests et le CLI de démonstration. */
export const Engine = z.enum(['claude', 'fake']);
export type Engine = z.infer<typeof Engine>;

export const PermissionMode = z.enum(['default', 'acceptEdits', 'plan']);
export type PermissionMode = z.infer<typeof PermissionMode>;

export const SessionStatus = z.enum(['idle', 'working', 'waiting', 'error']);
export type SessionStatus = z.infer<typeof SessionStatus>;

export const PermissionDecision = z.enum(['allow', 'allowAlways', 'deny']);
export type PermissionDecision = z.infer<typeof PermissionDecision>;

export const TurnReason = z.enum(['completed', 'interrupted', 'error']);
export type TurnReason = z.infer<typeof TurnReason>;

export const Id = z.string().min(1).max(200);

export const SessionInfo = z.object({
  id: Id,
  kind: SessionKind,
  projectId: Id.nullable(),
  title: z.string(),
  engine: Engine,
  model: z.string().nullable(),
  permissionMode: PermissionMode,
  cwd: z.string(),
  branch: z.string().nullable(),
  engineSessionId: z.string().nullable(),
  /** Début du dernier message (aperçu dans la liste des conversations). */
  preview: z.string().nullable(),
  status: SessionStatus,
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type SessionInfo = z.infer<typeof SessionInfo>;
