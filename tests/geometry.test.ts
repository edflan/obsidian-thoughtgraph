import test from 'node:test';
import assert from 'node:assert/strict';
import type { ThoughtGraphData } from '../src/types';
import { computeNegationState } from '../src/model/negation';
import { getVisibleBodies } from '../src/model/navigation';
import {
  buildCurvePath,
  computeConnectPreviewPath,
  computeEnsureInViewCamera,
  computeFitCamera,
  computeVisibleEdgeLayouts,
  computeZoomAtCamera,
  intersectRectBoundary,
  screenToWorld,
  worldToScreen,
} from '../src/view/geometry';
import {
  classifyIncomingFileData,
  reconcileSelectionAfterExternalEdit,
} from '../src/view/sync';

function sampleGraph(): ThoughtGraphData {
  return {
    title: 'Geometry Test',
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
    nodes: [
      { id: 'q1', type: 'question', text: 'Root?', x: 0, y: 0 },
      { id: 'i1', type: 'idea', text: 'Branch 1', x: 400, y: -120 },
      { id: 'i2', type: 'idea', text: 'Negated', x: 400, y: 120 },
      { id: 'i3', type: 'idea', text: 'Hidden child', x: 800, y: 120 },
      { id: 'i4', type: 'idea', text: 'Refuter', x: 400, y: 300 },
    ],
    edges: [
      { id: 'e1', source: 'q1', target: 'i1', type: 'branch', label: '' },
      { id: 'e2', source: 'q1', target: 'i2', type: 'branch', label: '' },
      { id: 'e3', source: 'i2', target: 'i3', type: 'branch', label: '' },
      { id: 'e4', source: 'i4', target: 'i2', type: 'negate', label: '' },
      { id: 'e5', source: 'i4', target: 'i3', type: 'negate', label: '' },
    ],
    nextQuestionNum: 2,
    nextIdeaNum: 5,
    nextEdgeNum: 6,
  };
}

test('screenToWorld & worldToScreen respect pane viewport offsets and zoom', () => {
  const rect = { left: 260, top: 44, width: 800, height: 600 };
  const cam = { x: 400, y: 300, zoom: 1.5 };
  const w = screenToWorld(260 + 550, 44 + 450, rect, cam);
  assert.equal(w.x, 100);
  assert.equal(w.y, 100);
  const s = worldToScreen(w.x, w.y, cam);
  assert.equal(s.x, 550);
  assert.equal(s.y, 450);

  const zoomed = computeZoomAtCamera(cam, 1.2, 550, 450);
  assert.ok(zoomed.zoom > cam.zoom);
  const sAfter = worldToScreen(w.x, w.y, zoomed);
  assert.ok(Math.abs(sAfter.x - 550) < 0.01);
  assert.ok(Math.abs(sAfter.y - 450) < 0.01);
});

test('intersectRectBoundary, buildCurvePath, and computeVisibleEdgeLayouts handle S-curves and collapsed badge grouping', () => {
  const p = intersectRectBoundary({ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 0, y: 0, w: 200, h: 80 });
  assert.equal(p.x, 104);
  assert.equal(p.y, 0);

  const curve = buildCurvePath({ x: 100, y: 0 }, { x: 400, y: 200 }, 'horizontal');
  assert.ok(curve.d.startsWith('M 100 0 C '));
  assert.equal(curve.midX, 250);
  assert.equal(curve.midY, 100);

  const g = sampleGraph();
  const neg = computeNegationState(g);
  const layouts = computeVisibleEdgeLayouts(g, 'tree-lr', neg);

  // e3 (i2->i3) is internal to the collapsed badge -> omitted
  // e4 and e5 (both i4 -> badge:i2 negate) are grouped into a single visible edge layout
  assert.equal(layouts.length, 3);
  const negGroup = layouts.find((l) => l.edge.type === 'negate');
  assert.ok(negGroup);
  assert.deepEqual(negGroup.edgeIds.sort(), ['e4', 'e5']);
  assert.equal(negGroup.toCollapsed, true);

  // tree-lr horizontal branch edge anchors at right/left centers
  const branch1 = layouts.find((l) => l.edge.id === 'e1')!;
  assert.ok(branch1.d.startsWith('M 128 0 C '));

  const preview = computeConnectPreviewPath(g, 'q1', 'i1', null);
  assert.ok(preview && preview.startsWith('M '));
});

