import {
  PushSubscriptionInput,
  type NotificationInfo,
  type PushEventType,
  type PushPreferences,
  type PushSubscriptionInfo,
} from '@lumio/protocol';
import { and, desc, eq, gt, lt, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { silentLogger, type Logger } from './logger';
import {
  PUSH_TTL_SECONDS,
  encryptPayload,
  vapidAuthorization,
  vapidPublicKeyFromPrivate,
  type VapidKeys,
} from './push-crypto';
import { PushActionRegistry, type PushAction } from './push-actions';
import type { LumioDb } from './storage/db';
import { notifications, pushSubscriptions } from './storage/schema';

export const VAPID_FILE = 'vapid.json';
const BATCH_WINDOW_MS = 60_000;
const KEEP_NOTIFICATIONS = 500;
const KEEP_MS = 7 * 24 * 3600_000;
const SEND_TIMEOUT_MS = 10_000;

export interface PushEvent {
  type: PushEventType;
  title: string;
  body: string;
  url: string;
  dedupKey: string;
  /** Boutons Autoriser / Refuser sur la notification du téléphone. */
  action?: PushAction;
  /** Pas d'affichage dans l'interface, où la demande est déjà visible. */
  pushOnly?: boolean;
}

export interface PushServiceOptions {
  logger?: Logger;
  now?: () => number;
  fetch?: typeof fetch;
  vapid?: VapidKeys | null | (() => VapidKeys | null);
  preferences?: () => PushPreferences;
  windowMs?: number;
}

function readVapidFile(dataDir: string): VapidKeys | null {
  const file = join(dataDir, VAPID_FILE);
  if (!existsSync(file)) return null;
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    const privateKey = typeof data['privateKey'] === 'string' ? data['privateKey'] : '';
    if (!privateKey) return null;
    const publicKey =
      typeof data['publicKey'] === 'string' && data['publicKey']
        ? data['publicKey']
        : vapidPublicKeyFromPrivate(privateKey);
    const subject =
      typeof data['subject'] === 'string' && data['subject']
        ? data['subject']
        : 'mailto:lumio@localhost';
    return { publicKey, privateKey, subject };
  } catch {
    return null;
  }
}

export function loadVapidKeys(
  dataDir: string,
  env: Record<string, string | undefined> = process.env,
): VapidKeys | null {
  const privateKey = env['LUMIO_VAPID_PRIVATE_KEY']?.trim();
  if (privateKey) {
    return {
      privateKey,
      publicKey: env['LUMIO_VAPID_PUBLIC_KEY']?.trim() || vapidPublicKeyFromPrivate(privateKey),
      subject: env['LUMIO_VAPID_SUBJECT']?.trim() || 'mailto:lumio@localhost',
    };
  }
  return readVapidFile(dataDir);
}

