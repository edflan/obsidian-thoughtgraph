import {
  CARD_DEFAULT_W,
  CARD_MAX_W,
  CARD_MIN_W,
  MAX_HISTORY,
  type BodyKind,
  type EdgeType,
  type GraphEdge,
  type GraphNode,
  type HistorySnapshot,
  type NegationState,
  type NodeType,
  type ThoughtGraphData,
  type ViewMode,
} from '../types';
import { computeNegationState } from './negation';
import { buildVisibleGraphAdjacency } from './navigation';

export function createFreshGraph(
  title: string = 'Untitled Brainstorm',
  nowIso: string = new Date().toISOString(),
  viewMode?: ViewMode
): ThoughtGraphData {
  return {
    title,
    createdAt: nowIso,
    updatedAt: nowIso,
    ...(viewMode ? { viewMode } : {}),
    nodes: [
      {
        id: 'q1',
        type: 'question',
        text: 'What question or problem are we exploring today?',
        x: 0,
        y: 0,
      },
    ],
    edges: [],
    nextQuestionNum: 2,
    nextIdeaNum: 1,
    nextEdgeNum: 1,
  };
}

export function cloneGraph(graph: ThoughtGraphData): ThoughtGraphData {
  return {
    title: graph.title,
    createdAt: graph.createdAt,
    updatedAt: graph.updatedAt,
    ...(graph.viewMode ? { viewMode: graph.viewMode } : {}),
    nodes: graph.nodes.map((n) => ({ ...n })),
    edges: graph.edges.map((e) => ({ ...e })),
    nextQuestionNum: graph.nextQuestionNum,
    nextIdeaNum: graph.nextIdeaNum,
    nextEdgeNum: graph.nextEdgeNum,
  };
}

export function getNode(graph: ThoughtGraphData, id: string): GraphNode | undefined {
  return graph.nodes.find((n) => n.id === id);
}

export function getEdge(graph: ThoughtGraphData, id: string): GraphEdge | undefined {
  return graph.edges.find((e) => e.id === id);
}

export function syncCounters(graph: ThoughtGraphData): void {
  let maxQ = 0;
  let maxI = 0;
  let maxE = 0;

  for (const n of graph.nodes) {
    const mq = /^q(\d+)$/.exec(n.id);
    if (mq) maxQ = Math.max(maxQ, Number(mq[1]));
    const mi = /^i(\d+)$/.exec(n.id);
    if (mi) maxI = Math.max(maxI, Number(mi[1]));
  }
  for (const e of graph.edges) {
    const me = /^e(\d+)$/.exec(e.id);
    if (me) maxE = Math.max(maxE, Number(me[1]));
  }

  graph.nextQuestionNum = Math.max(graph.nextQuestionNum || 1, maxQ + 1);
  graph.nextIdeaNum = Math.max(graph.nextIdeaNum || 1, maxI + 1);
  graph.nextEdgeNum = Math.max(graph.nextEdgeNum || 1, maxE + 1);
}

export function nextNodeId(graph: ThoughtGraphData, type: NodeType): string {
  const prefix = type === 'question' ? 'q' : 'i';
  let id: string;
  if (type === 'question') {
    do {
      id = `${prefix}${graph.nextQuestionNum++}`;
    } while (getNode(graph, id));
  } else {
    do {
      id = `${prefix}${graph.nextIdeaNum++}`;
    } while (getNode(graph, id));
  }
  return id;
}

export function nextEdgeId(graph: ThoughtGraphData): string {
  let id: string;
  do {
    id = `e${graph.nextEdgeNum++}`;
  } while (getEdge(graph, id));
  return id;
}

export interface OutgoingLinkCounts {
  total: number;
  branch: number;
  relate: number;
  negate: number;
}

/**
 * Counts outgoing links from every node across all link types (`branch`, `relate`, `negate`).
 * Always returns an entry with `total: 0` for leaf/isolated nodes.
 */
export function computeOutgoingLinkCounts(
  graph: ThoughtGraphData
): Map<string, OutgoingLinkCounts> {
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  const counts = new Map<string, OutgoingLinkCounts>();
  for (const n of graph.nodes) {
    counts.set(n.id, { total: 0, branch: 0, relate: 0, negate: 0 });
  }
  for (const e of graph.edges) {
    if (!nodeIds.has(e.source) || !nodeIds.has(e.target)) continue;
    const entry = counts.get(e.source)!;
    entry.total++;
    entry[e.type]++;
  }
  return counts;
}

