import type { SessionInfo } from '@lumio/protocol';

/** Nombre maximal de volets de code affichés côte à côte. */
export const MAX_CODE_PANES = 3;

/** Largeur minimale (px) d'un volet de code pour rester lisible. */
export const MIN_PANE_WIDTH_PX = 340;

export interface CodePane {
  id: string;
  /** Identifiants de sessions uniques dans tout l'espace de travail, dans l'ordre des onglets. */
  tabs: string[];
  /** Onglet affiché dans ce volet (`null` si le volet est vide). */
  activeSessionId: string | null;
}

export interface CodeWorkspace {
  /** Toujours au moins 1 volet et au plus `MAX_CODE_PANES`. */
  panes: CodePane[];
  /** Volet qui reçoit le focus, `Échap`, et pilote `BottomPanel` / `TodoPanel` / `selectedCodeId`. */
  activePaneId: string;
  /** Parts relatives de largeur de chaque volet (somme = 1, même longueur que `panes`). */
  ratios: number[];
}

export function equalRatios(count: number): number[] {
  const n = Math.max(1, count);
  return Array.from({ length: n }, () => 1 / n);
}

export function normalizeRatios(ratios: readonly number[], count: number): number[] {
  if (count <= 0) return [1];
  if (ratios.length !== count) return equalRatios(count);
  const valid = ratios.map((r) => (typeof r === 'number' && Number.isFinite(r) && r > 0 ? r : 0));
  const sum = valid.reduce((a, b) => a + b, 0);
  if (sum <= 0) return equalRatios(count);
  return valid.map((r) => r / sum);
}

function nextPaneId(panes: readonly CodePane[]): string {
  const used = new Set(panes.map((p) => p.id));
  for (let i = 1; ; i++) {
    const id = `p${i}`;
    if (!used.has(id)) return id;
  }
}

export function createEmptyWorkspace(): CodeWorkspace {
  return {
    panes: [{ id: 'p1', tabs: [], activeSessionId: null }],
    activePaneId: 'p1',
    ratios: [1],
  };
}

export function activeCodePane(ws: CodeWorkspace): CodePane {
  return ws.panes.find((p) => p.id === ws.activePaneId) ?? ws.panes[0]!;
}

/** Session active du volet actif : source de vérité pour `selectedCodeId`. */
export function activeCodeSessionId(ws: CodeWorkspace): string | null {
  return activeCodePane(ws).activeSessionId;
}

/** Toutes les sessions actuellement affichées à l'écran (une par volet non vide). */
export function visibleCodeSessionIds(ws: CodeWorkspace): Set<string> {
  const out = new Set<string>();
  for (const p of ws.panes) {
    if (p.activeSessionId) out.add(p.activeSessionId);
  }
  return out;
}

export function findSessionPane(ws: CodeWorkspace, sessionId: string): CodePane | undefined {
  return ws.panes.find((p) => p.tabs.includes(sessionId));
}

/**
 * Ouvre une session de code :
 * - `mode: 'tab'` (défaut) : focalise l'onglet s'il est déjà ouvert (sauf `targetPaneId` explicite),
 *   sinon l'ajoute comme nouvel onglet du volet cible (ou actif).
 * - `mode: 'split'` : affiche la session côte à côte (réutilise un volet vide, ouvre un nouveau volet
 *   jusqu'à `MAX_CODE_PANES`, ou bascule dans le volet voisin si le maximum est atteint).
 */
