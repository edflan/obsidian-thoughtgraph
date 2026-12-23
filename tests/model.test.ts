import test from 'node:test';
import assert from 'node:assert/strict';
import type { ThoughtGraphData } from '../src/types';
import { computeNegationState, pruneExpandedNegatedRoots } from '../src/model/negation';
import {
  HistoryStack,
  cloneGraph,
  computeOutgoingLinkCounts,
  computeRangeTargets,
  createEdge,
  createFreshGraph,
  deleteBranch,
  deleteEdge,
  deleteNode,
  executeDeleteRange,
  generateHintLabels,
  getRootQuestionIds,
  mergeDuplicateNode,
  nextEdgeId,
  nextNodeId,
  nudgeNodeWidth,
  setNodeWidth,
  spawnChildNode,
  spawnStandaloneQuestion,
  syncCounters,
  toggleNodeType,
} from '../src/model/graph';
import {
  createChainMemory,
  findSpatialFocusTarget,
  getVisibleBodies,
  moveChainFocus,
  moveSiblingFocus,
  nextPrimaryRootBody,
} from '../src/model/navigation';

function makeGraph(
  nodes: ThoughtGraphData['nodes'],
  edges: ThoughtGraphData['edges']
): ThoughtGraphData {
  const g: ThoughtGraphData = {
    title: 'Test Graph',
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

test('computeNegationState: cascades downstream, groups badge, respects expand/showAll', () => {
  const g = makeGraph(
    [
      { id: 'q1', type: 'question', text: 'Root?', x: 0, y: 0 },
      { id: 'i1', type: 'idea', text: 'Branch A', x: 300, y: 0 },
      { id: 'i2', type: 'idea', text: 'Sub A1', x: 600, y: 0 },
      { id: 'i3', type: 'idea', text: 'Refuter', x: 300, y: 200 },
    ],
    [
      { id: 'e1', source: 'q1', target: 'i1', type: 'branch', label: '' },
      { id: 'e2', source: 'i1', target: 'i2', type: 'branch', label: '' },
      { id: 'e3', source: 'i3', target: 'i1', type: 'negate', label: '' },
    ]
  );

  const collapsed = computeNegationState(g);
  assert.deepEqual([...collapsed.negated].sort(), ['i1', 'i2']);
  assert.deepEqual([...collapsed.directNegated], ['i1']);
  assert.deepEqual(collapsed.negationRoots, ['i1']);
  assert.equal(collapsed.collapsedBadges.length, 1);
  assert.equal(collapsed.collapsedBadges[0].rootId, 'i1');
  assert.equal(collapsed.collapsedBadges[0].count, 2);
  assert.equal(collapsed.hiddenNodes.has('i1'), true);
  assert.equal(collapsed.hiddenNodes.has('i2'), true);
  assert.equal(collapsed.hiddenNodeToBadgeRoot.get('i2'), 'i1');

  // Expanded root reveals both nodes
  const expandedRoots = new Set(['i1', 'stale']);
  pruneExpandedNegatedRoots(expandedRoots, collapsed);
  assert.deepEqual([...expandedRoots], ['i1']);

  const revealed = computeNegationState(g, { expandedNegatedRoots: expandedRoots });
  assert.equal(revealed.collapsedBadges.length, 0);
  assert.equal(revealed.hiddenNodes.size, 0);

  // Global showAllNegated reveals all without per-root expansion
  const showAll = computeNegationState(g, { showAllNegated: true });
  assert.equal(showAll.collapsedBadges.length, 0);
  assert.equal(showAll.hiddenNodes.size, 0);
});

test('computeNegationState: DAG rescue keeps shared descendant active', () => {
  const g = makeGraph(
    [
      { id: 'q1', type: 'question', text: 'Root?', x: 0, y: 0 },
      { id: 'i1', type: 'idea', text: 'Negated path', x: 300, y: -100 },
      { id: 'i2', type: 'idea', text: 'Active path', x: 300, y: 100 },
      { id: 'i3', type: 'idea', text: 'Shared child', x: 600, y: 0 },
      { id: 'i4', type: 'idea', text: 'Exclusive child', x: 600, y: -150 },
      { id: 'i5', type: 'idea', text: 'Refuter', x: 300, y: -250 },
    ],
    [
      { id: 'e1', source: 'q1', target: 'i1', type: 'branch', label: '' },
      { id: 'e2', source: 'q1', target: 'i2', type: 'branch', label: '' },
      { id: 'e3', source: 'i1', target: 'i3', type: 'branch', label: '' },
      { id: 'e4', source: 'i2', target: 'i3', type: 'branch', label: '' },
      { id: 'e5', source: 'i1', target: 'i4', type: 'branch', label: '' },
      { id: 'e6', source: 'i5', target: 'i1', type: 'negate', label: '' },
    ]
  );

  const neg = computeNegationState(g);
  assert.equal(neg.negated.has('i1'), true);
  assert.equal(neg.negated.has('i4'), true);
  assert.equal(neg.negated.has('i3'), false, 'shared DAG node should be rescued by active parent i2');
});

test('computeNegationState: negation-of-negation restores chain and mutual cycle terminates', () => {
  const g = makeGraph(
    [
      { id: 'q1', type: 'question', text: 'Root?', x: 0, y: 0 },
      { id: 'i1', type: 'idea', text: 'Target idea', x: 300, y: 0 },
      { id: 'i2', type: 'idea', text: 'First refuter', x: 300, y: 150 },
      { id: 'i3', type: 'idea', text: 'Counter-refuter', x: 300, y: 300 },
    ],
    [
      { id: 'e1', source: 'q1', target: 'i1', type: 'branch', label: '' },
      { id: 'e2', source: 'i2', target: 'i1', type: 'negate', label: '' },
      { id: 'e3', source: 'i3', target: 'i2', type: 'negate', label: '' },
    ]
  );

  const neg = computeNegationState(g);
  assert.equal(neg.negated.has('i2'), true);
  assert.equal(neg.negated.has('i1'), false, 'negating the refuter restores i1');

  // Mutual negation cycle should terminate cleanly
  const cycle = makeGraph(
    [
      { id: 'i1', type: 'idea', text: 'A', x: 0, y: 0 },
      { id: 'i2', type: 'idea', text: 'B', x: 300, y: 0 },
    ],
    [
      { id: 'e1', source: 'i1', target: 'i2', type: 'negate', label: '' },
      { id: 'e2', source: 'i2', target: 'i1', type: 'negate', label: '' },
    ]
  );
  const cycleNeg = computeNegationState(cycle);
  assert.ok(cycleNeg.negated instanceof Set);

  // Question originating a negate edge (e.g. from hand-edited Markdown) is ignored
  const qNeg = makeGraph(
    [
      { id: 'q1', type: 'question', text: 'Question', x: 0, y: 0 },
      { id: 'i1', type: 'idea', text: 'Idea', x: 300, y: 0 },
    ],
    [{ id: 'e1', source: 'q1', target: 'i1', type: 'negate', label: '' }]
  );
  assert.equal(computeNegationState(qNeg).negated.size, 0);
});

test('graph mutations: spawn, edge rules, outgoing counts, root questions, and HistoryStack', () => {
  const g = createFreshGraph('Demo', '2026-12-23T00:00:00.000Z', 'tree-lr');
  const history = new HistoryStack(3);

  assert.equal(nextNodeId(g, 'question'), 'q2');
  // Re-sync after checking nextNodeId incremented counter
  const g2 = createFreshGraph('Demo', '2026-12-23T00:00:00.000Z', 'tree-lr');

  history.push(g2, 'tree-lr');
  const spawned = spawnChildNode(g2, 'q1', 'idea', 'First idea');
  assert.ok(spawned);
  assert.equal(spawned.node.id, 'i1');
  assert.equal(spawned.edge.type, 'branch');

  const subQ = spawnChildNode(g2, 'i1', 'question', 'Sub question?');
  assert.ok(subQ);
  const standaloneQ = spawnStandaloneQuestion(g2, { x: 0, y: 300 }, 'Second root?');
  assert.equal(standaloneQ.type, 'question');

  // Root questions exclude sub-questions (q2 has incoming branch)
  const roots = getRootQuestionIds(g2);
  assert.equal(roots.has('q1'), true);
  assert.equal(roots.has(standaloneQ.id), true);
  assert.equal(roots.has(subQ.node.id), false);

  // Only idea can originate negate
  const badNeg = createEdge(g2, 'q1', 'i1', 'negate');
  assert.deepEqual(badNeg, { ok: false, reason: 'negate-requires-idea' });
  const goodRel = createEdge(g2, 'i1', standaloneQ.id, 'relate', 'links');
  assert.equal(goodRel.ok, true);
  const dupRel = createEdge(g2, 'i1', standaloneQ.id, 'relate');
  assert.deepEqual(dupRel, { ok: false, reason: 'duplicate' });
  assert.deepEqual(createEdge(g2, 'i1', 'i1', 'relate'), { ok: false, reason: 'self-loop' });

  // Outgoing link counts always include 0 for leaf nodes
  const counts = computeOutgoingLinkCounts(g2);
  assert.deepEqual(counts.get('q1'), { total: 1, branch: 1, relate: 0, negate: 0 });
  assert.deepEqual(counts.get('i1'), { total: 2, branch: 1, relate: 1, negate: 0 });
  assert.deepEqual(counts.get(subQ.node.id), { total: 0, branch: 0, relate: 0, negate: 0 });

  // Undo restores graph & viewMode cleanly
  const undone = history.undo(g2, 'freeform');
  assert.ok(undone);
  assert.equal(undone.viewMode, 'tree-lr');
  assert.equal(undone.graph.nodes.length, 1);
  assert.equal(history.canRedo, true);

  const redone = history.redo(undone.graph, undone.viewMode);
  assert.ok(redone);
  assert.equal(redone.viewMode, 'freeform');
  assert.equal(redone.graph.nodes.length, 4);

  // Delete single node & edge
  const delEdge = deleteEdge(g2, goodRel.ok ? goodRel.edge.id : '');
  assert.ok(delEdge && delEdge.removedEdges.length === 1);
  const delNode = deleteNode(g2, standaloneQ.id);
  assert.ok(delNode && delNode.deletedId === standaloneQ.id);
  assert.equal(nextEdgeId(g2).startsWith('e'), true);
});

test('toggleNodeType: preserves ID and converts outgoing negate -> relate (deduping existing relate)', () => {
  const g = makeGraph(
    [
      { id: 'i1', type: 'idea', text: 'Critique', x: 0, y: 0 },
      { id: 'i2', type: 'idea', text: 'Target 1', x: 300, y: 0 },
      { id: 'i3', type: 'idea', text: 'Target 2', x: 300, y: 150 },
    ],
    [
      { id: 'e1', source: 'i1', target: 'i2', type: 'negate', label: '' },
      { id: 'e2', source: 'i1', target: 'i3', type: 'negate', label: '' },
      { id: 'e3', source: 'i1', target: 'i3', type: 'relate', label: 'existing' },
    ]
  );

  const snapshot = cloneGraph(g);
  const res = toggleNodeType(g, 'i1');
  assert.ok(res);
  assert.equal(res.node.id, 'i1', 'block ID must be preserved');
  assert.equal(res.nextType, 'question');
  assert.equal(res.convertedNegates, 2);

  // e1 became relate, e2 was deduplicated against existing e3 relate
  assert.equal(g.edges.length, 2);
  assert.equal(g.edges.every((e) => e.type === 'relate'), true);
  assert.equal(g.edges.find((e) => e.target === 'i3')?.label, 'existing');

  // Toggle back to idea works cleanly
  const back = toggleNodeType(g, 'i1');
  assert.equal(back?.nextType, 'idea');
  assert.equal(snapshot.edges.filter((e) => e.type === 'negate').length, 2);
});

test('mergeDuplicateNode: moves sub-trees, rewires incoming links, prevents self-loops, converts negates into question', () => {
  const g = makeGraph(
    [
      { id: 'q1', type: 'question', text: 'Canonical Question?', x: 0, y: 0 },
      { id: 'i1', type: 'idea', text: 'Parent of dup', x: 0, y: 200 },
      { id: 'i2', type: 'idea', text: 'Duplicate card', x: 300, y: 200 },
      { id: 'i3', type: 'idea', text: 'Child of dup', x: 600, y: 200 },
      { id: 'i4', type: 'idea', text: 'Negated by dup', x: 600, y: 350 },
    ],
    [
      { id: 'e1', source: 'i1', target: 'i2', type: 'branch', label: '' },
      { id: 'e2', source: 'i2', target: 'i3', type: 'branch', label: '' },
      { id: 'e3', source: 'i2', target: 'i4', type: 'negate', label: '' },
      { id: 'e4', source: 'i2', target: 'q1', type: 'relate', label: 'self-loop-candidate' },
    ]
  );

  const res = mergeDuplicateNode(g, 'i2', 'q1');
  assert.ok(res);
  assert.equal(res.movedSubtrees, 1);
  assert.equal(res.convertedNegates, 1);
  assert.equal(g.nodes.some((n) => n.id === 'i2'), false);

  // Incoming branch i1 -> i2 now points i1 -> q1
  assert.ok(g.edges.some((e) => e.source === 'i1' && e.target === 'q1' && e.type === 'branch'));
  // Outgoing branch i2 -> i3 now points q1 -> i3
  assert.ok(g.edges.some((e) => e.source === 'q1' && e.target === 'i3' && e.type === 'branch'));
  // Outgoing negate i2 -> i4 converted to relate q1 -> i4 because q1 is a question
  assert.ok(g.edges.some((e) => e.source === 'q1' && e.target === 'i4' && e.type === 'relate'));
  // No self-loop q1 -> q1
  assert.equal(g.edges.some((e) => e.source === e.target), false);
});

test('deleteBranch (d$): deletes exclusively downstream branch and saves shared DAG nodes', () => {
  const g = makeGraph(
    [
      { id: 'q1', type: 'question', text: 'Root?', x: 0, y: 0 },
      { id: 'i1', type: 'idea', text: 'Delete root', x: 300, y: -100 },
      { id: 'i2', type: 'idea', text: 'Exclusive child', x: 600, y: -150 },
      { id: 'i3', type: 'idea', text: 'Other branch', x: 300, y: 100 },
      { id: 'i4', type: 'idea', text: 'Shared DAG child', x: 600, y: 0 },
    ],
    [
      { id: 'e1', source: 'q1', target: 'i1', type: 'branch', label: '' },
      { id: 'e2', source: 'i1', target: 'i2', type: 'branch', label: '' },
      { id: 'e3', source: 'i1', target: 'i4', type: 'branch', label: '' },
      { id: 'e4', source: 'q1', target: 'i3', type: 'branch', label: '' },
      { id: 'e5', source: 'i3', target: 'i4', type: 'branch', label: '' },
    ]
  );

  const res = deleteBranch(g, 'i1');
  assert.ok(res);
  assert.deepEqual([...res.deletedIds].sort(), ['i1', 'i2']);
  assert.deepEqual([...res.savedSharedIds], ['i4']);
  assert.equal(res.nextFocusId, 'q1');
  assert.deepEqual(g.nodes.map((n) => n.id).sort(), ['i3', 'i4', 'q1']);
  // Link i3 -> i4 survives
  assert.ok(g.edges.some((e) => e.source === 'i3' && e.target === 'i4'));
});

test('computeRangeTargets & executeDeleteRange: dt (exclusive) and df (inclusive) with descendant relinking', () => {
  const base = makeGraph(
    [
      { id: 'q1', type: 'question', text: 'Root?', x: 0, y: 0 },
      { id: 'i1', type: 'idea', text: 'Step 1', x: 300, y: 0 },
      { id: 'i2', type: 'idea', text: 'Step 2', x: 600, y: 0 },
      { id: 'i3', type: 'idea', text: 'Step 3', x: 900, y: 0 },
    ],
    [
      { id: 'e1', source: 'q1', target: 'i1', type: 'branch', label: '' },
      { id: 'e2', source: 'i1', target: 'i2', type: 'branch', label: '' },
      { id: 'e3', source: 'i2', target: 'i3', type: 'branch', label: '' },
    ]
  );

  // Downstream dt from i1 till i3 deletes [i1, i2], keeps i3, relinks q1 -> i3
  const gDt = cloneGraph(base);
  const dtTargets = computeRangeTargets(gDt, 'node:i1');
  const i3Target = dtTargets.find((t) => t.id === 'i3');
  assert.ok(i3Target && i3Target.direction === 'down');
  const dtRes = executeDeleteRange(gDt, i3Target, false);
  assert.ok(dtRes);
  assert.deepEqual([...dtRes.deletedNodeIds].sort(), ['i1', 'i2']);
  assert.equal(dtRes.relinkedCount, 1);
  assert.deepEqual(dtRes.nextSelection, { kind: 'node', id: 'i3' });
  assert.ok(gDt.edges.some((e) => e.source === 'q1' && e.target === 'i3' && e.type === 'branch'));

  // Downstream df from i1 through i2 deletes [i1, i2], relinks q1 -> i3
  const gDf = cloneGraph(base);
  const dfTargets = computeRangeTargets(gDf, 'node:i1');
  const i2Target = dfTargets.find((t) => t.id === 'i2');
  assert.ok(i2Target);
  const dfRes = executeDeleteRange(gDf, i2Target, true);
  assert.ok(dfRes);
  assert.deepEqual([...dfRes.deletedNodeIds].sort(), ['i1', 'i2']);
  assert.equal(dfRes.relinkedCount, 1);
  assert.deepEqual(dfRes.nextSelection, { kind: 'node', id: 'q1' });
  assert.ok(gDf.edges.some((e) => e.source === 'q1' && e.target === 'i3' && e.type === 'branch'));

  // Upstream dt from i2 till q1 deletes [i1, i2], keeps q1, relinks q1 -> i3
  const gUpDt = cloneGraph(base);
  const upTargets = computeRangeTargets(gUpDt, 'node:i2');
  const q1Target = upTargets.find((t) => t.id === 'q1');
  assert.ok(q1Target && q1Target.direction === 'up');
  const upRes = executeDeleteRange(gUpDt, q1Target, false);
  assert.ok(upRes);
  assert.deepEqual([...upRes.deletedNodeIds].sort(), ['i1', 'i2']);
  assert.equal(upRes.relinkedCount, 1);
  assert.deepEqual(upRes.nextSelection, { kind: 'node', id: 'q1' });
  assert.ok(gUpDt.edges.some((e) => e.source === 'q1' && e.target === 'i3' && e.type === 'branch'));
});

test('navigation: spatial hjkl, chain gu/gd with trail memory, siblings gn/gp, and gg root cycling', () => {
  // Intentionally scramble visual positions so chain nav proves it ignores visual coordinates
  const g = makeGraph(
    [
      { id: 'q1', type: 'question', text: 'Root 1?', x: 600, y: 0 },
      { id: 'q2', type: 'question', text: 'Root 2?', x: 0, y: 400 },
      { id: 'i1', type: 'idea', text: 'Child 1', x: 0, y: 0 },
      { id: 'i2', type: 'idea', text: 'Child 2', x: 300, y: 200 },
      { id: 'i3', type: 'idea', text: 'Grandchild 2A', x: 900, y: 200 },
      { id: 'i4', type: 'idea', text: 'Negated leaf', x: 300, y: -200 },
      { id: 'i5', type: 'idea', text: 'Hidden child', x: 600, y: -200 },
      { id: 'i6', type: 'idea', text: 'Refuter', x: 0, y: -200 },
    ],
    [
      { id: 'e1', source: 'q1', target: 'i1', type: 'branch', label: '' },
      { id: 'e2', source: 'q1', target: 'i2', type: 'branch', label: '' },
      { id: 'e3', source: 'i2', target: 'i3', type: 'branch', label: '' },
      { id: 'e4', source: 'q1', target: 'i4', type: 'branch', label: '' },
      { id: 'e5', source: 'i4', target: 'i5', type: 'branch', label: '' },
      { id: 'e6', source: 'i6', target: 'i4', type: 'negate', label: '' },
      { id: 'e7', source: 'i3', target: 'q2', type: 'relate', label: 'see also' },
    ]
  );

  const neg = computeNegationState(g);
  const bodies = getVisibleBodies(g, neg);

  // Spatial navigation from q1 (600,0) going left finds i1 (0,0)
  const left = findSpatialFocusTarget(bodies, 'node:q1', 'left');
  assert.equal(left?.id, 'i1');

  // Chain navigation ignores visual position: gd from q1 -> i1, gn -> i2, gu -> q1, gd remembers i2!
  const mem = createChainMemory();
  const down1 = moveChainFocus(
    g,
    { selectedNodeId: 'q1', selectedBadgeRootId: null, selectedEdgeId: null },
    'down',
    mem,
    neg
  );
  assert.equal(down1.kind, 'moved');
  if (down1.kind === 'moved') assert.equal(down1.target.id, 'i1');

  const sibNext = moveSiblingFocus(
    g,
    { selectedNodeId: 'i1', selectedBadgeRootId: null },
    1,
    mem,
    neg
  );
  assert.equal(sibNext?.id, 'i2');

  const up1 = moveChainFocus(
    g,
    { selectedNodeId: 'i2', selectedBadgeRootId: null, selectedEdgeId: null },
    'up',
    mem,
    neg
  );
  assert.equal(up1.kind, 'moved');
  if (up1.kind === 'moved') assert.equal(up1.target.id, 'q1');

  // Trail memory returns straight back to i2 instead of i1
  const downRemembered = moveChainFocus(
    g,
    { selectedNodeId: 'q1', selectedBadgeRootId: null, selectedEdgeId: null },
    'down',
    mem,
    neg
  );
  assert.equal(downRemembered.kind, 'moved');
  if (downRemembered.kind === 'moved') assert.equal(downRemembered.target.id, 'i2');

  // Relate fallback when no branch children exist (i3 -> q2 via relate)
  const relFollow = moveChainFocus(
    g,
    { selectedNodeId: 'i3', selectedBadgeRootId: null, selectedEdgeId: null },
    'down',
    mem,
    neg
  );
  assert.equal(relFollow.kind, 'moved');
  if (relFollow.kind === 'moved') {
    assert.equal(relFollow.target.id, 'q2');
    assert.equal(relFollow.edgeKindUsed, 'relate');
  }

  // Stepping down from a collapsed badge with hidden children returns collapsed-badge hint
  const badgeDown = moveChainFocus(
    g,
    { selectedNodeId: null, selectedBadgeRootId: 'i4', selectedEdgeId: null },
    'down',
    mem,
    neg
  );
  assert.equal(badgeDown.kind, 'collapsed-badge');

  // Stepping up/down from a selected edge jumps to source/target
  const edgeUp = moveChainFocus(
    g,
    { selectedNodeId: null, selectedBadgeRootId: null, selectedEdgeId: 'e3' },
    'up',
    mem,
    neg
  );
  assert.equal(edgeUp.kind, 'moved');
  if (edgeUp.kind === 'moved') {
    assert.equal(edgeUp.target.id, 'i2');
    assert.equal(edgeUp.edgeKindUsed, 'edge-endpoint');
  }

  // gg cycles primary root questions (q1 -> q2 -> q1)
  const nextRoot = nextPrimaryRootBody(g, 'node:q1', neg);
  assert.equal(nextRoot?.id, 'q2');
  const wrapRoot = nextPrimaryRootBody(g, 'node:q2', neg);
  assert.equal(wrapRoot?.id, 'q1');

  // Hint label generator supports both single-char and multi-char labels
  const h5 = generateHintLabels(5);
  assert.equal(h5.length, 5);
  assert.equal(new Set(h5).size, 5);
  const h30 = generateHintLabels(30);
  assert.equal(h30.length, 30);
  assert.equal(new Set(h30).size, 30);
  assert.equal(h30[0].length, 2);
});

test('setNodeWidth & nudgeNodeWidth clamp bounds, snap near default back to undefined, and reset cleanly', () => {
  const g = createFreshGraph('Resize Test');
  assert.equal(g.nodes[0].w, undefined);

  assert.equal(nudgeNodeWidth(g, 'q1', 40), 288);
  assert.equal(g.nodes[0].w, 288);

  // Nudging back to default (248) strips w completely
  assert.equal(nudgeNodeWidth(g, 'q1', -40), undefined);
  assert.equal('w' in g.nodes[0], false);

  // Clamping min & max
  assert.equal(setNodeWidth(g, 'q1', 9999), 640);
  assert.equal(setNodeWidth(g, 'q1', 50), 180);
  assert.equal(setNodeWidth(g, 'q1', null), undefined);
  assert.equal('w' in g.nodes[0], false);
});
