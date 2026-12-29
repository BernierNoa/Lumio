import type { SkillDraft, SkillImportItem, SkillInfo } from '@lumio/protocol';
import { Button, Input } from '@lumio/ui';
import { useEffect, useState, type FormEvent } from 'react';
import { useStore } from 'zustand';
import { useChat, useRuntime } from '../chat/runtime';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { IconPencil, IconPlus, IconSparkles, IconTrash } from '../shell/icons';

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

function Switch({
  checked,
  onChange,
  label,
  testId,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full border transition max-md:before:absolute max-md:before:-inset-2.5 max-md:before:content-[''] ${checked ? 'border-accent bg-accent-btn' : 'border-line bg-panel-3'}`}
    >
      <span
        className={`absolute top-0.5 size-4.5 rounded-full bg-fg transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`}
      />
    </button>
  );
}

/** Éditeur d'un skill Lumio (SKILL.md : nom, description = quand l'utiliser, instructions). */
function SkillEditor({
  initial,
  previousName,
  onCancel,
  onSave,
}: {
  initial: SkillDraft;
  previousName?: string;
  onCancel: () => void;
  onSave: (d: SkillDraft, previousName?: string) => Promise<void>;
}) {
  const [d, setD] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameOk = NAME_RE.test(d.name);
  const valid = nameOk && d.description.trim().length > 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    try {
      await onSave({ ...d, description: d.description.trim() }, previousName);
      onCancel();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="rounded-2xl border border-line-strong bg-panel p-5 lumio-pop"
      data-testid="skill-editor"
    >
      <h2 className="text-sm font-semibold">
        {previousName ? 'Modifier le skill' : 'Nouveau skill'}
      </h2>
      <div className="mt-4 grid gap-3">
        <label className="flex flex-col gap-1.5 text-xs font-medium text-fg-2">
          Nom
          <Input
            value={d.name}
            onChange={(e) => setD({ ...d, name: e.target.value.toLowerCase() })}
            placeholder="revue-de-code"
            className="font-mono"
            spellCheck={false}
            autoFocus
            data-testid="skill-name"
            aria-invalid={d.name !== '' && !nameOk}
          />
          <span className={`font-normal ${d.name && !nameOk ? 'text-danger' : ''}`}>
            Minuscules, chiffres et tirets. L’agent le voit sous le nom « lumio:{d.name || 'nom'} ».
          </span>
        </label>
        <label className="flex flex-col gap-1.5 text-xs font-medium text-fg-2">
          Quand l’utiliser
          <Input
            value={d.description}
            onChange={(e) => setD({ ...d, description: e.target.value })}
            placeholder="Relire un diff avant commit : bugs, sécurité, lisibilité."
            data-testid="skill-description"
          />
          <span className="font-normal">
            Seule cette phrase est envoyée à chaque session : l’agent charge les instructions quand
            il en a besoin.
          </span>
        </label>
        <label className="flex flex-col gap-1.5 text-xs font-medium text-fg-2">
          Instructions
          <textarea
            value={d.instructions}
            onChange={(e) => setD({ ...d, instructions: e.target.value })}
            rows={10}
            spellCheck={false}
            placeholder={
              '1. Lance `git diff`.\n2. Liste les problèmes par gravité.\n3. Propose les corrections.'
            }
            className="min-h-40 w-full resize-y rounded-lg border border-line bg-panel-2 px-3 py-2 font-mono text-xs leading-relaxed text-fg transition placeholder:text-fg-2/70 hover:border-line-strong focus-visible:border-accent focus-visible:outline-none"
            data-testid="skill-instructions"
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-xs text-danger" data-testid="skill-error">
          {error}
        </p>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          Annuler
        </Button>
        <Button type="submit" disabled={!valid || busy} data-testid="skill-save">
          {previousName ? 'Enregistrer' : 'Créer'}
        </Button>
      </div>
    </form>
  );
}

/** Import depuis `~/.claude/skills` de la machine affichée (copie : l'original n'est pas modifié). */
function ImportPanel({ onClose }: { onClose: () => void }) {
  const { skills } = useRuntime();
  const [preview, setPreview] = useState<{ path: string; items: SkillImportItem[] } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    skills.importPreview().then(
      (p) => setPreview(p),
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
  }, [skills]);

  const toggle = (name: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(name)) n.delete(name);
      else n.add(name);
      return n;
    });

  return (
    <section
      className="rounded-2xl border border-line-strong bg-panel p-5 lumio-pop"
      data-testid="skill-import"
    >
      <h2 className="text-sm font-semibold">Importer mes skills Claude Code</h2>
      <p className="mt-1 font-mono text-xs text-fg-2">{preview?.path ?? '…'}</p>
      {preview && preview.items.length === 0 && (
        <p className="mt-4 text-sm text-fg-2">Aucun skill dans ce dossier.</p>
      )}
      <ul className="mt-3 flex flex-col gap-1">
        {preview?.items.map((it) => (
          <li key={it.name}>
            <label className="flex cursor-pointer items-start gap-3 rounded-lg px-2 py-2 transition hover:bg-panel-3">
              <input
                type="checkbox"
                checked={picked.has(it.name)}
                onChange={() => toggle(it.name)}
                className="mt-0.5 accent-[var(--accent)]"
              />
              <span className="min-w-0">
                <span className="font-mono text-sm">{it.name}</span>
                {it.exists && (
                  <span className="ml-2 text-[11px] text-warn">remplacera l’existant</span>
                )}
                <span className="block truncate text-xs text-fg-2">{it.description}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="mt-3 text-xs text-danger">
          {error}
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Fermer
        </Button>
        <Button
          disabled={picked.size === 0}
          onClick={() =>
            void skills
              .import([...picked])
              .then(onClose, (e: unknown) => setError(e instanceof Error ? e.message : String(e)))
          }
          data-testid="skill-import-confirm"
        >
          Importer {picked.size > 0 ? `(${picked.size})` : ''}
        </Button>
      </div>
    </section>
  );
}

function SkillRow({
  s,
  onEdit,
  onRemove,
}: {
  s: SkillInfo;
  onEdit?: () => void;
  onRemove?: () => void;
}) {
  const { skills } = useRuntime();
  return (
    <li
      className="group flex items-center gap-3 border-b border-line px-1 py-3 last:border-0"
      data-testid="skill-row"
      data-skill={s.id}
    >
      <div className="min-w-0 flex-1">
        <div className="truncate font-mono text-sm">
          {s.source === 'lumio' ? `lumio:${s.name}` : s.name}
        </div>
        {s.description && <div className="mt-0.5 truncate text-xs text-fg-2">{s.description}</div>}
      </div>
      {onEdit && (
        <button
          type="button"
          onClick={onEdit}
          aria-label={`Modifier ${s.name}`}
          className="flex size-8 items-center justify-center rounded-lg text-fg-2 opacity-0 pointer-coarse:opacity-100 transition group-hover:opacity-100 hover:bg-panel-3 hover:text-fg focus-visible:opacity-100 max-md:size-10 max-md:opacity-100"
        >
          <IconPencil />
        </button>
      )}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Supprimer ${s.name}`}
          className="flex size-8 items-center justify-center rounded-lg text-fg-2 opacity-0 pointer-coarse:opacity-100 transition group-hover:opacity-100 hover:bg-panel-3 hover:text-danger focus-visible:opacity-100 max-md:size-10 max-md:opacity-100"
        >
          <IconTrash />
        </button>
      )}
      <Switch
        checked={s.enabled}
        onChange={(v) => void skills.setEnabled(s.id, v)}
        label={`${s.enabled ? 'Désactiver' : 'Activer'} ${s.name}`}
        testId="skill-toggle"
      />
    </li>
  );
}