export function openInWorkspace(
  ws: CodeWorkspace,
  sessionId: string,
  opts: { mode?: 'tab' | 'split'; targetPaneId?: string } = {},
): CodeWorkspace {
  const mode = opts.mode ?? 'tab';
  const existing = findSessionPane(ws, sessionId);

  if (mode === 'tab') {
    const explicitTarget =
      opts.targetPaneId && ws.panes.some((p) => p.id === opts.targetPaneId)
        ? opts.targetPaneId
        : undefined;
    if (existing && (!explicitTarget || explicitTarget === existing.id)) {
      if (ws.activePaneId === existing.id && existing.activeSessionId === sessionId) return ws;
      return {
        ...ws,
        activePaneId: existing.id,
        panes: ws.panes.map((p) =>
          p.id === existing.id ? { ...p, activeSessionId: sessionId } : p,
        ),
      };
    }
    const targetId = explicitTarget ?? activeCodePane(ws).id;
    if (existing) {
      return moveTabInWorkspace(ws, sessionId, existing.id, targetId);
    }
    return {
      ...ws,
      activePaneId: targetId,
      panes: ws.panes.map((p) =>
        p.id === targetId
          ? { ...p, tabs: [...p.tabs, sessionId], activeSessionId: sessionId }
          : p,
      ),
    };
  }

  // mode === 'split'
  const active = activeCodePane(ws);
  if (existing) {
    // Déjà dans un autre volet : on le focalise directement.
    if (existing.id !== active.id) {
      return {
        ...ws,
        activePaneId: existing.id,
        panes: ws.panes.map((p) =>
          p.id === existing.id ? { ...p, activeSessionId: sessionId } : p,
        ),
      };
    }
    // Seul onglet du volet actif : rien à détacher, on reste dessus.
    if (existing.tabs.length <= 1) {
      return {
        ...ws,
        activePaneId: existing.id,
        panes: ws.panes.map((p) =>
          p.id === existing.id ? { ...p, activeSessionId: sessionId } : p,
        ),
      };
    }
    // Détache cet onglet vers un nouveau volet (ou le voisin si MAX_CODE_PANES atteint).
    const activeIdx = ws.panes.findIndex((p) => p.id === active.id);
    if (ws.panes.length < MAX_CODE_PANES) {
      const remaining = existing.tabs.filter((id) => id !== sessionId);
      const removedAt = existing.tabs.indexOf(sessionId);
      const fallbackActive =
        existing.activeSessionId === sessionId
          ? (remaining[Math.min(removedAt, remaining.length - 1)] ?? null)
          : existing.activeSessionId;
      const newId = nextPaneId(ws.panes);
      const nextPanes = [...ws.panes];
      nextPanes[activeIdx] = { ...existing, tabs: remaining, activeSessionId: fallbackActive };
      nextPanes.splice(activeIdx + 1, 0, {
        id: newId,
        tabs: [sessionId],
        activeSessionId: sessionId,
      });
      return {
        panes: nextPanes,
        activePaneId: newId,
        ratios: equalRatios(nextPanes.length),
      };
    }
    const neighbor = ws.panes[(activeIdx + 1) % ws.panes.length]!;
    return moveTabInWorkspace(ws, sessionId, existing.id, neighbor.id);
  }

  // Session pas encore ouverte : réutilise un volet vide s'il y en a un (ex. premier volet vide ou split vide).
  const emptyPane = ws.panes.find((p) => p.tabs.length === 0);
  if (emptyPane) {
    return {
      ...ws,
      activePaneId: emptyPane.id,
      panes: ws.panes.map((p) =>
        p.id === emptyPane.id ? { ...p, tabs: [sessionId], activeSessionId: sessionId } : p,
      ),
    };
  }

  const activeIdx = ws.panes.findIndex((p) => p.id === active.id);
  if (ws.panes.length < MAX_CODE_PANES) {
    const newId = nextPaneId(ws.panes);
    const nextPanes = [...ws.panes];
    nextPanes.splice(activeIdx + 1, 0, {
      id: newId,
      tabs: [sessionId],
      activeSessionId: sessionId,
    });
    return {
      panes: nextPanes,
      activePaneId: newId,
      ratios: equalRatios(nextPanes.length),
    };
  }

  // Maximum atteint : ouvre dans le volet voisin.
  const neighbor = ws.panes[(activeIdx + 1) % ws.panes.length]!;
  return {
    ...ws,
    activePaneId: neighbor.id,
    panes: ws.panes.map((p) =>
      p.id === neighbor.id
        ? { ...p, tabs: [...p.tabs, sessionId], activeSessionId: sessionId }
        : p,
    ),
  };
}

/** Désélectionne la session active du volet actif (utilisé par `selectCode(null)`). */
export function deselectActivePane(ws: CodeWorkspace): CodeWorkspace {
  const active = activeCodePane(ws);
  if (active.activeSessionId === null) return ws;
  return {
    ...ws,
    panes: ws.panes.map((p) => (p.id === active.id ? { ...p, activeSessionId: null } : p)),
  };
}

