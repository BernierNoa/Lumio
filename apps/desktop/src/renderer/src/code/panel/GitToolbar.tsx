import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { GitBranch } from '@lumio/protocol';
import { useChat, useRuntime } from '../../chat/runtime';
import { ConfirmDialog } from '../../shell/ConfirmDialog';
import {
  IconArchive,
  IconBranch,
  IconCheck,
  IconChevron,
  IconDownload,
  IconGlobe,
  IconTrash,
} from '../../shell/icons';
import { OPERATION_LABEL, relativeDate, syncLabel } from '../panel-logic';

const btn =
  'flex h-7 items-center gap-1.5 rounded-md border border-line px-2 text-xs text-fg-2 transition hover:bg-panel-3 hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent max-md:min-h-10 max-md:px-3 [&_svg]:size-3.5';

type Confirm = { title: string; text: string; label: string; run: () => void };

/** Barre Git du panneau : branche courante (menu), récupérer / tirer / pousser, remises, opération en cours. */
export function GitToolbar({ projectId }: { projectId: string }) {
  const { panel } = useRuntime();
  const git = useChat((s) => s.git[projectId]);
  const now = useChat((s) => s.now);
  const status = git?.status;
  const [menu, setMenu] = useState<'branches' | 'stash' | 'pull' | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const root = useRef<HTMLDivElement>(null);

  // Les branches et remises se chargent à la première ouverture d'un projet dépôt.
  useEffect(() => {
    if (status?.state === 'repo' && !git?.branches) void panel.loadBranches(projectId);
  }, [panel, projectId, status?.state, git?.branches]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  if (!status || status.state !== 'repo') return null;
  const busy = git?.busy ?? null;
  const sync = syncLabel(status);
  const toggle = (m: typeof menu) => {
    if (m === 'branches' || m === 'stash') void panel.loadBranches(projectId);
    setMenu(menu === m ? null : m);
  };

  return (
    <div ref={root} className="relative flex min-w-0 items-center" data-testid="git-toolbar">
      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          className={`${btn} max-w-56 font-mono text-fg`}
          aria-haspopup="menu"
          aria-expanded={menu === 'branches'}
          data-testid="git-branch-button"
          onClick={() => toggle('branches')}
          title="Branches"
        >
          <IconBranch />
          <span className="truncate" data-testid="git-current-branch">
            {status.branch ? (status.detached ? `@${status.branch}` : status.branch) : '(aucune)'}
          </span>
          {sync && (
            <span className="text-code" data-testid="git-sync">
              {sync}
            </span>
          )}
          <span aria-hidden className="flex rotate-90">
            <IconChevron />
          </span>
        </button>

        <button
          type="button"
          className={btn}
          disabled={busy !== null}
          onClick={() => void panel.fetch(projectId)}
          data-testid="git-fetch"
          aria-label="Récupérer"
          title="Récupérer les nouveautés de tous les dépôts distants (git fetch)"
        >
          <IconGlobe />
          <span className="hidden 2xl:inline">Récupérer</span>
        </button>
        <div className="flex">
          <button
            type="button"
            className={`${btn} rounded-r-none`}
            disabled={busy !== null || !status.upstream}
            onClick={() => void panel.pull(projectId)}
            data-testid="git-pull"
            aria-label="Tirer"
            title={
              status.upstream
                ? `Tirer depuis ${status.upstream} (avance rapide seulement)`
                : 'Aucune branche distante suivie'
            }
          >
            <IconDownload />
            <span className="hidden 2xl:inline">Tirer</span>
            {status.behind ? <span className="font-mono text-warn">{status.behind}</span> : null}
          </button>
          <button
            type="button"
            aria-label="Autres façons de tirer"
            aria-haspopup="menu"
            aria-expanded={menu === 'pull'}
            className={`${btn} rounded-l-none border-l-0 px-1`}
            disabled={busy !== null || !status.upstream}
            onClick={() => toggle('pull')}
            data-testid="git-pull-menu"
          >
            <span aria-hidden className="flex rotate-90">
              <IconChevron />
            </span>
          </button>
        </div>
        <button
          type="button"
          className={btn}
          disabled={busy !== null || !status.branch || status.detached}
          onClick={() => void panel.push(projectId)}
          data-testid="git-push"
          aria-label="Pousser"
          title={
            status.upstream
              ? `Pousser vers ${status.upstream}`
              : 'Pousser et créer la branche distante (origin)'
          }
        >
          <span aria-hidden className="flex -rotate-90">
            <IconDownload />
          </span>
          <span className="hidden 2xl:inline">Pousser</span>
          {status.ahead ? <span className="font-mono text-ok">{status.ahead}</span> : null}
        </button>
        <button
          type="button"
          className={btn}
          aria-haspopup="menu"
          aria-expanded={menu === 'stash'}
          disabled={busy !== null}
          onClick={() => toggle('stash')}
          data-testid="git-stash-button"
          aria-label="Remises"
          title="Remises (stash)"
        >
          <IconArchive />
          <span className="hidden 2xl:inline">Remises</span>
          {git?.stashes.length ? <span className="font-mono">{git.stashes.length}</span> : null}
        </button>

        {busy && (
          <span
            className="ml-1 flex min-w-0 items-center gap-1.5 truncate text-xs text-fg-2"
            role="status"
            data-testid="git-busy"
          >
            <span className="size-1.5 animate-pulse rounded-full bg-code" />
            {busy}
          </span>
        )}

        {menu === 'branches' && (
          <BranchMenu
            projectId={projectId}
            now={now}
            onClose={() => setMenu(null)}
            onConfirm={setConfirm}
          />
        )}
        {menu === 'pull' && (
          <Menu className="left-24 w-72" label="Tirer">
            <MenuButton
              testId="git-pull-ff"
              onClick={() => {
                setMenu(null);
                void panel.pull(projectId, 'ff-only');
              }}
              title="Avance rapide seulement"
              hint="Refuse si les branches ont divergé (le plus sûr)"
            />
            <MenuButton
              testId="git-pull-merge"
              onClick={() => {
                setMenu(null);
                void panel.pull(projectId, 'merge');
              }}
              title="Tirer avec fusion"
              hint="Crée un commit de fusion si nécessaire"
            />
            <MenuButton
              testId="git-pull-rebase"
              onClick={() => {
                setMenu(null);
                void panel.pull(projectId, 'rebase');
              }}
              title="Tirer avec rebase"
              hint="Rejoue tes commits par-dessus le distant"
            />
            <div className="my-1 h-px bg-line" />
            <MenuButton
              testId="git-push-force"
              danger
              onClick={() => {
                setMenu(null);
                setConfirm({
                  title: 'Pousser en forçant ?',
                  text: `Remplace ${status.upstream ?? 'la branche distante'} par ta branche locale (--force-with-lease : refusé si quelqu’un d’autre a poussé entre-temps). Des commits distants peuvent être perdus.`,
                  label: 'Pousser en forçant',
                  run: () => void panel.push(projectId, true),
                });
              }}
              title="Pousser en forçant…"
              hint="Après un rebase ou un amend déjà poussé"
            />
          </Menu>
        )}
        {menu === 'stash' && (
          <StashMenu
            projectId={projectId}
            now={now}
            onClose={() => setMenu(null)}
            onConfirm={setConfirm}
          />
        )}
      </div>

      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          text={confirm.text}
          confirmLabel={confirm.label}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            confirm.run();
            setConfirm(null);
          }}
        />
      )}
    </div>
  );
}

