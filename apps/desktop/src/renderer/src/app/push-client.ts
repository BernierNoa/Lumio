import { PushVapidInfo, type PushSubscriptionInfo } from '@lumio/protocol';
import { isWeb, webBasePath } from '../host/web-host';

export type PushStatus =
  | 'unsupported'
  | 'not-configured'
  | 'denied'
  | 'idle'
  | 'subscribed'
  | 'error';

const api = (route: string) => `${webBasePath()}api/push/${route}`;

export function pushSupported(): boolean {
  return (
    isWeb() &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration> {
  if (!pushSupported()) throw new Error('Notifications push non prises en charge par ce navigateur.');
  return navigator.serviceWorker.register(`${webBasePath()}sw.js`, { scope: webBasePath() });
}

/** Le service worker demande d'ouvrir une route (clic sur une notification). */
export function onServiceWorkerNavigate(handler: (url: string) => void): () => void {
  if (!pushSupported()) return () => undefined;
  const listener = (event: MessageEvent) => {
    const data = event.data as { type?: unknown; url?: unknown } | null;
    if (data?.type === 'lumio:navigate' && typeof data.url === 'string') handler(data.url);
  };
  navigator.serviceWorker.addEventListener('message', listener);
  return () => navigator.serviceWorker.removeEventListener('message', listener);
}

async function readError(r: Response, fallback: string): Promise<string> {
  try {
    const body = (await r.json()) as { error?: unknown };
    if (typeof body.error === 'string') return body.error;
  } catch {
    /* réponse non JSON */
  }
  return fallback;
}

export async function fetchVapid(): Promise<PushVapidInfo> {
  const r = await fetch(api('vapid'), { credentials: 'same-origin', cache: 'no-store' });
  if (!r.ok) throw new Error(await readError(r, `Le cœur répond ${r.status}`));
  return PushVapidInfo.parse(await r.json());
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration(webBasePath());
  return reg?.pushManager.getSubscription() ?? null;
}

export async function enablePush(deviceLabel: string): Promise<PushSubscriptionInfo> {
  const vapid = await fetchVapid();
  if (!vapid.configured || !vapid.publicKey)
    throw new Error('Notifications push non configurées sur le serveur.');
  const registration = await registerServiceWorker();
  const permission = await Notification.requestPermission();
  if (permission !== 'granted')
    throw new Error(
      permission === 'denied'
        ? 'Autorisation refusée : réactive les notifications dans les réglages du navigateur.'
        : 'Autorisation non accordée.',
    );
  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapid.publicKey),
    }));
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth)
    throw new Error('Abonnement du navigateur incomplet.');
  const r = await fetch(api('subscribe'), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      endpoint: json.endpoint,
      keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
      deviceLabel,
    }),
  });
  if (!r.ok) throw new Error(await readError(r, `Le cœur répond ${r.status}`));
  const body = (await r.json()) as { subscription: PushSubscriptionInfo };
  return body.subscription;
}

export async function disablePush(): Promise<void> {
  const subscription = await currentSubscription();
  if (subscription) {
    await fetch(api('unsubscribe'), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    }).catch(() => undefined);
    await subscription.unsubscribe().catch(() => undefined);
  }
}

export async function refreshPush(deviceLabel: string): Promise<PushSubscriptionInfo> {
  await disablePush();
  return enablePush(deviceLabel);
}

export async function listSubscriptions(): Promise<PushSubscriptionInfo[]> {
  const r = await fetch(api('subscriptions'), { credentials: 'same-origin', cache: 'no-store' });
  if (!r.ok) return [];
  const body = (await r.json()) as { subscriptions?: PushSubscriptionInfo[] };
  return body.subscriptions ?? [];
}
