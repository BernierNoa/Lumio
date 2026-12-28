import { THEME_LIST, type ThemeDefinition, type ThemeId } from '@lumio/ui';
import { useChat, useRuntime } from '../chat/runtime';
import { IconCheck, IconMonitor } from '../shell/icons';
import { applyTheme, previewTheme, systemPrefersDark, useResolvedTheme } from './theme';

/** Mini-aperçu fidèle d'une fenêtre Lumio rendu avec les tokens propres à ce thème. */
function ThemePreview({ theme }: { theme: ThemeDefinition }) {
  const c = theme.tokens;
  const r = theme.radiusCard;
  return (
    <div
      aria-hidden
      className="overflow-hidden border"
      style={{
        backgroundColor: c.bg,
        borderColor: c.line,
        borderRadius: r,
      }}
    >
      {/* Barre de titre miniature */}
      <div
        className="flex h-4 items-center gap-1.5 border-b px-2"
        style={{ backgroundColor: c.panel2, borderColor: c.line }}
      >
        <span
          className="size-2 rounded-[3px]"
          style={{ backgroundImage: `linear-gradient(135deg, ${c.chatBtn}, ${c.codeBtn})` }}
        />
        <span className="h-1 w-8 rounded-full" style={{ backgroundColor: c.fg2, opacity: 0.45 }} />
        <span className="ml-auto flex gap-1">
          <span className="size-1.5 rounded-full" style={{ backgroundColor: c.lineStrong }} />
          <span className="size-1.5 rounded-full" style={{ backgroundColor: c.lineStrong }} />
        </span>
      </div>

      {/* Corps : rail + liste + zone principale */}
      <div className="flex h-20">
        {/* Rail */}
        <div
          className="flex w-5 flex-col items-center gap-1.5 border-r py-2"
          style={{ backgroundColor: c.panel2, borderColor: c.line }}
        >
          <span className="size-2 rounded-sm" style={{ backgroundColor: c.chat }} />
          <span className="size-2 rounded-sm" style={{ backgroundColor: c.code, opacity: 0.85 }} />
          <span className="size-2 rounded-sm" style={{ backgroundColor: c.fg2, opacity: 0.35 }} />
        </div>

        {/* Colonne liste */}
        <div
          className="flex w-16 flex-col gap-1.5 border-r p-1.5"
          style={{ backgroundColor: c.panel, borderColor: c.line }}
        >
          <div className="rounded px-1.5 py-1" style={{ backgroundColor: c.panel3 }}>
            <div className="h-1 w-9 rounded-full" style={{ backgroundColor: c.fg }} />
            <div
              className="mt-1 h-1 w-6 rounded-full"
              style={{ backgroundColor: c.fg2, opacity: 0.6 }}
            />
          </div>
          <div className="px-1.5 py-0.5">
            <div
              className="h-1 w-8 rounded-full"
              style={{ backgroundColor: c.fg2, opacity: 0.55 }}
            />
          </div>
        </div>

        {/* Zone principale */}
        <div className="flex min-w-0 flex-1 flex-col justify-between p-2">
          <div className="space-y-1.5">
            <div
              className="ml-auto h-3.5 w-3/5 rounded-md px-1.5 py-1"
              style={{ backgroundColor: c.panel3, border: `1px solid ${c.line}` }}
            >
              <div
                className="h-1 w-4/5 rounded-full"
                style={{ backgroundColor: c.fg, opacity: 0.85 }}
              />
            </div>
            <div className="space-y-1 pr-3">
              <div
                className="h-1 w-11/12 rounded-full"
                style={{ backgroundColor: c.fg, opacity: 0.75 }}
              />
              <div
                className="h-1 w-2/3 rounded-full"
                style={{ backgroundColor: c.fg2, opacity: 0.65 }}
              />
            </div>
          </div>

          {/* Barre de saisie miniature avec bouton d'envoi + pastille Code */}
          <div
            className="flex items-center justify-between rounded-md border px-1.5 py-1"
            style={{ backgroundColor: c.panel, borderColor: c.line }}
          >
            <div className="flex items-center gap-1">
              <span className="size-1.5 rounded-full" style={{ backgroundColor: c.ok }} />
              <span
                className="h-1 w-10 rounded-full"
                style={{ backgroundColor: c.fg2, opacity: 0.5 }}
              />
            </div>
            <span
              className="h-2.5 w-5 rounded-[4px]"
              style={{ backgroundImage: `linear-gradient(135deg, ${c.chatBtn}, ${c.codeBtn})` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function ThemeCard({
  theme,
  selected,
  onSelect,
  onPreview,
}: {
  theme: ThemeDefinition;
  selected: boolean;
  onSelect: () => void;
  onPreview: () => void;
}) {
  const swatches = [
    theme.tokens.bg,
    theme.tokens.panel3,
    theme.tokens.chat,
    theme.tokens.code,
    theme.tokens.ok,
  ];
  return (
    <button
      type="button"
      aria-pressed={selected}
      data-testid={`theme-card-${theme.id}`}
      onClick={onSelect}
      onMouseEnter={onPreview}
      onFocus={onPreview}
      className={`group flex flex-col rounded-[var(--radius-card)] border p-3 text-left transition ${
        selected
          ? 'border-accent/70 bg-panel-3 ring-1 ring-inset ring-accent/35'
          : 'border-line bg-panel hover:border-line-strong hover:bg-panel-3/60'
      }`}
    >
      <ThemePreview theme={theme} />
      <div className="mt-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-fg">{theme.name}</span>
          <span className="rounded-md border border-line bg-panel-2 px-1.5 py-px text-[10px] text-fg-2">
            {theme.scheme === 'dark' ? 'Sombre' : 'Clair'}
          </span>
        </div>
        {selected && (
          <span
            aria-hidden
            className="inline-flex size-5 items-center justify-center rounded-full bg-accent-btn text-ink"
          >
            <IconCheck />
          </span>
        )}
      </div>
      <p className="mt-1 text-xs leading-relaxed text-fg-2">{theme.tagline}</p>
      <div className="mt-2.5 flex items-center justify-between gap-2 pt-1">
        <span className="text-[11px] text-fg-2">{theme.style}</span>
        <span className="flex items-center gap-1" aria-hidden>
          {swatches.map((hex, i) => (
            <span
              key={i}
              className="size-2.5 rounded-full border border-line-strong"
              style={{ backgroundColor: hex }}
            />
          ))}
        </span>
      </div>
    </button>
  );
}

/** Section Réglages → Apparence : choix du thème visuel (aperçus en direct + suivi système). */
export function AppearanceSection() {
  const { app } = useRuntime();
  const current = useChat((s) => s.settings.theme);
  const resolved = useResolvedTheme();

  const choose = (id: ThemeId) => {
    applyTheme(id);
    void app.updateSettings({ theme: id });
  };

  const restoreSaved = () => {
    applyTheme(current, false);
  };

  const darkThemes = THEME_LIST.filter((t) => t.scheme === 'dark');
  const lightThemes = THEME_LIST.filter((t) => t.scheme === 'light');

  return (
    <>
      <h1 className="text-lg font-semibold">Apparence</h1>
      <p className="mt-1 text-xs leading-relaxed text-fg-2">
        Chaque thème transforme les surfaces, les bordures, les rayons de cartes, la coloration du
        code, le terminal intégré et la barre de titre. Astuce : tu peux aussi changer de thème
        depuis la palette <span className="font-mono text-fg">Ctrl+K</span>.
      </p>

      {/* Option Suivre le système */}
      <button
        type="button"
        aria-pressed={current === 'system'}
        data-testid="theme-card-system"
        onClick={() => choose('system')}
        className={`mt-4 flex w-full items-center justify-between gap-4 rounded-[var(--radius-card)] border px-4 py-3 text-left transition ${
          current === 'system'
            ? 'border-accent/70 bg-panel-3 ring-1 ring-inset ring-accent/35'
            : 'border-line bg-panel hover:border-line-strong hover:bg-panel-3/60'
        }`}
      >
        <div className="flex items-center gap-3">
          <span
            aria-hidden
            className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-panel-2 text-fg"
          >
            <IconMonitor />
          </span>
          <div>
            <div className="text-sm font-medium text-fg">Suivre le thème du système</div>
            <div className="mt-0.5 text-xs text-fg-2">
              Bascule automatiquement entre Atelier Lumina (sombre) et Encre &amp; Lin (clair) selon
              l’OS (actuellement {systemPrefersDark() ? 'sombre' : 'clair'} → {resolved.name}).
            </div>
          </div>
        </div>
        {current === 'system' && (
          <span
            aria-hidden
            className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-btn text-ink"
          >
            <IconCheck />
          </span>
        )}
      </button>

      {/* Thèmes sombres */}
      <section className="mt-6" aria-label="Thèmes sombres" onMouseLeave={restoreSaved}>
        <h2 className="mb-3 text-xs font-medium tracking-wider text-fg-2 uppercase">
          Thèmes sombres ({darkThemes.length})
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {darkThemes.map((t) => (
            <ThemeCard
              key={t.id}
              theme={t}
              selected={current === t.id}
              onSelect={() => choose(t.id)}
              onPreview={() => previewTheme(t.id)}
            />
          ))}
        </div>
      </section>

      {/* Thèmes clairs */}
      <section className="mt-6" aria-label="Thèmes clairs" onMouseLeave={restoreSaved}>
        <h2 className="mb-3 text-xs font-medium tracking-wider text-fg-2 uppercase">
          Thèmes clairs ({lightThemes.length})
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {lightThemes.map((t) => (
            <ThemeCard
              key={t.id}
              theme={t}
              selected={current === t.id}
              onSelect={() => choose(t.id)}
              onPreview={() => previewTheme(t.id)}
            />
          ))}
        </div>
      </section>
    </>
  );
}
