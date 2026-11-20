import type { PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * « Toujours autoriser » reste limité à CETTE session et à CET outil, jamais global.
 * Les suggestions du SDK peuvent cibler `localSettings`/`userSettings` (persistant, hors session), ajouter
 * des dossiers ou changer le mode : on ne garde que les règles `allow` de l'outil demandé, avec la
 * destination forcée à `session`. Sans règle exploitable, on crée la règle de l'outil seul.
 */
export function sanitizeSuggestions(
  tool: string,
  suggestions: readonly unknown[],
): PermissionUpdate[] {
  const out: PermissionUpdate[] = [];
  for (const s of suggestions) {
    if (
      !isObj(s) ||
      s['type'] !== 'addRules' ||
      s['behavior'] !== 'allow' ||
      !Array.isArray(s['rules'])
    )
      continue;
    const rules = s['rules'].filter(
      (r): r is { toolName: string; ruleContent?: string } => isObj(r) && r['toolName'] === tool,
    );
    if (rules.length === 0) continue;
    out.push({ type: 'addRules', behavior: 'allow', destination: 'session', rules });
  }
  if (out.length === 0)
    out.push({
      type: 'addRules',
      behavior: 'allow',
      destination: 'session',
      rules: [{ toolName: tool }],
    });
  return out;
}
