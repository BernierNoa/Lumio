import type { AgentEvent, ArtifactInfo } from '@lumio/protocol';
import { describe, expect, it } from 'vitest';
import { ArtifactsController } from '../src/renderer/src/artifacts/artifacts-controller';
import { buildTranscript } from '../src/renderer/src/chat/transcript';
import type { CoreClient } from '../src/renderer/src/core/client';
import type { ChatStore } from '../src/renderer/src/store';

const info = (over: Partial<ArtifactInfo> = {}): ArtifactInfo => ({
  id: 'a1',
  sessionId: 's1',
  title: 'Page',
  kind: 'html',
  version: 1,
  shared: false,
  sharePath: null,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

const ev = (
  seq: number,
  action: 'created' | 'updated' | 'deleted',
  artifact: ArtifactInfo,
): AgentEvent =>
  ({ type: 'artifact.updated', sessionId: 's1', seq, ts: seq, action, artifact }) as AgentEvent;

describe('artéfacts dans le transcript', () => {
  it('une seule carte par artéfact, mise à jour sur place quand il est itéré', () => {
    const items = buildTranscript([
      { type: 'message.user', sessionId: 's1', seq: 1, ts: 1, text: 'fais une page' },
      ev(2, 'created', info()),
      ev(3, 'updated', info({ version: 2, updatedAt: 9 })),
    ]);
    expect(items).toHaveLength(2);
    expect(items[1]).toMatchObject({
      kind: 'artifact',
      action: 'updated',
      artifact: { id: 'a1', version: 2 },
    });
  });

  it('retire la carte quand l’artéfact est supprimé', () => {
    const items = buildTranscript([
      { type: 'message.user', sessionId: 's1', seq: 1, ts: 1, text: 'fais une page' },
      ev(2, 'created', info()),
      ev(3, 'deleted', info()),
    ]);
    expect(items).toEqual([{ kind: 'user', seq: 1, text: 'fais une page' }]);
  });
});

describe('lien de partage des artéfacts', () => {
  it('préfixe le chemin avec l’adresse du cœur (sous-chemin web compris)', () => {
    const client = { httpBase: 'https://exemple.fr/lumio/' } as CoreClient;
    const c = new ArtifactsController(client, {} as ChatStore);
    expect(c.shareUrl({ sharePath: '/a/abc' })).toBe('https://exemple.fr/lumio/a/abc');
    expect(c.shareUrl({ sharePath: null })).toBeNull();
    expect(c.shareUrl(null)).toBeNull();
  });
});
