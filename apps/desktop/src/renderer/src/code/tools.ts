import type { TranscriptItem } from '../chat/transcript';

export type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>;
export type ToolKind = 'bash' | 'read' | 'edit' | 'write' | 'todo' | 'mcp' | 'other';

export interface DiffStats {
  added: number;
  removed: number;
}

const lines = (s: string): string[] => {
  const t = s.replace(/\r\n/g, '\n').replace(/\n$/, ''); // le saut de ligne final n'est pas une ligne de plus
  return t === '' && !s.includes('\n') ? [] : t.split('\n');
};

/**
 * +/− entre deux textes : plus longue sous-séquence commune de lignes (petits blocs d'édition) ;
 * au-delà de 400 lignes par côté on se rabat sur un décompte brut.
 */
export function diffStats(before: string, after: string): DiffStats {
  const a = lines(before);
  const b = lines(after);
  if (a.length > 400 || b.length > 400) return { added: b.length, removed: a.length };
  const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const common = dp[0]![0]!;
  return { added: b.length - common, removed: a.length - common };
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Chemin affiché relativement au dossier du projet quand c'est possible (séparateurs Windows et POSIX). */
export function relativePath(cwd: string, file: string): string {
  const norm = (p: string) => p.replace(/\\/g, '/');
  const c = norm(cwd).replace(/\/+$/, '');
  const f = norm(file);
  const winLike = /^[a-zA-Z]:/.test(c);
  const same = (x: string, y: string) => (winLike ? x.toLowerCase() === y.toLowerCase() : x === y);
  if (f.length > c.length && same(f.slice(0, c.length), c) && f[c.length] === '/')
    return f.slice(c.length + 1);
  return file;
}

export interface ToolDescription {
  kind: ToolKind;
  /** Nom affiché (Bash, Read, Edit…). */
  title: string;
  /** Résumé d'une ligne pour l'en-tête repliée. */
  summary: string;
  filePath?: string;
  stats?: DiffStats;
  /** Outil MCP : nom du serveur (le titre est alors le nom de l'outil). */
  server?: string;
}

/** Description lisible d'un appel d'outil : l'en-tête de la carte et, pour Edit/Write, le +/−. */
/** `mcp__<serveur>__<outil>` → serveur et outil (le nom du serveur ne contient jamais de double tiret bas). */
export function parseMcpTool(name: string): { server: string; tool: string } | null {
  const m = /^mcp__([A-Za-z0-9_-]+?)__(.+)$/.exec(name);
  return m ? { server: m[1] as string, tool: m[2] as string } : null;
}

export function describeTool(item: Pick<ToolItem, 'name' | 'input'>, cwd = ''): ToolDescription {
  const { name, input } = item;
  const mcp = parseMcpTool(name);
  if (mcp) {
    if (mcp.server === 'lumio_orchestrator') {
      const tasks = Array.isArray(input['tasks'])
        ? (input['tasks'] as Array<Record<string, unknown>>)
        : null;
      if (mcp.tool === 'plan_tasks') {
        return {
          kind: 'mcp',
          server: 'Orchestrateur',
          title: 'Planifier les tâches',
          summary: tasks ? `${tasks.length} sous-tâche${tasks.length > 1 ? 's' : ''}` : 'Plan mis à jour',
        };
      }
      if (mcp.tool === 'run_subagents') {
        const preview = tasks
          ?.map((t) => `${str(t['workerId'])}: ${str(t['title'])}`)
          .filter(Boolean)
          .slice(0, 3)
          .join(' · ');
        return {
          kind: 'mcp',
          server: 'Orchestrateur',
          title:
            tasks && tasks.length > 1
              ? `Lancer ${tasks.length} sous-agents`
              : 'Lancer un sous-agent',
          summary: (preview || 'Exécution en cours').slice(0, 120),
        };
      }
      if (mcp.tool === 'update_task') {
        const tid = str(input['taskId']);
        const st = str(input['status']);
        const note = str(input['note']);
        return {
          kind: 'mcp',
          server: 'Orchestrateur',
          title: 'Mettre à jour tâche',
          summary: [tid ? `[${tid}]` : '', st, note].filter(Boolean).join(' · ').slice(0, 120),
        };
      }
      if (mcp.tool === 'list_workers') {
        return {
          kind: 'mcp',
          server: 'Orchestrateur',
          title: 'Modèles ouvriers',
          summary: 'Liste des modèles disponibles',
        };
      }
      if (mcp.tool === 'get_run_detail') {
        return {
          kind: 'mcp',
          server: 'Orchestrateur',
          title: 'Inspecter un rapport',
          summary: str(input['runId']),
        };
      }
    }
    const first = Object.values(input).find((v) => typeof v === 'string') as string | undefined;
    return {
      kind: 'mcp',
      title: mcp.tool,
      server: mcp.server,
      summary: (first ?? '').split('\n')[0]?.slice(0, 120) ?? '',
    };
  }
  const file = str(input['file_path']) || str(input['path']) || str(input['notebook_path']);
  const rel = file ? relativePath(cwd, file) : '';
  switch (name) {
    case 'Bash':
      return {
        kind: 'bash',
        title: 'Bash',
        summary: (str(input['description']) || str(input['command'])).split('\n')[0] ?? '',
      };
    case 'Read':
      return { kind: 'read', title: 'Read', summary: rel, filePath: rel };
    case 'Write':
      return {
        kind: 'write',
        title: 'Write',
        summary: rel,
        filePath: rel,
        stats: { added: lines(str(input['content'])).length, removed: 0 },
      };
    case 'Edit':
      return {
        kind: 'edit',
        title: 'Edit',
        summary: rel,
        filePath: rel,
        stats: diffStats(str(input['old_string']), str(input['new_string'])),
      };
    case 'MultiEdit': {
      const edits = Array.isArray(input['edits'])
        ? (input['edits'] as Array<Record<string, unknown>>)
        : [];
      const total = edits.reduce<DiffStats>(
        (acc, e) => {
          const d = diffStats(str(e['old_string']), str(e['new_string']));
          return { added: acc.added + d.added, removed: acc.removed + d.removed };
        },
        { added: 0, removed: 0 },
      );
      return { kind: 'edit', title: 'MultiEdit', summary: rel, filePath: rel, stats: total };
    }
    case 'TodoWrite':
      return { kind: 'todo', title: 'TodoWrite', summary: 'Liste de tâches mise à jour' };
    default: {
      const first = Object.values(input).find((v) => typeof v === 'string') as string | undefined;
      return {
        kind: 'other',
        title: name,
        summary: (first ?? '').split('\n')[0]?.slice(0, 120) ?? '',
      };
    }
  }
}

export interface TurnSummary {
  files: number;
  added: number;
  removed: number;
}

/** Synthèse des modifications d'une série d'appels d'outils (fichiers touchés, +/−). */
export function summarizeChanges(items: readonly ToolItem[], cwd = ''): TurnSummary {
  const files = new Set<string>();
  let added = 0;
  let removed = 0;
  for (const it of items) {
    const d = describeTool(it, cwd);
    if (!d.stats || !it.result || it.result.isError) continue; // seulement les éditions réussies
    files.add(d.filePath ?? it.id);
    added += d.stats.added;
    removed += d.stats.removed;
  }
  return { files: files.size, added, removed };
}

export type CodeEntry =
  { type: 'item'; item: TranscriptItem } | { type: 'summary'; key: string; summary: TurnSummary };

/** Insère, à la fin de chaque tour, une ligne de synthèse « N fichiers modifiés +a −b » (s'il y a eu des éditions). */
export function withSummaries(items: readonly TranscriptItem[], cwd = ''): CodeEntry[] {
  const out: CodeEntry[] = [];
  let tools: ToolItem[] = [];
  const flush = (key: string) => {
    const summary = summarizeChanges(tools, cwd);
    if (summary.files > 0) out.push({ type: 'summary', key, summary });
    tools = [];
  };
  for (const item of items) {
    if (item.kind === 'user') flush(`before-${item.seq}`);
    out.push({ type: 'item', item });
    if (item.kind === 'tool') tools.push(item);
  }
  flush('end');
  return out;
}

/** Dernière liste de tâches de l'agent (événement `plan.update`). */
export function latestTodos(events: ReadonlyArray<{ type: string }>): Array<{
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
  activeForm?: string;
}> {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i] as {
      type: string;
      items?: Array<{
        content: string;
        status: 'pending' | 'in_progress' | 'completed';
        activeForm?: string;
      }>;
    };
    if (e.type === 'plan.update' && e.items) return e.items;
  }
  return [];
}
