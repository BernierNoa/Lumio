import { Button } from '@lumio/ui';
import { useCallback, useEffect, useState } from 'react';
import { useChat, useRuntime } from '../chat/runtime';
import { Row, Toggle } from './settings-ui';
import {
  currentSubscription,
  disablePush,
  enablePush,
  fetchVapid,
  pushSupported,
  refreshPush,
} from './push-client';

type State = 'loading' | 'unsupported' | 'not-configured' | 'idle' | 'subscribed' | 'error';

const deviceLabel = (): string => {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const browser = /Firefox\//.test(ua)
    ? 'Firefox'
    : /Edg\//.test(ua)
      ? 'Edge'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Navigateur';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad/.test(ua)
        ? 'iOS'
        : /Mac OS/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} · ${os}` : browser;
};

/** Notifications : abonnement Web Push de cet appareil et interrupteurs par type d'événement. */
export function NotificationsSection() {
  const { app } = useRuntime();
  const settings = useChat((s) => s.settings);
  const [state, setState] = useState<State>('loading');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!pushSupported()) return setState('unsupported');
    try {
      const vapid = await fetchVapid();
      if (!vapid.configured) return setState('not-configured');
      const subscription = await currentSubscription();
      setState(subscription ? 'subscribed' : 'idle');
      setError(null);
    } catch (e) {
      setState('error');
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState('error');
    } finally {
      setBusy(false);
    }
  };

  const prefs = settings.notifications;
  const statusText: Record<State, string> = {
    loading: 'Vérification…',
    unsupported: 'Ce navigateur ne prend pas en charge les notifications push.',
    'not-configured':
      'Notifications push non configurées sur le serveur : lance `lumio-core vapid-generate --data-dir <dossier>`.',
    idle: 'Notifications désactivées sur cet appareil.',
    subscribed: 'Notifications activées sur cet appareil.',
    error: 'Erreur',
  };

  return (
    <>
      <h1 className="text-lg font-semibold">Notifications</h1>
      <p className="mt-1 text-xs text-fg-2">
        Alertes envoyées par le serveur Lumio à ce navigateur (Web Push), avec repli dans l’interface
        si le push n’est pas autorisé. Les notifications identiques sont regroupées sur 60 secondes.
      </p>

      <div className="mt-4 rounded-xl border border-line px-5">
        <Row title="Cet appareil" hint={statusText[state]}>
          <div className="flex items-center gap-2">
            {state === 'subscribed' ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  data-testid="push-refresh"
                  onClick={() => void run(() => refreshPush(deviceLabel()))}
                >
                  Rafraîchir la clé
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  data-testid="push-disable"
                  onClick={() => void run(() => disablePush())}
                >
                  Se désabonner
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                disabled={busy || state === 'loading' || state === 'unsupported'}
                data-testid="push-enable"
                onClick={() => void run(() => enablePush(deviceLabel()))}
              >
                Activer les notifications
              </Button>
            )}
          </div>
        </Row>

        <Row
          title="Exécution de workflow terminée"
          hint="Succès ou échec d’un workflow."
        >
          <Toggle
            checked={prefs.runFinished}
            label="Notifier la fin d’une exécution"
            testId="toggle-notif-run"
            onChange={(v) => void app.updateSettings({ notifications: { ...prefs, runFinished: v } })}
          />
        </Row>

        <Row
          title="Validation humaine en attente"
          hint="Un agent, Lumy ou un workflow attend ton accord. Sur Android et ordinateur, réponds avec Autoriser ou Refuser ; une demande longue ou risquée s’autorise seulement dans Lumio."
        >
          <Toggle
            checked={prefs.approvalPending}
            label="Notifier une validation en attente"
            testId="toggle-notif-approval"
            onChange={(v) =>
              void app.updateSettings({ notifications: { ...prefs, approvalPending: v } })
            }
          />
        </Row>

        <Row
          title="Erreur de cron ou d’agent"
          hint="Échec d’une exécution planifiée."
        >
          <Toggle
            checked={prefs.cronError}
            label="Notifier les erreurs de cron"
            testId="toggle-notif-cron"
            onChange={(v) => void app.updateSettings({ notifications: { ...prefs, cronError: v } })}
          />
        </Row>
      </div>

      {error && (
        <p role="alert" className="mt-3 text-sm text-danger" data-testid="push-error">
          {error}
        </p>
      )}
    </>
  );
}
