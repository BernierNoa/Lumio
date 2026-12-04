import type { SessionInfo } from '@lumio/protocol';
import { describe, expect, it } from 'vitest';
import { newlyWaiting } from '../src/renderer/src/code/attention';
import {
  MAX_CODE_PANES,
  activeCodeSessionId,
  closePaneInWorkspace,
  closeTabInWorkspace,
  createEmptyWorkspace,
  cycleTabInWorkspace,
  focusPaneInWorkspace,
  loadCodeWorkspace,
  moveTabInWorkspace,
  openInWorkspace,
  pruneWorkspace,
  replaceSessionInWorkspace,
  resizeAdjacentPanes,
  saveCodeWorkspace,
  splitEmptyPane,
  visibleCodeSessionIds,
} from '../src/renderer/src/code/workspace-logic';
import { createChatStore } from '../src/renderer/src/store';

const session = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
  id,
  kind: 'code',
  projectId: 'p1',
  chatProjectId: null,
  title: id,
  provider: 'claude',
  engine: 'fake',
  model: null,
  effort: null,
  permissionMode: 'default',
  cwd: '/work',
  branch: 'main',
  engineSessionId: null,
  preview: null,
  archivedAt: null,
  status: 'idle',
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

describe('workspace-logic : onglets et volets côte à côte', () => {
  it('ouvre des sessions en onglets uniques dans le volet actif', () => {
    let ws = createEmptyWorkspace();
    ws = openInWorkspace(ws, 's1');
    ws = openInWorkspace(ws, 's2');
    expect(ws.panes).toHaveLength(1);
    expect(ws.panes[0]!.tabs).toEqual(['s1', 's2']);
    expect(activeCodeSessionId(ws)).toBe('s2');

    // Rouvrir s1 ne la duplique pas et bascule dessus.
    ws = openInWorkspace(ws, 's1');
    expect(ws.panes[0]!.tabs).toEqual(['s1', 's2']);
    expect(activeCodeSessionId(ws)).toBe('s1');
  });

  it('ouvre jusqu’à 3 volets côte à côte puis réutilise le volet voisin au-delà', () => {
    let ws = createEmptyWorkspace();
    ws = openInWorkspace(ws, 's1');
    ws = openInWorkspace(ws, 's2', { mode: 'split' });
    ws = openInWorkspace(ws, 's3', { mode: 'split' });
    expect(ws.panes).toHaveLength(MAX_CODE_PANES);
    expect([...visibleCodeSessionIds(ws)]).toEqual(['s1', 's2', 's3']);
    expect(ws.ratios).toHaveLength(3);
    expect(ws.ratios.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);

    // 4e split : reste à 3 volets et ouvre s4 dans le volet voisin.
    ws = openInWorkspace(ws, 's4', { mode: 'split' });
    expect(ws.panes).toHaveLength(MAX_CODE_PANES);
    expect(activeCodeSessionId(ws)).toBe('s4');
  });

  it('détache un onglet existant vers un nouveau volet sur split', () => {
    let ws = createEmptyWorkspace();
    ws = openInWorkspace(ws, 's1');
    ws = openInWorkspace(ws, 's2');
    ws = openInWorkspace(ws, 's2', { mode: 'split' });
    expect(ws.panes).toHaveLength(2);
    expect(ws.panes[0]!.tabs).toEqual(['s1']);
    expect(ws.panes[0]!.activeSessionId).toBe('s1');
    expect(ws.panes[1]!.tabs).toEqual(['s2']);
    expect(ws.panes[1]!.activeSessionId).toBe('s2');
    expect(ws.activePaneId).toBe(ws.panes[1]!.id);
  });

  it('ferme le dernier onglet d’un volet secondaire et referme le volet automatiquement', () => {
    let ws = createEmptyWorkspace();
    ws = openInWorkspace(ws, 's1');
    ws = openInWorkspace(ws, 's2', { mode: 'split' });
    const pane2 = ws.panes[1]!.id;
    ws = closeTabInWorkspace(ws, pane2, 's2');
    expect(ws.panes).toHaveLength(1);
    expect(activeCodeSessionId(ws)).toBe('s1');
    expect(ws.ratios).toEqual([1]);

    // Fermer le dernier onglet du dernier volet laisse un volet vide.
    ws = closeTabInWorkspace(ws, ws.panes[0]!.id, 's1');
    expect(ws.panes).toHaveLength(1);
    expect(ws.panes[0]!.tabs).toEqual([]);
    expect(activeCodeSessionId(ws)).toBeNull();
  });

  it('cycle entre onglets (Ctrl+Tab / Ctrl+Maj+Tab) et déplace un onglet entre volets', () => {
    let ws = createEmptyWorkspace();
    ws = openInWorkspace(ws, 's1');
    ws = openInWorkspace(ws, 's2');
    ws = openInWorkspace(ws, 's3');
    ws = cycleTabInWorkspace(ws, 1);
    expect(activeCodeSessionId(ws)).toBe('s1');
    ws = cycleTabInWorkspace(ws, -1);
    expect(activeCodeSessionId(ws)).toBe('s3');

    ws = splitEmptyPane(ws);
    const [p1, p2] = ws.panes;
    ws = focusPaneInWorkspace(ws, p1!.id);
    expect(ws.activePaneId).toBe(p1!.id);
    ws = moveTabInWorkspace(ws, 's2', p1!.id, p2!.id);
    expect(ws.panes[0]!.tabs).toEqual(['s1', 's3']);
    expect(ws.panes[1]!.tabs).toEqual(['s2']);
    expect(ws.activePaneId).toBe(p2!.id);

    // Fermer le volet 2 remet le focus sur le volet 1.
    ws = closePaneInWorkspace(ws, p2!.id);
    expect(ws.panes).toHaveLength(1);
    expect(ws.activePaneId).toBe(p1!.id);
  });

  it('replaceSessionInWorkspace garde la position exacte lors d’un switchCodeProvider', () => {
    let ws = createEmptyWorkspace();
    ws = openInWorkspace(ws, 's1');
    ws = openInWorkspace(ws, 's2', { mode: 'split' });
    ws = openInWorkspace(ws, 's3', { mode: 'tab', targetPaneId: ws.panes[1]!.id });
    ws = replaceSessionInWorkspace(ws, 's2', 's2-codex');
    expect(ws.panes).toHaveLength(2);
    expect(ws.panes[1]!.tabs).toEqual(['s2-codex', 's3']);
  });

  it('pruneWorkspace nettoie les sessions supprimées ou non-code et replie les volets vides', () => {
    let ws = createEmptyWorkspace();
    ws = openInWorkspace(ws, 's1');
    ws = openInWorkspace(ws, 's2', { mode: 'split' });
    ws = pruneWorkspace(ws, {
      s1: session('s1'),
      chat1: session('chat1', { kind: 'chat' }),
    });
    expect(ws.panes).toHaveLength(1);
    expect(ws.panes[0]!.tabs).toEqual(['s1']);
    expect(activeCodeSessionId(ws)).toBe('s1');
  });

  it('resizeAdjacentPanes respecte la largeur minimale et conserve une somme égale à 1', () => {
    const next = resizeAdjacentPanes([0.5, 0.5], 0, 0.45, 0.25);
    expect(next[0]).toBeCloseTo(0.75, 5);
    expect(next[1]).toBeCloseTo(0.25, 5);
    expect(next[0]! + next[1]!).toBeCloseTo(1, 5);
  });

  it('persiste et valide la structure depuis localStorage (sans doublons ni dépassement)', () => {
    const mem = new Map<string, string>();
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => mem.set(k, v),
        removeItem: (k: string) => mem.delete(k),
      },
    });
    try {
      let ws = createEmptyWorkspace();
      ws = openInWorkspace(ws, 's1');
      ws = openInWorkspace(ws, 's2', { mode: 'split' });
      saveCodeWorkspace('vps-1', ws);
      const restored = loadCodeWorkspace('vps-1');
      expect(restored.panes.map((p) => p.tabs)).toEqual([['s1'], ['s2']]);
      expect(loadCodeWorkspace(null).panes[0]!.tabs).toEqual([]); // isolé par machine

      // Données corrompues / doublons / > MAX_CODE_PANES
      mem.set(
        'lumio.code.workspace',
        JSON.stringify({
          panes: [
            { id: 'p1', tabs: ['a', 'b'], activeSessionId: 'b' },
            { id: 'p2', tabs: ['b', 'c'], activeSessionId: 'b' },
            { id: 'p3', tabs: ['d'], activeSessionId: 'd' },
            { id: 'p4', tabs: ['e'], activeSessionId: 'e' },
          ],
          activePaneId: 'p2',
          ratios: [1, 1, 1, 1],
        }),
      );
      const clean = loadCodeWorkspace(null);
      expect(clean.panes).toHaveLength(MAX_CODE_PANES);
      expect(clean.panes[1]!.tabs).toEqual(['c']); // 'b' dédupliqué
      expect(clean.panes[1]!.activeSessionId).toBe('c');
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: prevStorage,
      });
    }
  });
});

