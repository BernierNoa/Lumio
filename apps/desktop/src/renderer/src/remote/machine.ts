/**
 * Machine active de l'interface : `null` = ce PC (cœur local), sinon l'identifiant d'un serveur distant.
 * Préférence propre à ce poste (localStorage) ; illisible ou absente : ce PC.
 */
const KEY = 'lumio.machine';

export function activeMachine(): string | null {
  try {
    return localStorage.getItem(KEY) || null;
  } catch {
    return null;
  }
}

export function setActiveMachine(id: string | null): void {
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {
    /* stockage indisponible : la machine ne sera pas mémorisée */
  }
}