/** Ouvre un nouveau volet vide à droite du volet actif (si `< MAX_CODE_PANES`). */
export function splitEmptyPane(ws: CodeWorkspace): CodeWorkspace {
  const existingEmpty = ws.panes.find((p) => p.tabs.length === 0);
  if (existingEmpty) {
    return ws.activePaneId === existingEmpty.id ? ws : { ...ws, activePaneId: existingEmpty.id };
  }
  if (ws.panes.length >= MAX_CODE_PANES) return ws;
  const activeIdx = Math.max(
    0,
    ws.panes.findIndex((p) => p.id === ws.activePaneId),
  );
  const newId = nextPaneId(ws.panes);
  const nextPanes = [...ws.panes];
  nextPanes.splice(activeIdx + 1, 0, { id: newId, tabs: [], activeSessionId: null });
  return {
    panes: nextPanes,
    activePaneId: newId,
    ratios: equalRatios(nextPanes.length),
  };
}

export function focusPaneInWorkspace(ws: CodeWorkspace, paneId: string): CodeWorkspace {
  if (ws.activePaneId === paneId || !ws.panes.some((p) => p.id === paneId)) return ws;
  return { ...ws, activePaneId: paneId };
}

export function closeTabInWorkspace(
  ws: CodeWorkspace,
  paneId: string,
  sessionId: string,
): CodeWorkspace {
  const paneIdx = ws.panes.findIndex((p) => p.id === paneId);
  if (paneIdx === -1) return ws;
  const pane = ws.panes[paneIdx]!;
  const tabIdx = pane.tabs.indexOf(sessionId);
  if (tabIdx === -1) return ws;

  const nextTabs = pane.tabs.filter((id) => id !== sessionId);
  if (nextTabs.length === 0) {
    if (ws.panes.length > 1) {
      const nextPanes = ws.panes.filter((p) => p.id !== paneId);
      const nextActivePaneId =
        ws.activePaneId === paneId
          ? nextPanes[Math.min(paneIdx, nextPanes.length - 1)]!.id
          : ws.activePaneId;
      return {
        panes: nextPanes,
        activePaneId: nextActivePaneId,
        ratios: equalRatios(nextPanes.length),
      };
    }
    return {
      ...ws,
      panes: [{ ...pane, tabs: [], activeSessionId: null }],
    };
  }

  const nextActiveSessionId =
    pane.activeSessionId === sessionId
      ? (nextTabs[Math.min(tabIdx, nextTabs.length - 1)] ?? null)
      : pane.activeSessionId;

  return {
    ...ws,
    panes: ws.panes.map((p) =>
      p.id === paneId ? { ...p, tabs: nextTabs, activeSessionId: nextActiveSessionId } : p,
    ),
  };
}

export function closePaneInWorkspace(ws: CodeWorkspace, paneId: string): CodeWorkspace {
  const paneIdx = ws.panes.findIndex((p) => p.id === paneId);
  if (paneIdx === -1) return ws;
  if (ws.panes.length <= 1) {
    return {
      ...ws,
      panes: [{ id: ws.panes[0]!.id, tabs: [], activeSessionId: null }],
      ratios: [1],
    };
  }
  const nextPanes = ws.panes.filter((p) => p.id !== paneId);
  const nextActivePaneId =
    ws.activePaneId === paneId
      ? nextPanes[Math.min(paneIdx, nextPanes.length - 1)]!.id
      : ws.activePaneId;
  return {
    panes: nextPanes,
    activePaneId: nextActivePaneId,
    ratios: equalRatios(nextPanes.length),
  };
}

/** Passe à l'onglet suivant (+1) ou précédent (-1) dans le volet actif. */
export function cycleTabInWorkspace(ws: CodeWorkspace, delta: 1 | -1): CodeWorkspace {
  const pane = activeCodePane(ws);
  if (pane.tabs.length <= 1) return ws;
  const curIdx = pane.activeSessionId ? pane.tabs.indexOf(pane.activeSessionId) : -1;
  const nextIdx =
    curIdx === -1 ? 0 : (curIdx + delta + pane.tabs.length) % pane.tabs.length;
  const nextId = pane.tabs[nextIdx] ?? null;
  if (nextId === pane.activeSessionId) return ws;
  return {
    ...ws,
    panes: ws.panes.map((p) => (p.id === pane.id ? { ...p, activeSessionId: nextId } : p)),
  };
}