describe('store + attention : multi-volets côte à côte', () => {
  it('synchronise selectedCodeId sur le volet actif et gère attention sur tous les volets visibles', () => {
    const store = createChatStore();
    store.actions.setSessions([
      session('a', { status: 'waiting' }),
      session('b', { status: 'waiting' }),
      session('c', { status: 'waiting' }),
    ]);
    store.actions.setAttention('a', true);
    store.actions.setAttention('b', true);
    store.actions.setAttention('c', true);

    store.actions.openCodeSession('a', 'tab');
    store.actions.openCodeSession('b', 'split');
    expect(store.getState().selectedCodeId).toBe('b');
    // a et b sont visibles côte à côte : leurs alertes sont effacées, pas celle de c.
    expect(store.getState().attention['a']).toBeUndefined();
    expect(store.getState().attention['b']).toBeUndefined();
    expect(store.getState().attention['c']).toBe(true);

    // Changer de volet actif met à jour selectedCodeId.
    const pane1 = store.getState().codeWorkspace.panes[0]!.id;
    store.actions.focusCodePane(pane1);
    expect(store.getState().selectedCodeId).toBe('a');

    // Ouvrir c dans le volet 1 masque a (qui attend encore) → a retrouve son alerte, c perd la sienne.
    store.actions.openCodeSession('c', 'tab', pane1);
    expect(store.getState().attention['a']).toBe(true);
    expect(store.getState().attention['c']).toBeUndefined();
  });

  it('conserve les brouillons par session et les nettoie à la suppression', () => {
    const store = createChatStore();
    store.actions.setSessions([session('a'), session('b')]);
    store.actions.setCodeDraft('a', 'brouillon A');
    store.actions.setCodeDraft('b', 'brouillon B');
    expect(store.getState().codeDrafts).toEqual({ a: 'brouillon A', b: 'brouillon B' });
    store.actions.removeSession('a');
    expect(store.getState().codeDrafts).toEqual({ b: 'brouillon B' });
    store.actions.setCodeDraft('b', '');
    expect(store.getState().codeDrafts).toEqual({});
  });

  it('newlyWaiting ignore toutes les sessions visibles côte à côte et notifie celles hors écran', () => {
    const prev = { a: session('a'), b: session('b'), c: session('c') };
    const next = {
      a: session('a', { status: 'waiting' }),
      b: session('b', { status: 'waiting' }),
      c: session('c', { status: 'waiting' }),
    };
    const visibleCodeIds = new Set(['a', 'b']);
    expect(
      newlyWaiting(prev, next, { visibleCodeIds, onCodeTab: true, windowFocused: true }).map(
        (s) => s.id,
      ),
    ).toEqual(['c']);
    expect(
      newlyWaiting(prev, next, { visibleCodeIds, onCodeTab: true, windowFocused: false }).map(
        (s) => s.id,
      ),
    ).toEqual(['a', 'b', 'c']);
  });
});