function Menu({
  children,
  className,
  label,
}: {
  children: ReactNode;
  className: string;
  label: string;
}) {
  return (
    <div
      role="menu"
      aria-label={label}
      className={`absolute top-8 z-40 rounded-xl border border-line-strong bg-panel p-1 shadow-[var(--shadow-pop)] lumio-pop ${className} max-md:fixed max-md:right-3 max-md:left-3 max-md:top-auto max-md:bottom-[calc(env(safe-area-inset-bottom)+4.5rem)] max-md:z-50 max-md:max-h-[65dvh] max-md:w-auto max-md:max-w-none max-md:overflow-y-auto`}
    >
      {children}
    </div>
  );
}

function MenuButton({
  title,
  hint,
  onClick,
  danger,
  testId,
}: {
  title: string;
  hint?: string;
  onClick: () => void;
  danger?: boolean;
  testId?: string;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      data-testid={testId}
      onClick={onClick}
      className="flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left transition hover:bg-panel-3"
    >
      <span className={`text-xs ${danger ? 'text-danger' : 'text-fg'}`}>{title}</span>
      {hint && <span className="text-[11px] text-fg-2">{hint}</span>}
    </button>
  );
}

/** Menu des branches : recherche (qui sert aussi à créer), locales puis distantes, actions par branche. */
function BranchMenu({
  projectId,
  now,
  onClose,
  onConfirm,
}: {
  projectId: string;
  now: number;
  onClose: () => void;
  onConfirm: (c: Confirm) => void;
}) {
  const { panel } = useRuntime();
  const git = useChat((s) => s.git[projectId]);
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const all = git?.branches?.branches ?? [];
  const q = query.trim().toLowerCase();
  const match = (b: GitBranch) => !q || b.name.toLowerCase().includes(q);
  const locals = useMemo(() => all.filter((b) => !b.remote && match(b)), [all, q]); // eslint-disable-line react-hooks/exhaustive-deps
  // Une branche distante déjà suivie par une locale du même nom n'est pas répétée.
  const localNames = new Set(all.filter((b) => !b.remote).map((b) => b.name));
  const remotes = all.filter(
    (b) => b.remote && match(b) && !localNames.has(b.name.slice(b.name.indexOf('/') + 1)),
  );
  const exact = all.some((b) => !b.remote && b.name === query.trim());
  const canCreate = query.trim().length > 0 && !exact;

  const create = async () => {
    if (!canCreate) return;
    if (await panel.createBranch(projectId, query.trim())) onClose();
  };

  return (
    <Menu className="left-0 w-[26rem] max-w-[calc(100vw-2rem)]" label="Branches">
      <div className="p-1">
        <input
          ref={input}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              const only = locals.length + remotes.length === 1 ? (locals[0] ?? remotes[0]) : null;
              if (only && !canCreate) {
                onClose();
                void panel.checkout(projectId, only.name);
              } else void create();
            }
          }}
          placeholder="Chercher ou créer une branche…"
          aria-label="Chercher ou créer une branche"
          data-testid="git-branch-search"
          className="h-8 w-full rounded-lg border border-line bg-panel-2 px-2.5 font-mono text-xs text-fg outline-none placeholder:font-sans placeholder:text-fg-2 focus:border-code max-md:text-base"
        />
      </div>
      {canCreate && (
        <button
          type="button"
          role="menuitem"
          onClick={() => void create()}
          data-testid="git-branch-create"
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-code hover:bg-panel-3"
        >
          + Créer la branche <span className="truncate font-mono">{query.trim()}</span> depuis{' '}
          <span className="font-mono">{git?.status?.branch ?? 'HEAD'}</span>
        </button>
      )}
      <div className="max-h-80 overflow-y-auto" data-testid="git-branch-list">
        {!git?.branches && <p className="px-2.5 py-2 text-xs text-fg-2">Chargement…</p>}
        {locals.length > 0 && <Heading>Locales</Heading>}
        {locals.map((b) => (
          <BranchRow
            key={b.name}
            branch={b}
            now={now}
            onCheckout={() => {
              onClose();
              void panel.checkout(projectId, b.name);
            }}
            {...(b.current
              ? {}
              : {
                  onMerge: () =>
                    onConfirm({
                      title: `Fusionner ${b.name} ?`,
                      text: `Les commits de ${b.name} seront fusionnés dans ${git?.status?.branch ?? 'la branche courante'}.`,
                      label: 'Fusionner',
                      run: () => {
                        onClose();
                        void panel.merge(projectId, b.name);
                      },
                    }),
                  onDelete: () =>
                    onConfirm({
                      title: `Supprimer ${b.name} ?`,
                      text: 'La branche locale est supprimée (refusé si elle n’est pas fusionnée). La branche distante éventuelle n’est pas touchée.',
                      label: 'Supprimer',
                      run: () => void panel.deleteBranch(projectId, b.name),
                    }),
                })}
          />
        ))}
        {remotes.length > 0 && <Heading>Distantes</Heading>}
        {remotes.map((b) => (
          <BranchRow
            key={b.name}
            branch={b}
            now={now}
            onCheckout={() => {
              onClose();
              void panel.checkout(projectId, b.name);
            }}
          />
        ))}
        {git?.branches && locals.length + remotes.length === 0 && !canCreate && (
          <p className="px-2.5 py-2 text-xs text-fg-2">Aucune branche.</p>
        )}
      </div>
      {git?.branches?.remotes.length ? (
        <p
          className="truncate border-t border-line px-2.5 pt-1.5 pb-1 text-[11px] text-fg-2"
          title={git.branches.remotes.map((r) => `${r.name} ${r.url}`).join('\n')}
        >
          {git.branches.remotes.map((r) => `${r.name} · ${r.url}`).join('  ')}
        </p>
      ) : (
        <p className="border-t border-line px-2.5 pt-1.5 pb-1 text-[11px] text-fg-2">
          Aucun dépôt distant (git remote add origin &lt;adresse&gt; dans le terminal).
        </p>
      )}
    </Menu>
  );
}

