import { useState } from 'react';
import { Tabs } from '@lumio/ui';
import { setMobilePane } from '../shell/mobile';
import { SkillsView } from '../skills/SkillsView';
import { McpView } from './McpView';

export type McpSkillsTab = 'mcp' | 'skills';

/** Onglet unifié MCP & Skills : regroupe le registre MCP et les skills Claude Code sous deux sous-onglets. */
export function McpSkillsView() {
  const [tab, setTab] = useState<McpSkillsTab>('mcp');

  const handleTabChange = (next: string) => {
    const value = next as McpSkillsTab;
    if (value === 'skills') {
      setMobilePane('tools', 'list');
    }
    setTab(value);
  };

  return (
    <div className="studio-pane flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex h-12 shrink-0 items-center border-b border-line/70 bg-panel/60 px-4">
        <Tabs
          label="MCP et Skills"
          value={tab}
          onChange={handleTabChange}
          items={[
            { id: 'mcp', label: 'MCP' },
            { id: 'skills', label: 'Skills' },
          ]}
        />
      </div>
      <div className="flex min-h-0 min-w-0 flex-1">
        {tab === 'mcp' ? <McpView /> : <SkillsView />}
      </div>
    </div>
  );
}
