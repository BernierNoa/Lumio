import {
  Button,
  Card,
  Input,
  Kbd,
  Logo,
  SidebarItem,
  Tabs,
  Tooltip,
  contrastRatio,
  tokens,
} from '@lumio/ui';
import { useState } from 'react';

const SWATCHES: Array<[string, string, string]> = [
  ['bg', 'bg-bg', tokens.bg],
  ['panel', 'bg-panel', tokens.panel],
  ['panel-2', 'bg-panel-2', tokens.panel2],
  ['panel-3', 'bg-panel-3', tokens.panel3],
  ['line', 'bg-line', tokens.line],
  ['fg', 'bg-fg', tokens.fg],
  ['fg-2', 'bg-fg-2', tokens.fg2],
  ['chat', 'bg-chat', tokens.chat],
  ['chat-btn', 'bg-chat-btn', tokens.chatBtn],
  ['code', 'bg-code', tokens.code],
  ['code-btn', 'bg-code-btn', tokens.codeBtn],
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-10">
      <h2 className="mb-4 border-b border-line pb-2 text-sm font-medium tracking-wider text-fg-2 uppercase">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function Design() {
  const [tab, setTab] = useState('chat');
  const [accent, setAccent] = useState<'chat' | 'code'>('chat');
  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-bg p-8" aria-label="Design system">
      <div className="mx-auto max-w-4xl">
        <h1 className="mb-1 text-2xl font-semibold">Design system</h1>
        <p className="mb-8 text-sm text-fg-2">
          Page de développement : tokens et composants de @lumio/ui.
        </p>

        <Section title="Couleurs">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {SWATCHES.map(([name, cls, hex]) => (
              <div key={name} className="rounded-lg border border-line p-2">
                <div className={`mb-2 h-12 rounded ${cls} border border-line`} />
                <div className="text-xs">{name}</div>
                <div className="font-mono text-[11px] text-fg-2">{hex}</div>
              </div>
            ))}
          </div>
          <p className="mt-4 text-xs text-fg-2">
            Contrastes : texte/fond {contrastRatio(tokens.fg, tokens.bg).toFixed(1)}:1 ·
            secondaire/fond {contrastRatio(tokens.fg2, tokens.bg).toFixed(1)}:1 · bouton chat{' '}
            {contrastRatio(tokens.ink, tokens.chatBtn).toFixed(1)}:1 · bouton code{' '}
            {contrastRatio(tokens.ink, tokens.codeBtn).toFixed(1)}:1
          </p>
        </Section>

        <Section title="Dégradé de marque (logo & envoi uniquement)">
          <div className="flex items-center gap-6">
            <Logo />
            <Button variant="send">Envoyer</Button>
          </div>
        </Section>

        <Section title="Typographie">
          <p className="text-2xl font-semibold">Geist — Aa Bb Cc 0123</p>
          <p className="text-base">Texte courant en Geist, 16 px.</p>
          <p className="text-sm text-fg-2">Texte secondaire, 14 px.</p>
          <p className="mt-2 font-mono text-sm">Geist Mono — const lumio = &quot;néon&quot;;</p>
        </Section>

        <Section title="Accent">
          <div className="mb-4">
            <Tabs
              label="Accent"
              value={accent}
              onChange={(v) => {
                setAccent(v as 'chat' | 'code');
                document.documentElement.dataset['accent'] = v;
              }}
              items={[
                { id: 'chat', label: 'Chat (violet)' },
                { id: 'code', label: 'Code (bleu)' },
              ]}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button>Primaire</Button>
            <Button variant="ghost">Fantôme</Button>
            <Button variant="send">Envoi</Button>
            <Button disabled>Désactivé</Button>
          </div>
        </Section>

        <Section title="Input · Tabs · Kbd · Tooltip · Card">
          <div className="grid gap-6 sm:grid-cols-2">
            <div className="space-y-3">
              <Input placeholder="Champ de saisie" aria-label="Exemple" />
              <Input value="Désactivé" disabled aria-label="Exemple désactivé" readOnly />
              <Tabs
                label="Démo"
                value={tab}
                onChange={setTab}
                items={[
                  { id: 'chat', label: 'Chat' },
                  { id: 'code', label: 'Code' },
                  { id: 'mcp', label: 'MCP' },
                ]}
              />
              <div className="flex items-center gap-2 text-sm text-fg-2">
                <Kbd>Ctrl</Kbd>
                <Kbd>K</Kbd>
                <Kbd>⇧</Kbd>
                <Kbd>Tab</Kbd>
                <Kbd>Échap</Kbd>
              </div>
              <Tooltip content="Je suis une info-bulle">
                <Button variant="ghost">Survole-moi</Button>
              </Tooltip>
            </div>
            <div className="space-y-2">
              <Card>
                <h3 className="text-sm font-medium">Card</h3>
                <p className="mt-1 text-sm text-fg-2">Panneau avec bordure et fond de panneau.</p>
              </Card>
              <div className="rounded-xl border border-line bg-panel p-2">
                <SidebarItem label="Item actif" active />
                <SidebarItem label="Item" />
                <SidebarItem label="Item bientôt" soon />
              </div>
            </div>
          </div>
        </Section>
      </div>
    </main>
  );
}
