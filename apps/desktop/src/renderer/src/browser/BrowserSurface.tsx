import { Button } from '@lumio/ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useStore } from 'zustand';
import { useRuntime } from '../chat/runtime';
import {
  IconArrowLeft,
  IconArrowRight,
  IconClose,
  IconExternal,
  IconGlobe,
  IconReload,
} from '../shell/icons';

const iconButton =
  'flex size-8 shrink-0 items-center justify-center rounded-lg text-fg-2 transition hover:bg-panel-3 hover:text-fg disabled:opacity-30 disabled:hover:bg-transparent';

const shortUrl = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');

/**
 * Navigateur intégré : barre d'adresse + zone où le processus principal superpose la vue native. La vue est masquée
 * quand la zone n'est pas à l'écran, quand aucune page n'est ouverte, ou quand un dialogue (`aria-modal`) est ouvert :
 * une vue native passe toujours au-dessus du HTML.
 */
export function BrowserSurface({ compact = false }: { compact?: boolean }) {
  const { browser, client, localClient } = useRuntime();
  const onServer = client !== localClient;
  const { state, detected, error, agentActive } = useStore(browser.store);
  const area = useRef<HTMLDivElement>(null);
  // Brouillon de la barre d'adresse pendant la saisie ; sinon elle affiche l'URL courante.
  const [draft, setDraft] = useState<string | null>(null);
  const hasPage = state.available && state.url !== '' && state.url !== 'about:blank';
  const shown = hasPage ? state.url : '';
  const input = draft ?? shown;

  // Position de la vue native : suit la zone (taille, défilement de la fenêtre, dialogues).
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    let frame = 0;
    const place = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        const modal = document.querySelector('[aria-modal="true"]');
        window.lumio.browser.setBounds(
          !hasPage || modal || r.width < 2 || r.height < 2
            ? null
            : { x: r.left, y: r.top, width: r.width, height: r.height },
        );
      });
    };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(el);
    const dialogs = new MutationObserver(place);
    dialogs.observe(document.body, {
      childList: true,
      subtree: true,
      attributeFilter: ['aria-modal'],
    });
    window.addEventListener('resize', place);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      dialogs.disconnect();
      window.removeEventListener('resize', place);
      window.lumio.browser.setBounds(null);
    };
  }, [hasPage]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setDraft(null);
    void browser.open(input);
  };

  if (!state.available) {
    return (
      <div
        className="flex h-full items-center justify-center p-6 text-sm text-fg-2"
        data-testid="browser-unavailable"
      >
        {onServer
          ? 'Navigateur intégré indisponible sur un serveur distant : reviens sur « Ce PC » pour l’utiliser.'
          : 'Navigateur intégré indisponible.'}
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="browser-surface">
      <form
        onSubmit={submit}
        className={`flex shrink-0 items-center gap-1 border-b border-line ${compact ? 'px-2 py-1.5' : 'px-3 py-2'}`}
      >
        <button
          type="button"
          className={iconButton}
          aria-label="Page précédente"
          disabled={!state.canGoBack}
          onClick={() => void browser.back()}
          data-testid="browser-back"
        >
          <IconArrowLeft />
        </button>
        <button
          type="button"
          className={iconButton}
          aria-label="Page suivante"
          disabled={!state.canGoForward}
          onClick={() => void browser.forward()}
        >
          <IconArrowRight />
        </button>
        <button
          type="button"
          className={iconButton}
          aria-label={state.loading ? 'Arrêter le chargement' : 'Recharger'}
          disabled={!hasPage}
          onClick={() => void (state.loading ? browser.stop() : browser.reload())}
          data-testid="browser-reload"
        >
          {state.loading ? <IconClose /> : <IconReload />}
        </button>
        <div className="relative mx-1 min-w-0 flex-1">
          <input
            value={input}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={(e) => {
              setDraft(shown);
              e.currentTarget.select();
            }}
            onBlur={() => setDraft(null)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') e.currentTarget.blur();
            }}
            placeholder="Adresse (ex. localhost:5173)"
            aria-label="Adresse de la page"
            spellCheck={false}
            data-testid="browser-url"
            className="h-8 w-full rounded-lg border border-line bg-panel-2 px-3 font-mono text-xs text-fg transition placeholder:font-sans placeholder:text-fg-2 hover:border-line-strong focus-visible:border-accent focus-visible:outline-none"
          />
          {state.loading && (
            <span
              aria-hidden
              className="absolute inset-x-2 -bottom-px h-0.5 animate-pulse rounded-full bg-accent"
            />
          )}
        </div>
        {agentActive && (
          <span
            className="flex shrink-0 items-center gap-1.5 rounded-full bg-accent/10 px-2.5 py-1 text-[11px] font-medium text-accent"
            data-testid="browser-agent-active"
          >
            <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-accent" />
            Agent
          </span>
        )}
        <button
          type="button"
          className={iconButton}
          aria-label="Ouvrir dans le navigateur du système"
          disabled={!hasPage}
          onClick={() => browser.openExternal()}
        >
          <IconExternal />
        </button>
      </form>
      {error && (
        <p
          role="alert"
          className="shrink-0 border-b border-danger/30 bg-danger/10 px-4 py-1.5 text-xs text-danger"
          data-testid="browser-error"
        >
          {error}
        </p>
      )}
      <div ref={area} className="relative min-h-0 flex-1 bg-panel-2" data-testid="browser-viewport">
        {!hasPage && (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <span className="flex size-11 items-center justify-center rounded-2xl border border-line-strong bg-panel text-accent [&_svg]:size-5">
              <IconGlobe />
            </span>
            <p className="max-w-sm text-sm leading-relaxed text-fg-2">
              {compact
                ? 'Aperçu de ton projet : ouvre l’adresse de ton serveur de développement.'
                : 'Ouvre une page web. L’agent peut aussi s’en servir pour tester ce qu’il construit.'}
            </p>
            {detected.length > 0 && (
              <div className="flex flex-wrap justify-center gap-2">
                {detected.map((url) => (
                  <Button
                    key={url}
                    variant="ghost"
                    size="sm"
                    onClick={() => void browser.open(url)}
                    data-testid="browser-suggestion"
                  >
                    Ouvrir {shortUrl(url)}
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
