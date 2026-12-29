import type { RemoteAuth, RemoteHostInfo, RemoteStatus } from '@lumio/protocol';
import { Button, Input } from '@lumio/ui';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { useRuntime } from '../chat/runtime';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { IconMonitor, IconPencil, IconPlus, IconServer, IconTrash } from '../shell/icons';

const AUTH_LABEL: Record<RemoteAuth, string> = {
  key: 'Clé SSH',
  agent: 'Agent SSH',
  password: 'Mot de passe',
};

const BUSY = new Set(['connecting', 'installing', 'starting']);

/** Pastille d'état : couleur + libellé (jamais la couleur seule). */
export function StatusDot({ status }: { status?: RemoteStatus | undefined }) {
  const state = status?.state ?? 'disconnected';
  const cls =
    state === 'connected'
      ? 'bg-ok'
      : state === 'error'
        ? 'bg-danger'
        : BUSY.has(state)
          ? 'animate-pulse bg-accent'
          : 'bg-fg-2/50';
  return <span aria-hidden className={`size-2 shrink-0 rounded-full ${cls}`} />;
}

const STATE_LABEL: Record<RemoteStatus['state'], string> = {
  disconnected: 'Déconnecté',
  connecting: 'Connexion…',
  installing: 'Installation…',
  starting: 'Démarrage…',
  connected: 'Connecté',
  error: 'Erreur',
};

interface FormState {
  name: string;
  host: string;
  port: string;
  altPorts: string;
  username: string;
  auth: RemoteAuth;
  keyPath: string;
  secret: string;
}

const EMPTY: FormState = {
  name: '',
  host: '',
  port: '22',
  altPorts: '',
  username: 'root',
  auth: 'key',
  keyPath: '~/.ssh/id_ed25519',
  secret: '',
};

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-fg-2">
      {label}
      {children}
      {hint && <span className="font-normal leading-relaxed">{hint}</span>}
    </label>
  );
}