export function writeVapidKeys(dataDir: string, keys: VapidKeys): void {
  const file = join(dataDir, VAPID_FILE);
  writeFileSync(file, JSON.stringify(keys, null, 2), { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* Windows : ACL du profil */
  }
}

const enabledFor = (prefs: PushPreferences, type: PushEventType): boolean =>
  type === 'run_finished'
    ? prefs.runFinished
    : type === 'approval_pending'
      ? prefs.approvalPending
      : prefs.cronError;

export class PushService {
  private readonly logger: Logger;
  private readonly now: () => number;
  private readonly doFetch: typeof fetch;
  private readonly listeners = new Set<(n: NotificationInfo) => void>();
  private readonly windowMs: number;
  readonly actions: PushActionRegistry;

  constructor(
    private readonly db: LumioDb,
    private readonly options: PushServiceOptions = {},
  ) {
    this.logger = options.logger ?? silentLogger;
    this.now = options.now ?? Date.now;
    this.actions = new PushActionRegistry(this.now);
    this.doFetch = options.fetch ?? fetch;
    this.windowMs = options.windowMs ?? BATCH_WINDOW_MS;
  }

  get vapid(): VapidKeys | null {
    const v = this.options.vapid;
    return typeof v === 'function' ? v() : (v ?? null);
  }

  subscribe(listener: (n: NotificationInfo) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ---------- abonnements ----------

  add(input: PushSubscriptionInput): PushSubscriptionInfo {
    const parsed = PushSubscriptionInput.parse(input);
    const now = this.now();
    const existing = this.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, parsed.endpoint))
      .get();
    if (existing) {
      this.db
        .update(pushSubscriptions)
        .set({
          p256dh: parsed.keys.p256dh,
          auth: parsed.keys.auth,
          deviceLabel: parsed.deviceLabel || existing.deviceLabel,
          active: true,
          updatedAt: now,
        })
        .where(eq(pushSubscriptions.id, existing.id))
        .run();
      return this.info(this.row(existing.id))!;
    }
    const id = randomUUID();
    this.db
      .insert(pushSubscriptions)
      .values({
        id,
        endpoint: parsed.endpoint,
        p256dh: parsed.keys.p256dh,
        auth: parsed.keys.auth,
        deviceLabel: parsed.deviceLabel,
        active: true,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    return this.info(this.row(id))!;
  }

  remove(endpoint: string): boolean {
    const existing = this.db
      .select({ id: pushSubscriptions.id })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, endpoint))
      .get();
    if (!existing) return false;
    this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, existing.id)).run();
    return true;
  }

  list(): PushSubscriptionInfo[] {
    return this.db
      .select()
      .from(pushSubscriptions)
      .orderBy(desc(pushSubscriptions.updatedAt))
      .all()
      .map((r) => this.info(r)!);
  }

  private row(id: string) {
    const r = this.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.id, id)).get();
    if (!r) throw new Error(`Abonnement push inconnu : ${id}`);
    return r;
  }

  private info(r: typeof pushSubscriptions.$inferSelect): PushSubscriptionInfo {
    return {
      id: r.id,
      endpoint: r.endpoint,
      deviceLabel: r.deviceLabel,
      active: r.active,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  // ---------- notifications ----------

  notify(event: PushEvent): NotificationInfo | null {
    const prefs = this.options.preferences?.();
    if (prefs && !enabledFor(prefs, event.type)) return null;
    const now = this.now();
    const recent = this.db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.dedupKey, event.dedupKey),
          gt(notifications.updatedAt, now - this.windowMs),
        ),
      )
      .orderBy(desc(notifications.updatedAt))
      .get();
    let notification: NotificationInfo;
    if (recent) {
      const count = recent.count + 1;
      this.db
        .update(notifications)
        .set({ count, title: event.title, body: event.body, url: event.url, updatedAt: now })
        .where(eq(notifications.id, recent.id))
        .run();
      notification = {
        id: recent.id,
        type: event.type,
        title: event.title,
        body: event.body,
        url: event.url,
        count,
        createdAt: recent.createdAt,
      };
    } else {
      const id = randomUUID();
      this.db
        .insert(notifications)
        .values({
          id,
          type: event.type,
          dedupKey: event.dedupKey,
          title: event.title,
          body: event.body,
          url: event.url,
          count: 1,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      notification = {
        id,
        type: event.type,
        title: event.title,
        body: event.body,
        url: event.url,
        count: 1,
        createdAt: now,
      };
      void this.send(notification, event.action);
    }
    this.prune(now);
    if (!event.pushOnly) for (const l of this.listeners) l(notification);
    return notification;
  }

  recentErrors(sinceMs: number): Array<{ name: string; message: string; at: number }> {
    return this.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.type, 'cron_error'), gt(notifications.updatedAt, sinceMs)))
      .orderBy(desc(notifications.updatedAt))
      .all()
      .map((r) => ({ name: r.title, message: r.body, at: r.updatedAt }));
  }

  private prune(now: number): void {
    const old = this.db
      .select({ id: notifications.id })
      .from(notifications)
      .where(lt(notifications.updatedAt, now - KEEP_MS))
      .all();
    for (const r of old) this.db.delete(notifications).where(eq(notifications.id, r.id)).run();
    const extra = this.db
      .select({ id: notifications.id })
      .from(notifications)
      .orderBy(desc(notifications.updatedAt))
      .limit(100)
      .offset(KEEP_NOTIFICATIONS)
      .all();
    for (const r of extra) this.db.delete(notifications).where(eq(notifications.id, r.id)).run();
  }

  private async send(notification: NotificationInfo, action?: PushAction): Promise<void> {
    const keys = this.vapid;
    if (!keys) return;
    const targets = this.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.active, true))
      .all();
    if (targets.length === 0) return;
    const payload = Buffer.from(
      JSON.stringify({
        id: notification.id,
        type: notification.type,
        title: notification.title,
        body: notification.body,
        url: notification.url,
        count: notification.count,
        createdAt: notification.createdAt,
        // Le jeton ne voyage que dans ce contenu chiffré : ni en base, ni dans les journaux, ni vers l'interface.
        ...(action
          ? { action: { token: this.actions.issue(action), canApprove: action.canApprove } }
          : {}),
      }),
      'utf8',
    );
    await Promise.all(
      targets.map(async (t) => {
        try {
          const { body } = encryptPayload({ p256dh: t.p256dh, auth: t.auth }, payload);
          const res = await this.doFetch(t.endpoint, {
            method: 'POST',
            headers: {
              authorization: vapidAuthorization(t.endpoint, keys, this.now()),
              'content-encoding': 'aes128gcm',
              'content-type': 'application/octet-stream',
              'content-length': String(body.length),
              ttl: String(PUSH_TTL_SECONDS),
              urgency: 'normal',
            },
            body: new Uint8Array(body),
            signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
          });
          if (res.status === 404 || res.status === 410) {
            this.db
              .update(pushSubscriptions)
              .set({ active: false, updatedAt: this.now() })
              .where(eq(pushSubscriptions.id, t.id))
              .run();
            this.logger.info('abonnement push désactivé par le service', { status: res.status });
          } else if (!res.ok) {
            this.logger.warn('envoi push refusé', { status: res.status });
          }
        } catch (e) {
          this.logger.warn('envoi push impossible', {
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }),
    );
  }

  countActive(): number {
    const r = this.db
      .select({ n: sql<number>`count(*)` })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.active, true))
      .get();
    return r?.n ?? 0;
  }
}
