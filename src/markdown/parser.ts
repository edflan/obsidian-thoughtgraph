import {
  CARD_DEFAULT_W,
  CARD_MAX_W,
  CARD_MIN_W,
  isValidViewMode,
  type EdgeType,
  type GraphEdge,
  type GraphNode,
  type NodeType,
  type ThoughtGraphData,
  type ViewMode,
} from '../types';
import { syncCounters } from '../model/graph';

export interface ParseFullCanvasOptions {
  /** Fallback timestamp when frontmatter omits `created` or `updated`. */
  nowIso?: string;
  /** If true, throw when `## Nodes` exists but contains zero cards. Defaults to false. */
  requireNodes?: boolean;
}

function stripOuterStrike(str: string): string {
  const t = str.trim();
  if (t.startsWith('~~') && t.endsWith('~~') && t.length >= 4) {
    return t.slice(2, -2);
  }
  return str;
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

interface ParsedNodeDraft extends GraphNode {
  _needsPos: boolean;
}

/**
 * Parses a Full Canvas Obsidian Markdown document (`format: brainstorm-canvas-v1`)
 * back into a `ThoughtGraphData` graph, auto-placing any hand-edited nodes that
 * lack `<!-- pos: x,y -->` coordinates.
 */
export function parseFullCanvasMarkdown(
  markdownText: string,
  options: ParseFullCanvasOptions = {}
): ThoughtGraphData {
  const fallbackNow = options.nowIso ?? new Date().toISOString();
  const raw = markdownText.replace(/\r\n/g, '\n');
  let body = raw;
  let title = 'Imported Brainstorm';
  let createdAt = fallbackNow;
  let updatedAt = fallbackNow;
  let viewMode: ViewMode | undefined;

  // Parse optional YAML frontmatter
  const fmMatch = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(raw);
  if (fmMatch) {
    const fm = fmMatch[1];
    body = raw.slice(fmMatch[0].length);
    const tMatch = /^title:\s*(.+)$/m.exec(fm);
    if (tMatch) {
      title = unquoteYamlScalar(tMatch[1]);
    } else {
      const h1 = /^#\s+(.+)$/m.exec(body);
      if (h1) title = h1[1].trim();
    }
    const vMatch = /^view:\s*(.+)$/m.exec(fm);
    if (vMatch) {
      const candidate = unquoteYamlScalar(vMatch[1]).toLowerCase();
      if (isValidViewMode(candidate)) {
        viewMode = candidate;
      }
    }
    const cMatch = /^created:\s*(.+)$/m.exec(fm);
    if (cMatch) createdAt = unquoteYamlScalar(cMatch[1]);
    const uMatch = /^updated:\s*(.+)$/m.exec(fm);
    if (uMatch) updatedAt = unquoteYamlScalar(uMatch[1]);
  } else {
    const h1 = /^#\s+(.+)$/m.exec(body);
    if (h1) title = h1[1].trim();
  }

  // Locate ## Nodes and ## Links sections
  const lines = body.split('\n');
  let section: 'nodes' | 'links' | 'other' | null = null;
  let sawNodesHeading = false;
  const nodeBlocks: string[][] = [];
  const linkLines: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const heading = /^##\s+(.+)$/.exec(line.trim());
    if (heading) {
      const hName = heading[1].trim().toLowerCase();
      if (hName === 'nodes') {
        section = 'nodes';
        sawNodesHeading = true;
      } else if (hName === 'links') {
        section = 'links';
      } else {
        section = 'other';
      }
      continue;
    }

    if (section === 'nodes') {
      if (/^-\s+/.test(line)) {
        nodeBlocks.push([line.replace(/^-\s+/, '')]);
      } else if (/^\s{2,}/.test(line) && nodeBlocks.length > 0) {
        nodeBlocks[nodeBlocks.length - 1].push(line.replace(/^\s{2}/, ''));
      }
    } else if (section === 'links') {
      if (/^-\s+/.test(line.trim())) {
        linkLines.push(line.trim().replace(/^-\s+/, ''));
      }
    }
  }

  if (!sawNodesHeading || (options.requireNodes && nodeBlocks.length === 0)) {
    throw new Error(
      'Could not find any cards under a "## Nodes" section. Please import a Full Canvas Markdown file.'
    );
  }

  const drafts: ParsedNodeDraft[] = [];
  const usedIds = new Set<string>();
  let autoQ = 1;
  let autoI = 1;

  for (const block of nodeBlocks) {
    const lastIdx = block.length - 1;
    let lastLine = block[lastIdx];

    // Extract trailing ^id (Obsidian block ID)
    let id: string | null = null;
    const idMatch = /\s+\^([a-zA-Z0-9_-]+)\s*$/.exec(lastLine);
    if (idMatch) {
      id = idMatch[1];
      lastLine = lastLine.slice(0, idMatch.index);
    }

    // Extract <!-- pos: x,y --> or <!-- pos: x,y; w: width -->
    let x: number | null = null;
    let y: number | null = null;
    let w: number | undefined;
    const posMatch =
      /\s*<!--\s*pos:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)(?:\s*;\s*w:\s*(\d+(?:\.\d+)?))?\s*-->\s*$/.exec(
        lastLine
      );
    if (posMatch) {
      x = Number(posMatch[1]);
      y = Number(posMatch[2]);
      if (posMatch[3] !== undefined) {
        const parsedW = Math.round(
          Math.max(CARD_MIN_W, Math.min(CARD_MAX_W, Number(posMatch[3])))
        );
        if (parsedW !== CARD_DEFAULT_W) {
          w = parsedW;
        }
      }
      lastLine = lastLine.slice(0, posMatch.index);
    }
    block[lastIdx] = lastLine;

    // Parse first line header (**Question** #question: ... or **Idea** #idea: ...)
    let firstLine = stripOuterStrike(block[0]);
    let type: NodeType = 'idea';
    const headerRe = /^\*\*(Question|Idea)\*\*(?:\s+#[a-zA-Z0-9_-]+)*:\s?(.*)$/i;
    const hm = headerRe.exec(firstLine);
    if (hm) {
      type = hm[1].toLowerCase() === 'question' ? 'question' : 'idea';
      firstLine = hm[2];
    } else if (/#question\b/i.test(firstLine)) {
      type = 'question';
      firstLine = firstLine
        .replace(/#question\b/i, '')
        .replace(/#negated\b/i, '')
        .trim();
    } else {
      firstLine = firstLine
        .replace(/#idea\b/i, '')
        .replace(/#negated\b/i, '')
        .trim();
    }

    const cleanedLines = [firstLine];
    for (let j = 1; j < block.length; j++) {
      cleanedLines.push(stripOuterStrike(block[j]));
    }

    if (!id || usedIds.has(id)) {
      if (type === 'question') {
        do {
          id = `q${autoQ++}`;
        } while (usedIds.has(id));
      } else {
        do {
          id = `i${autoI++}`;
        } while (usedIds.has(id));
      }
    }
    usedIds.add(id);

    drafts.push({
      id,
      type,
      text: cleanedLines.join('\n').trimEnd(),
      x: x ?? 0,
      y: y ?? 0,
      ...(w !== undefined ? { w } : {}),
      _needsPos: x === null || y === null,
    });
  }

  const edges: GraphEdge[] = [];
  let edgeNum = 1;
  const linkRe =
    /^(?:\[\[#\^?([a-zA-Z0-9_-]+)(?:\|[^\]]*)?\]\]|\[([a-zA-Z0-9_-]+)\])\s*--\((branches|branch|relates to|relate|negates|negate)(?::\s*"((?:[^"\\]|\\.)*)")?\)-->\s*(?:\[\[#\^?([a-zA-Z0-9_-]+)(?:\|[^\]]*)?\]\]|\[([a-zA-Z0-9_-]+)\])$/i;

  for (const l of linkLines) {
    const m = linkRe.exec(l.trim());
    if (!m) continue;
    const source = m[1] || m[2];
    const rawType = m[3].toLowerCase();
    const label = m[4] ? m[4].replace(/\\(["\\])/g, '$1') : '';
    const target = m[5] || m[6];
    if (!usedIds.has(source) || !usedIds.has(target) || source === target) continue;

    const type: EdgeType = rawType.startsWith('branch')
      ? 'branch'
      : rawType.startsWith('relat')
        ? 'relate'
        : 'negate';

    edges.push({
      id: `e${edgeNum++}`,
      source,
      target,
      type,
      label,
    });
  }

  // Auto-place any nodes that lacked coordinates (e.g., hand-added in Obsidian)
  let missingIdx = 0;
  for (const n of drafts) {
    if (n._needsPos) {
      const parentEdge = edges.find((e) => e.target === n.id && e.type === 'branch');
      const parent = parentEdge
        ? drafts.find((p) => p.id === parentEdge.source && !p._needsPos)
        : undefined;
      if (parent) {
        n.x = Math.round(parent.x + 300);
        n.y = Math.round(parent.y + missingIdx * 120);
      } else {
        const col = missingIdx % 3;
        const row = Math.floor(missingIdx / 3);
        n.x = col * 310;
        n.y = row * 150;
      }
      missingIdx++;
    }
  }

  const nodes: GraphNode[] = drafts.map(({ id, type, text, x, y, w }) => ({
    id,
    type,
    text,
    x,
    y,
    ...(w !== undefined ? { w } : {}),
  }));

  const graph: ThoughtGraphData = {
    title,
    createdAt,
    updatedAt,
    ...(viewMode ? { viewMode } : {}),
    nodes,
    edges,
    nextQuestionNum: 1,
    nextIdeaNum: 1,
    nextEdgeNum: edgeNum,
  };
  syncCounters(graph);
  return graph;
}
