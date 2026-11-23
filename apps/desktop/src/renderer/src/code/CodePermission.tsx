import { Button, Card } from '@lumio/ui';
import { Markdown } from '../chat/Markdown';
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
        <div className="mt-3 flex gap-2">
          <Button onClick={() => onRespond('allow')} data-testid="plan-approve">
            Approuver le plan
          </Button>
          <Button variant="ghost" onClick={() => onRespond('deny')} data-testid="plan-reject">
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
  return (
    <Card
      className="border-warn/50 bg-warn/[0.04]"
      data-testid="permission-card"
      role={pending ? 'alertdialog' : undefined}
      aria-label={`Autorisation demandée : ${item.tool}`}
    >
      <h3 className="flex items-center gap-2 text-sm font-semibold text-warn">
        <span aria-hidden className="size-2 rounded-full bg-warn" />
        Autorisation demandée : {item.tool}
      </h3>
      {(command ?? file) && (
        <p className="mt-2 rounded-lg border border-line bg-panel-2 px-3 py-2 font-mono text-xs break-words text-fg">
          {command ?? file}
        </p>
      )}
      <pre className="mt-2 max-h-32 overflow-auto rounded-lg border border-line bg-panel-2 p-2.5 font-mono text-xs text-fg-2">
        {JSON.stringify(item.input, null, 2)}
      </pre>
      {pending ? (
        <div className="mt-4 flex flex-col gap-2">
          <div className="flex gap-2">
            <Button onClick={() => onRespond('allow')} data-testid="perm-allow" className="flex-1">
              Autoriser une fois
            </Button>
            <Button
              variant="danger"
              onClick={() => onRespond('deny')}
              data-testid="perm-deny"
              className="flex-1"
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
            className="text-fg-2 hover:text-fg"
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
