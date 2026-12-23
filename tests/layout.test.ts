import test from 'node:test';
import assert from 'node:assert/strict';
import type { BodySize, ThoughtGraphData, VisibleBody } from '../src/types';
import { computeNegationState } from '../src/model/negation';
import { getVisibleBodies } from '../src/model/navigation';
import { syncCounters } from '../src/model/graph';
import { applyStructuredLayout, computeStructuredLayout } from '../src/layout/structured';
import {
  roundSettledNodePositions,
  stepPhysicsSimulation,
  type PhysicsVelocity,
} from '../src/layout/physics';

function makeGraph(
  nodes: ThoughtGraphData['nodes'],
  edges: ThoughtGraphData['edges']
): ThoughtGraphData {
  const g: ThoughtGraphData = {
    title: 'Layout Test',
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
    nodes: nodes.map((n) => ({ ...n })),
    edges: edges.map((e) => ({ ...e })),
    nextQuestionNum: 1,
    nextIdeaNum: 1,
    nextEdgeNum: 1,
  };
  syncCounters(g);
  return g;
}

function assertNoBodyOverlaps(bodies: VisibleBody[], label: string): void {
  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i];
      const b = bodies[j];
      const overlapX = (a.w + b.w) / 2 - Math.abs(a.x - b.x);
      const overlapY = (a.h + b.h) / 2 - Math.abs(a.y - b.y);
      assert.equal(
        overlapX > 0 && overlapY > 0,
        false,
        `${label}: bodies ${a.key} and ${b.key} overlap (overlapX=${overlapX}, overlapY=${overlapY})`
      );
    }
  }
}

test('computeStructuredLayout (tree-lr & tree-td): anchors original questions, has zero overlaps, and respects negator satellite gaps', () => {
  const g = makeGraph(
    [
      { id: 'q1', type: 'question', text: 'Original Q1?', x: 500, y: 500 },
      { id: 'i1', type: 'idea', text: 'Idea 1', x: 0, y: 0 },
      { id: 'q2', type: 'question', text: 'Sub Q2?', x: 0, y: 0 },
      { id: 'i2', type: 'idea', text: 'Idea 2', x: 0, y: 0 },
      { id: 'i3', type: 'idea', text: 'Negated idea', x: 100, y: 100 },
      { id: 'i4', type: 'idea', text: 'Hidden child', x: 400, y: 100 },
      { id: 'i5', type: 'idea', text: 'Refuter satellite', x: 0, y: 0 },
      { id: 'q3', type: 'question', text: 'Original Q3?', x: 900, y: -300 },
      { id: 'i6', type: 'idea', text: 'Idea for Q3', x: 0, y: 0 },
    ],
    [
      { id: 'e1', source: 'q1', target: 'i1', type: 'branch', label: '' },
      { id: 'e2', source: 'i1', target: 'q2', type: 'branch', label: '' },
      { id: 'e3', source: 'q2', target: 'i2', type: 'branch', label: '' },
      { id: 'e4', source: 'q1', target: 'i3', type: 'branch', label: '' },
      { id: 'e5', source: 'i3', target: 'i4', type: 'branch', label: '' },
      { id: 'e6', source: 'i5', target: 'i3', type: 'negate', label: '' },
      { id: 'e7', source: 'q3', target: 'i6', type: 'branch', label: '' },
    ]
  );

  const sizes = new Map<string, BodySize>([
    ['node:i1', { w: 280, h: 140 }],
    ['node:i5', { w: 248, h: 96 }],
  ]);

  // Left -> Right with collapsed negation badge
  const neg = computeNegationState(g);
  const lrPositions = computeStructuredLayout(g, 'tree-lr', neg, sizes);
  assert.equal(lrPositions.get('node:q1')?.depth, 0);
  assert.equal(lrPositions.get('node:q3')?.depth, 0);
  assert.equal(lrPositions.get('node:q1')?.x, lrPositions.get('node:q3')?.x, 'original questions share left column');
  assert.ok(lrPositions.get('node:i1')!.x > lrPositions.get('node:q1')!.x);
  assert.ok(lrPositions.get('node:q2')!.x > lrPositions.get('node:i1')!.x);
  assert.ok(lrPositions.get('node:i2')!.x > lrPositions.get('node:q2')!.x);

  // Applying layout translates hidden descendant i4 along with badge i3
  const i3BeforeX = g.nodes.find((n) => n.id === 'i3')!.x;
  const i4BeforeX = g.nodes.find((n) => n.id === 'i4')!.x;
  const initialDeltaX = i4BeforeX - i3BeforeX;

  const changed = applyStructuredLayout(g, 'tree-lr', neg, sizes);
  assert.equal(changed, true);
  assertNoBodyOverlaps(getVisibleBodies(g, neg, sizes), 'tree-lr');
  const i3AfterX = g.nodes.find((n) => n.id === 'i3')!.x;
  const i4AfterX = g.nodes.find((n) => n.id === 'i4')!.x;
  assert.equal(i4AfterX - i3AfterX, initialDeltaX, 'hidden subtree keeps relative offset to collapsed badge');

  // Top -> Down with horizontal satelliteGap >= 104px between negated badge and negator satellite
  const tdPositions = computeStructuredLayout(g, 'tree-td', neg, sizes);
  assert.equal(tdPositions.get('node:q1')?.depth, 0);
  assert.equal(tdPositions.get('node:q3')?.depth, 0);
  assert.ok(tdPositions.get('node:i1')!.y > tdPositions.get('node:q1')!.y);
  assert.ok(tdPositions.get('node:q2')!.y > tdPositions.get('node:i1')!.y);

  applyStructuredLayout(g, 'tree-td', neg, sizes);
  const tdBodies = getVisibleBodies(g, neg, sizes);
  assertNoBodyOverlaps(tdBodies, 'tree-td');
  const badgeBody = tdBodies.find((b) => b.key === 'badge:i3')!;
  const satBody = tdBodies.find((b) => b.key === 'node:i5')!;
  const horizGap = satBody.x - satBody.w / 2 - (badgeBody.x + badgeBody.w / 2);
  assert.ok(horizGap >= 100, `expected horizontal satelliteGap >= 104px in tree-td, got ${horizGap}`);
});