/** Déplace un onglet dans le même volet (réordonnancement) ou vers un autre volet. */
export function moveTabInWorkspace(
  ws: CodeWorkspace,
  sessionId: string,
  fromPaneId: string,
  toPaneId: string,
  toIndex?: number,
): CodeWorkspace {
  const fromIdx = ws.panes.findIndex((p) => p.id === fromPaneId);
  const toIdx = ws.panes.findIndex((p) => p.id === toPaneId);
  if (fromIdx === -1 || toIdx === -1) return ws;
  const fromPane = ws.panes[fromIdx]!;
  const oldTabIdx = fromPane.tabs.indexOf(sessionId);
  if (oldTabIdx === -1) return ws;

  if (fromPaneId === toPaneId) {
    const without = fromPane.tabs.filter((id) => id !== sessionId);
    const insertAt =
      toIndex === undefined ? without.length : Math.max(0, Math.min(toIndex, without.length));
    const reordered = [...without];
    reordered.splice(insertAt, 0, sessionId);
    return {
      ...ws,
      activePaneId: toPaneId,
      panes: ws.panes.map((p) =>
        p.id === toPaneId ? { ...p, tabs: reordered, activeSessionId: sessionId } : p,
      ),
    };
  }

  const fromTabs = fromPane.tabs.filter((id) => id !== sessionId);
  const fromNextActive =
    fromPane.activeSessionId === sessionId
      ? (fromTabs[Math.min(oldTabIdx, fromTabs.length - 1)] ?? null)
      : fromPane.activeSessionId;

  const toPane = ws.panes[toIdx]!;
  const toTabsBase = toPane.tabs.filter((id) => id !== sessionId);
  const insertAt =
    toIndex === undefined
      ? toTabsBase.length
      : Math.max(0, Math.min(toIndex, toTabsBase.length));
  const toTabs = [...toTabsBase];
  toTabs.splice(insertAt, 0, sessionId);

  const updated = ws.panes.map((p) => {
    if (p.id === fromPaneId) return { ...p, tabs: fromTabs, activeSessionId: fromNextActive };
    if (p.id === toPaneId) return { ...p, tabs: toTabs, activeSessionId: sessionId };
    return p;
  });

  // Si le volet source est devenu vide, on le ferme automatiquement.
  const collapsed = updated.filter((p) => p.id !== fromPaneId || p.tabs.length > 0);
  const nextPanes = collapsed.length > 0 ? collapsed : updated;
  return {
    panes: nextPanes,
    activePaneId: toPaneId,
    ratios:
      nextPanes.length === ws.panes.length ? ws.ratios : equalRatios(nextPanes.length),
  };
}

/**
 * Remplace `oldId` par `newId` à la même position d'onglet dans le même volet
 * (indispensable quand `switchCodeProvider` recrée une session vierge avant le 1er message).
 */
export function replaceSessionInWorkspace(
  ws: CodeWorkspace,
  oldId: string,
  newId: string,
): CodeWorkspace {
  if (oldId === newId) return ws;
  const oldPane = findSessionPane(ws, oldId);
  if (!oldPane) return openInWorkspace(ws, newId, { mode: 'tab' });

  const nextPanes = ws.panes.map((p) => {
    if (p.id === oldPane.id) {
      const tabs = p.tabs
        .filter((id) => id !== newId)
        .map((id) => (id === oldId ? newId : id));
      return {
        ...p,
        tabs,
        activeSessionId: p.activeSessionId === oldId ? newId : p.activeSessionId,
      };
    }
    // Si `newId` venait d'être ouvert ailleurs, on évite le doublon.
    if (p.tabs.includes(newId)) {
      const tabs = p.tabs.filter((id) => id !== newId);
      const activeSessionId =
        p.activeSessionId === newId ? (tabs[0] ?? null) : p.activeSessionId;
      return { ...p, tabs, activeSessionId };
    }
    return p;
  });

  const nonEmpty = nextPanes.filter((p) => p.tabs.length > 0 || p.id === oldPane.id);
  return {
    panes: nonEmpty,
    activePaneId: nonEmpty.some((p) => p.id === ws.activePaneId) ? ws.activePaneId : oldPane.id,
    ratios: nonEmpty.length === ws.panes.length ? ws.ratios : equalRatios(nonEmpty.length),
  };
}

