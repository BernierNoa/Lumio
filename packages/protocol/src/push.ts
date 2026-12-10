import { z } from 'zod';

export const PushEventType = z.enum(['run_finished', 'approval_pending', 'cron_error']);
export type PushEventType = z.infer<typeof PushEventType>;

export const PushPreferences = z.object({
  runFinished: z.boolean().default(true),
  approvalPending: z.boolean().default(true),
  cronError: z.boolean().default(true),
});
export type PushPreferences = z.infer<typeof PushPreferences>;

export const DEFAULT_PUSH_PREFERENCES: PushPreferences = {
  runFinished: true,
  approvalPending: true,
  cronError: true,
};

export const NotificationInfo = z.object({
  id: z.string(),
  type: PushEventType,
  title: z.string(),
  body: z.string(),
  url: z.string(),
  count: z.number().int().positive(),
  createdAt: z.number().int(),
});
export type NotificationInfo = z.infer<typeof NotificationInfo>;

export const PushSubscriptionInput = z
  .object({
    endpoint: z.string().url().max(2_000),
    keys: z
      .object({
        p256dh: z.string().min(1).max(200),
        auth: z.string().min(1).max(200),
      })
      .strict(),
    deviceLabel: z.string().max(120).default(''),
  })
  .strict();
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionInput>;

export const PushSubscriptionInfo = z.object({
  id: z.string(),
  endpoint: z.string(),
  deviceLabel: z.string(),
  active: z.boolean(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type PushSubscriptionInfo = z.infer<typeof PushSubscriptionInfo>;

export const PushVapidInfo = z.object({
  configured: z.boolean(),
  publicKey: z.string().nullable(),
});
export type PushVapidInfo = z.infer<typeof PushVapidInfo>;

export const WidgetBrief = z.object({
  workflowId: z.string(),
  workflowName: z.string(),
  status: z.string(),
  startedAt: z.number().int(),
  endedAt: z.number().int().nullable(),
  output: z.string(),
});
export type WidgetBrief = z.infer<typeof WidgetBrief>;

export const WidgetApproval = z.object({
  runId: z.string(),
  workflowId: z.string(),
  workflowName: z.string(),
  prompt: z.string(),
  expiresAt: z.number().int().nullable(),
  startedAt: z.number().int(),
});
export type WidgetApproval = z.infer<typeof WidgetApproval>;

export const WidgetAgent = z.object({
  id: z.string(),
  name: z.string(),
  schedule: z.string(),
  nextRunAt: z.number().int().nullable(),
  lastRunAt: z.number().int().nullable(),
  lastRunTrigger: z.string().nullable(),
});
export type WidgetAgent = z.infer<typeof WidgetAgent>;

export const WidgetError = z.object({
  kind: z.enum(['workflow', 'cron']),
  name: z.string(),
  message: z.string(),
  at: z.number().int(),
});
export type WidgetError = z.infer<typeof WidgetError>;

export const WidgetDaily = z.object({
  date: z.string(),
  generatedAt: z.number().int(),
  brief: WidgetBrief.nullable(),
  approvals: z.array(WidgetApproval),
  agents: z.array(WidgetAgent),
  errors: z.array(WidgetError),
});
export type WidgetDaily = z.infer<typeof WidgetDaily>;
