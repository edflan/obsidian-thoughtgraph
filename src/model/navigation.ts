import {
  BADGE_DEFAULT_H,
  BADGE_DEFAULT_W,
  CARD_DEFAULT_H,
  CARD_DEFAULT_W,
  type BodySize,
  type ChainDirection,
  type EdgeType,
  type GraphNode,
  type NegationState,
  type SpatialDirection,
  type ThoughtGraphData,
  type VisibleBody,
} from '../types';
import { computeNegationState } from './negation';

export interface ChainMemory {
  parentMemory: Map<string, string>;
  childMemory: Map<string, string>;
}

export function createChainMemory(): ChainMemory {
  return {
    parentMemory: new Map<string, string>(),
    childMemory: new Map<string, string>(),
  };
}

export function getVisibleBodies(
  graph: ThoughtGraphData,
  negationState?: NegationState,
  nodeSizes?: ReadonlyMap<string, BodySize>
): VisibleBody[] {
  const neg = negationState ?? computeNegationState(graph);
  const nodeById = new Map<string, GraphNode>(graph.nodes.map((n) => [n.id, n]));
  const bodies: VisibleBody[] = [];

  for (const n of graph.nodes) {
    if (neg.hiddenNodes.has(n.id)) continue;
    const key = `node:${n.id}`;
    const sz = nodeSizes?.get(key) ?? { w: CARD_DEFAULT_W, h: CARD_DEFAULT_H };
    bodies.push({
      kind: 'node',
      id: n.id,
      key,
      x: n.x,
      y: n.y,
      w: sz.w,
      h: sz.h,
      node: n,
    });
  }

  for (const b of neg.collapsedBadges) {
    const n = nodeById.get(b.rootId);
    if (!n) continue;
    const key = `badge:${b.rootId}`;
    const sz = nodeSizes?.get(key) ?? { w: BADGE_DEFAULT_W, h: BADGE_DEFAULT_H };
    bodies.push({
      kind: 'badge',
      id: b.rootId,
      key,
      x: n.x,
      y: n.y,
      w: sz.w,
      h: sz.h,
      node: n,
      hiddenIds: b.hiddenIds,
    });
  }

  return bodies;
}

export interface VisibleGraphAdjacency {
  bodies: VisibleBody[];
  byKey: Map<string, VisibleBody>;
  resolveKey: (nodeId: string) => string | null;
  outByType: Record<EdgeType, Map<string, string[]>>;
  inByType: Record<EdgeType, Map<string, string[]>>;
}

export function buildVisibleGraphAdjacency(
  graph: ThoughtGraphData,
  negationState?: NegationState,
  nodeSizes?: ReadonlyMap<string, BodySize>
): VisibleGraphAdjacency {
  const neg = negationState ?? computeNegationState(graph);
  const bodies = getVisibleBodies(graph, neg, nodeSizes);
  const byKey = new Map<string, VisibleBody>(bodies.map((b) => [b.key, b]));

  const resolveKey = (nodeId: string): string | null => {
    if (!neg.hiddenNodes.has(nodeId)) {
      const k = `node:${nodeId}`;
      return byKey.has(k) ? k : null;
    }
    const rootId = neg.hiddenNodeToBadgeRoot.get(nodeId);
    if (!rootId) return null;
    const k = `badge:${rootId}`;
    return byKey.has(k) ? k : null;
  };

  const outByType: Record<EdgeType, Map<string, string[]>> = {
    branch: new Map(),
    negate: new Map(),
    relate: new Map(),
  };
  const inByType: Record<EdgeType, Map<string, string[]>> = {
    branch: new Map(),
    negate: new Map(),
    relate: new Map(),
  };

  for (const t of ['branch', 'negate', 'relate'] as const) {
    for (const b of bodies) {
      outByType[t].set(b.key, []);
      inByType[t].set(b.key, []);
    }
  }

  for (const e of graph.edges) {
    const sk = resolveKey(e.source);
    const tk = resolveKey(e.target);
    if (!sk || !tk || sk === tk) continue;
    const outList = outByType[e.type].get(sk);
    const inList = inByType[e.type].get(tk);
    if (outList && !outList.includes(tk)) outList.push(tk);
    if (inList && !inList.includes(sk)) inList.push(sk);
  }

  return { bodies, byKey, resolveKey, outByType, inByType };
}

/**
 * Returns primary root bodies for `gg` cycling and structured layout anchoring:
 * original Questions with no incoming `branch` edges first, falling back to any
 * zero-indegree body, then the first visible body.
 */