function Heading({ children }: { children: string }) {
  return (
    <p className="px-2.5 pt-2 pb-1 text-[10px] font-medium tracking-wider text-fg-2 uppercase">
      {children}
    </p>
  );
}

function BranchRow({
  branch: b,
  now,
  onCheckout,
  onMerge,
  onDelete,
}: {
  branch: GitBranch;
  now: number;
  onCheckout: () => void;
  onMerge?: () => void;
  onDelete?: () => void;
}) {
  const track = [b.ahead ? `↑${b.ahead}` : '', b.behind ? `↓${b.behind}` : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div
      className={`group flex items-center gap-1 rounded-lg px-1 ${b.current ? 'bg-panel-3' : 'hover:bg-panel-3'}`}
      data-testid="git-branch-row"
      data-branch={b.name}
    >
      <button
        type="button"
        role="menuitem"
        disabled={b.current}
        onClick={onCheckout}
        className="flex min-w-0 flex-1 flex-col px-1.5 py-1 text-left"
        title={b.current ? 'Branche courante' : `Basculer sur ${b.name}`}
      >
        <span className="flex items-center gap-1.5 text-xs">
          <span className={`w-3 shrink-0 text-code ${b.current ? '' : 'invisible'}`}>●</span>
          <span className={`truncate font-mono ${b.current ? 'text-fg' : 'text-fg'}`}>
            {b.name}
          </span>
          {track && <span className="shrink-0 font-mono text-[11px] text-code">{track}</span>}
          {b.gone && <span className="shrink-0 text-[11px] text-warn">distante supprimée</span>}
        </span>
        <span className="flex gap-1.5 pl-[18px] text-[11px] text-fg-2">
          <span className="truncate">{b.subject}</span>
          <span className="shrink-0">· {relativeDate(b.date, now)}</span>
        </span>
      </button>
      {onMerge && (
        <button
          type="button"
          onClick={onMerge}
          className="hidden pointer-coarse:block shrink-0 rounded px-1.5 py-0.5 text-[11px] text-fg-2 group-hover:block hover:bg-panel hover:text-fg focus-visible:block max-md:min-h-9 max-md:p-2"
          data-testid="git-branch-merge"
          title={`Fusionner ${b.name} dans la branche courante`}
        >
          Fusionner
        </button>
      )}
      {onDelete && (
        <button
          type="button"
          aria-label={`Supprimer ${b.name}`}
          onClick={onDelete}
          className="hidden pointer-coarse:block shrink-0 rounded p-1 text-fg-2 group-hover:block hover:bg-panel hover:text-danger focus-visible:block max-md:ml-1 max-md:min-h-9 max-md:p-2 [&_svg]:size-3.5"
          data-testid="git-branch-delete"
        >
          <IconTrash />
        </button>
      )}
    </div>
  );
}

