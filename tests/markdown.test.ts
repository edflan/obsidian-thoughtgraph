import test from 'node:test';
import assert from 'node:assert/strict';
import type { ThoughtGraphData } from '../src/types';
import { createInitialThoughtGraphMarkdown, hasThoughtGraphFrontmatter } from '../src/markdown/frontmatter';
import { parseFullCanvasMarkdown } from '../src/markdown/parser';
import {
  getOutlineNotePath,
  sanitizeFilename,
  serializeActiveOutlineMarkdown,
  serializeFullCanvasMarkdown,
} from '../src/markdown/serializer';

function sampleGraph(): ThoughtGraphData {
  return {
    title: 'Launch "Alpha" \\ Notes',
    createdAt: '2026-12-23T10:00:00.000Z',
    updatedAt: '2026-12-23T12:00:00.000Z',
    viewMode: 'tree-lr',
    nodes: [
      { id: 'q1', type: 'question', text: 'How do we launch?', x: -300, y: 0 },
      {
        id: 'i1',
        type: 'idea',
        text: 'Publish single-file demo\nWith [[Obsidian]] round-trip',
        x: 50,
        y: -120,
      },
      { id: 'q2', type: 'question', text: 'What hooks readers fast?', x: 400, y: -120 },
      {
        id: 'i2',
        type: 'idea',
        text: 'Run expensive paid ads\nAcross social channels',
        x: 50,
        y: 140,
      },
      { id: 'i3', type: 'idea', text: 'Hire ad agency', x: 400, y: 140 },
      { id: 'i4', type: 'idea', text: 'Zero marketing budget', x: 50, y: 300 },
    ],
    edges: [
      { id: 'e1', source: 'q1', target: 'i1', type: 'branch', label: '' },
      { id: 'e2', source: 'i1', target: 'q2', type: 'branch', label: '' },
      { id: 'e3', source: 'q1', target: 'i2', type: 'branch', label: '' },
      { id: 'e4', source: 'i2', target: 'i3', type: 'branch', label: '' },
      { id: 'e5', source: 'i4', target: 'i2', type: 'negate', label: 'budget "cap"' },
      { id: 'e6', source: 'q2', target: 'i4', type: 'relate', label: 'constraint' },
    ],
    nextQuestionNum: 3,
    nextIdeaNum: 5,
    nextEdgeNum: 7,
  };
}

test('serializeFullCanvasMarkdown -> parseFullCanvasMarkdown is lossless across multiline, negation, labels, and viewMode', () => {
  const original = sampleGraph();
  const md = serializeFullCanvasMarkdown(original, { nowIso: '2026-12-23T12:00:00.000Z' });

  assert.equal(hasThoughtGraphFrontmatter(md), true);
  assert.ok(md.includes('view: tree-lr'));
  assert.ok(md.includes('~~**Idea** #idea #negated: Run expensive paid ads~~'));
  assert.ok(md.includes('  ~~Across social channels~~ <!-- pos: 50,140 --> ^i2'));
  assert.ok(md.includes('[[#^i4]] --(negates: "budget \\"cap\\"")--> [[#^i2]]'));

  const parsed = parseFullCanvasMarkdown(md, { nowIso: '2026-12-23T12:00:00.000Z' });
  assert.equal(parsed.title, original.title);
  assert.equal(parsed.viewMode, 'tree-lr');
  assert.equal(parsed.createdAt, original.createdAt);
  assert.equal(parsed.updatedAt, original.updatedAt);
  assert.deepEqual(parsed.nodes, original.nodes);
  assert.deepEqual(parsed.edges, original.edges);
  assert.equal(parsed.nextQuestionNum, 3);
  assert.equal(parsed.nextIdeaNum, 5);
  assert.equal(parsed.nextEdgeNum, 7);
});

test('parseFullCanvasMarkdown handles initial template, hand-edited nodes lacking coordinates, and empty Nodes section', () => {
  const initial = createInitialThoughtGraphMarkdown('My First Map', 'tree-td', '2026-12-23T00:00:00.000Z');
  const parsedInitial = parseFullCanvasMarkdown(initial);
  assert.equal(parsedInitial.title, 'My First Map');
  assert.equal(parsedInitial.viewMode, 'tree-td');
  assert.equal(parsedInitial.nodes.length, 1);
  assert.equal(parsedInitial.nodes[0].id, 'q1');

  // Hand-edited Markdown where new nodes omit <!-- pos: x,y --> and ^id
  const handEdited = [
    '---',
    'title: "Hand Edited"',
    'format: brainstorm-canvas-v1',
    '---',
    '',
    '## Nodes',
    '',
    '- **Question** #question: Root? <!-- pos: 100,200 --> ^q1',
    '- **Idea** #idea: Added in Markdown without pos ^i1',
    '- **Idea** #idea: Standalone without id or pos',
    '',
    '## Links',
    '',
    '- [[#^q1]] --(branches)--> [[#^i1]]',
    '- [[#^q1]] --(branches)--> [[#^q1]]', // self-loop ignored
    '- [[#^q1]] --(relates to)--> [[#^missing]]', // dangling endpoint ignored
  ].join('\n');

  const parsedHand = parseFullCanvasMarkdown(handEdited);
  assert.equal(parsedHand.nodes.length, 3);
  const child = parsedHand.nodes.find((n) => n.id === 'i1');
  assert.ok(child);
  assert.equal(child.x, 400, 'auto-placed relative to positioned branch parent q1 (100 + 300)');
  assert.equal(child.y, 200);
  const autoNode = parsedHand.nodes[2];
  assert.equal(autoNode.id, 'i2');
  assert.equal(typeof autoNode.x, 'number');
  assert.equal(parsedHand.edges.length, 1);

  // Empty ## Nodes section loads cleanly unless requireNodes is set
  const emptyNodes = '---\nformat: brainstorm-canvas-v1\n---\n\n## Nodes\n\n## Links\n';
  const parsedEmpty = parseFullCanvasMarkdown(emptyNodes);
  assert.equal(parsedEmpty.nodes.length, 0);
  assert.throws(() => parseFullCanvasMarkdown(emptyNodes, { requireNodes: true }));

  // Non-canvas markdown without ## Nodes throws cleanly
  assert.throws(() => parseFullCanvasMarkdown('# Regular Note\n\nJust prose.\n'));
});

