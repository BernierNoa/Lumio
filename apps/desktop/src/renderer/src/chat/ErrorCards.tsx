import type { Provider } from '@lumio/protocol';
import { Button, Card } from '@lumio/ui';
import { useState, type ReactNode } from 'react';
import { ProviderLogo } from '../app/BrandLogo';
import { IconCheck, IconCopy } from '../shell/icons';
import { PROVIDER_INFO } from '../app/providers-ui';
import type { TranscriptItem } from './transcript';

export function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-line bg-panel-2 px-3 py-2">
      <code className="font-mono text-sm text-fg">{command}</code>
      <button
        type="button"
        aria-label={copied ? 'Copié' : `Copier « ${command} »`}
        onClick={() => {
          void navigator.clipboard.writeText(command).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
        className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-fg-2 hover:bg-panel-3 hover:text-fg"
      >
        {copied ? <IconCheck /> : <IconCopy />}
        {copied ? 'Copié' : 'Copier'}
      </button>
    </div>
  );
}

/** Erreur d'un tour, avec un message clair pour l'authentification et le binaire introuvable du fournisseur. */
export function ErrorCard({
  item,
  provider = 'claude',
  relay,
}: {
  item: Extract<TranscriptItem, { kind: 'error' }>;
  provider?: Provider;
  /** Actions proposées quand la limite d'usage est atteinte (continuer avec un autre fournisseur). */
  relay?: ReactNode;
}) {
  const info = PROVIDER_INFO[provider];
  if (item.code === 'auth_required' && provider === 'deepseek') {
    return (
      <Card role="alert" className="border-danger/50" data-testid="error-auth">
        <h3 className="text-sm font-semibold text-danger">Clé API DeepSeek refusée</h3>
        <p className="mt-1 text-sm text-fg-2">
          DeepSeek a refusé la clé (absente, invalide ou sans crédit). Vérifie-la ou remplace-la
          dans Réglages → Fournisseurs, puis renvoie ton message.
        </p>
      </Card>
    );
  }
  if (item.code === 'auth_required') {
    return (
      <Card role="alert" className="border-danger/50" data-testid="error-auth">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-danger">
          <ProviderLogo provider={provider} className="size-4" />
          {info.name} n’est pas connecté
        </h3>
        <p className="mt-1 text-sm text-fg-2">
          {provider === 'opencode'
            ? 'Le compte du modèle choisi n’est pas connecté. Ouvre un terminal, connecte-le, puis renvoie ton message :'
            : `Lumio utilise ta connexion ${info.name} (ton abonnement), jamais une clé API. Ouvre un terminal, connecte-toi, puis renvoie ton message :`}
        </p>
        <CopyCommand command={info.loginCommand} />
      </Card>
    );
  }
  if (item.code === 'rate_limit') {
    return (
      <Card role="alert" className="border-warn/50" data-testid="error-rate-limit">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-warn">
          <ProviderLogo provider={provider} className="size-4" />
          Limite d’usage atteinte
        </h3>
        <p className="mt-1 text-sm text-fg-2">
          Ton abonnement {info.name} a atteint sa limite pour le moment. Attends la réinitialisation
          indiquée par {info.name} (en général quelques heures), ou change de fournisseur, puis
          renvoie ton message — tes conversations sont conservées.
        </p>
        <p className="mt-2 text-xs text-fg-2">{item.message}</p>
        {relay}
      </Card>
    );
  }
  if (item.code === 'network') {
    return (
      <Card role="alert" className="border-warn/50" data-testid="error-network">
        <h3 className="text-sm font-semibold text-warn">Réseau indisponible</h3>
        <p className="mt-1 text-sm text-fg-2">
          Lumio n’arrive pas à joindre {info.name}. Vérifie ta connexion Internet (VPN, proxy,
          pare-feu), puis renvoie ton message.
        </p>
        <p className="mt-2 text-xs text-fg-2">{item.message}</p>
      </Card>
    );
  }
  if (item.code === 'claude_not_found') {
    return (
      <Card role="alert" className="border-danger/50" data-testid="error-not-found">
        <h3 className="text-sm font-semibold text-danger">Claude Code est introuvable</h3>
        <p className="mt-1 text-sm text-fg-2">
          Installe Claude Code, connecte-toi, puis relance Lumio :
        </p>
        <CopyCommand command="npm install -g @anthropic-ai/claude-code" />
      </Card>
    );
  }
  if (item.code === 'ollama_unavailable') {
    return (
      <Card role="alert" className="border-danger/50" data-testid="error-ollama">
        <h3 className="text-sm font-semibold text-danger">Ollama local indisponible</h3>
        <p className="mt-1 text-sm text-fg-2">
          Lumio n’arrive pas à joindre ton serveur Ollama local ou le modèle demandé n’est pas
          installé. Démarre Ollama (ou télécharge le modèle), puis renvoie ton message :
        </p>
        <CopyCommand command="ollama serve" />
        <p className="mt-2 font-mono text-xs text-fg-2">{item.message}</p>
      </Card>
    );
  }
  if (item.code === 'opencode_not_found') {
    return (
      <Card role="alert" className="border-danger/50" data-testid="error-not-found">
        <h3 className="text-sm font-semibold text-danger">OpenCode est introuvable</h3>
        <p className="mt-1 text-sm text-fg-2">
          Installe-le en un clic depuis Réglages → Fournisseurs (sur la machine affichée : ce PC ou
          le serveur distant).
        </p>
        <p className="mt-2 font-mono text-xs text-fg-2">{item.message}</p>
      </Card>
    );
  }
  if (item.code === 'agy_not_found' || item.code === 'codex_not_found') {
    const agy = item.code === 'agy_not_found';
    return (
      <Card role="alert" className="border-danger/50" data-testid="error-not-found">
        <h3 className="text-sm font-semibold text-danger">
          {agy ? 'Antigravity CLI (agy) est introuvable' : 'Codex CLI est introuvable'}
        </h3>
        <p className="mt-1 text-sm text-fg-2">
          Le moteur doit être installé et connecté pour le compte qui exécute Lumio. Sur un serveur
          distant, c’est l’utilisateur SSH du serveur (pas forcément le tien) : installe-le sous ce
          compte, ou connecte le serveur avec le compte où il est déjà installé.
        </p>
        <CopyCommand command={agy ? 'agy' : 'npm install -g @openai/codex'} />
        <p className="mt-2 font-mono text-xs text-fg-2">{item.message}</p>
      </Card>
    );
  }
  return (
    <Card role="alert" className="border-danger/50" data-testid="error-generic">
      <h3 className="text-sm font-semibold text-danger">Une erreur est survenue</h3>
      <p className="mt-1 font-mono text-xs break-words text-fg-2">{item.message}</p>
    </Card>
  );
}