export function getPrimaryRootBodies(
  graph: ThoughtGraphData,
  negationState?: NegationState,
  bodiesOverride?: VisibleBody[]
): VisibleBody[] {
  const neg = negationState ?? computeNegationState(graph);
  const list = bodiesOverride ?? getVisibleBodies(graph, neg);
  if (list.length === 0) return [];

  const byKey = new Map(list.map((b) => [b.key, b]));
  const resolveKey = (nodeId: string): string | null => {
    if (!neg.hiddenNodes.has(nodeId)) {
      const k = `node:${nodeId}`;
      return byKey.has(k) ? k : null;
    }
    const rootId = neg.hiddenNodeToBadgeRoot.get(nodeId);
    if (!rootId) return null;
    const k = `badge:${rootId}`;
    return byKey.has(k) ? k : null;
  };

  const hasIncomingBranch = new Set<string>();
  for (const e of graph.edges) {
    if (e.type !== 'branch') continue;
    const sk = resolveKey(e.source);
    const tk = resolveKey(e.target);
    if (sk && tk && sk !== tk) hasIncomingBranch.add(tk);
  }

  const questionRoots = list.filter(
    (b) => b.kind === 'node' && b.node.type === 'question' && !hasIncomingBranch.has(b.key)
  );
  if (questionRoots.length > 0) return questionRoots;

  const anyRoots = list.filter((b) => !hasIncomingBranch.has(b.key));
  return anyRoots.length > 0 ? anyRoots : [list[0]];
}

export interface SpatialMoveOptions {
  /** If true (e.g., CONNECT / DUPLICATE target picking), skip badges and `excludeNodeId`. */
  nodesOnly?: boolean;
  excludeNodeId?: string | null;
}

/**
 * Finds the next spatial focus target for `h` / `j` / `k` / `l` movement.
 */
export function findSpatialFocusTarget(
  bodies: VisibleBody[],
  currentKey: string | null,
  direction: SpatialDirection,
  options: SpatialMoveOptions = {}
): VisibleBody | null {
  if (bodies.length === 0) return null;

  const cur = currentKey ? bodies.find((b) => b.key === currentKey) ?? null : null;
  if (!cur) {
    if (options.nodesOnly) {
      return bodies.find((b) => b.kind === 'node' && b.id !== options.excludeNodeId) ?? null;
    }
    return bodies[0];
  }

  const dirVec: Record<SpatialDirection, [number, number]> = {
    left: [-1, 0],
    right: [1, 0],
    up: [0, -1],
    down: [0, 1],
  };
  const [vx, vy] = dirVec[direction];

  let best: VisibleBody | null = null;
  let bestScore = Infinity;

  for (const b of bodies) {
    if (b.key === cur.key) continue;
    if (options.nodesOnly && (b.kind !== 'node' || b.id === options.excludeNodeId)) continue;

    const dx = b.x - cur.x;
    const dy = b.y - cur.y;
    const proj = dx * vx + dy * vy;
    if (proj <= 12) continue;

    const perp = Math.abs(dx * vy - dy * vx);
    const score = proj + perp * 2.1;
    if (score < bestScore) {
      bestScore = score;
      best = b;
    }
  }

  return best;
}

export type ChainMoveResult =
  | { kind: 'moved'; target: VisibleBody; edgeKindUsed: EdgeType | 'edge-endpoint' | 'root-fallback' }
  | { kind: 'collapsed-badge'; badge: VisibleBody }
  | { kind: 'none' };

export interface ChainSelectionState {
  selectedNodeId: string | null;
  selectedBadgeRootId: string | null;
  selectedEdgeId: string | null;
}

/**
 * Moves focus along graph connections (`gu`/`[[` up, `gd`/`]]` down), independent of
 * visual card positions, preserving parent/child trail memory.
 */
