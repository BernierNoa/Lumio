import type { ChildProcess } from 'node:child_process';
import { setPriority } from 'node:os';

/**
 * Abaisse la priorité OS (nice) d'un processus enfant sous Linux/macOS afin que le cœur reste
 * toujours prioritaire sur les CLI IA, les sondes et les commandes de vérification (`pnpm typecheck`).
 * Silencieux si le processus est déjà terminé ou sous Windows.
 */
export function lowerPriority(pid: number | undefined, priority = 10): void {
  if (!pid || process.platform === 'win32') return;
  try {
    setPriority(pid, priority);
  } catch {
    /* processus déjà terminé ou plateforme non prise en charge */
  }
}

/**
 * Termine proprement un processus enfant et son groupe de processus (si lancé avec `detached: true`
 * sur POSIX), avec escalade `SIGKILL` bornée pour éviter tout processus orphelin.
 */
export function killProcessTree(
  child: ChildProcess | null | undefined,
  signal: NodeJS.Signals = 'SIGTERM',
  forceAfterMs = 3_000,
): void {
  if (!child) return;
  const pid = child.pid;
  const send = (sig: NodeJS.Signals) => {
    if (pid && process.platform !== 'win32') {
      try {
        process.kill(-pid, sig);
        return;
      } catch {
        /* non détaché ou déjà terminé : repli sur child.kill */
      }
    }
    try {
      child.kill(sig);
    } catch {
      /* déjà arrêté */
    }
  };
  send(signal);
  if (forceAfterMs > 0) {
    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) send('SIGKILL');
    }, forceAfterMs);
    timer.unref?.();
  }
}

/** Limiteur de concurrence simple (sémaphore) pour éviter les tempêtes de sous-processus. */
export function createLimiter(maxConcurrent: number): <T>(fn: () => Promise<T>) => Promise<T> {
  let active = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    while (active < maxConcurrent && queue.length > 0) {
      const run = queue.shift()!;
      active++;
      run();
    }
  };
  return <T>(fn: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      queue.push(() => {
        fn()
          .then(resolve, reject)
          .finally(() => {
            active--;
            next();
          });
      });
      next();
    });
}

/** Limiteur partagé pour toutes les sondes CLI (fournisseurs, modèles, quotas) : max 2 simultanées. */
export const cliProbeLimit = createLimiter(2);
