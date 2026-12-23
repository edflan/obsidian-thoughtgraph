import { THOUGHTGRAPH_FORMAT, type ViewMode } from '../types';

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const FORMAT_LINE_RE = /^format:\s*["']?brainstorm-canvas-v1["']?\s*$/m;

export function hasThoughtGraphFrontmatter(markdown: string): boolean {
  const match = FRONTMATTER_RE.exec(markdown);
  if (!match) return false;
  return FORMAT_LINE_RE.test(match[1]);
}

function yamlString(str: string): string {
  return '"' + str.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

export function createInitialThoughtGraphMarkdown(
  title: string,
  defaultViewMode: ViewMode = 'tree-lr',
  nowIso: string = new Date().toISOString()
): string {
  const safeTitle = title.trim() || 'Untitled Brainstorm';
  return [
    '---',
    `title: ${yamlString(safeTitle)}`,
    `format: ${THOUGHTGRAPH_FORMAT}`,
    `view: ${defaultViewMode}`,
    `created: ${nowIso}`,
    `updated: ${nowIso}`,
    'tags:',
    '  - brainstorm',
    '  - canvas',
    '---',
    '',
    `# ${safeTitle}`,
    '',
    '## Nodes',
    '',
    '- **Question** #question: What question or problem are we exploring today? <!-- pos: 0,0 --> ^q1',
    '',
    '## Links',
    '',
  ].join('\n');
}
