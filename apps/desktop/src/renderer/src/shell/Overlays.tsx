import type { SearchHit } from '@lumio/protocol';
import { Kbd, THEME_LIST, type ThemeId } from '@lumio/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { applyTheme } from '../app/theme';
import { useChat, useRuntime } from '../chat/runtime';
import { navigate, type Route } from '../router';
import { toggleChatList } from '../chat/ChatView';
import { toggleCodeProjects } from '../code/CodeView';
import { activeCodePane } from '../code/workspace-logic';
import { IconSearch } from './icons';
import { toggleTopBar } from './topbar-state';
import {
  SHORTCUTS,
  displayKeys,
  filterCommands,
  NAV_PAGES,
  findShortcut,
  keysOfRoute,
  recentSessions,
  type PaletteCommand,
} from '../shortcuts';
import { splitMarks } from '../usage/usage-logic';

type PaletteItem = { kind: 'cmd'; cmd: PaletteCommand } | { kind: 'hit'; hit: SearchHit };
const itemId = (it: PaletteItem, i: number) =>
  it.kind === 'cmd' ? `cmd-${it.cmd.id}` : `hit-${i}`;

/** Commandes de la palette : navigation, création, terminal, aide. */
function useCommands(): PaletteCommand[] {
  const { store, controller, panel, app } = useRuntime();
  return useMemo(() => {
    const go = (route: Route) => () => navigate(route);
    const newSession = () => {
      navigate('code');
      const s = store.getState();
      const current = s.selectedCodeId ? s.sessions[s.selectedCodeId] : undefined;
      const projectId = current?.projectId ?? Object.values(s.projects)[0]?.id;
      if (projectId) void controller.newCodeSession(projectId);
      else
        store.actions.addNotice('request', 'Ajoute d’abord un dossier comme projet (onglet Code).');
    };
    const openTerminal = () => {
      navigate('code');
      const s = store.getState();
      const session = s.selectedCodeId ? s.sessions[s.selectedCodeId] : undefined;
      if (!session?.projectId) {
        store.actions.addNotice('request', 'Choisis une session de code pour ouvrir son terminal.');
        return;
      }
      panel.show('terminal');
    };
    return [
      {
        id: 'new-chat',
        label: 'Nouvelle conversation',
        keywords: 'chat discussion',
        keys: 'Ctrl+N',
        run: () => {
          navigate('chat');
          controller.newChat();
        },
      },
      {
        id: 'new-session',
        label: 'Nouvelle session de code',
        keywords: 'code projet',
        run: newSession,
      },
      ...NAV_PAGES.filter((p) => p.route !== 'settings').map((p) => ({
        id: `go-${p.route}`,
        label: `Aller à ${p.label}`,
        ...(p.keywords ? { keywords: p.keywords } : {}),
        keys: keysOfRoute(p.route)!,
        run: go(p.route),
      })),
      {
        id: 'open-terminal',
        label: 'Ouvrir le terminal',
        keywords: 'shell powershell',
        run: openTerminal,
      },
      {
        id: 'toggle-panel',
        label: 'Afficher / masquer Diff et Terminal',
        keys: 'Ctrl+J',
        run: () => panel.toggle(),
      },
      {
        id: 'code-split',
        label: 'Scinder la vue Code côte à côte',
        keywords: 'code volet split onglet parallele',
        keys: 'Ctrl+\\',
        run: () => {
          navigate('code');
          store.actions.splitCodePane();
        },
      },
      {
        id: 'code-close-tab',
        label: 'Fermer l’onglet de code actif',
        keywords: 'code onglet fermer tab',
        keys: 'Ctrl+Maj+W',
        run: () => {
          const pane = activeCodePane(store.getState().codeWorkspace);
          if (pane.activeSessionId) store.actions.closeCodeTab(pane.id, pane.activeSessionId);
          else if (store.getState().codeWorkspace.panes.length > 1)
            store.actions.closeCodePane(pane.id);
        },
      },
      {
        id: 'code-close-pane',
        label: 'Fermer le volet de code actif',
        keywords: 'code split volet fermer',
        run: () => {
          const pane = activeCodePane(store.getState().codeWorkspace);
          store.actions.closeCodePane(pane.id);
        },
      },
      {
        id: 'code-toggle-projects',
        label: 'Afficher / masquer la liste des projets (Code)',
        keywords: 'code projets sidebar colonne',
        run: () => {
          navigate('code');
          toggleCodeProjects();
        },
      },
      {
        id: 'toggle-topbar',
        label: 'Réduire / afficher la barre supérieure',
        keywords: 'barre haut cacher masquer zen focus espace',
        keys: 'Ctrl+Maj+H',
        run: () => toggleTopBar(),
      },
      {
        id: 'open-settings',
        label: 'Ouvrir les réglages',
        keywords: 'préférences options',
        keys: 'Ctrl+,',
        run: go('settings'),
      },
      {
        id: 'check-claude',
        label: 'Vérifier la connexion à Claude Code',
        keywords: 'login connecté',
        run: () => void app.checkClaude(),
      },
      ...(
        [
          {
            id: 'system' as ThemeId,
            label: 'Thème : Suivre le système',
            keywords: 'apparence theme couleur auto clair sombre os',
          },
          ...THEME_LIST.map((t) => ({
            id: t.id as ThemeId,
            label: `Thème : ${t.name}`,
            keywords: `apparence theme couleur ${t.scheme === 'dark' ? 'sombre dark' : 'clair light'} ${t.tagline}`,
          })),
        ] as const
      ).map((t) => ({
        id: `theme-${t.id}`,
        label: t.label,
        keywords: t.keywords,
        run: () => {
          applyTheme(t.id);
          void app.updateSettings({ theme: t.id });
        },
      })),
      ...recentSessions(store.getState(), (s) => {
        if (s.kind === 'chat') {
          navigate('chat');
          store.actions.select(s.id);
        } else {
          navigate('code');
          store.actions.selectCode(s.id);
        }
      }),
      {
        id: 'help',
        label: 'Afficher les raccourcis clavier',
        keywords: 'aide',
        keys: 'Ctrl+/',
        run: () => store.actions.setOverlay('help'),
      },
    ];
  }, [store, controller, panel, app]);
}

