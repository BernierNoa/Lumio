import { Button, Card, Input, Kbd, Tabs } from '@lumio/ui';
import { useState } from 'react';
import { EmptyState } from './EmptyState';
import { IconChat, IconCode, IconPlug, IconSend, IconSettings } from './icons';

function ListColumn({
  title,
  action,
  empty,
}: {
  title: string;
  action?: React.ReactNode;
  empty: string;
}) {
  return (
    <section
      aria-label={title}
      className="flex w-[280px] shrink-0 flex-col border-r border-line bg-panel"
    >
      <div className="flex items-center justify-between gap-2 p-3">
        <h2 className="text-sm font-medium">{title}</h2>
        {action}
      </div>
      <div className="px-3 pb-2">
        <Input placeholder="Rechercher…" aria-label={`Rechercher dans ${title}`} disabled />
      </div>
      <p className="px-4 py-6 text-center text-sm text-fg-2">{empty}</p>
    </section>
  );
}

function Composer({ placeholder }: { placeholder: string }) {
  return (
    <div className="border-t border-line bg-panel-2 p-4">
      <div className="mx-auto flex max-w-3xl items-center gap-2 rounded-xl border border-line bg-panel p-2">
        <Input
          className="border-0 bg-transparent"
          placeholder={placeholder}
          aria-label="Message"
          disabled
        />
        <Button variant="send" disabled aria-label="Envoyer">
          <IconSend />
        </Button>
      </div>
      <p className="mt-2 text-center text-xs text-fg-2">
        <Kbd>Entrée</Kbd> pour envoyer · <Kbd>⇧</Kbd> <Kbd>Entrée</Kbd> nouvelle ligne
      </p>
    </div>
  );
}

export function ChatView() {
  return (
    <>
      <ListColumn
        title="Conversations"
        empty="Aucune conversation pour l'instant."
        action={<Button disabled>Nouveau chat</Button>}
      />
      <main className="flex min-w-0 flex-1 flex-col bg-bg">
        <div className="min-h-0 flex-1">
          <EmptyState
            icon={<IconChat />}
            title="Commence une conversation"
            text="Pose une question à Claude. Les réponses arrivent en streaming, avec tes serveurs MCP injectés automatiquement."
          />
        </div>
        <Composer placeholder="Écris ton message…" />
      </main>
    </>
  );
}

export function CodeView() {
  const [tab, setTab] = useState('diff');
  return (
    <>
      <ListColumn
        title="Sessions"
        empty="Aucune session de code."
        action={<Button disabled>Nouvelle session</Button>}
      />
      <main className="flex min-w-0 flex-1 flex-col bg-bg">
        <div className="min-h-0 flex-1">
          <EmptyState
            icon={<IconCode />}
            title="Ouvre un dossier pour coder"
            text="Choisis un dépôt local : Claude Code lit, édite et lance des commandes, tu valides chaque permission."
          />
        </div>
        <Composer placeholder="Décris la modification à faire…" />
      </main>
      <aside
        aria-label="Panneau latéral"
        className="flex w-[320px] shrink-0 flex-col border-l border-line bg-panel"
      >
        <div className="border-b border-line p-3">
          <Tabs
            label="Panneau latéral"
            value={tab}
            onChange={setTab}
            items={[
              { id: 'diff', label: 'Diff' },
              { id: 'preview', label: 'Aperçu' },
              { id: 'terminal', label: 'Terminal' },
            ]}
          />
        </div>
        <p className="p-6 text-center text-sm text-fg-2">
          {tab === 'diff' && 'Les modifications de la session apparaîtront ici.'}
          {tab === 'preview' && "L'aperçu arrive plus tard."}
          {tab === 'terminal' && 'Le terminal de la session apparaîtra ici.'}
        </p>
      </aside>
    </>
  );
}

export function McpView() {
  return (
    <>
      <ListColumn
        title="Serveurs MCP"
        empty="Aucun serveur enregistré."
        action={<Button disabled>Ajouter</Button>}
      />
      <main className="min-w-0 flex-1 bg-bg">
        <EmptyState
          icon={<IconPlug />}
          title="Un registre central pour tes MCP"
          text="Ajoute un serveur une seule fois : il sera injecté dans chaque session concernée."
        />
      </main>
    </>
  );
}

export function SettingsView() {
  const sections = ['Général', 'Modèle par défaut', 'Mode par défaut', 'Raccourcis', 'Données'];
  return (
    <>
      <section
        aria-label="Sections"
        className="flex w-[280px] shrink-0 flex-col gap-1 border-r border-line bg-panel p-3"
      >
        <h2 className="px-2 py-1 text-sm font-medium">Réglages</h2>
        {sections.map((s) => (
          <button
            key={s}
            type="button"
            disabled
            className="h-9 rounded-lg px-3 text-left text-sm text-fg-2 opacity-60"
          >
            {s}
          </button>
        ))}
      </section>
      <main className="min-w-0 flex-1 bg-bg">
        <EmptyState
          icon={<IconSettings />}
          title="Réglages à venir"
          text="Modèle, mode, dossier de données et raccourcis seront configurables en Phase 7."
          action={
            <Card className="text-xs text-fg-2">
              Basculer d'onglet : <Kbd>Ctrl</Kbd> <Kbd>1</Kbd>…<Kbd>4</Kbd> (bientôt)
            </Card>
          }
        />
      </main>
    </>
  );
}