test('serializeActiveOutlineMarkdown excludes negated branches, formats sub-questions and relate links, and handles DAG re-visits', () => {
  const g = sampleGraph();
  // Add a DAG branch edge so q2 is reached twice in the outline
  g.edges.push({ id: 'e7', source: 'q1', target: 'q2', type: 'branch', label: '' });

  const { markdown, activeCount, excludedCount } = serializeActiveOutlineMarkdown(g, {
    nowIso: '2026-12-23T12:00:00.000Z',
  });

  assert.equal(activeCount, 4);
  assert.equal(excludedCount, 2);
  assert.ok(markdown.includes('## Question: How do we launch? ^q1'));
  assert.ok(markdown.includes('- Publish single-file demo'));
  assert.ok(markdown.includes('\tWith [[Obsidian]] round-trip ^i1'));
  assert.ok(markdown.includes('\t- **Question:** What hooks readers fast? *(constraint: [[#^i4|Zero marketing budget]])* ^q2'));
  assert.ok(markdown.includes('- *(see [[#^q2|What hooks readers fast?]])*'));
  assert.equal(markdown.includes('Run expensive paid ads'), false, 'negated node must be excluded');
  assert.equal(markdown.includes('Hire ad agency'), false, 'cascaded negated child must be excluded');
  assert.equal(sanitizeFilename('Launch "Alpha" / Notes!'), 'launch-alpha-notes');
});

test('serializeActiveOutlineMarkdown respects Obsidian indentUnit and keeps closing code fences clean', () => {
  const g: ThoughtGraphData = {
    title: 'Code Test',
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
    nodes: [
      { id: 'q1', type: 'question', text: 'Root?', x: 0, y: 0 },
      { id: 'i1', type: 'idea', text: 'Do code blocks work?\n```bash\necho "hi"\n```', x: 300, y: 0 },
      { id: 'i2', type: 'idea', text: '```python\ndef f():\n\treturn True\n```', x: 600, y: 0 },
    ],
    edges: [
      { id: 'e1', source: 'q1', target: 'i1', type: 'branch', label: '' },
      { id: 'e2', source: 'i1', target: 'i2', type: 'branch', label: '' },
      { id: 'e3', source: 'i1', target: 'q1', type: 'relate', label: '' },
    ],
    nextQuestionNum: 2,
    nextIdeaNum: 3,
    nextEdgeNum: 4,
  };

  const { markdown } = serializeActiveOutlineMarkdown(g, {
    nowIso: '2026-12-23T00:00:00.000Z',
    indentUnit: '\t',
  });

  // Closing fences must never have trailing ^id or relate text on the same line
  assert.equal(/```[ \t]+\^/.test(markdown), false, 'closing code fence must not be followed by ^id on same line');
  assert.ok(markdown.includes('- Do code blocks work?\n\t```bash\n\techo "hi"\n\t```\n\t*(relates to [[#^q1|Root?]])* ^i1'));
  assert.ok(markdown.includes('\t-\n\t\t```python\n\t\tdef f():\n\t\t\treturn True\n\t\t```\n\t\t^i2'));

  // Space indent option works when vault disables tabs
  const spaced = serializeActiveOutlineMarkdown(g, { indentUnit: '    ' }).markdown;
  assert.ok(spaced.includes('    -\n        ```python'));
});

test('optional node width (w:) serializes ONLY for resized cards and round-trips cleanly', () => {
  const g = sampleGraph();
  g.nodes[1].w = 420; // resize only i1

  const md = serializeFullCanvasMarkdown(g, { nowIso: '2026-12-23T12:00:00.000Z' });
  // Default-sized q1 has NO w: metadata
  assert.ok(md.includes('<!-- pos: -300,0 --> ^q1'));
  // Resized i1 includes ; w: 420 inside existing pos comment
  assert.ok(md.includes('<!-- pos: 50,-120; w: 420 --> ^i1'));

  const parsed = parseFullCanvasMarkdown(md);
  assert.equal(parsed.nodes.find((n) => n.id === 'q1')?.w, undefined);
  assert.equal(parsed.nodes.find((n) => n.id === 'i1')?.w, 420);
});

test('Active Outline export includes optional YAML source wikilink and computes companion path', () => {
  const g = sampleGraph();
  const { markdown } = serializeActiveOutlineMarkdown(g, {
    nowIso: '2026-12-23T12:00:00.000Z',
    sourceNoteName: 'Product Launch',
  });
  assert.ok(markdown.includes('source: "[[Product Launch]]"'));
  assert.equal(getOutlineNotePath('Product Launch.md'), 'Product Launch - Outline.md');
  assert.equal(
    getOutlineNotePath('Projects/Brainstorms/Product Launch.md'),
    'Projects/Brainstorms/Product Launch - Outline.md'
  );
});
