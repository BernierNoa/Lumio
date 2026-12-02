import type { AppSettings, ClaudeCheck, CoreInfo, CoreStatus } from '@lumio/protocol';

export interface DiagnosticInput {
  app: { version: string; electron: string; packaged: boolean; dataDir: string } | null;
  core: CoreInfo | null;
  coreStatus: CoreStatus | null;
  link: string;
  settings: AppSettings;
  claude: ClaudeCheck | null;
  platform: string;
}

/** Masque le nom d'utilisateur dans un chemin (`C:\Users\Noa\…` → `C:\Users\<utilisateur>\…`). */
export function maskUser(p: string): string {
  return p
    .replace(/([\\/](?:Users|home)[\\/])[^\\/]+/i, '$1<utilisateur>')
    .replace(/^\/root\b/, '/<utilisateur>');
}

/**
 * Texte de diagnostic à coller dans un ticket : versions, plateforme, état, réglages. JAMAIS de secret,
 * d'identifiant, de contenu de conversation ni de chemin de projet.
 */
export function buildDiagnostic(d: DiagnosticInput): string {
  const lines = [
    'Lumio — diagnostic',
    `Lumio ${d.app?.version ?? '?'}${d.app?.packaged ? '' : ' (développement)'} · Electron ${d.app?.electron ?? '?'}`,
    `Cœur ${d.core?.version ?? '?'} · protocole ${d.core?.protocol ?? '?'} · moteur ${d.core?.engine ?? '?'} · Node ${d.core?.node ?? '?'}`,
    `Plateforme : ${d.platform}${d.core ? ` (cœur : ${d.core.platform})` : ''}`,
    `Connexion au cœur : ${d.link} · état : ${d.coreStatus?.state ?? '?'} (redémarrages : ${d.coreStatus?.restarts ?? 0})`,
    `Claude Code : ${d.claude ? `${d.claude.state}${d.claude.version ? ` ${d.claude.version}` : ''}` : 'non vérifié'}`,
    `Données : ${d.app ? maskUser(d.app.dataDir) : '?'}`,
    `Réglages : thème ${d.settings.theme} · modèle ${d.settings.defaultModel} · mode ${d.settings.defaultPermissionMode} · réglages Claude hérités ${d.settings.useClaudeSettings ? 'oui' : 'non'} · connecteurs du compte ${d.settings.includeAccountConnectors ? 'oui' : 'non'}`,
    `Contenu : ${d.core ? `${d.core.sessions} sessions · ${d.core.projects} projets · ${d.core.mcpServers} serveurs MCP` : '?'}`,
  ];
  return lines.join('\n');
}
