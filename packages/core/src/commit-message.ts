import { ProtocolError } from '@lumio/protocol';
import type { AgentAdapter } from './adapter';

/** Retire les clôtures de code et guillemets que les modèles ajoutent parfois autour d'un message. */
export function cleanCommitMessage(raw: string): string {
  let t = raw.trim();
  const fence = /^```[a-z]*\n([\s\S]*?)\n```$/i.exec(t);
  if (fence?.[1]) t = fence[1].trim();
  t = t.replace(/^["'“«]\s*([\s\S]*?)\s*["'”»]$/, '$1').trim();
  return t.slice(0, 4000);
}

/**
 * Propose un message de commit à partir du diff indexé. Session éphémère SANS outil (aucun accès fichier,
 * aucune commande), mode `plan`, réglages Claude non chargés ; fermée dès la réponse reçue. Jamais auto-commité.
 * La balise `[commitmsg]` en tête sert uniquement au moteur factice (routage de fixture).
 */
export async function suggestCommitMessage(
  adapter: AgentAdapter,
  cwd: string,
  stagedDiff: string,
  timeoutMs = 90_000,
): Promise<string> {
  const prompt = `[commitmsg] Rédige un message de commit pour le diff indexé ci-dessous : une ligne de sujet à l'impératif (72 caractères max, style Conventional Commits), puis éventuellement une ligne vide et un court corps. Réponds uniquement avec le message, sans commentaire ni guillemets.\n\n${stagedDiff}`;
  return new Promise<string>((resolve, reject) => {
    const parts: string[] = [];
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void session.close().catch(() => undefined);
      fn();
    };
    const timer = setTimeout(
      () =>
        done(() =>
          reject(
            new ProtocolError('adapter_error', 'Délai dépassé pour la proposition de message'),
          ),
        ),
      timeoutMs,
    );
    const session = adapter.start(
      { cwd, permissionMode: 'plan', restrictTools: true, useClaudeSettings: false },
      {
        emit(d) {
          if (d.type === 'message.completed') parts.push(d.text);
          else if (d.type === 'error')
            done(() => reject(new ProtocolError('adapter_error', d.message)));
          else if (d.type === 'turn.completed') {
            const msg = cleanCommitMessage(parts.join('\n'));
            done(() =>
              msg
                ? resolve(msg)
                : reject(new ProtocolError('adapter_error', 'Aucun message proposé')),
            );
          }
        },
        setEngineSessionId() {},
        crash(e) {
          done(() =>
            reject(new ProtocolError('adapter_error', e instanceof Error ? e.message : String(e))),
          );
        },
      },
    );
    session.send(prompt);
  });
}
