import { useEffect, useState } from 'react';

export type Route =
  | 'chat'
  | 'projects'
  | 'lumy'
  | 'agents'
  | 'code'
  | 'kanban'
  | 'browser'
  | 'tools'
  | 'usage'
  | 'servers'
  | 'workflows'
  | 'artifacts'
  | 'memory'
  | 'settings'
  | 'design';

const ROUTES: Route[] = [
  'chat',
  'projects',
  'lumy',
  'agents',
  'code',
  'kanban',
  'browser',
  'tools',
  'usage',
  'servers',
  'workflows',
  'artifacts',
  'memory',
  'settings',
  'design',
];

function parse(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '');
  if (raw === 'mcp' || raw === 'skills') return 'tools';
  const id = raw as Route;
  // `/design` n'existe qu'en développement.
  if (id === 'design' && !import.meta.env.DEV) return 'chat';
  return ROUTES.includes(id) ? id : 'chat';
}

export function navigate(route: Route): void {
  window.location.hash = `/${route}`;
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parse(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parse(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}
