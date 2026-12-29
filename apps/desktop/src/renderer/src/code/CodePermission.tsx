import { Button, Card } from '@lumio/ui';
import { Markdown } from '../chat/Markdown';
import { IconCheck, IconChevron, IconTool, IconX } from '../shell/icons';
import {
  alwaysLabel,
  isPlanRequest,
  outcomeLabel,
  planText,
  type PermissionItem,
} from './permissions';

export type Decision = 'allow' | 'allowAlways' | 'deny';

function Outcome({ item }: { item: PermissionItem }) {
  return (
    <p className="mt-3 text-xs text-fg-2" data-testid="permission-outcome">
      {outcomeLabel(item)}
    </p>
  );
}

/** Plan proposé par `ExitPlanMode` : affiché en entier, avec Approuver / Refuser. */
export function PlanCard({
  item,
  onRespond,
}: {
  item: PermissionItem;
  onRespond: (d: Decision) => void;
}) {
  const pending = item.state === 'pending';
  return (
    <Card
      className="border-accent/60"
      data-testid="plan-card"
      role={pending ? 'alertdialog' : undefined}
      aria-label="Plan proposé"
    >
      <h3 className="text-sm font-semibold text-accent">Plan proposé</h3>
      <div className="mt-2 max-h-96 overflow-auto rounded-lg border border-line bg-panel-2 p-3">
        <Markdown text={planText(item)} />
      </div>
      {pending ? (
        <div className="mt-3 flex gap-2 max-md:flex-wrap">
          <Button
            onClick={() => onRespond('allow')}
            data-testid="plan-approve"
            className="max-md:min-h-11 max-md:flex-1"
          >
            Approuver le plan
          </Button>
          <Button
            variant="ghost"
            onClick={() => onRespond('deny')}
            data-testid="plan-reject"
            className="max-md:min-h-11 max-md:flex-1"
          >
            Refuser
          </Button>
        </div>
      ) : (
        <Outcome item={item} />
      )}
    </Card>
  );
}

/** Demande de permission d'un outil : Autoriser une fois / Toujours (cette session, cet outil) / Refuser. */
export function PermissionRequestCard({
  item,
  onRespond,
}: {
  item: PermissionItem;
  onRespond: (d: Decision) => void;
}) {
  if (isPlanRequest(item)) return <PlanCard item={item} onRespond={onRespond} />;
  const pending = item.state === 'pending';
  const command = typeof item.input['command'] === 'string' ? item.input['command'] : undefined;
  const file = typeof item.input['file_path'] === 'string' ? item.input['file_path'] : undefined;
  const main = command ?? file;
  const decided = !pending;
  const denied = item.state === 'deny';
  return (
    <Card
      className={`transition-colors ${
        pending
          ? 'border-warn/50 bg-warn/[0.04]'
          : denied
            ? 'border-danger/30 opacity-90'
            : 'border-ok/25 opacity-90'
      }`}
      data-testid="permission-card"
      role={pending ? 'alertdialog' : undefined}
      aria-label={`Autorisation demandée : ${item.tool}`}
    >
      <h3
        className={`flex items-center gap-2 text-sm font-semibold ${
          pending ? 'text-warn' : denied ? 'text-danger' : 'text-ok'
        }`}
      >
        <span
          aria-hidden
          className={`flex size-5 items-center justify-center rounded-md [&_svg]:size-3 ${
            pending ? 'bg-warn/15' : denied ? 'bg-danger/15' : 'bg-ok/15'
          }`}
        >
          {pending ? <IconTool /> : denied ? <IconX /> : <IconCheck />}
        </span>
        <span>Autorisation demandée : {item.tool}</span>
      </h3>
      {main && (
        <p className="mt-2.5 flex gap-2 rounded-lg border border-line bg-panel-2 px-3 py-2 font-mono text-xs break-words text-fg">
          {command && (
            <span aria-hidden className="shrink-0 text-fg-muted select-none">
              $
            </span>
          )}
          <span className="min-w-0">{main}</span>
        </p>
      )}
      {!decided || !main ? (
        <details className="group/raw mt-2" open={!main}>
          <summary className="flex cursor-pointer list-none items-center gap-1 text-[11px] text-fg-2 select-none hover:text-fg [&::-webkit-details-marker]:hidden">
            <span className="transition-transform group-open/raw:rotate-90 [&_svg]:size-3">
              <IconChevron />
            </span>
            Paramètres complets
          </summary>
          <pre className="mt-1.5 max-h-40 overflow-auto rounded-lg border border-line bg-panel-2 p-2.5 font-mono text-xs text-fg-2">
            {JSON.stringify(item.input, null, 2)}
          </pre>
        </details>
      ) : null}
      {pending ? (
        <div className="mt-4 flex flex-col gap-2">
          <div className="flex gap-2 max-md:flex-wrap">
            <Button
              onClick={() => onRespond('allow')}
              data-testid="perm-allow"
              className="flex-1 max-md:min-h-11"
            >
              Autoriser une fois
            </Button>
            <Button
              variant="danger"
              onClick={() => onRespond('deny')}
              data-testid="perm-deny"
              className="flex-1 max-md:min-h-11"
            >
              Refuser
            </Button>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onRespond('allowAlways')}
            data-testid="perm-always"
            title="Limité à cette session et à cet outil"
            className="text-fg-2 hover:text-fg max-md:min-h-11"
          >
            {alwaysLabel(item.tool)}
          </Button>
        </div>
      ) : (
        <Outcome item={item} />
      )}
    </Card>
  );
}
