import type { AgentAdapter } from './adapter';

/** Une question à un modèle, sans session enregistrée : mode `plan`, toute demande de permission est refusée. */
export function askReadOnly(
  adapter: AgentAdapter,
  input: {
    cwd: string;
    model?: string | undefined;
    prompt: string;
    signal: AbortSignal;
    timeoutMs: number;
    /** Messages d'erreur, affichés à l'utilisateur. */
    aborted: string;
    timedOut: string;
  },
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const parts: string[] = [];
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      input.signal.removeEventListener('abort', onAbort);
      void session.close().catch(() => undefined);
      fn();
    };
    const onAbort = () => done(() => reject(new Error(input.aborted)));
    const timer = setTimeout(
      () => done(() => reject(new Error(input.timedOut))),
      input.timeoutMs,
    );
    const session = adapter.start(
      {
        cwd: input.cwd,
        permissionMode: 'plan',
        useClaudeSettings: false,
        ...(input.model ? { model: input.model } : {}),
      },
      {
        emit(d) {
          if (d.type === 'message.completed') parts.push(d.text);
          else if (d.type === 'permission.request')
            session.respondPermission(
              d.requestId,
              'deny',
              'Lecture seule : donne directement ta réponse au format demandé.',
            );
          else if (d.type === 'error') done(() => reject(new Error(d.message)));
          else if (d.type === 'turn.completed') done(() => resolve(parts.at(-1) ?? ''));
        },
        setEngineSessionId() {},
        crash: (e) => done(() => reject(e instanceof Error ? e : new Error(String(e)))),
      },
    );
    input.signal.addEventListener('abort', onAbort);
    if (input.signal.aborted) return onAbort();
    session.send(input.prompt);
  });
}