/** Gestionnaire global des raccourcis + palette (Ctrl+K) + aide (Ctrl+/). Monté une fois dans l'app. */
export function GlobalShortcuts({ route }: { route: Route }) {
  const { store, controller } = useRuntime();
  const overlay = useChat((s) => s.overlay);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const def = findShortcut(e);
      if (!def) return;
      e.preventDefault();
      const act = store.actions;
      switch (def.id) {
        case 'new-window':
          return window.lumio?.newWindow?.();
        case 'palette':
        case 'search':
          return act.setOverlay(store.getState().overlay === 'palette' ? null : 'palette');
        case 'help':
          return act.setOverlay(store.getState().overlay === 'help' ? null : 'help');
        case 'rail':
          return route === 'code' ? toggleCodeProjects() : toggleChatList();
        case 'topbar':
          return toggleTopBar();
        case 'settings':
          act.setOverlay(null);
          return navigate('settings');
        case 'new': {
          act.setOverlay(null);
          if (route === 'chat') controller.newChat();
          else if (route === 'code') {
            const s = store.getState();
            const cur = s.selectedCodeId ? s.sessions[s.selectedCodeId] : undefined;
            const projectId = cur?.projectId ?? Object.values(s.projects)[0]?.id;
            if (projectId) void controller.newCodeSession(projectId);
          } else {
            navigate('chat');
            controller.newChat();
          }
          return;
        }
        default:
          if (def.id.startsWith('go-')) {
            act.setOverlay(null);
            return navigate(def.id.slice(3) as Route);
          }
          return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store, controller, route]);

  return (
    <>
      {overlay === 'palette' && <CommandPalette onClose={() => store.actions.setOverlay(null)} />}
      {overlay === 'help' && <ShortcutsHelp onClose={() => store.actions.setOverlay(null)} />}
    </>
  );
}