/**
 * Identifies root questions (Question nodes with no incoming `branch` edge).
 * Used for 3-tier emphasis styling (Root Question > Sub-Question > Idea).
 */
export function getRootQuestionIds(graph: ThoughtGraphData): Set<string> {
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  const hasIncomingBranch = new Set<string>();
  for (const e of graph.edges) {
    if (e.type === 'branch' && nodeIds.has(e.source) && nodeIds.has(e.target) && e.source !== e.target) {
      hasIncomingBranch.add(e.target);
    }
  }
  const roots = new Set<string>();
  for (const n of graph.nodes) {
    if (n.type === 'question' && !hasIncomingBranch.has(n.id)) {
      roots.add(n.id);
    }
  }
  return roots;
}

/**
 * Undo/redo history stack storing `{ graph, viewMode }` snapshots.
 */
export class HistoryStack {
  private readonly past: HistorySnapshot[] = [];
  private readonly future: HistorySnapshot[] = [];
  private readonly maxSize: number;

  constructor(maxSize: number = MAX_HISTORY) {
    this.maxSize = maxSize;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get undoCount(): number {
    return this.past.length;
  }

  get redoCount(): number {
    return this.future.length;
  }

  clear(): void {
    this.past.length = 0;
    this.future.length = 0;
  }

  push(graph: ThoughtGraphData, viewMode: ViewMode): void {
    this.past.push({ graph: cloneGraph(graph), viewMode });
    if (this.past.length > this.maxSize) {
      this.past.shift();
    }
    this.future.length = 0;
  }

  undo(currentGraph: ThoughtGraphData, currentViewMode: ViewMode): HistorySnapshot | null {
    if (this.past.length === 0) return null;
    this.future.push({ graph: cloneGraph(currentGraph), viewMode: currentViewMode });
    const prev = this.past.pop()!;
    return { graph: cloneGraph(prev.graph), viewMode: prev.viewMode };
  }

  redo(currentGraph: ThoughtGraphData, currentViewMode: ViewMode): HistorySnapshot | null {
    if (this.future.length === 0) return null;
    this.past.push({ graph: cloneGraph(currentGraph), viewMode: currentViewMode });
    const next = this.future.pop()!;
    return { graph: cloneGraph(next.graph), viewMode: next.viewMode };
  }
}

export interface SpawnChildResult {
  node: GraphNode;
  edge: GraphEdge;
}

export function spawnChildNode(
  graph: ThoughtGraphData,
  parentId: string,
  type: NodeType,
  text: string = ''
): SpawnChildResult | null {
  const parent = getNode(graph, parentId);
  if (!parent) return null;

  const siblings = graph.edges
    .filter((e) => e.source === parentId && e.type === 'branch')
    .map((e) => getNode(graph, e.target))
    .filter((n): n is GraphNode => Boolean(n));

  const offsetX = 310;
  const spacingY = 128;
  let targetY = parent.y;
  if (siblings.length > 0) {
    const maxY = Math.max(...siblings.map((s) => s.y));
    targetY = maxY + spacingY;
  }

  const node: GraphNode = {
    id: nextNodeId(graph, type),
    type,
    text,
    x: Math.round(parent.x + offsetX),
    y: Math.round(targetY),
  };
  const edge: GraphEdge = {
    id: nextEdgeId(graph),
    source: parentId,
    target: node.id,
    type: 'branch',
    label: '',
  };

  graph.nodes.push(node);
  graph.edges.push(edge);
  return { node, edge };
}

export function spawnStandaloneQuestion(
  graph: ThoughtGraphData,
  anchor?: { x: number; y: number } | null,
  text: string = ''
): GraphNode {
  let x = anchor ? Math.round(anchor.x) : 0;
  let y = anchor ? Math.round(anchor.y) : 0;

  if (!anchor) {
    let tries = 0;
    while (tries < 14 && graph.nodes.some((n) => Math.hypot(n.x - x, n.y - y) < 120)) {
      x += 48;
      y += 52;
      tries++;
    }
  }

  const node: GraphNode = {
    id: nextNodeId(graph, 'question'),
    type: 'question',
    text,
    x,
    y,
  };
  graph.nodes.push(node);
  return node;
}

export type CreateEdgeResult =
  | { ok: true; edge: GraphEdge }
  | { ok: false; reason: 'invalid-endpoints' | 'self-loop' | 'negate-requires-idea' | 'duplicate' };

export function createEdge(
  graph: ThoughtGraphData,
  sourceId: string,
  targetId: string,
  type: EdgeType,
  label: string = ''
): CreateEdgeResult {
  if (!sourceId || !targetId) {
    return { ok: false, reason: 'invalid-endpoints' };
  }
  if (sourceId === targetId) {
    return { ok: false, reason: 'self-loop' };
  }
  const src = getNode(graph, sourceId);
  const tgt = getNode(graph, targetId);
  if (!src || !tgt) {
    return { ok: false, reason: 'invalid-endpoints' };
  }
  if (type === 'negate' && src.type !== 'idea') {
    return { ok: false, reason: 'negate-requires-idea' };
  }
  const dup = graph.edges.find(
    (e) => e.source === sourceId && e.target === targetId && e.type === type
  );
  if (dup) {
    return { ok: false, reason: 'duplicate' };
  }

  const edge: GraphEdge = {
    id: nextEdgeId(graph),
    source: sourceId,
    target: targetId,
    type,
    label,
  };
  graph.edges.push(edge);
  return { ok: true, edge };
}

export interface ToggleNodeTypeResult {
  node: GraphNode;
  previousType: NodeType;
  nextType: NodeType;
  convertedNegates: number;
}

/**
 * Switches a card between `question` and `idea`, preserving its block ID (`^id`).
 * When switching `idea -> question`, converts outgoing `negate` links to `relate`
 * (deduplicating if a `relate` link to the same target already exists).
 */
export function toggleNodeType(
  graph: ThoughtGraphData,
  nodeId: string
): ToggleNodeTypeResult | null {
  const node = getNode(graph, nodeId);
  if (!node) return null;

  const previousType = node.type;
  const nextType: NodeType = previousType === 'question' ? 'idea' : 'question';
  node.type = nextType;

  let convertedNegates = 0;
  if (nextType === 'question') {
    const existingRelates = new Set(
      graph.edges
        .filter((e) => e.source === nodeId && e.type === 'relate')
        .map((e) => e.target)
    );
    const nextEdges: GraphEdge[] = [];
    for (const e of graph.edges) {
      if (e.source === nodeId && e.type === 'negate') {
        convertedNegates++;
        if (!existingRelates.has(e.target)) {
          e.type = 'relate';
          existingRelates.add(e.target);
          nextEdges.push(e);
        }
      } else {
        nextEdges.push(e);
      }
    }
    graph.edges = nextEdges;
  }

  return { node, previousType, nextType, convertedNegates };
}

export interface MergeDuplicateResult {
  dupId: string;
  targetId: string;
  movedSubtrees: number;
  convertedNegates: number;
}

/**
 * Marks `dupId` as a duplicate of `targetId`:
 * - Moves all outgoing sub-trees & links from `dupId` onto `targetId`.
 * - Rewires all incoming links pointing to `dupId` so they point to `targetId`.
 * - Prevents self-loops and duplicate `(source, target, type)` links (preserving labels).
 * - Converts outgoing `negate` links to `relate` if `targetId` is not an `idea`.
 * - Removes `dupId` from the graph.
 */
export function mergeDuplicateNode(
  graph: ThoughtGraphData,
  dupId: string,
  targetId: string
): MergeDuplicateResult | null {
  if (!dupId || !targetId || dupId === targetId) return null;
  const dup = getNode(graph, dupId);
  const target = getNode(graph, targetId);
  if (!dup || !target) return null;

  const nextEdges: GraphEdge[] = [];
  const edgeByKey = new Map<string, GraphEdge>();
  const touching: GraphEdge[] = [];

  for (const e of graph.edges) {
    if (e.source === dupId || e.target === dupId) {
      touching.push(e);
    } else {
      nextEdges.push(e);
      edgeByKey.set(`${e.source}->${e.target}:${e.type}`, e);
    }
  }

  let movedSubtrees = 0;
  let convertedNegates = 0;

  for (const e of touching) {
    const newSource = e.source === dupId ? targetId : e.source;
    const newTarget = e.target === dupId ? targetId : e.target;
    if (newSource === newTarget) continue;

    let newType = e.type;
    if (e.source === dupId && e.type === 'negate' && target.type !== 'idea') {
      newType = 'relate';
      convertedNegates++;
    }

    const key = `${newSource}->${newTarget}:${newType}`;
    const existing = edgeByKey.get(key);
    if (existing) {
      if (!existing.label && e.label) existing.label = e.label;
    } else {
      const rewired: GraphEdge = {
        ...e,
        source: newSource,
        target: newTarget,
        type: newType,
      };
      nextEdges.push(rewired);
      edgeByKey.set(key, rewired);
      if (e.source === dupId && newType === 'branch') {
        movedSubtrees++;
      }
    }
  }

  graph.nodes = graph.nodes.filter((n) => n.id !== dupId);
  graph.edges = nextEdges;

  return { dupId, targetId, movedSubtrees, convertedNegates };
}

export interface DeleteNodeResult {
  deletedId: string;
  nextFocusId: string | null;
}

export function deleteNode(
  graph: ThoughtGraphData,
  nodeId: string
): DeleteNodeResult | null {
  if (!getNode(graph, nodeId)) return null;
  graph.nodes = graph.nodes.filter((n) => n.id !== nodeId);
  graph.edges = graph.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
  return {
    deletedId: nodeId,
    nextFocusId: graph.nodes[0]?.id ?? null,
  };
}

export interface DeleteBranchResult {
  deletedIds: Set<string>;
  savedSharedIds: Set<string>;
  nextFocusId: string | null;
}

/**
 * Deletes `rootId` and all exclusively downstream `branch` descendants (`d$`).
 * Performs a dominator check so shared DAG nodes reachable from outside the
 * deleted subtree (without passing through `rootId`) are preserved.
 */
export function deleteBranch(
  graph: ThoughtGraphData,
  rootId: string
): DeleteBranchResult | null {
  if (!getNode(graph, rootId)) return null;

  const branchChildren = new Map<string, string[]>();
  const branchParents = new Map<string, string[]>();
  for (const n of graph.nodes) {
    branchChildren.set(n.id, []);
    branchParents.set(n.id, []);
  }
  for (const e of graph.edges) {
    if (e.type !== 'branch') continue;
    if (branchChildren.has(e.source) && branchParents.has(e.target)) {
      branchChildren.get(e.source)!.push(e.target);
      branchParents.get(e.target)!.push(e.source);
    }
  }

  const reachable = new Set<string>([rootId]);
  const q = [rootId];
  while (q.length > 0) {
    const cur = q.shift()!;
    for (const child of branchChildren.get(cur) ?? []) {
      if (!reachable.has(child)) {
        reachable.add(child);
        q.push(child);
      }
    }
  }

  const savedSharedIds = new Set<string>();
  const outsideQueue: string[] = [];
  for (const n of graph.nodes) {
    if (!reachable.has(n.id)) {
      outsideQueue.push(n.id);
    }
  }
  const outsideVisited = new Set<string>(outsideQueue);
  while (outsideQueue.length > 0) {
    const cur = outsideQueue.shift()!;
    for (const child of branchChildren.get(cur) ?? []) {
      if (child === rootId) continue;
      if (!outsideVisited.has(child)) {
        outsideVisited.add(child);
        if (reachable.has(child)) savedSharedIds.add(child);
        outsideQueue.push(child);
      }
    }
  }

  const deletedIds = new Set<string>();
  for (const id of reachable) {
    if (!savedSharedIds.has(id)) deletedIds.add(id);
  }

  const survivingParent =
    (branchParents.get(rootId) ?? []).find((p) => !deletedIds.has(p)) ?? null;

  graph.nodes = graph.nodes.filter((n) => !deletedIds.has(n.id));
  graph.edges = graph.edges.filter(
    (e) => !deletedIds.has(e.source) && !deletedIds.has(e.target)
  );

  return {
    deletedIds,
    savedSharedIds,
    nextFocusId: survivingParent ?? graph.nodes[0]?.id ?? null,
  };
}

export interface DeleteEdgesResult {
  removedEdges: GraphEdge[];
  hadNegate: boolean;
}

export function deleteEdge(
  graph: ThoughtGraphData,
  edgeId: string
): DeleteEdgesResult | null {
  return deleteEdgesByIds(graph, [edgeId]);
}

export function deleteEdgesByIds(
  graph: ThoughtGraphData,
  edgeIds: Iterable<string>
): DeleteEdgesResult | null {
  const idSet = new Set(edgeIds);
  const removedEdges = graph.edges.filter((e) => idSet.has(e.id));
  if (removedEdges.length === 0) return null;
  graph.edges = graph.edges.filter((e) => !idSet.has(e.id));
  return {
    removedEdges,
    hadNegate: removedEdges.some((e) => e.type === 'negate'),
  };
}

export interface RangeDeleteTarget {
  kind: BodyKind;
  id: string;
  key: string;
  x: number;
  y: number;
  direction: 'up' | 'down';
  /** Always ordered upstream -> downstream */
  pathKeys: string[];
}

/**
 * Computes candidate targets for `dt` (exclusive) and `df` (inclusive) range deletion
 * along connected upstream and downstream `branch` paths from `anchorKey`.
 */
export function computeRangeTargets(
  graph: ThoughtGraphData,
  anchorKey: string,
  negationState?: NegationState
): RangeDeleteTarget[] {
  const neg = negationState ?? computeNegationState(graph);
  const { byKey, outByType, inByType } = buildVisibleGraphAdjacency(graph, neg);
  if (!byKey.has(anchorKey)) return [];

  const targetMap = new Map<string, { direction: 'up' | 'down'; pathKeys: string[] }>();

  // BFS downstream along branch edges (anchor -> ... -> target)
  const downQ: string[][] = [[anchorKey]];
  const downVisited = new Set<string>([anchorKey]);
  while (downQ.length > 0) {
    const path = downQ.shift()!;
    const last = path[path.length - 1];
    for (const next of outByType.branch.get(last) ?? []) {
      if (!downVisited.has(next)) {
        downVisited.add(next);
        const nextPath = [...path, next];
        targetMap.set(next, { direction: 'down', pathKeys: nextPath });
        downQ.push(nextPath);
      }
    }
  }

  // BFS upstream along branch edges (target -> ... -> anchor)
  const upQ: string[][] = [[anchorKey]];
  const upVisited = new Set<string>([anchorKey]);
  while (upQ.length > 0) {
    const path = upQ.shift()!;
    const first = path[0];
    for (const prev of inByType.branch.get(first) ?? []) {
      if (!upVisited.has(prev)) {
        upVisited.add(prev);
        const nextPath = [prev, ...path];
        if (!targetMap.has(prev)) {
          targetMap.set(prev, { direction: 'up', pathKeys: nextPath });
        }
        upQ.push(nextPath);
      }
    }
  }

  const targets: RangeDeleteTarget[] = [];
  for (const [key, info] of targetMap.entries()) {
    const b = byKey.get(key);
    if (b) {
      targets.push({
        kind: b.kind,
        id: b.id,
        key: b.key,
        x: b.x,
        y: b.y,
        direction: info.direction,
        pathKeys: info.pathKeys,
      });
    }
  }

  targets.sort((a, b) => a.y - b.y || a.x - b.x);
  return targets;
}

export interface ExecuteDeleteRangeResult {
  deletedNodeIds: Set<string>;
  relinkedCount: number;
  nextSelection: { kind: BodyKind; id: string } | null;
}

/**
 * Executes `dt` (inclusive = false) or `df` (inclusive = true) range deletion,
 * relinking surviving branch descendants directly to the surviving upstream parent(s).
 */
export function executeDeleteRange(
  graph: ThoughtGraphData,
  target: Pick<RangeDeleteTarget, 'kind' | 'id' | 'direction' | 'pathKeys'>,
  inclusive: boolean,
  negationState?: NegationState
): ExecuteDeleteRangeResult | null {
  const pathKeys = target.pathKeys;
  const deleteKeys =
    target.direction === 'down'
      ? inclusive
        ? pathKeys.slice()
        : pathKeys.slice(0, -1)
      : inclusive
        ? pathKeys.slice()
        : pathKeys.slice(1);

  if (deleteKeys.length === 0) return null;

  const neg = negationState ?? computeNegationState(graph);
  const badgeMap = new Map(neg.collapsedBadges.map((b) => [b.rootId, b]));
  const deletedNodeIds = new Set<string>();

  for (const key of deleteKeys) {
    const sepIdx = key.indexOf(':');
    const kind = key.slice(0, sepIdx);
    const id = key.slice(sepIdx + 1);
    if (kind === 'badge') {
      const b = badgeMap.get(id);
      if (b) {
        for (const hid of b.hiddenIds) deletedNodeIds.add(hid);
      } else {
        deletedNodeIds.add(id);
      }
    } else {
      deletedNodeIds.add(id);
    }
  }

  const topKey = deleteKeys[0];
  const topDeletedNodeId = topKey.slice(topKey.indexOf(':') + 1);

  const survivingParents: string[] = [];
  for (const e of graph.edges) {
    if (e.type === 'branch' && e.target === topDeletedNodeId && !deletedNodeIds.has(e.source)) {
      if (!survivingParents.includes(e.source)) survivingParents.push(e.source);
    }
  }

  const survivingChildren: string[] = [];
  for (const e of graph.edges) {
    if (e.type === 'branch' && deletedNodeIds.has(e.source) && !deletedNodeIds.has(e.target)) {
      if (!survivingChildren.includes(e.target)) survivingChildren.push(e.target);
    }
  }

  graph.nodes = graph.nodes.filter((n) => !deletedNodeIds.has(n.id));
  graph.edges = graph.edges.filter(
    (e) => !deletedNodeIds.has(e.source) && !deletedNodeIds.has(e.target)
  );

  let relinkedCount = 0;
  for (const pId of survivingParents) {
    for (const cId of survivingChildren) {
      if (pId === cId) continue;
      const exists = graph.edges.some(
        (e) => e.source === pId && e.target === cId && e.type === 'branch'
      );
      if (!exists) {
        graph.edges.push({
          id: nextEdgeId(graph),
          source: pId,
          target: cId,
          type: 'branch',
          label: '',
        });
        relinkedCount++;
      }
    }
  }

  let nextSelection: { kind: BodyKind; id: string } | null = null;
  if (!inclusive && !deletedNodeIds.has(target.id) && getNode(graph, target.id)) {
    nextSelection = { kind: target.kind, id: target.id };
  } else if (survivingParents[0] && getNode(graph, survivingParents[0])) {
    nextSelection = { kind: 'node', id: survivingParents[0] };
  } else if (survivingChildren[0] && getNode(graph, survivingChildren[0])) {
    nextSelection = { kind: 'node', id: survivingChildren[0] };
  } else if (graph.nodes[0]) {
    nextSelection = { kind: 'node', id: graph.nodes[0].id };
  }

  return { deletedNodeIds, relinkedCount, nextSelection };
}

export function setNodeWidth(
  graph: ThoughtGraphData,
  nodeId: string,
  width: number | null
): number | undefined {
  const node = getNode(graph, nodeId);
  if (!node) return undefined;
  if (width === null) {
    delete node.w;
    return undefined;
  }
  const clamped = Math.round(Math.max(CARD_MIN_W, Math.min(CARD_MAX_W, width)));
  if (Math.abs(clamped - CARD_DEFAULT_W) <= 8) {
    delete node.w;
    return undefined;
  }
  node.w = clamped;
  return node.w;
}

export function nudgeNodeWidth(
  graph: ThoughtGraphData,
  nodeId: string,
  delta: number
): number | undefined {
  const node = getNode(graph, nodeId);
  if (!node) return undefined;
  const current = node.w ?? CARD_DEFAULT_W;
  return setNodeWidth(graph, nodeId, current + delta);
}

/**
 * Generates short keyboard hint labels (e.g., `a`, `s`, ..., `aa`, `as`, ...).
 */
export function generateHintLabels(
  count: number,
  alphabet: string = 'asdfghjklqweruiopzxcvbnm'
): string[] {
  if (count <= alphabet.length) {
    return Array.from({ length: count }, (_, i) => alphabet[i]);
  }
  const hints: string[] = [];
  for (let i = 0; i < alphabet.length && hints.length < count; i++) {
    for (let j = 0; j < alphabet.length && hints.length < count; j++) {
      hints.push(alphabet[i] + alphabet[j]);
    }
  }
  return hints;
}
