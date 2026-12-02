import {
  Button,
  Card,
  Input,
  Kbd,
  Logo,
  SidebarItem,
  THEME_LIST,
  Tabs,
  Tooltip,
  contrastRatio,
  type ConcreteThemeId,
} from '@lumio/ui';
import { useState } from 'react';
import { applyTheme, useResolvedTheme } from '../app/theme';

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
  const activeTheme = useResolvedTheme();
  const t = activeTheme.tokens;
  const swatches: Array<[string, string, string]> = [
    ['bg', 'bg-bg', t.bg],
    ['panel', 'bg-panel', t.panel],
    ['panel-2', 'bg-panel-2', t.panel2],
    ['panel-3', 'bg-panel-3', t.panel3],
    ['line', 'bg-line', t.line],
    ['fg', 'bg-fg', t.fg],
    ['fg-2', 'bg-fg-2', t.fg2],
    ['chat', 'bg-chat', t.chat],
    ['chat-btn', 'bg-chat-btn', t.chatBtn],
    ['code', 'bg-code', t.code],
    ['code-btn', 'bg-code-btn', t.codeBtn],
  ];
  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-bg p-8" aria-label="Design system">
      <div className="mx-auto max-w-4xl">
        <h1 className="mb-1 text-2xl font-semibold">Design system</h1>
        <p className="mb-6 text-sm text-fg-2">
          Page de développement : thèmes, tokens et composants de @lumio/ui.
        </p>

        <Section title="Thème actif">
          <div className="flex flex-wrap items-center gap-3">
            <Tabs
              label="Thème"
              value={activeTheme.id}
              onChange={(v) => applyTheme(v as ConcreteThemeId, false)}
              items={THEME_LIST.map((item) => ({ id: item.id, label: item.name }))}
            />
            <span className="text-xs text-fg-2">
              {activeTheme.scheme === 'dark' ? 'Sombre' : 'Clair'} · {activeTheme.style} · Shiki{' '}
              <span className="font-mono">{activeTheme.shiki}</span>
            </span>
          </div>
        </Section>

        <Section title="Couleurs">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {swatches.map(([name, cls, hex]) => (
              <div key={name} className="rounded-lg border border-line p-2">
                <div className={`mb-2 h-12 rounded ${cls} border border-line`} />
                <div className="text-xs">{name}</div>
                <div className="font-mono text-[11px] text-fg-2">{hex}</div>
              </div>
            ))}
          </div>
          <p className="mt-4 text-xs text-fg-2">
            Contrastes ({activeTheme.name}) : texte/fond {contrastRatio(t.fg, t.bg).toFixed(1)}:1 ·
            secondaire/fond {contrastRatio(t.fg2, t.bg).toFixed(1)}:1 · bouton chat{' '}
            {contrastRatio(t.ink, t.chatBtn).toFixed(1)}:1 · bouton code{' '}
            {contrastRatio(t.ink, t.codeBtn).toFixed(1)}:1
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
