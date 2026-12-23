import type {
  BodySize,
  GraphNode,
  NegationState,
  ThoughtGraphData,
  VisibleBody,
} from '../types';
import { computeNegationState } from '../model/negation';
import { getVisibleBodies } from '../model/navigation';

export interface PhysicsVelocity {
  vx: number;
  vy: number;
}

export interface PhysicsStepOptions {
  /** Frame delta in seconds (clamped internally to [0.008, 0.032]). Defaults to 1/60. */
  dtSeconds?: number;
  negationState?: NegationState;
  nodeSizes?: ReadonlyMap<string, BodySize>;
  /** Body key (`node:<id>` or `badge:<id>`) currently being dragged by the user. */
  draggedKey?: string | null;
}

export interface PhysicsStepResult {
  avgSpeed: number;
  settled: boolean;
  moved: boolean;
}

/**
 * Executes a single Obsidian Graph View-style force simulation step in-place on `graph.nodes`.
 * Combines long-range repulsion, bounding-box non-overlap pushes, typed edge springs,
 * gentle center gravity, velocity damping, and collapsed-badge subtree translation.
 */
export function stepPhysicsSimulation(
  graph: ThoughtGraphData,
  velocities: Map<string, PhysicsVelocity>,
  options: PhysicsStepOptions = {}
): PhysicsStepResult {
  const dt = Math.min(0.032, Math.max(0.008, options.dtSeconds ?? 1 / 60));
  const neg = options.negationState ?? computeNegationState(graph);
  const bodies = getVisibleBodies(graph, neg, options.nodeSizes);
  const draggedKey = options.draggedKey ?? null;

  if (bodies.length < 2) {
    return { avgSpeed: 0, settled: true, moved: false };
  }

  const nodeById = new Map<string, GraphNode>(graph.nodes.map((n) => [n.id, n]));
  const byKey = new Map<string, VisibleBody>();
  const forces = new Map<string, { fx: number; fy: number }>();

  for (const b of bodies) {
    byKey.set(b.key, b);
    forces.set(b.key, { fx: 0, fy: 0 });
    if (!velocities.has(b.key)) {
      velocities.set(b.key, { vx: 0, vy: 0 });
    }
  }

  // 1. Pairwise repulsion + bounding-box collision avoidance
  const pad = 42;
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i];
    const fa = forces.get(a.key)!;
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j];
      const fb = forces.get(b.key)!;

      let dx = b.x - a.x;
      let dy = b.y - a.y;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
        dx = (i % 2 === 0 ? 1 : -1) * 2;
        dy = (j % 2 === 0 ? 1 : -1) * 2;
      }
      const distSq = dx * dx + dy * dy;
      const dist = Math.sqrt(distSq);
      const nx = dx / dist;
      const ny = dy / dist;

      // Gentle long-range repulsion
      const rep = 95000 / (distSq + 6400);
      fa.fx -= nx * rep;
      fa.fy -= ny * rep;
      fb.fx += nx * rep;
      fb.fy += ny * rep;

      // Strong non-overlap bounding box push
      const minX = (a.w + b.w) / 2 + pad;
      const minY = (a.h + b.h) / 2 + pad;
      const overlapX = minX - Math.abs(dx);
      const overlapY = minY - Math.abs(dy);
      if (overlapX > 0 && overlapY > 0) {
        if (overlapX < overlapY) {
          const push = overlapX * 0.24 * (dx >= 0 ? 1 : -1);
          fa.fx -= push;
          fb.fx += push;
        } else {
          const push = overlapY * 0.24 * (dy >= 0 ? 1 : -1);
          fa.fy -= push;
          fb.fy += push;
        }
      }
    }
  }

  // 2. Typed spring attraction along active edges
  const resolveBody = (nodeId: string): VisibleBody | undefined => {
    if (!neg.hiddenNodes.has(nodeId)) return byKey.get(`node:${nodeId}`);
    const rootId = neg.hiddenNodeToBadgeRoot.get(nodeId);
    return rootId ? byKey.get(`badge:${rootId}`) : undefined;
  };

  for (const edge of graph.edges) {
    const a = resolveBody(edge.source);
    const b = resolveBody(edge.target);
    if (!a || !b || a.key === b.key) continue;

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = dx / dist;
    const ny = dy / dist;

    const baseSep = Math.hypot((a.w + b.w) / 2, (a.h + b.h) / 2) * 0.72;
    const restLen =
      edge.type === 'branch'
        ? Math.max(275, baseSep + 80)
        : edge.type === 'negate'
          ? Math.max(335, baseSep + 135)
          : Math.max(340, baseSep + 130);
    const k = edge.type === 'branch' ? 0.042 : edge.type === 'negate' ? 0.024 : 0.015;

    const pull = (dist - restLen) * k;
    const fa = forces.get(a.key)!;
    const fb = forces.get(b.key)!;
    fa.fx += nx * pull;
    fa.fy += ny * pull;
    fb.fx -= nx * pull;
    fb.fy -= ny * pull;
  }

  // 3. Gentle center gravity
  for (const b of bodies) {
    const f = forces.get(b.key)!;
    f.fx -= b.x * 0.0045;
    f.fy -= b.y * 0.0045;
  }

  // 4. Integrate velocities & positions with smooth damping
  let totalSpeed = 0;
  const scaleStep = dt * 60;
  for (const b of bodies) {
    const v = velocities.get(b.key)!;
    if (b.key === draggedKey) {
      v.vx = 0;
      v.vy = 0;
      continue;
    }
    const f = forces.get(b.key)!;
    v.vx = (v.vx + f.fx * scaleStep) * 0.82;
    v.vy = (v.vy + f.fy * scaleStep) * 0.82;

    const speed = Math.hypot(v.vx, v.vy);
    const maxSpeed = 24;
    if (speed > maxSpeed) {
      v.vx = (v.vx / speed) * maxSpeed;
      v.vy = (v.vy / speed) * maxSpeed;
    }

    const moveX = v.vx * scaleStep;
    const moveY = v.vy * scaleStep;
    if (b.kind === 'badge' && b.hiddenIds) {
      for (const hid of b.hiddenIds) {
        const hn = nodeById.get(hid);
        if (hn) {
          hn.x += moveX;
          hn.y += moveY;
        }
      }
    } else {
      b.node.x += moveX;
      b.node.y += moveY;
    }

    totalSpeed += Math.hypot(moveX, moveY);
  }

  const avgSpeed = totalSpeed / bodies.length;
  const settled = !draggedKey && avgSpeed <= 0.14;
  return { avgSpeed, settled, moved: totalSpeed > 0.001 };
}

export function roundSettledNodePositions(graph: ThoughtGraphData): void {
  for (const n of graph.nodes) {
    n.x = Math.round(n.x);
    n.y = Math.round(n.y);
  }
}
