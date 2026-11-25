import { Kbd } from '@lumio/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useChat, useRuntime } from '../chat/runtime';
import { navigate, type Route } from '../router';
import {
  SHORTCUTS,
  displayKeys,
  filterCommands,
  findShortcut,
  type PaletteCommand,
} from '../shortcuts';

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
      { id: 'go-chat', label: 'Aller au Chat', keys: 'Ctrl+1', run: go('chat') },
      { id: 'go-code', label: 'Aller à Code', keys: 'Ctrl+2', run: go('code') },
      { id: 'go-mcp', label: 'Aller à MCP', keywords: 'serveurs', keys: 'Ctrl+3', run: go('mcp') },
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
        case 'palette':
          return act.setOverlay(store.getState().overlay === 'palette' ? null : 'palette');
        case 'help':
          return act.setOverlay(store.getState().overlay === 'help' ? null : 'help');
        case 'settings':
        case 'go-chat':
        case 'go-code':
        case 'go-mcp':
        case 'go-settings':
          act.setOverlay(null);
          return navigate(
            def.id === 'settings' || def.id === 'go-settings'
              ? 'settings'
              : (def.id.slice(3) as Route),
          );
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
        }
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
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const results = useMemo(() => filterCommands(commands, query), [commands, query]);
  const platform = window.lumio.platform;

  useEffect(() => {
    input.current?.focus();
  }, []);

  const run = (c: PaletteCommand | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade pt-[14vh]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Palette de commandes"
        data-testid="palette"
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-line-strong bg-panel lumio-pop shadow-[var(--shadow-pop)]"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={input}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={results[active] ? `cmd-${results[active].id}` : undefined}
          aria-label="Rechercher une commande"
          data-testid="palette-input"
          value={query}
          placeholder="Tape une commande…"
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
          className="h-12 w-full border-b border-line bg-transparent px-4 text-sm text-fg outline-none placeholder:text-fg-2"
        />
        <ul
          id="palette-list"
          role="listbox"
          aria-label="Commandes"
          className="max-h-80 overflow-y-auto p-1.5"
        >
          {results.length === 0 && (
            <li className="px-3 py-6 text-center text-sm text-fg-2" data-testid="palette-empty">
              Aucune commande pour « {query} ».
            </li>
          )}
          {results.map((c, i) => (
            <li
              key={c.id}
              id={`cmd-${c.id}`}
              role="option"
              aria-selected={i === active}
              data-testid="palette-item"
              data-id={c.id}
              onMouseEnter={() => setActive(i)}
              onClick={() => run(c)}
              className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm ${i === active ? 'bg-panel-3 text-fg shadow-[inset_2px_0_0_var(--accent)]' : 'text-fg-2'}`}
            >
              <span className="flex-1">{c.label}</span>
              {c.keys && <Kbd>{displayKeys(c.keys, platform)}</Kbd>}
            </li>
          ))}
        </ul>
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-title"
        data-testid="shortcuts-help"
        className="max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-line-strong bg-panel lumio-pop p-5 shadow-[var(--shadow-pop)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 id="help-title" className="text-base font-semibold">
            Raccourcis clavier
          </h2>
          <button
            ref={close}
            type="button"
            aria-label="Fermer l’aide"
            onClick={onClose}
            className="rounded px-2 py-1 text-fg-2 hover:text-fg"
          >
            ×
          </button>
        </div>
        {groups.map((g) => (
          <section key={g} className="mt-4" aria-label={g}>
            <h3 className="mb-1 text-[11px] font-medium tracking-wider text-fg-2 uppercase">{g}</h3>
            <dl className="divide-y divide-line rounded-lg border border-line">
              {SHORTCUTS.filter((s) => s.group === g).map((s) => (
                <div key={s.id} className="flex items-center justify-between px-3 py-1.5 text-sm">
                  <dt>{s.label}</dt>
                  <dd>
                    <Kbd>{displayKeys(s.keys, platform)}</Kbd>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </div>
  );
}