/** Demande de permission (le chat n'a aucun outil, mais si une demande arrive on l'affiche proprement). */
export function PermissionCard({
  item,
  onRespond,
}: {
  item: Extract<TranscriptItem, { kind: 'permission' }>;
  onRespond: (decision: 'allow' | 'deny') => void;
}) {
  const pending = item.state === 'pending';
  return (
    <Card
      className="border-warn/50"
      data-testid="permission-card"
      role={pending ? 'alertdialog' : undefined}
      aria-label="Demande d’autorisation"
    >
      <h3 className="text-sm font-semibold text-warn">Autorisation demandée : {item.tool}</h3>
      <pre className="mt-2 max-h-40 overflow-auto rounded-lg border border-line bg-panel-2 p-2 font-mono text-xs text-fg-2">
        {JSON.stringify(item.input, null, 2)}
      </pre>
      {pending ? (
        <div className="mt-3 flex gap-2">
          <Button onClick={() => onRespond('allow')}>Autoriser</Button>
          <Button variant="ghost" onClick={() => onRespond('deny')}>
            Refuser
          </Button>
        </div>
      ) : (
        <p className="mt-2 text-xs text-fg-2">{item.state === 'deny' ? 'Refusé' : 'Autorisé'}</p>
      )}
    </Card>
  );
}