test('computeFitCamera & computeEnsureInViewCamera frame visible bodies accurately, including large graphs in split panes', () => {
  const g = sampleGraph();
  const bodies = getVisibleBodies(g);
  const fit = computeFitCamera(bodies, 1000, 700);
  assert.ok(fit.zoom >= 0.08 && fit.zoom <= 1.15);

  // Large 3400px-wide graph in a narrow 580x700 split pane must zoom below 0.35 to fit every body
  const largeBodies = [
    { kind: 'node' as const, id: 'a', key: 'node:a', x: 0, y: -1500, w: 248, h: 88, node: g.nodes[0] },
    { kind: 'node' as const, id: 'b', key: 'node:b', x: 3200, y: 1700, w: 248, h: 88, node: g.nodes[1] },
  ];
  const splitFit = computeFitCamera(largeBodies, 580, 700);
  assert.ok(splitFit.zoom < 0.2, `expected zoom < 0.2 for large graph in split pane, got ${splitFit.zoom}`);
  for (const b of largeBodies) {
    const leftEdge = worldToScreen(b.x - b.w / 2, b.y - b.h / 2, splitFit);
    const rightEdge = worldToScreen(b.x + b.w / 2, b.y + b.h / 2, splitFit);
    assert.ok(leftEdge.x >= 0 && rightEdge.x <= 580, 'all bodies must fit horizontally in split pane');
    assert.ok(leftEdge.y >= 0 && rightEdge.y <= 700, 'all bodies must fit vertically in split pane');
  }

  const inside = computeEnsureInViewCamera({ x: 500, y: 350, zoom: 1 }, 0, 0, 1000, 700);
  assert.equal(inside, null);
  const outside = computeEnsureInViewCamera({ x: 500, y: 350, zoom: 1 }, 2000, 0, 1000, 700);
  assert.ok(outside && outside.x === -1500);
});

test('sync helpers: classifyIncomingFileData & reconcileSelectionAfterExternalEdit', () => {
  assert.equal(classifyIncomingFileData('abc', false, 'abc', true), 'ignore-echo');
  assert.equal(classifyIncomingFileData('abc', true, 'abc', true), 'initial-load');
  assert.equal(classifyIncomingFileData('abc', false, null, false), 'initial-load');
  assert.equal(classifyIncomingFileData('def', false, 'abc', true), 'external-edit');

  const g = sampleGraph();
  const neg = computeNegationState(g);

  // Existing visible node stays selected
  assert.deepEqual(
    reconcileSelectionAfterExternalEdit(g, neg, {
      selectedNodeId: 'i1',
      selectedBadgeRootId: null,
      selectedEdgeId: null,
    }),
    { selectedNodeId: 'i1', selectedBadgeRootId: null, selectedEdgeId: null }
  );

  // Newly hidden negated node maps smoothly to its collapsed badge root
  assert.deepEqual(
    reconcileSelectionAfterExternalEdit(g, neg, {
      selectedNodeId: 'i3',
      selectedBadgeRootId: null,
      selectedEdgeId: null,
    }),
    { selectedNodeId: null, selectedBadgeRootId: 'i2', selectedEdgeId: null }
  );

  // Deleted node falls back cleanly to first visible body
  assert.deepEqual(
    reconcileSelectionAfterExternalEdit(g, neg, {
      selectedNodeId: 'deleted-id',
      selectedBadgeRootId: null,
      selectedEdgeId: null,
    }),
    { selectedNodeId: 'q1', selectedBadgeRootId: null, selectedEdgeId: null }
  );
});