/** Purge toute session absente ou non-code (après `session.list` ou `session.removed`). */
export function pruneWorkspace(
  ws: CodeWorkspace,
  validSessions: Record<string, Pick<SessionInfo, 'id' | 'kind'>>,
): CodeWorkspace {
  const isValid = (id: string) => validSessions[id]?.kind === 'code';
  let changed = false;

  const cleaned: CodePane[] = ws.panes.map((p) => {
    const tabs = p.tabs.filter(isValid);
    let activeSessionId =
      p.activeSessionId && tabs.includes(p.activeSessionId)
        ? p.activeSessionId
        : (tabs.at(-1) ?? null);
    if (tabs.length === 0) activeSessionId = null;
    if (tabs.length !== p.tabs.length || activeSessionId !== p.activeSessionId) changed = true;
    return { ...p, tabs, activeSessionId };
  });

  // Ferme les volets devenus vides tant qu'il reste au moins un volet (garde un volet vide s'il était seul).
  const nonEmpty = cleaned.filter((p) => p.tabs.length > 0);
  const nextPanes = nonEmpty.length > 0 ? nonEmpty : [cleaned[0] ?? { id: 'p1', tabs: [], activeSessionId: null }];
  if (nextPanes.length !== ws.panes.length) changed = true;

  const nextActivePaneId = nextPanes.some((p) => p.id === ws.activePaneId)
    ? ws.activePaneId
    : nextPanes[0]!.id;
  if (nextActivePaneId !== ws.activePaneId) changed = true;

  if (!changed) return ws;
  return {
    panes: nextPanes,
    activePaneId: nextActivePaneId,
    ratios: nextPanes.length === ws.panes.length ? ws.ratios : equalRatios(nextPanes.length),
  };
}

/** Ajuste deux volets adjacents autour de la poignée `dividerIndex` tout en garantissant `minRatio`. */
export function resizeAdjacentPanes(
  ratios: readonly number[],
  dividerIndex: number,
  deltaRatio: number,
  minRatio: number,
): number[] {
  if (dividerIndex < 0 || dividerIndex >= ratios.length - 1) return [...ratios];
  const left = ratios[dividerIndex]!;
  const right = ratios[dividerIndex + 1]!;
  const pairSum = left + right;
  const floor = Math.min(Math.max(0.05, minRatio), pairSum / 2);
  const nextLeft = Math.min(Math.max(left + deltaRatio, floor), pairSum - floor);
  const nextRight = pairSum - nextLeft;
  const out = [...ratios];
  out[dividerIndex] = nextLeft;
  out[dividerIndex + 1] = nextRight;
  return normalizeRatios(out, out.length);
}

// ───────── persistance locale (par machine) ─────────

const storageKey = (machineId: string | null) =>
  machineId ? `lumio.code.workspace.${machineId}` : 'lumio.code.workspace';

export function loadCodeWorkspace(machineId: string | null = null): CodeWorkspace {
  try {
    const raw = localStorage.getItem(storageKey(machineId));
    if (!raw) return createEmptyWorkspace();
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!Array.isArray(parsed['panes']) || parsed['panes'].length === 0) {
      return createEmptyWorkspace();
    }
    const seenSessions = new Set<string>();
    const seenPanes = new Set<string>();
    const panes: CodePane[] = [];
    for (const item of parsed['panes'].slice(0, MAX_CODE_PANES)) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const rawId = typeof obj['id'] === 'string' && obj['id'].trim() ? obj['id'].trim() : '';
      const id = rawId && !seenPanes.has(rawId) ? rawId : nextPaneId(panes);
      seenPanes.add(id);
      const rawTabs = Array.isArray(obj['tabs']) ? obj['tabs'] : [];
      const tabs: string[] = [];
      for (const t of rawTabs) {
        if (typeof t === 'string' && t && !seenSessions.has(t)) {
          seenSessions.add(t);
          tabs.push(t);
        }
      }
      const rawActive = typeof obj['activeSessionId'] === 'string' ? obj['activeSessionId'] : null;
      const activeSessionId =
        rawActive && tabs.includes(rawActive) ? rawActive : (tabs.at(-1) ?? null);
      panes.push({ id, tabs, activeSessionId });
    }
    if (panes.length === 0) return createEmptyWorkspace();
    const rawActivePane = typeof parsed['activePaneId'] === 'string' ? parsed['activePaneId'] : '';
    const activePaneId = panes.some((p) => p.id === rawActivePane) ? rawActivePane : panes[0]!.id;
    const rawRatios = Array.isArray(parsed['ratios'])
      ? parsed['ratios'].filter((r): r is number => typeof r === 'number')
      : [];
    return {
      panes,
      activePaneId,
      ratios: normalizeRatios(rawRatios, panes.length),
    };
  } catch {
    return createEmptyWorkspace();
  }
}

export function saveCodeWorkspace(machineId: string | null, ws: CodeWorkspace): void {
  try {
    localStorage.setItem(storageKey(machineId), JSON.stringify(ws));
  } catch {
    /* stockage indisponible : l'espace de travail reste valable pour la session en cours */
  }
}
