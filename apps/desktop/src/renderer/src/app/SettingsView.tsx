import type { Effort, Provider, ProviderModelInfo } from '@lumio/protocol';
import { Button, Kbd } from '@lumio/ui';
import { updateLabel, useUpdateState } from './update';
import {
  PROVIDER_INFO,
  availableProviders,
  capabilitiesOf,
  modelsForProvider,
} from './providers-ui';
import { ProviderSetupPanel } from './ProviderSetupPanel';
import { useEffect, useState } from 'react';
import { useChat, useRuntime } from '../chat/runtime';
import { modeLabel } from '../code/permissions';
import type { AppInfo } from '../env';
import { SHORTCUTS, displayKeys } from '../shortcuts';
import { IconCheck, IconChevron, IconCopy } from '../shell/icons';
import { openMobileDetail, paneClasses, useMobilePane } from '../shell/mobile';
import { AppearanceSection } from './AppearanceSection';
import { NotificationsSection } from './NotificationsSection';
import { Row, Toggle } from './settings-ui';
import { VoiceSettingsSection } from '../voice/VoiceSettingsSection';
import { OrchestratorPoolEditor } from '../code/OrchestratorConfigModal';
import { buildDiagnostic } from './diagnostic';

const SECTION_GROUPS = [
  {
    label: 'Application',
    items: [
      { id: 'general', label: 'Général' },
      { id: 'appearance', label: 'Apparence' },
      { id: 'notifications', label: 'Notifications' },
      { id: 'voice', label: 'Voix' },
      { id: 'shortcuts', label: 'Raccourcis' },
    ],
  },
  {
    label: 'IA & Moteurs',
    items: [
      { id: 'providers', label: 'Fournisseurs' },
      { id: 'model', label: 'Modèle et permissions' },
      { id: 'orchestrator', label: 'Orchestrateur' },
    ],
  },
  {
    label: 'Intégrations',
    items: [
      { id: 'claude', label: 'Claude Code' },
      { id: 'browser', label: 'Navigateur' },
    ],
  },
] as const;
type SectionId = (typeof SECTION_GROUPS)[number]['items'][number]['id'];

const MODES = ['default', 'acceptEdits', 'auto', 'plan'] as const;
const EFFORT_CHOICES: ReadonlyArray<{ value: '' | Effort; label: string }> = [
  { value: '', label: 'Défaut du modèle' },
  { value: 'low', label: 'Faible (économique)' },
  { value: 'medium', label: 'Moyen' },
  { value: 'high', label: 'Élevé' },
];

const selectCls =
  'h-8.5 max-md:h-11 max-md:w-full max-md:text-base rounded-lg border border-line/80 bg-panel-2/90 px-2.5 text-sm text-fg transition hover:border-line-strong focus-visible:border-accent focus-visible:outline-none';