function CommandPalette({ onClose }: { onClose: () => void }) {
  const commands = useCommands();
  const { usage, controller } = useRuntime();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const results = useMemo<PaletteItem[]>(
    () => [
      ...filterCommands(commands, query).map((cmd) => ({ kind: 'cmd' as const, cmd })),
      ...hits.map((hit) => ({ kind: 'hit' as const, hit })),
    ],
    [commands, query, hits],
  );
  const platform = window.lumio.platform;

  useEffect(() => {
    input.current?.focus();
  }, []);

  // Recherche globale (titres et messages) : interrogée 150 ms après la dernière frappe.
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      void usage.search(query).then((h) => live && setHits(h));
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [usage, query]);

  const run = (it: PaletteItem | undefined) => {
    if (!it) return;
    onClose();
    if (it.kind === 'cmd') return it.cmd.run();
    const { sessionId, kind } = it.hit;
    navigate(kind);
    void (kind === 'chat' ? controller.select(sessionId) : controller.selectCode(sessionId));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-bg/70 p-4 pt-[12vh] backdrop-blur-[3px] lumio-fade max-md:items-start max-md:p-2.5 max-md:pt-[calc(env(safe-area-inset-top)+0.75rem)]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Palette de commandes"
        data-testid="palette"
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-line-strong bg-panel lumio-pop shadow-[var(--shadow-pop)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-line/85 bg-panel-2/40 px-4">
          <span aria-hidden className="shrink-0 text-accent [&_svg]:size-4">
            <IconSearch />
          </span>
          <input
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={results[active] ? itemId(results[active], active) : undefined}
            aria-label="Rechercher une commande ou une conversation"
            data-testid="palette-input"
            value={query}
            placeholder="Commande ou recherche dans les conversations…"
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, results.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                run(results[active]);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              }
            }}
            className="h-13 min-w-0 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-fg-muted"
          />
          <Kbd className="max-md:hidden">Échap</Kbd>
          <button
            type="button"
            onClick={onClose}
            className="hidden min-h-10 items-center rounded-lg px-2.5 text-xs font-medium text-accent active:bg-panel-3 max-md:inline-flex"
          >
            Fermer
          </button>
        </div>
        <ul
          id="palette-list"
          role="listbox"
          aria-label="Commandes"
          className="max-h-88 overflow-y-auto p-2 max-md:max-h-[65dvh]"
        >
          {results.length === 0 && (
            <li className="px-3 py-8 text-center text-sm text-fg-2" data-testid="palette-empty">
              Aucun résultat pour « {query} ».
            </li>
          )}
          {results.map((it, i) => {
            const cls = `flex cursor-pointer items-center gap-3 rounded-[10px] px-3 py-2 text-[13px] transition-colors max-md:min-h-11 max-md:py-2.5 ${i === active ? 'bg-accent/14 text-fg ring-1 ring-inset ring-accent/25' : 'text-fg-2 hover:bg-panel-3/60 hover:text-fg'}`;
            if (it.kind === 'cmd')
              return (
                <li
                  key={it.cmd.id}
                  id={itemId(it, i)}
                  role="option"
                  aria-selected={i === active}
                  data-testid="palette-item"
                  data-id={it.cmd.id}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => run(it)}
                  className={cls}
                >
                  <span className="flex-1">{it.cmd.label}</span>
                  {it.cmd.keys && (
                    <Kbd className="max-md:hidden">{displayKeys(it.cmd.keys, platform)}</Kbd>
                  )}
                </li>
              );
            const h = it.hit;
            const first = results.findIndex((r) => r.kind === 'hit') === i;
            return (
              <li
                key={`${h.sessionId}-${h.source}-${h.seq ?? ''}`}
                id={itemId(it, i)}
                role="option"
                aria-selected={i === active}
                data-testid="search-hit"
                data-session={h.sessionId}
                onMouseEnter={() => setActive(i)}
                onClick={() => run(it)}
                className={`${cls} flex-col !items-stretch !gap-0.5 ${first ? 'mt-1.5 border-t border-line pt-2.5' : ''}`}
              >
                <span className="flex items-center gap-2 text-xs">
                  <span className="rounded bg-panel-2 px-1.5 py-px text-fg-2">
                    {h.kind === 'chat' ? 'Chat' : 'Code'}
                  </span>
                  <span className="truncate text-fg">{h.title}</span>
                  {h.archived && <span className="text-fg-2">· archivée</span>}
                </span>
                {h.source === 'message' && (
                  <span className="line-clamp-2 text-xs">
                    {h.role === 'user' ? 'Toi : ' : ''}
                    {splitMarks(h.snippet).map((p, j) =>
                      p.mark ? (
                        <mark key={j} className="rounded-sm bg-accent/25 text-fg">
                          {p.text}
                        </mark>
                      ) : (
                        <span key={j}>{p.text}</span>
                      ),
                    )}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        <div className="flex items-center justify-between border-t border-line/70 bg-panel-2/60 px-3.5 py-2 text-[11px] text-fg-2">
          <span className="flex items-center gap-3 max-md:hidden">
            <span className="inline-flex items-center gap-1">
              <Kbd>↑↓</Kbd> naviguer
            </span>
            <span className="inline-flex items-center gap-1">
              <Kbd>↵</Kbd> ouvrir
            </span>
          </span>
          <span>{results.length} résultat{results.length > 1 ? 's' : ''}</span>
        </div>
      </div>
    </div>
  );
}

function ShortcutsHelp({ onClose }: { onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const platform = window.lumio.platform;
  const groups = [...new Set(SHORTCUTS.map((s) => s.group))];
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade max-md:items-end max-md:p-0"
      onClick={onClose}
    >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="help-title"
          data-testid="shortcuts-help"
          className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-line-strong bg-panel p-6 shadow-[var(--shadow-pop)] lumio-pop max-md:max-h-[88dvh] max-md:rounded-b-none max-md:p-4 max-md:pb-[calc(env(safe-area-inset-bottom)+1rem)] mobile-sheet-in"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-line/80 pb-3">
            <div>
              <h2 id="help-title" className="text-base font-semibold tracking-tight text-fg">
                Raccourcis clavier
              </h2>
              <p className="mt-0.5 text-xs text-fg-2">
                Tout le poste de travail reste pilotable au clavier.
              </p>
            </div>
            <button
              ref={close}
              type="button"
              aria-label="Fermer l’aide"
              onClick={onClose}
              className="flex size-8 items-center justify-center rounded-lg text-fg-2 transition hover:bg-panel-3 hover:text-fg max-md:size-11"
            >
              ×
            </button>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {groups.map((g) => (
              <section key={g} aria-label={g}>
                <h3 className="mb-1.5 px-1 text-[10px] font-semibold tracking-[0.06em] text-fg-muted uppercase">
                  {g}
                </h3>
                <dl className="divide-y divide-line/70 overflow-hidden rounded-xl border border-line/85 bg-panel-2/60">
                  {SHORTCUTS.filter((s) => s.group === g).map((s) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-[13px]"
                    >
                      <dt className="truncate text-fg-2">{s.label}</dt>
                      <dd className="shrink-0">
                        <Kbd>{displayKeys(s.keys, platform)}</Kbd>
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </div>
    </div>
  );
}
