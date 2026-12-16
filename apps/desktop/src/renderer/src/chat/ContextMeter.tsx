import type { Provider } from '@lumio/protocol';
import { useEffect, useRef, useState } from 'react';
import { capabilitiesOf } from '../app/providers-ui';
import { useChat, useRuntime } from './runtime';
import { COMPACT_ADVICE_RATIO, contextUsage, formatTokens, isCacheExpiredAdvice } from './context';

/**
 * Jauge de contexte d'une session : part de la fenêtre du modèle utilisée par la conversation (ce qui est renvoyé
 * à chaque tour). Au-delà de 60 %, la compaction est conseillée ; le détail (cache, coût) s'affiche au clic.
 */
export function ContextMeter({ sessionId, provider }: { sessionId: string; provider: Provider }) {
  const { controller } = useRuntime();
  const events = useChat((s) => s.events[sessionId]);
  const status = useChat((s) => s.sessions[sessionId]?.status);
  const providers = useChat((s) => s.providers);
  const now = useChat((s) => s.now);
  const [open, setOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<'compact' | 'fresh' | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const usage = contextUsage(events);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!usage) return null;
  const pct = Math.round(usage.ratio * 100);
  const advice = usage.ratio >= COMPACT_ADVICE_RATIO;
  const nativeCompact = capabilitiesOf(provider, providers).compact;
  const busy = status === 'working' || status === 'waiting' || pendingAction !== null;
  const cacheExpired = !busy && isCacheExpiredAdvice(usage, now, provider);
  const color =
    usage.ratio >= 0.85 ? 'bg-danger' : advice || cacheExpired ? 'bg-warn' : 'bg-accent';
  const cacheShare =
    usage.cacheRead + usage.freshInput > 0
      ? Math.round((usage.cacheRead / (usage.cacheRead + usage.freshInput)) * 100)
      : 0;

  return (
    <div ref={root} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={`Contexte utilisé : ${pct} % (${formatTokens(usage.tokens)} tokens)${cacheExpired ? ' — cache expiré' : ''}`}
        title={
          cacheExpired
            ? 'Cache d’entrée expiré (> 5 min) : compacter avant d’envoyer économise des tokens'
            : undefined
        }
        className={`flex h-7 items-center gap-2 rounded-lg border border-transparent px-2 text-xs transition hover:border-line/70 hover:bg-panel-3/80 ${advice || cacheExpired ? 'text-warn' : 'text-fg-2'}`}
        data-testid="context-meter"
        data-ratio={pct}
        data-cache-expired={cacheExpired || undefined}
      >
        <span
          aria-hidden
          className="inline-block h-1.5 w-10 overflow-hidden rounded-full bg-panel-3"
        >
          <span
            className={`block h-full rounded-full transition-all ${color}`}
            style={{ width: `${Math.max(4, pct)}%` }}
          />
        </span>
        <span className="font-mono text-[11px] tabular-nums">{pct} %</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Consommation de la session"
          className="absolute top-9 right-0 z-40 w-72 rounded-xl border border-line-strong bg-panel p-4 text-xs shadow-[var(--shadow-pop)] lumio-pop max-md:fixed max-md:inset-x-3 max-md:top-auto max-md:bottom-[calc(env(safe-area-inset-bottom)+4.5rem)] max-md:z-50 max-md:w-auto"
          data-testid="context-details"
        >
          <div className="text-sm font-medium text-fg">Contexte de la conversation</div>
          <p className="mt-1 leading-relaxed text-fg-2">
            {formatTokens(usage.tokens)} / {formatTokens(usage.window)} tokens renvoyés au modèle à
            chaque tour.
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-y-1.5 text-fg-2">
            <dt>Tours</dt>
            <dd className="text-right text-fg tabular-nums">{usage.turns}</dd>
            <dt>Entrée lue en cache</dt>
            <dd className="text-right text-fg tabular-nums">
              {formatTokens(usage.cacheRead)} ({cacheShare} %)
            </dd>
            <dt>Entrée plein tarif</dt>
            <dd className="text-right text-fg tabular-nums">{formatTokens(usage.freshInput)}</dd>
            <dt>Sortie</dt>
            <dd className="text-right text-fg tabular-nums">{formatTokens(usage.outputTokens)}</dd>
            {usage.costUsd > 0 && (
              <>
                <dt title="Ce que coûterait la session au tarif de l’API (ton abonnement n’est pas facturé ainsi)">
                  Équivalent API
                </dt>
                <dd className="text-right text-fg tabular-nums">
                  {usage.costUsd.toLocaleString('fr-FR', { style: 'currency', currency: 'USD' })}
                </dd>
              </>
            )}
          </dl>
          {cacheExpired && (
            <p
              data-testid="cache-expired-notice"
              className="mt-3 rounded-lg border border-warn/40 bg-warn/10 p-2.5 leading-relaxed text-warn"
            >
              Cache expiré (&gt; 5 min d’inactivité) : le prochain message renverra{' '}
              {formatTokens(usage.tokens)} tokens plein tarif. Compacter d’abord allège la note.
            </p>
          )}
          <p className="mt-3 leading-relaxed text-fg-2">
            {advice
              ? 'La conversation devient longue : la compacter la résume et allège chaque tour suivant.'
              : nativeCompact
                ? 'Compacter résume la conversation pour alléger les tours suivants.'
                : 'Compacter génère un résumé et repart sur un contexte moteur neuf.'}
          </p>
          <div className="mt-3 flex flex-col gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setPendingAction('compact');
                setOpen(false);
                void controller.compact(sessionId).finally(() => setPendingAction(null));
              }}
              className="h-8 w-full rounded-lg bg-accent-btn text-xs font-medium text-ink transition hover:brightness-110 disabled:opacity-40"
              data-testid="compact-session"
            >
              {pendingAction === 'compact'
                ? 'Compaction…'
                : busy
                  ? 'Disponible à la fin du tour'
                  : 'Compacter la conversation'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setPendingAction('fresh');
                setOpen(false);
                void controller.continueFresh(sessionId).finally(() => setPendingAction(null));
              }}
              className="h-8 w-full rounded-lg border border-line-strong bg-panel-2 text-xs font-medium text-fg transition hover:bg-panel-3 disabled:opacity-40"
              data-testid="continue-fresh-session"
            >
              {pendingAction === 'fresh'
                ? 'Préparation du résumé…'
                : 'Continuer dans une nouvelle session'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Repère dans la conversation : elle a été résumée. */
export function CompactedDivider({
  item,
}: {
  item: { seq: number; trigger: 'manual' | 'auto'; preTokens: number; postTokens?: number };
}) {
  return (
    <div className="flex items-center gap-3 text-[11px] text-fg-2" data-testid="compacted">
      <span aria-hidden className="h-px flex-1 bg-line" />
      <span>
        Conversation compactée{item.trigger === 'auto' ? ' automatiquement' : ''} :{' '}
        {formatTokens(item.preTokens)}
        {item.postTokens !== undefined ? ` → ${formatTokens(item.postTokens)}` : ''} tokens
      </span>
      <span aria-hidden className="h-px flex-1 bg-line" />
    </div>
  );
}