function StashMenu({
  projectId,
  now,
  onClose,
  onConfirm,
}: {
  projectId: string;
  now: number;
  onClose: () => void;
  onConfirm: (c: Confirm) => void;
}) {
  const { panel } = useRuntime();
  const git = useChat((s) => s.git[projectId]);
  const [msg, setMsg] = useState('');
  const dirty = (git?.status?.files.length ?? 0) > 0;
  return (
    <Menu className="right-0 w-80" label="Remises">
      <div className="flex gap-1.5 p-1">
        <input
          value={msg}
          onChange={(e) => setMsg(e.target.value)}
          placeholder="Message (facultatif)"
          aria-label="Message de la remise"
          data-testid="git-stash-message"
          className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-panel-2 px-2.5 text-xs text-fg outline-none placeholder:text-fg-2 focus:border-code max-md:text-base"
        />
        <button
          type="button"
          className={btn}
          disabled={!dirty}
          title={
            dirty
              ? 'Mettre de côté toutes les modifications (y compris les nouveaux fichiers)'
              : 'Aucune modification'
          }
          onClick={() => {
            onClose();
            void panel.stash(projectId, msg);
          }}
          data-testid="git-stash-save"
        >
          Remiser
        </button>
      </div>
      <div className="max-h-72 overflow-y-auto">
        {(git?.stashes ?? []).length === 0 && (
          <p className="px-2.5 py-2 text-xs text-fg-2">Aucune remise.</p>
        )}
        {git?.stashes.map((s) => (
          <div
            key={s.index}
            className="group flex items-center gap-1 rounded-lg px-2.5 py-1 hover:bg-panel-3"
            data-testid="git-stash-row"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs text-fg" title={s.message}>
                {s.message}
              </p>
              <p className="text-[11px] text-fg-2">
                stash@{`{${s.index}}`} · {relativeDate(s.date, now)}
              </p>
            </div>
            <button
              type="button"
              className="rounded px-1.5 py-0.5 text-[11px] text-fg-2 hover:bg-panel hover:text-fg"
              onClick={() => {
                onClose();
                void panel.stashApply(projectId, s.index, true);
              }}
              title="Appliquer puis retirer de la pile (stash pop)"
              data-testid="git-stash-pop"
            >
              Restaurer
            </button>
            <button
              type="button"
              className="rounded px-1.5 py-0.5 text-[11px] text-fg-2 hover:bg-panel hover:text-fg"
              onClick={() => {
                onClose();
                void panel.stashApply(projectId, s.index, false);
              }}
              title="Appliquer en gardant la remise"
            >
              Appliquer
            </button>
            <button
              type="button"
              aria-label="Supprimer la remise"
              className="rounded p-1 text-fg-2 hover:bg-panel hover:text-danger [&_svg]:size-3.5"
              onClick={() =>
                onConfirm({
                  title: 'Supprimer la remise ?',
                  text: `« ${s.message} » sera définitivement perdue.`,
                  label: 'Supprimer',
                  run: () => void panel.stashDrop(projectId, s.index),
                })
              }
              data-testid="git-stash-drop"
            >
              <IconTrash />
            </button>
          </div>
        ))}
      </div>
    </Menu>
  );
}