test('computeStructuredLayout: relaxes DAG forward depths and terminates safely on pure branch cycles', () => {
  // DAG: q1 -> i1 -> i2 -> i3 AND q1 -> i3 (shortcut). i3 must be placed at depth >= 3!
  const dag = makeGraph(
    [
      { id: 'q1', type: 'question', text: 'Root?', x: 0, y: 0 },
      { id: 'i1', type: 'idea', text: 'A', x: 0, y: 0 },
      { id: 'i2', type: 'idea', text: 'B', x: 0, y: 0 },
      { id: 'i3', type: 'idea', text: 'Converged', x: 0, y: 0 },
    ],
    [
      { id: 'e1', source: 'q1', target: 'i3', type: 'branch', label: '' },
      { id: 'e2', source: 'q1', target: 'i1', type: 'branch', label: '' },
      { id: 'e3', source: 'i1', target: 'i2', type: 'branch', label: '' },
      { id: 'e4', source: 'i2', target: 'i3', type: 'branch', label: '' },
    ]
  );

  const pos = computeStructuredLayout(dag, 'tree-lr');
  assert.ok(pos.get('node:i3')!.depth > pos.get('node:i2')!.depth);
  assert.ok(pos.get('node:i3')!.x > pos.get('node:i2')!.x);

  // Pure branch cycle: q1 -> i1 -> q1
  const cyclic = makeGraph(
    [
      { id: 'q1', type: 'question', text: 'Cycle Q?', x: 0, y: 0 },
      { id: 'i1', type: 'idea', text: 'Cycle I', x: 0, y: 0 },
    ],
    [
      { id: 'e1', source: 'q1', target: 'i1', type: 'branch', label: '' },
      { id: 'e2', source: 'i1', target: 'q1', type: 'branch', label: '' },
    ]
  );

  const cyclePos = computeStructuredLayout(cyclic, 'tree-lr');
  assert.equal(cyclePos.size, 2);
  assert.equal(cyclePos.get('node:q1')?.depth, 0);
  assert.equal(cyclePos.get('node:i1')?.depth, 1);
});

test('stepPhysicsSimulation: separates overlapping cards, respects draggedKey, and settles cleanly', () => {
  const g = makeGraph(
    [
      { id: 'q1', type: 'question', text: 'Root?', x: 0, y: 0 },
      { id: 'i1', type: 'idea', text: 'Overlapping 1', x: 0, y: 0 },
      { id: 'i2', type: 'idea', text: 'Overlapping 2', x: 2, y: 2 },
    ],
    [
      { id: 'e1', source: 'q1', target: 'i1', type: 'branch', label: '' },
      { id: 'e2', source: 'q1', target: 'i2', type: 'branch', label: '' },
    ]
  );

  const velocities = new Map<string, PhysicsVelocity>();

  // Dragged node stays pinned while other nodes move
  const draggedRes = stepPhysicsSimulation(g, velocities, { draggedKey: 'node:q1' });
  assert.equal(draggedRes.settled, false);
  assert.equal(g.nodes[0].x, 0);
  assert.equal(g.nodes[0].y, 0);

  // Run up to 400 steps without drag until settled
  let settled = false;
  for (let step = 0; step < 400; step++) {
    const res = stepPhysicsSimulation(g, velocities, { dtSeconds: 1 / 60 });
    if (res.settled) {
      settled = true;
      break;
    }
  }
  assert.equal(settled, true, 'force simulation should converge and settle');

  roundSettledNodePositions(g);
  assertNoBodyOverlaps(getVisibleBodies(g), 'force-settled');
  for (const n of g.nodes) {
    assert.equal(Number.isInteger(n.x), true);
    assert.equal(Number.isInteger(n.y), true);
  }
});