/** Page « Skills » : savoir-faire réutilisables que l'agent charge à la demande (Claude Code). */
export function SkillsView() {
  const { skills, app } = useRuntime();
  const { skills: list, loaded, error } = useStore(skills.store);
  const filter = useChat((s) => s.settings.skillFilter);
  const link = useChat((s) => s.link);
  const [editing, setEditing] = useState<{ draft: SkillDraft; previousName?: string } | null>(null);
  const [importing, setImporting] = useState(false);
  const [removing, setRemoving] = useState<SkillInfo | null>(null);

  useEffect(() => {
    if (link === 'open') void skills.refresh();
  }, [skills, link]);

  const lumio = list.filter((s) => s.source === 'lumio');
  const claude = list.filter((s) => s.source === 'claude');

  const edit = async (s: SkillInfo) => {
    try {
      setEditing({ draft: await skills.get(s.name), previousName: s.name });
    } catch {
      /* erreur affichée par le contrôleur au prochain rafraîchissement */
    }
  };

  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-bg" aria-label="Skills">
      <div className="mx-auto max-w-3xl p-8 max-md:p-4">
        <div className="flex items-start justify-between gap-6 max-md:flex-col max-md:gap-3">
          <div>
            <h1 className="text-lg font-semibold">Skills</h1>
            <p className="mt-1 max-w-xl text-sm leading-relaxed text-fg-2">
              Des savoir-faire réutilisables (procédures, conventions, check-lists) que l’agent
              charge seulement quand il en a besoin, dans les sessions de code avec Claude. Les
              changements s’appliquent aux nouvelles sessions.
            </p>
          </div>
          {!editing && !importing && (
            <div className="flex shrink-0 gap-2">
              <Button
                variant="ghost"
                onClick={() => setImporting(true)}
                data-testid="skill-import-open"
              >
                Importer
              </Button>
              <Button
                onClick={() =>
                  setEditing({ draft: { name: '', description: '', instructions: '' } })
                }
                data-testid="skill-new"
              >
                <IconPlus /> Nouveau
              </Button>
            </div>
          )}
        </div>

        <section className="mt-6 flex items-start gap-4 rounded-2xl border border-line bg-panel p-4">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium">Économie de tokens</div>
            <p className="mt-1 text-xs leading-relaxed text-fg-2">
              {filter
                ? 'Activée : seuls les skills cochés sont présentés à l’agent. La liste complète des skills intégrés de Claude Code coûte environ 2 400 tokens au premier tour de chaque session.'
                : 'Désactivée : tous les skills découverts par Claude Code sont présentés à l’agent (cases ignorées).'}
            </p>
          </div>
          <Switch
            checked={filter}
            onChange={(v) => void app.updateSettings({ skillFilter: v })}
            label="Économie de tokens"
            testId="skill-filter"
          />
        </section>

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger"
          >
            {error}
          </p>
        )}

        {editing && (
          <div className="mt-6">
            <SkillEditor
              key={editing.previousName ?? 'new'}
              initial={editing.draft}
              {...(editing.previousName ? { previousName: editing.previousName } : {})}
              onCancel={() => setEditing(null)}
              onSave={(d, prev) => skills.save(d, prev)}
            />
          </div>
        )}
        {importing && (
          <div className="mt-6">
            <ImportPanel onClose={() => setImporting(false)} />
          </div>
        )}

        <section className="mt-8">
          <h2 className="text-sm font-medium">Mes skills</h2>
          {loaded && lumio.length === 0 ? (
            <div
              className="mt-3 flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line px-6 py-10 text-center"
              data-testid="skills-empty"
            >
              <span className="flex size-11 items-center justify-center rounded-2xl border border-line-strong bg-panel text-accent [&_svg]:size-5">
                <IconSparkles />
              </span>
              <p className="max-w-sm text-sm leading-relaxed text-fg-2">
                Crée un skill pour une tâche que tu redemandes souvent, ou importe ceux de ton
                dossier ~/.claude/skills.
              </p>
            </div>
          ) : (
            <ul className="mt-2" aria-label="Mes skills">
              {lumio.map((s) => (
                <SkillRow
                  key={s.id}
                  s={s}
                  onEdit={() => void edit(s)}
                  onRemove={() => setRemoving(s)}
                />
              ))}
            </ul>
          )}
        </section>

        <section className="mt-8">
          <h2 className="text-sm font-medium">Skills de Claude Code</h2>
          <p className="mt-1 text-xs leading-relaxed text-fg-2">
            Intégrés à Claude Code (ou venant de tes réglages Claude Code). Découverts au démarrage
            des sessions de code ;{' '}
            {filter
              ? 'coche ceux que l’agent peut utiliser.'
              : 'tous sont proposés tant que l’économie est désactivée.'}
          </p>
          {claude.length === 0 ? (
            <p className="mt-3 text-sm text-fg-2" data-testid="skills-claude-empty">
              Lance une session de code avec Claude pour les découvrir.
            </p>
          ) : (
            <ul className={`mt-2 ${filter ? '' : 'opacity-60'}`} aria-label="Skills de Claude Code">
              {claude.map((s) => (
                <SkillRow key={s.id} s={s} />
              ))}
            </ul>
          )}
        </section>
      </div>

      {removing && (
        <ConfirmDialog
          title={`Supprimer ${removing.name} ?`}
          text="Le skill est supprimé de Lumio ; les sessions déjà ouvertes ne pourront plus le charger."
          confirmLabel="Supprimer"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const name = removing.name;
            setRemoving(null);
            void skills.remove(name);
          }}
        />
      )}
    </main>
  );
}
