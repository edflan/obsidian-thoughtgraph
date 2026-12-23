import type {
  CollapsedBadge,
  GraphNode,
  NegationState,
  NegationVisibilityOptions,
  ThoughtGraphData,
} from '../types';

/**
 * Pure fixed-point negation & visibility evaluation engine.
 *
 * Semantics:
 * - Only `idea` nodes can originate active `negate` edges.
 * - Negation cascades downstream along `branch` edges.
 * - DAG rescue: a node with another active (non-negated) `branch` parent stays active.
 * - Negation-of-negation: negating an Idea that was negating another node restores the
 *   downstream chain on the next fixed-point iteration; mutual negation cycles break
 *   deterministically without looping.
 * - Collapsed negated branches are grouped under their negation root(s) into compact badges
 *   unless revealed via `showAllNegated` or `expandedNegatedRoots`.
 */
export function computeNegationState(
  graph: ThoughtGraphData,
  options: NegationVisibilityOptions = {}
): NegationState {
  const showAllNegated = options.showAllNegated ?? false;
  const expandedNegatedRoots = options.expandedNegatedRoots;

  const nodes = graph.nodes;
  const edges = graph.edges;
  const nodeById = new Map<string, GraphNode>();
  for (const n of nodes) {
    nodeById.set(n.id, n);
  }

  const branchChildren = new Map<string, Set<string>>();
  const branchParents = new Map<string, Set<string>>();
  const negateIncoming = new Map<string, Set<string>>();

  for (const n of nodes) {
    branchChildren.set(n.id, new Set());
    branchParents.set(n.id, new Set());
    negateIncoming.set(n.id, new Set());
  }

  for (const e of edges) {
    const src = nodeById.get(e.source);
    if (!src || !nodeById.has(e.target)) continue;
    if (e.type === 'branch') {
      branchChildren.get(e.source)!.add(e.target);
      branchParents.get(e.target)!.add(e.source);
    } else if (e.type === 'negate') {
      if (src.type === 'idea') {
        negateIncoming.get(e.target)!.add(e.source);
      }
    }
  }

  // Iterative fixed-point evaluation (handles negation-of-negation + cycle protection)
  let negated = new Set<string>();
  let directNegated = new Set<string>();
  const seenStates = new Set<string>();
  const maxIter = Math.max(8, nodes.length + 4);

  for (let iter = 0; iter < maxIter; iter++) {
    const nextDirect = new Set<string>();
    for (const n of nodes) {
      for (const srcId of negateIncoming.get(n.id)!) {
        if (!negated.has(srcId)) {
          nextDirect.add(n.id);
          break;
        }
      }
    }

    // Nodes reachable via `branch` from nextDirect
    const reachableFromDirect = new Set<string>(nextDirect);
    const q1 = [...nextDirect];
    while (q1.length > 0) {
      const cur = q1.shift()!;
      for (const child of branchChildren.get(cur)!) {
        if (!reachableFromDirect.has(child)) {
          reachableFromDirect.add(child);
          q1.push(child);
        }
      }
    }

    // Supported nodes: active roots or non-direct nodes outside direct-negated reach
    const supported = new Set<string>();
    const q2: string[] = [];
    for (const n of nodes) {
      if (nextDirect.has(n.id)) continue;
      if (branchParents.get(n.id)!.size === 0 || !reachableFromDirect.has(n.id)) {
        supported.add(n.id);
        q2.push(n.id);
      }
    }
    while (q2.length > 0) {
      const cur = q2.shift()!;
      for (const child of branchChildren.get(cur)!) {
        if (!nextDirect.has(child) && !supported.has(child)) {
          supported.add(child);
          q2.push(child);
        }
      }
    }

    const nextNegated = new Set<string>();
    for (const n of nodes) {
      if (nextDirect.has(n.id) || (reachableFromDirect.has(n.id) && !supported.has(n.id))) {
        nextNegated.add(n.id);
      }
    }

    const key = [...nextNegated].sort().join(',');
    directNegated = nextDirect;
    if (key === [...negated].sort().join(',')) {
      negated = nextNegated;
      break;
    }
    if (seenStates.has(key)) {
      // Mutual negation cycle detected: break deterministically
      negated = nextNegated;
      break;
    }
    seenStates.add(key);
    negated = nextNegated;
  }

  // Identify negation roots (negated nodes with no negated branch parent)
  const negationRoots: string[] = [];
  for (const n of nodes) {
    if (!negated.has(n.id)) continue;
    let hasNegatedParent = false;
    for (const p of branchParents.get(n.id)!) {
      if (negated.has(p)) {
        hasNegatedParent = true;
        break;
      }
    }
    if (!hasNegatedParent) {
      negationRoots.push(n.id);
    }
  }

  // Map each negation root to its negated downstream chain
  const rootToChain = new Map<string, Set<string>>();
  const nodeToRoot = new Map<string, string>();
  for (const rootId of negationRoots) {
    const chain = new Set<string>([rootId]);
    const q = [rootId];
    while (q.length > 0) {
      const cur = q.shift()!;
      for (const child of branchChildren.get(cur)!) {
        if (negated.has(child) && !chain.has(child)) {
          chain.add(child);
          q.push(child);
        }
      }
    }
    rootToChain.set(rootId, chain);
    for (const id of chain) {
      if (!nodeToRoot.has(id)) nodeToRoot.set(id, rootId);
    }
  }

  // Determine hidden nodes & visible collapsed badges
  const hiddenNodes = new Set<string>();
  const collapsedBadges: CollapsedBadge[] = [];
  const hiddenNodeToBadgeRoot = new Map<string, string>();

  const isRootExpanded = (rootId: string): boolean =>
    showAllNegated || Boolean(expandedNegatedRoots?.has(rootId));

  // First mark all nodes in expanded chains as revealed
  const revealedNegated = new Set<string>();
  for (const rootId of negationRoots) {
    if (isRootExpanded(rootId)) {
      for (const id of rootToChain.get(rootId)!) {
        revealedNegated.add(id);
      }
    }
  }

  for (const rootId of negationRoots) {
    if (isRootExpanded(rootId)) continue;
    const chain = rootToChain.get(rootId)!;
    const hiddenIds = new Set<string>();
    for (const id of chain) {
      if (!revealedNegated.has(id)) {
        hiddenIds.add(id);
        hiddenNodes.add(id);
        hiddenNodeToBadgeRoot.set(id, rootId);
      }
    }
    if (hiddenIds.size > 0) {
      const rootNode = nodeById.get(rootId)!;
      collapsedBadges.push({
        rootId,
        count: hiddenIds.size,
        hiddenIds,
        x: rootNode.x,
        y: rootNode.y,
        preview: (rootNode.text || 'Untitled').split('\n')[0],
      });
    }
  }

  return {
    negated,
    directNegated,
    negationRoots,
    rootToChain,
    nodeToRoot,
    hiddenNodes,
    collapsedBadges,
    hiddenNodeToBadgeRoot,
    branchChildren,
    branchParents,
  };
}

/**
 * Remove stale root IDs from a caller-owned `expandedNegatedRoots` set.
 */
export function pruneExpandedNegatedRoots(
  expandedNegatedRoots: Set<string>,
  negationState: NegationState
): void {
  const validRoots = new Set(negationState.negationRoots);
  for (const rid of [...expandedNegatedRoots]) {
    if (!validRoots.has(rid)) {
      expandedNegatedRoots.delete(rid);
    }
  }
}