export function moveChainFocus(
  graph: ThoughtGraphData,
  selection: ChainSelectionState,
  direction: ChainDirection,
  memory: ChainMemory,
  negationState?: NegationState
): ChainMoveResult {
  const neg = negationState ?? computeNegationState(graph);
  const { bodies, byKey, resolveKey, outByType, inByType } = buildVisibleGraphAdjacency(graph, neg);
  if (bodies.length === 0) return { kind: 'none' };

  // If an edge is selected, jump directly to its source (up) or target (down)
  if (!selection.selectedNodeId && !selection.selectedBadgeRootId && selection.selectedEdgeId) {
    const edge = graph.edges.find((e) => e.id === selection.selectedEdgeId);
    if (edge) {
      const targetKey = resolveKey(direction === 'up' ? edge.source : edge.target);
      const targetBody = targetKey ? byKey.get(targetKey) ?? null : null;
      if (targetBody) {
        return { kind: 'moved', target: targetBody, edgeKindUsed: 'edge-endpoint' };
      }
    }
  }

  const curKey = selection.selectedNodeId
    ? `node:${selection.selectedNodeId}`
    : selection.selectedBadgeRootId
      ? `badge:${selection.selectedBadgeRootId}`
      : null;
  const cur = curKey ? byKey.get(curKey) ?? null : null;
  if (!cur) {
    const roots = getPrimaryRootBodies(graph, neg, bodies);
    const fallback = roots[0] ?? bodies[0];
    return fallback
      ? { kind: 'moved', target: fallback, edgeKindUsed: 'root-fallback' }
      : { kind: 'none' };
  }

  const table = direction === 'up' ? inByType : outByType;
  let candidates = table.branch.get(cur.key) ?? [];
  let edgeKindUsed: EdgeType = 'branch';

  if (candidates.length === 0) {
    if (direction === 'down' && cur.kind === 'badge' && cur.hiddenIds && cur.hiddenIds.size > 1) {
      return { kind: 'collapsed-badge', badge: cur };
    }
    const negCands = table.negate.get(cur.key) ?? [];
    const relCands = table.relate.get(cur.key) ?? [];
    if (negCands.length > 0) {
      candidates = negCands;
      edgeKindUsed = 'negate';
    } else if (relCands.length > 0) {
      candidates = relCands;
      edgeKindUsed = 'relate';
    }
  }

  if (candidates.length === 0) return { kind: 'none' };

  const memoryMap = direction === 'up' ? memory.parentMemory : memory.childMemory;
  const remembered = memoryMap.get(cur.key);
  const nextKey = remembered && candidates.includes(remembered) ? remembered : candidates[0];
  const target = byKey.get(nextKey);
  if (!target) return { kind: 'none' };

  if (direction === 'up') {
    memory.childMemory.set(target.key, cur.key);
  } else {
    memory.parentMemory.set(target.key, cur.key);
  }

  return { kind: 'moved', target, edgeKindUsed };
}

/**
 * Cycles focus to the next (`step = 1`, `gn`) or previous (`step = -1`, `gp`)
 * branch sibling, or between primary root bodies when focused on a root.
 */
export function moveSiblingFocus(
  graph: ThoughtGraphData,
  selection: Pick<ChainSelectionState, 'selectedNodeId' | 'selectedBadgeRootId'>,
  step: 1 | -1,
  memory: ChainMemory,
  negationState?: NegationState
): VisibleBody | null {
  const neg = negationState ?? computeNegationState(graph);
  const { bodies, byKey, outByType, inByType } = buildVisibleGraphAdjacency(graph, neg);
  if (bodies.length === 0) return null;

  const curKey = selection.selectedNodeId
    ? `node:${selection.selectedNodeId}`
    : selection.selectedBadgeRootId
      ? `badge:${selection.selectedBadgeRootId}`
      : null;
  const cur = curKey ? byKey.get(curKey) ?? null : null;
  if (!cur) {
    const roots = getPrimaryRootBodies(graph, neg, bodies);
    return roots[0] ?? bodies[0] ?? null;
  }

  const parents = inByType.branch.get(cur.key) ?? [];
  if (parents.length > 0) {
    const rememberedParent = memory.parentMemory.get(cur.key);
    const parentKey =
      rememberedParent && parents.includes(rememberedParent) ? rememberedParent : parents[0];
    const siblings = outByType.branch.get(parentKey) ?? [];
    if (siblings.length > 1) {
      const idx = siblings.indexOf(cur.key);
      if (idx !== -1) {
        const nextKey = siblings[(idx + step + siblings.length) % siblings.length];
        const target = byKey.get(nextKey) ?? null;
        if (target) {
          memory.childMemory.set(parentKey, nextKey);
          memory.parentMemory.set(nextKey, parentKey);
          return target;
        }
      }
    }
    return null;
  }

  const roots = getPrimaryRootBodies(graph, neg, bodies);
  const idx = roots.findIndex((r) => r.key === cur.key);
  if (roots.length > 1 && idx !== -1) {
    return roots[(idx + step + roots.length) % roots.length];
  }
  return null;
}

/**
 * Cycles focus across original Questions (`gg`).
 */
export function nextPrimaryRootBody(
  graph: ThoughtGraphData,
  currentKey: string | null,
  negationState?: NegationState
): VisibleBody | null {
  const roots = getPrimaryRootBodies(graph, negationState);
  if (roots.length === 0) return null;
  const currentIdx = roots.findIndex((r) => r.key === currentKey);
  return roots[(currentIdx + 1) % roots.length];
}
