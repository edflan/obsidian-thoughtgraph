import {
  CARD_DEFAULT_W,
  THOUGHTGRAPH_FORMAT,
  type GraphNode,
  type NegationState,
  type ThoughtGraphData,
  type ViewMode,
} from '../types';
import { computeNegationState } from '../model/negation';

export function sanitizeFilename(title: string): string {
  return (
    (title || 'brainstorm')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'brainstorm'
  );
}

export function yamlString(str: string): string {
  return '"' + String(str || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

export function shortPreview(text: string, maxLen: number = 42): string {
  const clean = (text || 'Untitled').replace(/\s+/g, ' ').trim();
  return clean.length > maxLen ? clean.slice(0, maxLen - 1) + '…' : clean;
}

export interface SerializeFullCanvasOptions {
  negationState?: NegationState;
  viewMode?: ViewMode;
  nowIso?: string;
}

/**
 * Serializes a `ThoughtGraphData` graph into the lossless Obsidian-compatible
 * Full Canvas Markdown format (`format: brainstorm-canvas-v1`).
 */
export function serializeFullCanvasMarkdown(
  graph: ThoughtGraphData,
  options: SerializeFullCanvasOptions = {}
): string {
  const neg = options.negationState ?? computeNegationState(graph);
  const viewMode = options.viewMode ?? graph.viewMode;
  const updatedAt = options.nowIso ?? graph.updatedAt ?? new Date().toISOString();

  const lines: string[] = [
    '---',
    `title: ${yamlString(graph.title)}`,
    `format: ${THOUGHTGRAPH_FORMAT}`,
  ];
  if (viewMode) {
    lines.push(`view: ${viewMode}`);
  }
  lines.push(
    `created: ${graph.createdAt}`,
    `updated: ${updatedAt}`,
    'tags:',
    '  - brainstorm',
    '  - canvas',
    '---',
    '',
    `# ${graph.title || 'Untitled Brainstorm'}`,
    '',
    '## Nodes',
    ''
  );

  for (const n of graph.nodes) {
    const isNeg = neg.negated.has(n.id);
    const typeLabel = n.type === 'question' ? 'Question' : 'Idea';
    const tagStr = n.type === 'question' ? '#question' : '#idea';
    const negTag = isNeg ? ' #negated' : '';
    const customW =
      typeof n.w === 'number' && Math.round(n.w) !== CARD_DEFAULT_W
        ? `; w: ${Math.round(n.w)}`
        : '';
    const posMeta = `<!-- pos: ${Math.round(n.x)},${Math.round(n.y)}${customW} -->`;
    const rawLines = (n.text || '').split('\n');

    if (rawLines.length === 1) {
      const core = `**${typeLabel}** ${tagStr}${negTag}: ${rawLines[0]}`;
      const body = isNeg ? `~~${core}~~` : core;
      lines.push(`- ${body} ${posMeta} ^${n.id}`);
    } else {
      const firstCore = `**${typeLabel}** ${tagStr}${negTag}: ${rawLines[0]}`;
      lines.push(`- ${isNeg ? '~~' + firstCore + '~~' : firstCore}`);
      for (let i = 1; i < rawLines.length; i++) {
        const lineBody = isNeg && rawLines[i] ? `~~${rawLines[i]}~~` : rawLines[i];
        const suffix = i === rawLines.length - 1 ? ` ${posMeta} ^${n.id}` : '';
        lines.push(`  ${lineBody}${suffix}`);
      }
    }
  }

  lines.push('', '## Links', '');
  for (const e of graph.edges) {
    const typeWord =
      e.type === 'branch' ? 'branches' : e.type === 'relate' ? 'relates to' : 'negates';
    const trimmedLabel = e.label?.trim();
    const labelPart = trimmedLabel ? `: ${yamlString(trimmedLabel)}` : '';
    lines.push(`- [[#^${e.source}]] --(${typeWord}${labelPart})--> [[#^${e.target}]]`);
  }

  return lines.join('\n').trimEnd() + '\n';
}

export function getOutlineNotePath(sourceFilePath: string): string {
  const normalized = sourceFilePath.replace(/\\/g, '/');
  const slashIdx = normalized.lastIndexOf('/');
  const dir = slashIdx >= 0 ? normalized.slice(0, slashIdx) : '';
  const filename = slashIdx >= 0 ? normalized.slice(slashIdx + 1) : normalized;
  const stem = filename.replace(/\.md$/i, '') || 'Untitled Brainstorm';
  const outlineName = `${stem} - Outline.md`;
  return dir ? `${dir}/${outlineName}` : outlineName;
}

export interface SerializeActiveOutlineOptions {
  negationState?: NegationState;
  nowIso?: string;
  /** Optional basename of the source ThoughtGraph note for YAML `source: "[[...]]"` backlink. */
  sourceNoteName?: string;
  /** Indentation unit matching Obsidian's vault setting (defaults to `\t`). */
  indentUnit?: string;
}

export interface ActiveOutlineResult {
  markdown: string;
  activeCount: number;
  excludedCount: number;
}

/**
 * Serializes only the non-negated active ideas & questions into a clean,
 * readable Obsidian Markdown outline with multi-root `## Question:` sections,
 * nested bullets, and `[[#^id|alias]]` cross-links.
 */
export function serializeActiveOutlineMarkdown(
  graph: ThoughtGraphData,
  options: SerializeActiveOutlineOptions = {}
): ActiveOutlineResult {
  const neg = options.negationState ?? computeNegationState(graph);
  const updatedAt = options.nowIso ?? graph.updatedAt ?? new Date().toISOString();

  const nodeById = new Map<string, GraphNode>(graph.nodes.map((n) => [n.id, n]));
  const activeNodes = graph.nodes.filter((n) => !neg.negated.has(n.id));
  const activeSet = new Set(activeNodes.map((n) => n.id));

  const childrenMap = new Map<string, string[]>();
  const parentCount = new Map<string, number>();
  const relateMap = new Map<string, Array<{ target: string; label: string }>>();

  for (const n of activeNodes) {
    childrenMap.set(n.id, []);
    parentCount.set(n.id, 0);
    relateMap.set(n.id, []);
  }

  for (const e of graph.edges) {
    if (!activeSet.has(e.source) || !activeSet.has(e.target)) continue;
    if (e.type === 'branch') {
      childrenMap.get(e.source)!.push(e.target);
      parentCount.set(e.target, parentCount.get(e.target)! + 1);
    } else if (e.type === 'relate') {
      relateMap.get(e.source)!.push({ target: e.target, label: e.label });
    }
  }

  const roots = activeNodes.filter((n) => parentCount.get(n.id) === 0);
  const visited = new Set<string>();

  const lines: string[] = [
    '---',
    `title: ${yamlString(graph.title)}`,
  ];
  if (options.sourceNoteName?.trim()) {
    lines.push(`source: ${yamlString(`[[${options.sourceNoteName.trim()}]]`)}`);
  }
  lines.push(
    `created: ${graph.createdAt}`,
    `updated: ${updatedAt}`,
    'tags:',
    '  - brainstorm',
    '  - outline',
    '---',
    '',
    `# ${graph.title || 'Untitled Brainstorm'}`,
    ''
  );

  const formatRelates = (nodeId: string): string => {
    const rels = relateMap.get(nodeId) ?? [];
    if (rels.length === 0) return '';
    const parts = rels.map((r) => {
      const tgt = nodeById.get(r.target);
      const alias = shortPreview(tgt?.text || r.target);
      const prefix = r.label ? `${r.label}: ` : 'relates to ';
      return `*(${prefix}[[#^${r.target}|${alias}]])*`;
    });
    return ' ' + parts.join(' ');
  };

  const indentUnit = options.indentUnit ?? '\t';
  const fenceOpenRe = /^\s*(`{3,}|~{3,})/;
  const fenceCloseRe = /^\s*(`{3,}|~{3,})\s*$/;

  const renderTree = (nodeId: string, depth: number): void => {
    const node = nodeById.get(nodeId);
    if (!node) return;
    const indent = indentUnit.repeat(depth);
    const contIndent = indentUnit.repeat(depth + 1);
    const relSuffix = formatRelates(nodeId);
    const textLines = (node.text || '(empty)').split('\n');
    const prefix = node.type === 'question' ? '**Question:** ' : '';

    if (visited.has(nodeId)) {
      lines.push(`${indent}- *(see [[#^${nodeId}|${shortPreview(node.text)}]])*`);
      return;
    }
    visited.add(nodeId);

    const endsWithFence = fenceCloseRe.test(textLines[textLines.length - 1]);
    const startsWithFence = textLines.length > 1 && fenceOpenRe.test(textLines[0]);

    if (textLines.length === 1 && !endsWithFence) {
      lines.push(`${indent}- ${prefix}${textLines[0]}${relSuffix} ^${nodeId}`);
    } else if (startsWithFence) {
      lines.push(prefix ? `${indent}- ${prefix.trimEnd()}` : `${indent}-`);
      for (let i = 0; i < textLines.length; i++) {
        const line = textLines[i];
        const isLast = i === textLines.length - 1;
        if (isLast && !endsWithFence) {
          lines.push(`${contIndent}${line}${relSuffix} ^${nodeId}`);
        } else {
          lines.push(line ? `${contIndent}${line}` : contIndent);
        }
      }
      if (endsWithFence) {
        const refLine = relSuffix ? `${relSuffix.trim()} ^${nodeId}` : `^${nodeId}`;
        lines.push(`${contIndent}${refLine}`);
      }
    } else {
      lines.push(`${indent}- ${prefix}${textLines[0]}`);
      for (let i = 1; i < textLines.length; i++) {
        const line = textLines[i];
        const isLast = i === textLines.length - 1;
        if (isLast && !endsWithFence) {
          lines.push(`${contIndent}${line}${relSuffix} ^${nodeId}`);
        } else {
          lines.push(line ? `${contIndent}${line}` : contIndent);
        }
      }
      if (endsWithFence) {
        const refLine = relSuffix ? `${relSuffix.trim()} ^${nodeId}` : `^${nodeId}`;
        lines.push(`${contIndent}${refLine}`);
      }
    }

    for (const childId of childrenMap.get(nodeId) ?? []) {
      renderTree(childId, depth + 1);
    }
  };

  const renderRootSection = (root: GraphNode): void => {
    visited.add(root.id);
    const relSuffix = formatRelates(root.id);
    const textLines = (root.text || '(empty)').split('\n');
    const headPrefix = root.type === 'question' ? 'Question: ' : 'Idea: ';
    lines.push(`## ${headPrefix}${textLines[0]}${relSuffix} ^${root.id}`);
    if (textLines.length > 1) {
      lines.push('');
      for (let i = 1; i < textLines.length; i++) {
        lines.push(textLines[i]);
      }
    }
    lines.push('');
    const kids = childrenMap.get(root.id) ?? [];
    if (kids.length > 0) {
      for (const kid of kids) renderTree(kid, 0);
      lines.push('');
    }
  };

  for (const root of roots) {
    renderRootSection(root);
  }
  // Any remaining active nodes inside isolated branch cycles
  for (const n of activeNodes) {
    if (!visited.has(n.id)) renderRootSection(n);
  }

  return {
    markdown: lines.join('\n').trimEnd() + '\n',
    activeCount: activeNodes.length,
    excludedCount: graph.nodes.length - activeNodes.length,
  };
}
