import type { NotificationInfo } from '@lumio/protocol';
import { useEffect, useState } from 'react';
import { useRuntime } from '../chat/runtime';
import { navigate, type Route } from '../router';
import { IconClose } from '../shell/icons';
import { currentSubscription, onServiceWorkerNavigate, pushSupported, registerServiceWorker } from './push-client';

const AUTO_HIDE_MS = 8_000;

const routeOf = (url: string): Route => {
  const raw = url.replace(/^#\/?/, '');
  return (raw || 'chat') as Route;
};

/** Repli in-app : affiché seulement si le push n'est pas actif sur cet appareil. */
export function NotificationToasts() {
  const { client } = useRuntime();
  const [items, setItems] = useState<NotificationInfo[]>([]);

  useEffect(() => {
    let pushActive = false;
    const refresh = () => {
      void currentSubscription().then((s) => {
        pushActive = s !== null;
      });
    };
    if (pushSupported()) {
      void registerServiceWorker().then(refresh, () => undefined);
      refresh();
    }
    const off = client.subscribe((m) => {
      if (m.type !== 'notification' || pushActive) return;
      setItems((prev) => [...prev.filter((n) => n.id !== m.notification.id), m.notification]);
    });
    return off;
  }, [client]);

  useEffect(() => onServiceWorkerNavigate((url) => navigate(routeOf(url))), []);

  useEffect(() => {
    if (items.length === 0) return;
    const timer = setTimeout(() => setItems((prev) => prev.slice(1)), AUTO_HIDE_MS);
    return () => clearTimeout(timer);
  }, [items]);

  if (items.length === 0) return null;
  return (
    <div
      aria-live="polite"
      data-testid="notification-toasts"
      className="pointer-events-none fixed right-4 bottom-4 z-50 flex flex-col gap-2 max-md:right-3 max-md:left-3 max-md:bottom-[calc(4.5rem+env(safe-area-inset-bottom))]"
    >
      {items.map((n) => (
        <div
          key={n.id}
          role="status"
          className="pointer-events-auto flex w-84 items-start gap-3 rounded-2xl border border-line-strong bg-panel p-3.5 shadow-[var(--shadow-pop)] lumio-pop max-md:w-full"
        >
          <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" />
          <button
            type="button"
            className="min-w-0 flex-1 text-left"
            onClick={() => {
              navigate(routeOf(n.url));
              setItems((prev) => prev.filter((x) => x.id !== n.id));
            }}
          >
            <span className="block text-sm font-medium">
              {n.title}
              {n.count > 1 ? ` (×${n.count})` : ''}
            </span>
            <span className="mt-0.5 block truncate text-xs text-fg-2">{n.body}</span>
          </button>
          <button
            type="button"
            aria-label="Fermer la notification"
            className="shrink-0 text-fg-2 hover:text-fg max-md:flex max-md:size-10 max-md:-mr-2 max-md:-my-1 max-md:items-center max-md:justify-center max-md:rounded-lg max-md:active:bg-panel-3"
            onClick={() => setItems((prev) => prev.filter((x) => x.id !== n.id))}
          >
            <IconClose />
          </button>
        </div>
      ))}
    </div>
  );
}
