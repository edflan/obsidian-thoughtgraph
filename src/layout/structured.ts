import {
  CARD_DEFAULT_H,
  CARD_DEFAULT_W,
  isStructuredView,
  type BodySize,
  type GraphNode,
  type NegationState,
  type StructuredViewMode,
  type ThoughtGraphData,
  type ViewMode,
} from '../types';
import { computeNegationState } from '../model/negation';
import { getVisibleBodies } from '../model/navigation';

export interface StructuredPosition {
  x: number;
  y: number;
  depth: number;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Computes non-overlapping coordinates for structured views:
 * - `tree-lr` (Left -> Right): anchors original Questions on the left, branching outward right.
 * - `tree-td` (Top -> Down): anchors original Questions at the top, branching downward.
 *
 * Handles variable measured card/badge sizes, DAG forward-depth relaxation, branch cycles,
 * collapsed badges, and standalone negator satellites (`satelliteGap`: 56px L->R, 104px T->D).
 */
export function computeStructuredLayout(
  graph: ThoughtGraphData,
  mode: StructuredViewMode,
  negationState?: NegationState,
  nodeSizes?: ReadonlyMap<string, BodySize>
): Map<string, StructuredPosition> {
  const neg = negationState ?? computeNegationState(graph);
  const bodies = getVisibleBodies(graph, neg, nodeSizes);
  const positions = new Map<string, StructuredPosition>();
  if (bodies.length === 0) return positions;

  const isLR = mode === 'tree-lr';
  const levelGap = 96;
  const siblingGap = isLR ? 28 : 34;
  const clusterGap = isLR ? 72 : 84;
  const satelliteGap = isLR ? 56 : 104;

  const byKey = new Map(bodies.map((b) => [b.key, b]));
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

  const branchOut = new Map<string, string[]>();
  const branchIn = new Map<string, string[]>();
  const negateOut = new Map<string, string[]>();
  for (const b of bodies) {
    branchOut.set(b.key, []);
    branchIn.set(b.key, []);
    negateOut.set(b.key, []);
  }

  for (const e of graph.edges) {
    const sk = resolveKey(e.source);
    const tk = resolveKey(e.target);
    if (!sk || !tk || sk === tk) continue;
    if (e.type === 'branch') {
      if (!branchOut.get(sk)!.includes(tk)) branchOut.get(sk)!.push(tk);
      if (!branchIn.get(tk)!.includes(sk)) branchIn.get(tk)!.push(sk);
    } else if (e.type === 'negate') {
      if (!negateOut.get(sk)!.includes(tk)) negateOut.get(sk)!.push(tk);
    }
  }

  const visited = new Set<string>();
  const roots: string[] = [];
  const treeParent = new Map<string, string>();
  const treeChildren = new Map<string, string[]>();
  const satellites = new Map<string, string[]>();
  for (const b of bodies) {
    treeChildren.set(b.key, []);
    satellites.set(b.key, []);
  }

  const dfsBuild = (u: string): void => {
    visited.add(u);
    for (const v of branchOut.get(u)!) {
      if (!visited.has(v)) {
        treeParent.set(v, u);
        treeChildren.get(u)!.push(v);
        dfsBuild(v);
      }
    }
  };

  const attachNegatorSatellites = (): void => {
    let attached = true;
    while (attached) {
      attached = false;
      for (const b of bodies) {
        const u = b.key;
        if (visited.has(u) || branchIn.get(u)!.length > 0) continue;
        const target = negateOut.get(u)!.find((t) => visited.has(t));
        if (target) {
          satellites.get(target)!.push(u);
          dfsBuild(u);
          attached = true;
        }
      }
    }
  };

  // 1. Anchor original Questions (no incoming branch edges) on the left/top first
  for (const b of bodies) {
    if (
      !visited.has(b.key) &&
      b.kind === 'node' &&
      b.node.type === 'question' &&
      branchIn.get(b.key)!.length === 0
    ) {
      roots.push(b.key);
      dfsBuild(b.key);
    }
  }

  // 2. Attach unlinked negating Ideas directly beside/below the branch node they refute
  attachNegatorSatellites();

  // 3. Remaining zero-indegree roots (e.g., standalone Ideas or orphaned branches)
  for (const b of bodies) {
    if (!visited.has(b.key) && branchIn.get(b.key)!.length === 0) {
      roots.push(b.key);
      dfsBuild(b.key);
      attachNegatorSatellites();
    }
  }

  // 4. Fallback for pure branch cycles (prefer questions first)
  const unvisitedPreferred = [
    ...bodies.filter((b) => !visited.has(b.key) && b.kind === 'node' && b.node.type === 'question'),
    ...bodies.filter((b) => !visited.has(b.key)),
  ];
  for (const b of unvisitedPreferred) {
    if (!visited.has(b.key)) {
      roots.push(b.key);
      dfsBuild(b.key);
      attachNegatorSatellites();
    }
  }

  // 5. Assign depth (column in L->R, row in T->D)
  const depth = new Map<string, number>();
  const assignDepth = (u: string, d: number): void => {
    depth.set(u, d);
    for (const c of treeChildren.get(u)!) {
      assignDepth(c, d + 1);
    }
    for (const s of satellites.get(u)!) {
      assignDepth(s, Math.max(1, d));
    }
  };
  for (const r of roots) assignDepth(r, 0);

  // Relax DAG non-tree branch edges so every acyclic branch edge points strictly forward
  const isAncestor = (anc: string, node: string): boolean => {
    let cur: string | undefined = node;
    while (cur) {
      if (cur === anc) return true;
      cur = treeParent.get(cur);
    }
    return false;
  };

  const shiftSubtreeDepth = (u: string, minDepth: number): boolean => {
    const curD = depth.get(u) ?? 0;
    if (minDepth <= curD) return false;
    const delta = minDepth - curD;
    const stack = [u];
    while (stack.length > 0) {
      const x = stack.pop()!;
      const xd = (depth.get(x) ?? 0) + delta;
      depth.set(x, xd);
      for (const c of treeChildren.get(x)!) stack.push(c);
      for (const s of satellites.get(x)!) {
        const sd = Math.max(1, xd);
        if (sd > (depth.get(s) ?? 0)) {
          shiftSubtreeDepth(s, sd);
        }
      }
    }
    return true;
  };

  const maxDepthCap = Math.max(1, bodies.length - 1);
  for (let iter = 0; iter < bodies.length; iter++) {
    let changed = false;
    for (const b of bodies) {
      const u = b.key;
      const ud = depth.get(u) ?? 0;
      for (const v of branchOut.get(u)!) {
        if (isAncestor(v, u)) continue;
        const targetD = Math.min(maxDepthCap, ud + 1);
        if (targetD > (depth.get(v) ?? 0)) {
          if (shiftSubtreeDepth(v, targetD)) changed = true;
        }
      }
    }
    if (!changed) break;
  }

  // 6. Compute primary-axis level positions using actual measured widths/heights
  const levelMaxPrimary: number[] = [];
  for (const b of bodies) {
    const d = depth.get(b.key) ?? 0;
    const pSize = isLR ? b.w : b.h;
    levelMaxPrimary[d] = Math.max(levelMaxPrimary[d] || 0, pSize);
  }

  const levelStart: number[] = [];
  let cursorP = -(levelMaxPrimary[0] || (isLR ? CARD_DEFAULT_W : CARD_DEFAULT_H)) / 2;
  for (let d = 0; d < levelMaxPrimary.length; d++) {
    levelStart[d] = cursorP;
    cursorP += (levelMaxPrimary[d] || 0) + levelGap;
  }

  // 7. Compute cross-axis spans bottom-up and place subtrees top-down with zero overlap
  const branchSpan = new Map<string, number>();
  const totalSpan = new Map<string, number>();
  const crossSizeOf = (k: string): number => {
    const b = byKey.get(k)!;
    return isLR ? b.h : b.w;
  };

  const measureSpan = (u: string): number => {
    const kids = treeChildren.get(u)!;
    const sats = satellites.get(u)!;
    let bSpan = crossSizeOf(u);
    if (kids.length > 0) {
      let kidsSum = 0;
      for (let i = 0; i < kids.length; i++) {
        kidsSum += measureSpan(kids[i]);
        if (i > 0) kidsSum += siblingGap;
      }
      bSpan = Math.max(bSpan, kidsSum);
    }
    branchSpan.set(u, bSpan);

    let tSpan = bSpan;
    if (sats.length > 0) {
      let satsSum = 0;
      for (let i = 0; i < sats.length; i++) {
        satsSum += measureSpan(sats[i]);
        if (i > 0) satsSum += siblingGap;
      }
      tSpan = bSpan + satelliteGap + satsSum;
    }
    totalSpan.set(u, tSpan);
    return tSpan;
  };

  let overallCrossSpan = 0;
  for (let i = 0; i < roots.length; i++) {
    overallCrossSpan += measureSpan(roots[i]);
    if (i > 0) overallCrossSpan += clusterGap;
  }

  const crossCenter = new Map<string, number>();
  const placeSubtree = (u: string, startCross: number): void => {
    const bSpan = branchSpan.get(u)!;
    const uSize = crossSizeOf(u);
    const kids = treeChildren.get(u)!;
    const sats = satellites.get(u)!;

    if (kids.length === 0) {
      crossCenter.set(u, startCross + bSpan / 2);
    } else {
      let kidsSum = 0;
      for (let i = 0; i < kids.length; i++) {
        kidsSum += totalSpan.get(kids[i])!;
        if (i > 0) kidsSum += siblingGap;
      }
      let cur = startCross + (bSpan - kidsSum) / 2;
      const childCenters: number[] = [];
      for (const c of kids) {
        placeSubtree(c, cur);
        childCenters.push(crossCenter.get(c)!);
        cur += totalSpan.get(c)! + siblingGap;
      }
      const midChildren = (childCenters[0] + childCenters[childCenters.length - 1]) / 2;
      const minPos = startCross + uSize / 2;
      const maxPos = startCross + bSpan - uSize / 2;
      crossCenter.set(u, clamp(midChildren, minPos, maxPos));
    }

    if (sats.length > 0) {
      let satCur = startCross + bSpan + satelliteGap;
      for (const s of sats) {
        placeSubtree(s, satCur);
        satCur += totalSpan.get(s)! + siblingGap;
      }
    }
  };

  let rootCur = -overallCrossSpan / 2;
  for (const r of roots) {
    placeSubtree(r, rootCur);
    rootCur += totalSpan.get(r)! + clusterGap;
  }

  for (const b of bodies) {
    const d = depth.get(b.key) ?? 0;
    const pCenter = levelStart[d] + (isLR ? b.w : b.h) / 2;
    const cCenter = crossCenter.get(b.key) ?? 0;
    positions.set(b.key, {
      x: Math.round(isLR ? pCenter : cCenter),
      y: Math.round(isLR ? cCenter : pCenter),
      depth: d,
    });
  }

  return positions;
}

/**
 * Applies `computeStructuredLayout` in-place to `graph.nodes`, translating hidden
 * descendants alongside their collapsed badge so expanding later opens cleanly in place.
 */
export function applyStructuredLayout(
  graph: ThoughtGraphData,
  mode: ViewMode,
  negationState?: NegationState,
  nodeSizes?: ReadonlyMap<string, BodySize>
): boolean {
  if (!isStructuredView(mode)) return false;
  const neg = negationState ?? computeNegationState(graph);
  const bodies = getVisibleBodies(graph, neg, nodeSizes);
  const targets = computeStructuredLayout(graph, mode, neg, nodeSizes);
  const nodeById = new Map<string, GraphNode>(graph.nodes.map((n) => [n.id, n]));
  let changed = false;

  for (const b of bodies) {
    const pos = targets.get(b.key);
    if (!pos) continue;
    const dx = pos.x - b.node.x;
    const dy = pos.y - b.node.y;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    changed = true;
    if (b.kind === 'badge' && b.hiddenIds) {
      for (const hid of b.hiddenIds) {
        const hn = nodeById.get(hid);
        if (hn) {
          hn.x = Math.round(hn.x + dx);
          hn.y = Math.round(hn.y + dy);
        }
      }
    } else {
      b.node.x = pos.x;
      b.node.y = pos.y;
    }
  }

  return changed;
}