/** Bandeaux sous les onglets : opération en cours (fusion, rebase…) et résultat / erreur de la dernière action. */
export function GitBanners({ projectId }: { projectId: string }) {
  const { panel } = useRuntime();
  const git = useChat((s) => s.git[projectId]);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const status = git?.status;
  if (!status || status.state !== 'repo') return null;
  const busy = git?.busy ?? null;
  if (!status.operation && !git?.info && !git?.error) return null;
  return (
    <div className="shrink-0 pt-1.5" data-testid="git-banners">
      {status.operation && (
        <div
          role="alert"
          data-testid="git-operation"
          className="mx-3 mb-1.5 flex flex-wrap items-center gap-2 rounded-lg border border-warn/50 bg-warn/5 px-3 py-2 text-xs"
        >
          <span className="font-medium text-warn">
            {OPERATION_LABEL[status.operation]} en cours
          </span>
          <span className="text-fg-2">
            {status.files.some((f) => f.status === 'conflicted')
              ? `${status.files.filter((f) => f.status === 'conflicted').length} fichier(s) en conflit (!) : corrige-les, coche-les, puis Continue.`
              : 'Conflits résolus : tu peux continuer.'}
          </span>
          <span className="ml-auto flex gap-1.5">
            <button
              type="button"
              className={btn}
              disabled={busy !== null}
              onClick={() => void panel.continueOperation(projectId)}
              data-testid="git-continue"
            >
              <IconCheck />
              Continuer
            </button>
            <button
              type="button"
              className={`${btn} hover:text-danger`}
              disabled={busy !== null}
              onClick={() =>
                setConfirm({
                  title: `Abandonner ${OPERATION_LABEL[status.operation!].toLowerCase()} ?`,
                  text: 'Le dépôt revient à l’état d’avant l’opération ; les résolutions de conflits en cours sont perdues.',
                  label: 'Abandonner',
                  run: () => void panel.abortOperation(projectId),
                })
              }
              data-testid="git-abort"
            >
              Abandonner
            </button>
          </span>
        </div>
      )}

      {(git?.info || git?.error) && (
        <div
          role={git?.error ? 'alert' : 'status'}
          data-testid={git?.error ? 'git-op-error' : 'git-info'}
          className={`mx-3 mb-1.5 flex items-start gap-2 rounded-lg border px-3 py-1.5 text-xs ${git?.error ? 'border-danger/50 text-danger' : 'border-ok/40 text-ok'}`}
        >
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
            {git?.error ?? git?.info}
          </span>
          <button
            type="button"
            aria-label="Fermer"
            className="shrink-0 text-fg-2 hover:text-fg"
            onClick={() => panel.clearInfo(projectId)}
          >
            ×
          </button>
        </div>
      )}

      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          text={confirm.text}
          confirmLabel={confirm.label}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            confirm.run();
            setConfirm(null);
          }}
        />
      )}
    </div>
  );
}