/** Options d'un `<select>` natif, regroupées en `<optgroup>` quand les modèles déclarent un `group`. */
function ModelOptions({ models }: { models: readonly ProviderModelInfo[] }) {
  const hasGroups = models.some((m) => Boolean(m.group));
  if (!hasGroups) {
    return (
      <>
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
      </>
    );
  }
  const groups = new Map<string, ProviderModelInfo[]>();
  for (const m of models) {
    const g = m.group ?? 'Autres';
    const list = groups.get(g) ?? [];
    list.push(m);
    groups.set(g, list);
  }
  return (
    <>
      {[...groups.entries()].map(([group, items]) => (
        <optgroup key={group} label={group}>
          {items.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

/** Réglages : général, modèle et permissions par défaut, Claude Code (hérité, connecteurs), raccourcis. */
export function SettingsView() {
  const { app, browser } = useRuntime();
  const [section, setSection] = useState<SectionId>('general');
  const [clearStep, setClearStep] = useState<'idle' | 'confirm' | 'done' | 'error'>('idle');
  const settings = useChat((s) => s.settings);
  const link = useChat((s) => s.link);
  const claude = useChat((s) => s.claude);
  const providers = useChat((s) => s.providers);
  const core = useChat((s) => s.coreInfo);
  const coreStatus = useChat((s) => s.core);
  const update = useUpdateState();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [copied, setCopied] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [ollamaUrlDraft, setOllamaUrlDraft] = useState(settings.ollamaUrl);
  const [ollamaUrlError, setOllamaUrlError] = useState<string | null>(null);
  const [refreshingOllama, setRefreshingOllama] = useState(false);
  // Brouillon réinitialisé quand l'adresse enregistrée change (pendant le rendu, pas dans un effet).
  const [syncedOllamaUrl, setSyncedOllamaUrl] = useState(settings.ollamaUrl);
  if (syncedOllamaUrl !== settings.ollamaUrl) {
    setSyncedOllamaUrl(settings.ollamaUrl);
    setOllamaUrlDraft(settings.ollamaUrl);
    setOllamaUrlError(null);
  }

  const claudeModels = modelsForProvider('claude', providers, settings);
  const defaultModelChoices = claudeModels.some((m) => m.id === settings.defaultModel)
    ? claudeModels
    : [...claudeModels, { id: settings.defaultModel, label: settings.defaultModel }];
  const visibleProviders = availableProviders(providers);
  const effectiveChatProvider = visibleProviders.includes(settings.defaultChatProvider)
    ? settings.defaultChatProvider
    : (visibleProviders[0] ?? 'claude');
  const effectiveCodeProvider = visibleProviders.includes(settings.defaultCodeProvider)
    ? settings.defaultCodeProvider
    : (visibleProviders[0] ?? 'claude');

  const saveOllamaUrl = async () => {
    const trimmed = ollamaUrlDraft.trim();
    let valid: boolean;
    try {
      const parsed = new URL(trimmed);
      valid = (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.host);
    } catch {
      valid = false;
    }
    if (!valid) {
      setOllamaUrlError('Adresse invalide (exemple : http://127.0.0.1:11434).');
      return;
    }
    setOllamaUrlError(null);
    if (trimmed !== settings.ollamaUrl) {
      await app.updateSettings({ ollamaUrl: trimmed });
    }
    await app.checkProviders(true);
  };

  useEffect(() => {
    void window.lumio.appInfo().then(setInfo, () => undefined);
  }, []);
  useEffect(() => {
    if (link === 'open') {
      void app.loadCoreInfo();
      void app.checkProviders();
    }
  }, [link, app]);

  const platform = window.lumio.platform;
  const diagnostic = () =>
    buildDiagnostic({
      app: info,
      core,
      coreStatus,
      link,
      settings,
      claude: claude.phase === 'done' ? claude.check : null,
      platform,
    });

  const cls = paneClasses(useMobilePane('settings'));
  return (
    <>
      <nav
        aria-label="Sections des réglages"
        className={`studio-sidebar flex w-[244px] shrink-0 flex-col overflow-hidden max-md:border-r max-md:border-line/75 ${cls.list}`}
      >
        <div className="flex h-12 shrink-0 items-center border-b border-line/70 px-4">
          <h2 className="font-display text-sm font-bold tracking-tight text-fg">Réglages</h2>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-2.5">
          {SECTION_GROUPS.map((group) => (
            <div key={group.label} className="space-y-0.5">
              <div className="px-2.5 pb-1 text-[10px] font-semibold tracking-[0.06em] text-fg-muted uppercase select-none">
                {group.label}
              </div>
              {group.items.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  data-testid={`settings-tab-${s.id}`}
                  aria-current={section === s.id ? 'page' : undefined}
                  onClick={() => {
                    openMobileDetail('settings');
                    setSection(s.id);
                  }}
                  className={`flex h-8.5 w-full items-center justify-between rounded-[10px] px-2.5 text-left text-[13px] transition-all max-md:h-12 max-md:text-[15px] max-md:text-fg max-md:ring-0 ${
                    section === s.id
                      ? 'bg-accent/14 font-medium text-fg ring-1 ring-inset ring-accent/25 max-md:bg-transparent'
                      : 'text-fg-2 hover:bg-panel-3/65 hover:text-fg'
                  }`}
                >
                  {s.label}
                  <span aria-hidden className="text-fg-2 md:hidden">
                    <IconChevron />
                  </span>
                </button>
              ))}
            </div>
          ))}
        </div>
      </nav>
      <main
        className={`studio-pane min-w-0 flex-1 overflow-y-auto ${cls.detail}`}
        aria-label="Réglages"
      >
        <div className="mx-auto max-w-2xl p-8 max-md:p-4" data-testid={`settings-${section}`}>
          {section === 'general' && (
            <>
              <h1 className="font-display text-2xl font-bold tracking-[-0.025em]">Général</h1>
              <div className="mt-4 rounded-xl border border-line/80 bg-panel/75 px-5">
                <Row title="Lumio">
                  <span className="font-mono text-sm" data-testid="version-app">
                    v{info?.version ?? '…'}
                  </span>
                </Row>
                <Row title="Mises à jour" hint={updateLabel(update)}>
                  <Button
                    variant="ghost"
                    className="h-8 px-3 text-xs"
                    data-testid="update-check"
                    disabled={
                      update.state === 'unsupported' ||
                      update.state === 'checking' ||
                      update.state === 'downloading'
                    }
                    onClick={() =>
                      void (update.state === 'ready'
                        ? window.lumio.update.install()
                        : window.lumio.update.check())
                    }
                  >
                    {update.state === 'ready' ? 'Redémarrer' : 'Rechercher'}
                  </Button>
                </Row>
                <Row
                  title="Cœur"
                  hint={
                    core
                      ? `protocole ${core.protocol} · moteur ${core.engine} · Node ${core.node}`
                      : 'Le cœur ne répond pas.'
                  }
                >
                  <span className="font-mono text-sm" data-testid="version-core">
                    v{core?.version ?? '?'}
                  </span>
                </Row>
                <Row title="Electron">
                  <span className="font-mono text-sm">{info?.electron ?? '…'}</span>
                </Row>
                <Row
                  title="Claude Code"
                  hint="Constaté en lançant Claude Code ; Lumio ne lit aucun identifiant."
                >
                  <span className="text-sm" data-testid="claude-state">
                    {claude.phase === 'done'
                      ? {
                          ok: 'Connecté',
                          not_logged_in: 'Non connecté',
                          not_found: 'Introuvable',
                          error: 'Indéterminé',
                        }[claude.check.state]
                      : 'Vérification…'}
                    {claude.phase === 'done' && claude.check.version
                      ? ` · ${claude.check.version}`
                      : ''}
                  </span>
                </Row>
                <Row
                  title="Dossier de données"
                  hint={
                    <span className="font-mono break-all" data-testid="data-dir">
                      {info?.dataDir ?? '…'}
                    </span>
                  }
                >
                  <Button
                    variant="ghost"
                    className="h-8 px-3 text-xs"
                    data-testid="open-data-dir"
                    onClick={() => {
                      setOpenError(null);
                      void window.lumio.openDataDir().then((err) => err && setOpenError(err));
                    }}
                  >
                    Ouvrir
                  </Button>
                </Row>
                <Row
                  title="Diagnostic"
                  hint="Copie les versions et l’état de Lumio, à coller dans un ticket. Aucun secret, identifiant, conversation ni chemin de projet."
                >
                  <Button
                    variant="ghost"
                    className="h-8 gap-1.5 px-3 text-xs"
                    data-testid="copy-diagnostic"
                    onClick={() => {
                      void navigator.clipboard.writeText(diagnostic()).then(() => {
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1800);
                      });
                    }}
                  >
                    {copied ? <IconCheck /> : <IconCopy />}
                    {copied ? 'Copié' : 'Copier'}
                  </Button>
                </Row>
              </div>
              {openError && (
                <p role="alert" className="mt-3 text-sm text-danger">
                  {openError}
                </p>
              )}
            </>
          )}

          {section === 'appearance' && <AppearanceSection />}
          {section === 'notifications' && <NotificationsSection />}
          {section === 'voice' && <VoiceSettingsSection />}

          {section === 'providers' && (
            <>
              <div className="flex items-center justify-between gap-4 max-md:flex-wrap max-md:gap-2">
                <h1 className="text-lg font-semibold">Fournisseurs et modèles</h1>
                <Button
                  variant="ghost"
                  onClick={() => {
                    void app.checkClaude();
                    void app.checkProviders(true);
                  }}
                  data-testid="recheck-providers"
                >
                  Revérifier les CLI
                </Button>
              </div>
              <p className="mt-1 text-xs text-fg-2">
                Chaque fournisseur cloud est piloté par son CLI officiel avec ton abonnement
                personnel. Aucun jeton OAuth n’est lu ni stocké par Lumio.
                {visibleProviders.includes('ollama')
                  ? ' Ollama exécute tes modèles 100 % en local sur ce PC.'
                  : ''}
              </p>

              <div className="mt-4 rounded-xl border border-line/80 bg-panel/75 px-5">
                <Row
                  title="Fournisseur et modèle par défaut — Chat"
                  hint="Utilisés pour toute nouvelle conversation dans l’onglet Chat."
                >
                  <div className="flex items-center gap-2 max-md:flex-col max-md:w-full max-md:items-stretch">
                    <select
                      aria-label="Fournisseur par défaut Chat"
                      data-testid="default-chat-provider"
                      value={effectiveChatProvider}
                      onChange={(e) => {
                        const prov = e.target.value as Provider;
                        const ms = modelsForProvider(prov, providers, settings);
                        void app.updateSettings({
                          defaultChatProvider: prov,
                          defaultChatModel: ms[0]?.id ?? settings.defaultChatModel,
                        });
                      }}
                      className={selectCls}
                    >
                      {visibleProviders.map((pr) => (
                        <option key={pr} value={pr}>
                          {PROVIDER_INFO[pr].name}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Modèle par défaut Chat"
                      data-testid="default-chat-model"
                      value={settings.defaultChatModel}
                      onChange={(e) =>
                        void app.updateSettings({ defaultChatModel: e.target.value })
                      }
                      className={selectCls}
                    >
                      <ModelOptions
                        models={modelsForProvider(effectiveChatProvider, providers, settings)}
                      />
                    </select>
                  </div>
                </Row>

                <Row
                  title="Fournisseur et modèle par défaut — Code"
                  hint="Utilisés pour toute nouvelle session dans l’onglet Code."
                >
                  <div className="flex items-center gap-2 max-md:flex-col max-md:w-full max-md:items-stretch">
                    <select
                      aria-label="Fournisseur par défaut Code"
                      data-testid="default-code-provider"
                      value={effectiveCodeProvider}
                      onChange={(e) => {
                        const prov = e.target.value as Provider;
                        const ms = modelsForProvider(prov, providers, settings);
                        void app.updateSettings({
                          defaultCodeProvider: prov,
                          defaultCodeModel: ms[0]?.id ?? settings.defaultCodeModel,
                        });
                      }}
                      className={selectCls}
                    >
                      {visibleProviders.map((pr) => (
                        <option key={pr} value={pr}>
                          {PROVIDER_INFO[pr].name}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Modèle par défaut Code"
                      data-testid="default-code-model"
                      value={settings.defaultCodeModel}
                      onChange={(e) =>
                        void app.updateSettings({ defaultCodeModel: e.target.value })
                      }
                      className={selectCls}
                    >
                      <ModelOptions
                        models={modelsForProvider(effectiveCodeProvider, providers, settings)}
                      />
                    </select>
                  </div>
                </Row>
              </div>

              <div className="mt-5 space-y-3">
                {visibleProviders.map((pr) => {
                  const info = PROVIDER_INFO[pr];
                  const st = providers.find((x) => x.provider === pr);
                  const caps = capabilitiesOf(pr, providers);
                  const enabled = settings.enabledProviders?.[pr] !== false;
                  const stateText =
                    st?.state === 'ok'
                      ? `Connecté${st.version ? ` · v${st.version}` : ''}`
                      : st?.state === 'not_found'
                        ? pr === 'ollama'
                          ? 'Ollama arrêté ou introuvable'
                          : 'CLI introuvable'
                        : st?.state === 'not_logged_in'
                          ? 'Non connecté'
                          : st?.state === 'error'
                            ? pr === 'ollama'
                              ? 'Aucun modèle installé'
                              : 'Erreur de vérification'
                            : 'Vérification…';
                  const tone =
                    st?.state === 'ok'
                      ? 'text-ok'
                      : st?.state === 'not_found'
                        ? 'text-fg-2'
                        : 'text-warn';
                  const hintCommand =
                    pr === 'ollama' && st?.state === 'error'
                      ? 'ollama pull llama3.2'
                      : info.loginCommand;
                  return (
                    <div
                      key={pr}
                      data-testid={`provider-card-${pr}`}
                      className="rounded-xl border border-line bg-panel p-4"
                    >
                      <div className="flex items-start justify-between gap-4 max-md:flex-wrap">
                        <div>
                          <div className="flex items-center gap-2 text-sm font-medium">
                            <span
                              aria-hidden
                              className={`size-2.5 rounded-full ${info.dotClass}`}
                            />
                            {info.name} ({info.vendor})
                            <span className={`ml-2 text-xs font-normal ${tone}`}>{stateText}</span>
                          </div>
                          <p className="mt-1 text-xs text-fg-2">{info.limitNote}</p>
                          {st && st.state !== 'ok' && (
                            <p className="mt-1 text-xs text-fg-2">
                              {pr === 'ollama' ? 'Démarrage : ' : 'Connexion : '}
                              <code className="rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[11px] text-fg">
                                {hintCommand}
                              </code>
                            </p>
                          )}
                        </div>
                        <Toggle
                          checked={enabled}
                          label={`Activer ${info.name}`}
                          testId={`toggle-provider-${pr}`}
                          onChange={(v) =>
                            void app.updateSettings({
                              enabledProviders: { ...settings.enabledProviders, [pr]: v },
                            })
                          }
                        />
                      </div>
                      {pr === 'ollama' && (
                        <div className="mt-3 space-y-2 border-t border-line pt-3">
                          <label className="block text-xs text-fg-2">
                            Adresse du serveur Ollama local
                            <div className="mt-1 flex items-center gap-2 max-md:flex-wrap">
                              <input
                                type="url"
                                data-testid="ollama-url"
                                value={ollamaUrlDraft}
                                onChange={(e) => {
                                  setOllamaUrlDraft(e.target.value);
                                  if (ollamaUrlError) setOllamaUrlError(null);
                                }}
                                onBlur={() => void saveOllamaUrl()}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    void saveOllamaUrl();
                                  }
                                }}
                                placeholder="http://127.0.0.1:11434"
                                className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-panel-2 px-2.5 font-mono text-xs text-fg"
                              />
                              <Button
                                variant="ghost"
                                size="sm"
                                data-testid="refresh-ollama-models"
                                disabled={refreshingOllama}
                                onClick={() => {
                                  setRefreshingOllama(true);
                                  void saveOllamaUrl()
                                    .then(() => app.refreshModels('ollama'))
                                    .finally(() => setRefreshingOllama(false));
                                }}
                              >
                                {refreshingOllama ? 'Actualisation…' : 'Rafraîchir'}
                              </Button>
                            </div>
                          </label>
                          {ollamaUrlError && (
                            <p role="alert" className="text-xs text-danger">
                              {ollamaUrlError}
                            </p>
                          )}
                          {st?.state === 'ok' && st.models.length > 0 && (
                            <p className="text-xs text-fg-2" data-testid="ollama-models-count">
                              {st.models.length}{' '}
                              {st.models.length > 1
                                ? 'modèles locaux détectés'
                                : 'modèle local détecté'}{' '}
                              :{' '}
                              <span className="font-mono text-fg">
                                {st.models.map((m) => m.label).join(', ')}
                              </span>
                            </p>
                          )}
                        </div>
                      )}
                      <ProviderSetupPanel provider={pr} status={st} />
                      {!caps.dynamicModels && (
                        <label className="mt-3 block text-xs text-fg-2">
                          Modèles configurés (un par ligne ou séparés par des virgules)
                          <input
                            type="text"
                            data-testid={`custom-models-${pr}`}
                            key={modelsForProvider(pr, providers, settings)
                              .map((m) => m.id)
                              .join()}
                            defaultValue={modelsForProvider(pr, providers, settings)
                              .map((m) => m.id)
                              .join(', ')}
                            onBlur={(e) => {
                              // Sans modification, la liste détectée ne doit pas être figée.
                              if (e.target.value === e.target.defaultValue) return;
                              const next = e.target.value
                                .split(/[,\n]/)
                                .map((s) => s.trim())
                                .filter(Boolean);
                              if (next.length > 0) {
                                void app.updateSettings({
                                  customModels: { ...settings.customModels, [pr]: next },
                                });
                              }
                            }}
                            className="mt-1 h-8 w-full rounded-lg border border-line bg-panel-2 px-2.5 font-mono text-xs text-fg"
                          />
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {section === 'model' && (
            <>
              <h1 className="text-lg font-semibold tracking-tight">Modèle et permissions</h1>
              <div className="mt-4 rounded-xl border border-line/80 bg-panel/75 px-5">
                <Row
                  title="Modèle par défaut"
                  hint="Utilisé pour les nouvelles conversations du Chat (modifiable à chaque conversation)."
                >
                  <select
                    aria-label="Modèle par défaut"
                    data-testid="setting-model"
                    value={settings.defaultModel}
                    onChange={(e) => void app.updateSettings({ defaultModel: e.target.value })}
                    className={selectCls}
                  >
                    {defaultModelChoices.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </Row>
                <Row
                  title="Mode de permission par défaut"
                  hint="Appliqué aux nouvelles sessions de code. « Demander » valide chaque action sensible dans l’interface."
                >
                  <select
                    aria-label="Mode de permission par défaut"
                    data-testid="setting-mode"
                    value={settings.defaultPermissionMode}
                    onChange={(e) =>
                      void app.updateSettings({
                        defaultPermissionMode: e.target.value as (typeof MODES)[number],
                      })
                    }
                    className={selectCls}
                  >
                    {MODES.map((m) => (
                      <option key={m} value={m}>
                        {modeLabel(m)}
                      </option>
                    ))}
                  </select>
                </Row>
                <Row
                  title="Effort par défaut (Chat)"
                  hint="Réduit les tokens de réflexion sur les questions simples : « Faible » consomme nettement moins de quota."
                >
                  <select
                    aria-label="Effort par défaut (Chat)"
                    data-testid="setting-chat-effort"
                    value={settings.defaultChatEffort ?? ''}
                    onChange={(e) =>
                      void app.updateSettings({
                        defaultChatEffort: (e.target.value || null) as Effort | null,
                      })
                    }
                    className={selectCls}
                  >
                    {EFFORT_CHOICES.map((opt) => (
                      <option key={opt.value || 'default'} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </Row>
                <Row
                  title="Effort par défaut (Code)"
                  hint="Appliqué aux nouvelles sessions de code (modifiable à chaud sur la barre d’effort de chaque session)."
                >
                  <select
                    aria-label="Effort par défaut (Code)"
                    data-testid="setting-code-effort"
                    value={settings.defaultCodeEffort ?? ''}
                    onChange={(e) =>
                      void app.updateSettings({
                        defaultCodeEffort: (e.target.value || null) as Effort | null,
                      })
                    }
                    className={selectCls}
                  >
                    {EFFORT_CHOICES.map((opt) => (
                      <option key={opt.value || 'default'} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </Row>
                <Row
                  title="Compaction automatique"
                  hint="Résume automatiquement une session dès que son contexte dépasse ce seuil (fonctionne sur tous les fournisseurs)."
                >
                  <select
                    aria-label="Compaction automatique"
                    data-testid="setting-auto-compact"
                    value={String(settings.autoCompactRatio)}
                    onChange={(e) =>
                      void app.updateSettings({ autoCompactRatio: Number(e.target.value) })
                    }
                    className={selectCls}
                  >
                    <option value="0">Désactivée (manuelle)</option>
                    <option value="0.6">À 60 % du contexte</option>
                    <option value="0.7">À 70 % du contexte</option>
                    <option value="0.8">À 80 % du contexte</option>
                  </select>
                </Row>
              </div>
            </>
          )}

          {section === 'orchestrator' && (
            <>
              <h1 className="text-lg font-semibold">Orchestrateur multi-modèles</h1>
              <p className="mt-1 text-sm text-fg-2">
                Configure les modèles ouvriers que l’agent principal peut lancer en parallèle dans
                une session Code lorsque le mode Orchestrateur est activé.
              </p>
              <div className="mt-4 rounded-xl border border-line bg-panel p-5">
                <OrchestratorPoolEditor
                  config={settings.orchestrator}
                  settings={settings}
                  providers={providers}
                  onChange={(next) => void app.updateSettings({ orchestrator: next })}
                />
              </div>
            </>
          )}

          {section === 'claude' && (
            <>
              <h1 className="text-lg font-semibold tracking-tight">Claude Code</h1>
              <div className="mt-4 rounded-xl border border-line/80 bg-panel/75 px-5">
                <Row
                  title="Inclure les connecteurs de mon compte Claude"
                  hint="Désactivé (recommandé) : une session ne charge que les serveurs du registre Lumio (onglet MCP) — démarrage plus rapide, comportement prévisible. Activé : les connecteurs claude.ai de ton compte sont aussi chargés. Chaque projet peut surcharger ce choix."
                >
                  <Toggle
                    label="Inclure les connecteurs de mon compte Claude"
                    testId="setting-connectors"
                    checked={settings.includeAccountConnectors}
                    onChange={(v) => void app.updateSettings({ includeAccountConnectors: v })}
                  />
                </Row>
                <Row
                  title="Utiliser mes réglages Claude Code"
                  hint="Charge ton CLAUDE.md, tes skills, hooks et plugins. Démarrage nettement plus lent (≈ 42 s au lieu de ≈ 5 s). Défaut global ; chaque projet peut le surcharger."
                >
                  <Toggle
                    label="Utiliser mes réglages Claude Code"
                    testId="setting-claude-settings"
                    checked={settings.useClaudeSettings}
                    onChange={(v) => void app.updateSettings({ useClaudeSettings: v })}
                  />
                </Row>
              </div>
              <p className="mt-3 text-xs text-fg-2">
                Les surcharges par projet (« Selon le défaut / Activé / Désactivé ») se règlent dans
                l’onglet Code, via la roue dentée du projet. Elles s’appliquent aux prochaines
                sessions démarrées.
              </p>
            </>
          )}

          {section === 'browser' && (
            <>
              <h1 className="text-lg font-semibold tracking-tight">Navigateur</h1>
              <div className="mt-4 rounded-xl border border-line/80 bg-panel/75 px-5">
                <Row
                  title="Proposer le navigateur à l’agent"
                  hint="Les sessions de code reçoivent les outils du navigateur intégré (ouvrir une page, lire, cliquer, taper, capture, console), soumis au mode de permission de la session. L’agent agit avec les connexions de ce navigateur : ne t’y connecte qu’à des sites que tu acceptes de lui confier. S’applique aux prochaines sessions."
                >
                  <Toggle
                    label="Proposer le navigateur à l’agent"
                    testId="setting-browser-agent"
                    checked={settings.browserForAgent}
                    onChange={(v) => void app.updateSettings({ browserForAgent: v })}
                  />
                </Row>
                <Row
                  title="Outils dans le Chat"
                  hint="Le Chat peut utiliser les serveurs MCP activés pour tous les projets et le navigateur intégré (si proposé à l’agent). Chaque outil reste soumis à ton autorisation. S’applique aux prochaines conversations."
                >
                  <Toggle
                    label="Outils dans le Chat"
                    testId="setting-chat-tools"
                    checked={settings.chatTools}
                    onChange={(v) => void app.updateSettings({ chatTools: v })}
                  />
                </Row>
                <Row
                  title="Effacer les données du navigateur"
                  hint="Cookies, connexions, stockage et cache du navigateur intégré (profil séparé de Lumio et de ton navigateur habituel)."
                >
                  <Button
                    variant={clearStep === 'confirm' ? 'danger' : 'ghost'}
                    size="sm"
                    data-testid="browser-clear"
                    onClick={() => {
                      if (clearStep !== 'confirm') return setClearStep('confirm');
                      browser.clearData().then(
                        () => setClearStep('done'),
                        () => setClearStep('error'),
                      );
                    }}
                  >
                    {clearStep === 'confirm'
                      ? 'Confirmer l’effacement'
                      : clearStep === 'done'
                        ? 'Données effacées'
                        : clearStep === 'error'
                          ? 'Échec : réessayer'
                          : 'Effacer'}
                  </Button>
                </Row>
              </div>
            </>
          )}

          {section === 'shortcuts' && (
            <>
              <h1 className="text-lg font-semibold tracking-tight">Raccourcis</h1>
              <p className="mt-1 text-sm text-fg-2">
                Ctrl+K ouvre la palette de commandes, Ctrl+/ cette liste.
              </p>
              <dl className="mt-4 divide-y divide-line/70 rounded-xl border border-line/80 bg-panel/75">
                {SHORTCUTS.map((s) => (
                  <div key={s.id} className="flex items-center justify-between px-5 py-2.5 text-sm">
                    <dt>{s.label}</dt>
                    <dd>
                      <Kbd>{displayKeys(s.keys, platform)}</Kbd>
                    </dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </div>
      </main>
    </>
  );
}
