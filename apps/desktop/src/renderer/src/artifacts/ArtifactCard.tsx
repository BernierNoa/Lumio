import type { ArtifactKind } from '@lumio/protocol';
import { navigate } from '../router';
import { useRuntime } from '../chat/runtime';
import { IconArrowRight, IconFileText } from '../shell/icons';
import { openMobileDetail } from '../shell/mobile';
import type { TranscriptItem } from '../chat/transcript';

const KIND_LABEL: Record<ArtifactKind, string> = {
  html: 'Page HTML',
  svg: 'Image SVG',
  markdown: 'Document Markdown',
};

/** Carte d'un artéfact créé ou mis à jour dans le fil de conversation : ouvre l'onglet Artéfacts. */
export function ArtifactCard({ item }: { item: Extract<TranscriptItem, { kind: 'artifact' }> }) {
  const { artifacts } = useRuntime();
  const a = item.artifact;
  return (
    <div
      data-testid="artifact-card"
      data-artifact-id={a.id}
      className="mx-auto flex w-full max-w-2xl items-center gap-3 rounded-2xl border border-line bg-panel px-3.5 py-2.5 shadow-[var(--shadow-card)]"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent [&_svg]:size-4.5">
        <IconFileText />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-fg">{a.title}</div>
        <div className="truncate text-xs text-fg-2">
          {KIND_LABEL[a.kind]} · version {a.version}
          {a.shared ? ' · partagé' : ''}
        </div>
      </div>
      <button
        type="button"
        data-testid="artifact-card-open"
        onClick={() => {
          navigate('artifacts');
          openMobileDetail('artifacts');
          void artifacts.open(a.id);
        }}
        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line-strong bg-panel-2 px-2.5 py-1.5 text-xs font-medium text-fg transition hover:bg-panel-3"
      >
        Ouvrir
        <IconArrowRight />
      </button>
    </div>
  );
}