/** Formulaire d'ajout / de modification. En modification, un secret vide laisse l'actuel inchangé. */
function RemoteForm({
  initial,
  editing,
  onCancel,
  onSubmit,
}: {
  initial: FormState;
  editing: boolean;
  onCancel: () => void;
  onSubmit: (f: FormState) => Promise<boolean>;
}) {
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<FormState>) => setF((x) => ({ ...x, ...patch }));
  const port = Number(f.port);
  const valid =
    f.name.trim() &&
    f.host.trim() &&
    f.username.trim() &&
    Number.isInteger(port) &&
    port > 0 &&
    port < 65536 &&
    (f.auth !== 'key' || f.keyPath.trim()) &&
    (f.auth !== 'password' || editing || f.secret);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    const ok = await onSubmit(f);
    setBusy(false);
    if (ok) onCancel();
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="rounded-2xl border border-line-strong bg-panel p-5 lumio-pop"
      data-testid="remote-form"
    >
      <h2 className="text-sm font-semibold">
        {editing ? 'Modifier le serveur' : 'Nouveau serveur'}
      </h2>
      <div className="mt-4 grid grid-cols-2 gap-3 max-md:grid-cols-1">
        <Field label="Nom">
          <Input
            value={f.name}
            onChange={(e) => set({ name: e.target.value })}
            placeholder="Mon VPS"
            data-testid="remote-name"
            autoFocus
          />
        </Field>
        <Field label="Utilisateur">
          <Input
            value={f.username}
            onChange={(e) => set({ username: e.target.value })}
            data-testid="remote-user"
            spellCheck={false}
          />
        </Field>
        <Field label="Hôte">
          <Input
            value={f.host}
            onChange={(e) => set({ host: e.target.value })}
            placeholder="vps.exemple.fr ou 203.0.113.10"
            data-testid="remote-host"
            spellCheck={false}
          />
        </Field>
        <Field label="Port SSH">
          <Input
            value={f.port}
            inputMode="numeric"
            onChange={(e) => set({ port: e.target.value.replace(/\D/g, '') })}
            data-testid="remote-port"
          />
        </Field>
        <Field label="Ports de repli">
          <Input
            value={f.altPorts}
            onChange={(e) => set({ altPorts: e.target.value.replace(/[^\d, ]/g, '') })}
            placeholder="ex. 443, 2222"
            data-testid="remote-alt-ports"
          />
        </Field>
      </div>

      <div className="mt-4">
        <div className="text-xs font-medium text-fg-2">Authentification</div>
        <div
          role="radiogroup"
          className="mt-1.5 inline-flex rounded-lg border border-line bg-panel-2 p-0.5 max-md:flex max-md:w-full"
        >
          {(Object.keys(AUTH_LABEL) as RemoteAuth[]).map((a) => (
            <button
              key={a}
              type="button"
              role="radio"
              aria-checked={f.auth === a}
              onClick={() => set({ auth: a, secret: '' })}
              data-testid={`remote-auth-${a}`}
              className={`h-8 rounded-md px-3 text-xs font-medium transition max-md:h-10 max-md:flex-1 ${f.auth === a ? 'bg-panel-3 text-fg' : 'text-fg-2 hover:text-fg'}`}
            >
              {AUTH_LABEL[a]}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 max-md:grid-cols-1">
        {f.auth === 'key' && (
          <Field label="Clé privée (sur ce PC)">
            <Input
              value={f.keyPath}
              onChange={(e) => set({ keyPath: e.target.value })}
              className="font-mono text-xs"
              spellCheck={false}
              data-testid="remote-key"
            />
          </Field>
        )}
        {f.auth !== 'agent' && (
          <Field
            label={f.auth === 'key' ? 'Phrase de passe (facultative)' : 'Mot de passe'}
            hint={
              editing
                ? 'Laisser vide pour garder celui enregistré.'
                : 'Chiffré par le système (safeStorage).'
            }
          >
            <Input
              type="password"
              value={f.secret}
              onChange={(e) => set({ secret: e.target.value })}
              autoComplete="off"
              data-testid="remote-secret"
            />
          </Field>
        )}
        {f.auth === 'agent' && (
          <p className="col-span-2 text-xs leading-relaxed text-fg-2">
            Utilise les clés chargées dans l’agent SSH du système (OpenSSH sous Windows, ssh-agent
            ailleurs).
          </p>
        )}
      </div>

      <div className="mt-5 flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Annuler
        </Button>
        <Button type="submit" disabled={!valid || busy} data-testid="remote-save">
          {editing ? 'Enregistrer' : 'Ajouter'}
        </Button>
      </div>
    </form>
  );
}

function MachineCard({
  icon,
  title,
  subtitle,
  active,
  status,
  children,
  testId,
  mono = true,
}: {
  icon: ReactNode;
  title: string;
  subtitle: string;
  active: boolean;
  status?: RemoteStatus | undefined;
  children?: ReactNode;
  testId: string;
  mono?: boolean;
}) {
  const busy = status && BUSY.has(status.state);
  return (
    <li
      className={`rounded-2xl border bg-panel p-4 transition ${active ? 'border-accent/60 bg-accent/[0.05] ring-1 ring-inset ring-accent/25' : 'border-line/85'}`}
      data-testid={testId}
    >
      <div className="flex items-center gap-3 max-md:flex-wrap">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line-strong bg-panel-2 text-accent [&_svg]:size-5">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{title}</span>
            {active && (
              <span className="rounded-full bg-accent/12 px-2 py-0.5 text-[11px] font-medium text-accent">
                Affiché
              </span>
            )}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-fg-2">
            {status && (
              <>
                <StatusDot status={status} />
                <span data-testid="remote-state">{STATE_LABEL[status.state]}</span>
                <span aria-hidden>·</span>
              </>
            )}
            <span className={`truncate ${mono ? 'font-mono' : ''}`}>{subtitle}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">{children}</div>
      </div>
      {status?.message && (busy || status.state === 'error') && (
        <p
          role={status.state === 'error' ? 'alert' : 'status'}
          className={`mt-3 rounded-lg px-3 py-2 text-xs ${status.state === 'error' ? 'bg-danger/10 text-danger' : 'bg-panel-2 text-fg-2'}`}
          data-testid="remote-message"
        >
          {status.message}
        </p>
      )}
    </li>
  );
}

const iconBtn =
  'flex size-8 items-center justify-center rounded-lg text-fg-2 transition hover:bg-panel-3 hover:text-fg max-md:size-10';

/** Page « Serveurs » : ce PC et les serveurs distants pilotés par SSH. */
export function ServersView() {
  const { remote } = useRuntime();
  const { remotes, statuses, active, error } = useStore(remote.store);
  const [form, setForm] = useState<{ edit?: RemoteHostInfo } | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'remove' | 'stop'; r: RemoteHostInfo } | null>(
    null,
  );

  useEffect(() => {
    void remote.refresh();
  }, [remote]);

  const save = async (f: FormState): Promise<boolean> => {
    const base = {
      name: f.name.trim(),
      host: f.host.trim(),
      port: Number(f.port),
      altPorts: f.altPorts
        .split(/[ ,]+/)
        .filter(Boolean)
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0 && n < 65536)
        .slice(0, 5),
      username: f.username.trim(),
      auth: f.auth,
      ...(f.auth === 'key' ? { keyPath: f.keyPath.trim() } : {}),
    };
    if (form?.edit)
      return remote.update(form.edit.id, { ...base, ...(f.secret ? { secret: f.secret } : {}) });
    return !!(await remote.add({ ...base, ...(f.secret ? { secret: f.secret } : {}) }));
  };

  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-bg" aria-label="Serveurs">
      <div className="mx-auto max-w-3xl p-8 max-md:p-4">
        <div className="flex items-start justify-between gap-6 max-md:flex-col max-md:gap-3">
          <div>
            <h1 className="text-lg font-semibold">Serveurs</h1>
            <p className="mt-1 max-w-xl text-sm leading-relaxed text-fg-2">
              Pilote une machine distante comme ce PC : Lumio s’y connecte en SSH, y installe son
              cœur, puis projets, sessions de code et terminal s’exécutent sur le serveur. Les
              sessions continuent quand Lumio est fermé.
            </p>
          </div>
          {!form && (
            <Button onClick={() => setForm({})} data-testid="remote-add" className="shrink-0">
              <IconPlus /> Ajouter
            </Button>
          )}
        </div>

        {error && (
          <p
            role="alert"
            className="mt-5 flex items-start justify-between gap-3 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger"
            data-testid="remote-error"
          >
            <span>{error}</span>
            <button type="button" className="text-xs underline" onClick={() => remote.clearError()}>
              Fermer
            </button>
          </p>
        )}

        {form && (
          <div className="mt-6">
            <RemoteForm
              key={form.edit?.id ?? 'new'}
              editing={!!form.edit}
              initial={
                form.edit
                  ? {
                      name: form.edit.name,
                      host: form.edit.host,
                      port: String(form.edit.port),
                      altPorts: form.edit.altPorts.join(', '),
                      username: form.edit.username,
                      auth: form.edit.auth,
                      keyPath: form.edit.keyPath ?? EMPTY.keyPath,
                      secret: '',
                    }
                  : EMPTY
              }
              onCancel={() => setForm(null)}
              onSubmit={save}
            />
          </div>
        )}

        <ul className="mt-6 flex flex-col gap-3" aria-label="Machines">
          <MachineCard
            icon={<IconMonitor />}
            title="Ce PC"
            subtitle="Cœur local"
            mono={false}
            active={active === null}
            testId="machine-local"
          >
            {active !== null && (
              <Button variant="ghost" size="sm" onClick={() => remote.switchTo(null)}>
                Afficher
              </Button>
            )}
          </MachineCard>
          {remotes.map((r) => {
            const st = statuses[r.id];
            const busy = !!st && BUSY.has(st.state);
            return (
              <MachineCard
                key={r.id}
                icon={<IconServer />}
                title={r.name}
                subtitle={`${r.username}@${r.host}${r.port === 22 ? '' : `:${r.port}`}`}
                active={active === r.id}
                status={st ?? { id: r.id, state: 'disconnected' }}
                testId="machine-remote"
              >
                {active !== r.id && (
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => void remote.use(r.id)}
                    data-testid="remote-use"
                  >
                    {busy ? 'Connexion…' : 'Afficher'}
                  </Button>
                )}
                {st?.state === 'connected' && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void remote.disconnect(r.id)}
                    data-testid="remote-disconnect"
                  >
                    Déconnecter
                  </Button>
                )}
                <button
                  type="button"
                  className={iconBtn}
                  aria-label={`Arrêter le cœur de ${r.name}`}
                  title="Arrêter le cœur distant"
                  disabled={busy}
                  onClick={() => setConfirm({ kind: 'stop', r })}
                >
                  <span aria-hidden className="size-3 rounded-[3px] border-2 border-current" />
                </button>
                <button
                  type="button"
                  className={iconBtn}
                  aria-label={`Modifier ${r.name}`}
                  onClick={() => setForm({ edit: r })}
                >
                  <IconPencil />
                </button>
                <button
                  type="button"
                  className={`${iconBtn} hover:text-danger`}
                  aria-label={`Supprimer ${r.name}`}
                  onClick={() => setConfirm({ kind: 'remove', r })}
                >
                  <IconTrash />
                </button>
              </MachineCard>
            );
          })}
        </ul>

        {remotes.length === 0 && !form && (
          <p className="mt-4 text-sm text-fg-2" data-testid="remote-empty">
            Aucun serveur. Il faut un serveur Linux x64 avec Node.js 22 ou plus, joignable en SSH.
          </p>
        )}

        <section className="mt-10 rounded-2xl border border-line bg-panel-2/60 p-5 text-xs leading-relaxed text-fg-2">
          <h2 className="text-sm font-medium text-fg">Sécurité</h2>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            <li>
              La clé d’hôte du serveur est vérifiée à chaque connexion ; un changement est refusé
              jusqu’à ta confirmation.
            </li>
            <li>
              Le cœur distant n’écoute que sur 127.0.0.1 du serveur : seul le tunnel SSH y mène,
              avec un jeton propre au serveur.
            </li>
            <li>
              Les mots de passe et phrases de passe sont chiffrés par le système ; la clé privée
              reste sur ce PC.
            </li>
            <li>
              Sur le serveur, l’agent agit avec les droits de l’utilisateur SSH : préfère un
              utilisateur dédié plutôt que root.
            </li>
          </ul>
        </section>
      </div>

      {confirm && (
        <ConfirmDialog
          title={
            confirm.kind === 'remove'
              ? `Supprimer ${confirm.r.name} ?`
              : `Arrêter le cœur de ${confirm.r.name} ?`
          }
          text={
            confirm.kind === 'remove'
              ? 'Le serveur est retiré de Lumio (et son secret enregistré). Rien n’est effacé sur le serveur.'
              : 'Les sessions en cours sur le serveur s’arrêtent. Le cœur redémarrera à la prochaine connexion.'
          }
          confirmLabel={confirm.kind === 'remove' ? 'Supprimer' : 'Arrêter'}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const { kind, r } = confirm;
            setConfirm(null);
            void (kind === 'remove' ? remote.remove(r.id) : remote.stopServer(r.id));
          }}
        />
      )}
    </main>
  );
}
