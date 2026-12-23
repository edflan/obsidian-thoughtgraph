import {
  BADGE_DEFAULT_H,
  BADGE_DEFAULT_W,
  CARD_DEFAULT_H,
  CARD_DEFAULT_W,
  type BodySize,
  type EdgeType,
  type GraphEdge,
  type GraphNode,
  type NegationState,
  type NodeType,
  type ThoughtGraphData,
  type ViewMode,
} from '../types';
import { computeOutgoingLinkCounts, getRootQuestionIds } from '../model/graph';
import {
  computeConnectPreviewPath,
  computeVisibleEdgeLayouts,
  type CameraState,
  type VisibleEdgeLayout,
} from './geometry';
import type {
  CanvasMode,
  ConnectActionType,
  ConnectState,
  DeleteLinkState,
  DeleteRangeState,
  EditorEntryVimMode,
  JumpState,
  LinkHintEntry,
  LinkHintState,
  SearchState,
} from './keyboard';
import { mountInlineCardEditor, type InlineCardEditorHandle } from './embedEditor';
import type { App, TFile } from 'obsidian';

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface RenderStateSnapshot {
  graph: ThoughtGraphData;
  negation: NegationState;
  viewMode: ViewMode;
  mode: CanvasMode;
  camera: CameraState;
  selectedNodeId: string | null;
  selectedBadgeRootId: string | null;
  selectedEdgeId: string | null;
  editingNodeId: string | null;
  editingInitialVimMode: EditorEntryVimMode;
  connectState: ConnectState | null;
  jumpState: JumpState | null;
  deleteLinkState: DeleteLinkState | null;
  deleteRangeState: DeleteRangeState | null;
  linkHintState: LinkHintState | null;
  searchState: SearchState;
  nodeSizes: Map<string, BodySize>;
}

export interface RendererCallbacks {
  app?: App | null;
  getFile?: () => TFile | null;
  /** Optional Obsidian MarkdownRenderer.render hook for resting card text. */
  renderMarkdown?: (markdown: string, targetEl: HTMLElement) => void | Promise<void>;
  onCardPointerDown: (e: PointerEvent, nodeId: string) => void;
  onCardResizePointerDown: (e: PointerEvent, nodeId: string) => void;
  onCardResizeReset: (nodeId: string) => void;
  onCardDoubleClick: (nodeId: string) => void;
  onBadgePointerDown: (e: PointerEvent, rootId: string) => void;
  onToggleNodeType: (nodeId: string) => void;
  onToggleBadgeExpand: (rootId: string) => void;
  onSpawnChild: (parentId: string, type: NodeType) => void;
  onStartConnect: (sourceId: string, type: ConnectActionType) => void;
  onDeleteNode: (nodeId: string) => void;
  onEditorChange: (nodeId: string, nextText: string) => void;
  onEditorCommit: (nodeId: string) => void;
  onEdgeClick: (edge: GraphEdge, isDeleteCandidate: boolean, linkHintEntry: LinkHintEntry | null) => void;
  onExecuteLinkHint: (entry: LinkHintEntry) => void;
  onWikilinkModClick: (linkText: string, event: MouseEvent) => void;
  onWikilinkHover: (linkText: string, targetEl: HTMLElement, event: MouseEvent) => void;
}

function appendHintPill(
  parent: HTMLElement,
  hint: string,
  typed: string,
  extraClasses: string[] = []
): HTMLElement {
  const tag = document.createElement('span');
  tag.className = ['jump-hint', ...extraClasses].join(' ');
  if (typed.length > 0) {
    const typedSpan = document.createElement('span');
    typedSpan.className = 'typed';
    typedSpan.textContent = typed;
    tag.appendChild(typedSpan);
  }
  const restSpan = document.createElement('span');
  restSpan.textContent = hint.slice(typed.length);
  tag.appendChild(restSpan);
  parent.appendChild(tag);
  return tag;
}

function appendHighlightedPlainText(container: HTMLElement, text: string, query: string): void {
  if (!query) {
    container.textContent = text;
    return;
  }
  const lower = text.toLowerCase();
  const q = query.toLowerCase();
  let cursor = 0;
  let idx = lower.indexOf(q, cursor);
  while (idx !== -1) {
    if (idx > cursor) {
      container.appendChild(document.createTextNode(text.slice(cursor, idx)));
    }
    const mark = document.createElement('mark');
    mark.textContent = text.slice(idx, idx + query.length);
    container.appendChild(mark);
    cursor = idx + query.length;
    idx = lower.indexOf(q, cursor);
  }
  if (cursor < text.length) {
    container.appendChild(document.createTextNode(text.slice(cursor)));
  }
}

export class CanvasRenderer {
  readonly viewportEl: HTMLElement;
  readonly worldEl: HTMLElement;
  readonly svgEl: SVGSVGElement;
  readonly edgesGroupEl: SVGGElement;
  readonly edgePreviewEl: SVGPathElement;
  readonly nodesLayerEl: HTMLElement;
  readonly linkHintsLayerEl: HTMLElement;

  private readonly svgPrefix: string;
  private readonly callbacks: RendererCallbacks;
  private activeEditorHandle: InlineCardEditorHandle | null = null;
  private activeEditorNodeId: string | null = null;
  private lastEdgeLayouts: VisibleEdgeLayout[] = [];

  constructor(hostContainer: HTMLElement, callbacks: RendererCallbacks, instanceId: string) {
    this.callbacks = callbacks;
    this.svgPrefix = `tg-${instanceId}`;

    this.viewportEl = document.createElement('div');
    this.viewportEl.className = 'tg-viewport';
    this.viewportEl.tabIndex = 0;

    this.worldEl = document.createElement('div');
    this.worldEl.className = 'tg-world';

    this.svgEl = document.createElementNS(SVG_NS, 'svg');
    this.svgEl.setAttribute('class', 'tg-edges-svg');
    this.svgEl.setAttribute('aria-hidden', 'true');
    this.svgEl.appendChild(this.buildSvgDefs());

    this.edgesGroupEl = document.createElementNS(SVG_NS, 'g');
    this.edgesGroupEl.setAttribute('class', 'tg-edges-group');
    this.svgEl.appendChild(this.edgesGroupEl);

    this.edgePreviewEl = document.createElementNS(SVG_NS, 'path');
    this.edgePreviewEl.setAttribute('class', 'edge-preview');
    this.edgePreviewEl.style.display = 'none';
    this.svgEl.appendChild(this.edgePreviewEl);

    this.nodesLayerEl = document.createElement('div');
    this.nodesLayerEl.className = 'tg-nodes-layer';

    this.linkHintsLayerEl = document.createElement('div');
    this.linkHintsLayerEl.className = 'tg-link-hints-layer';

    this.worldEl.appendChild(this.svgEl);
    this.worldEl.appendChild(this.nodesLayerEl);
    this.worldEl.appendChild(this.linkHintsLayerEl);
    this.viewportEl.appendChild(this.worldEl);
    hostContainer.appendChild(this.viewportEl);
  }

  private buildSvgDefs(): SVGDefsElement {
    const defs = document.createElementNS(SVG_NS, 'defs');
    const markers: Array<{ id: string; colorVar: string; size: string }> = [
      { id: 'arrow-branch', colorVar: 'var(--tg-edge-branch)', size: '6.5' },
      { id: 'arrow-relate', colorVar: 'var(--tg-edge-relate)', size: '6.5' },
      { id: 'arrow-negate', colorVar: 'var(--tg-edge-negate)', size: '6.5' },
      { id: 'arrow-focus', colorVar: 'var(--tg-focus-ring)', size: '6.5' },
      { id: 'arrow-muted', colorVar: 'var(--tg-edge-muted)', size: '6' },
    ];
    for (const m of markers) {
      const marker = document.createElementNS(SVG_NS, 'marker');
      marker.setAttribute('id', `${this.svgPrefix}-${m.id}`);
      marker.setAttribute('viewBox', '0 0 10 10');
      marker.setAttribute('refX', '8.5');
      marker.setAttribute('refY', '5');
      marker.setAttribute('markerWidth', m.size);
      marker.setAttribute('markerHeight', m.size);
      marker.setAttribute('orient', 'auto-start-reverse');

      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', 'M 0 1.5 L 9 5 L 0 8.5 z');
      path.setAttribute('fill', m.colorVar);
      marker.appendChild(path);
      defs.appendChild(marker);
    }
    return defs;
  }

  getLastEdgeLayouts(): VisibleEdgeLayout[] {
    return this.lastEdgeLayouts;
  }

  destroyActiveEditor(): void {
    if (this.activeEditorHandle) {
      this.activeEditorHandle.destroy();
      this.activeEditorHandle = null;
      this.activeEditorNodeId = null;
    }
  }

  getActiveEditorValue(): string | null {
    return this.activeEditorHandle ? this.activeEditorHandle.getValue() : null;
  }

  applyCameraTransform(camera: CameraState): void {
    const tx = Math.round(camera.x);
    const ty = Math.round(camera.y);
    this.worldEl.style.transform = `translate(${tx}px, ${ty}px) scale(${camera.zoom})`;
    const dotSpacing = Math.max(12, 24 * camera.zoom);
    this.viewportEl.style.backgroundSize = `${dotSpacing}px ${dotSpacing}px`;
    this.viewportEl.style.backgroundPosition = `${tx}px ${ty}px`;
  }

  renderNodesAndBadges(state: RenderStateSnapshot): void {
    // Destroy any stale inline editor before rebuilding card DOM
    if (this.activeEditorNodeId !== state.editingNodeId || !state.editingNodeId) {
      this.destroyActiveEditor();
    } else if (this.activeEditorHandle) {
      // Re-rendering while editing the same node: tear down and remount cleanly only if needed
      this.destroyActiveEditor();
    }

    const { graph, negation } = state;
    const outgoingStats = computeOutgoingLinkCounts(graph);
    const rootQuestionIds = getRootQuestionIds(graph);

    const activeQuery = state.searchState.query.trim();
    const matchIds = new Set(state.searchState.matches);
    const activeMatchId = state.searchState.matches[state.searchState.activeIndex] ?? null;

    this.viewportEl.classList.toggle('connect-mode', state.mode === 'CONNECT');

    const frag = document.createDocumentFragment();

    for (const node of graph.nodes) {
      if (negation.hiddenNodes.has(node.id)) continue;

      const isNegated = negation.negated.has(node.id);
      const isNegRoot = negation.negationRoots.includes(node.id);
      const isRootQuestion = rootQuestionIds.has(node.id);
      const isEditing = state.editingNodeId === node.id;

      const card = document.createElement('div');
      card.className = `node-card type-${node.type}`;
      card.dataset.nodeId = node.id;
      card.style.left = `${node.x}px`;
      card.style.top = `${node.y}px`;
      if (typeof node.w === 'number') {
        card.style.width = `${Math.round(node.w)}px`;
      }

      if (isRootQuestion) card.classList.add('is-root-question');
      if (isNegated) card.classList.add('is-negated');
      if (state.selectedNodeId === node.id) card.classList.add('selected');
      if (isEditing) card.classList.add('editing');

      if (state.mode === 'CONNECT' && state.connectState) {
        if (state.connectState.sourceId === node.id) {
          card.classList.add('connect-source');
        } else if (state.connectState.targetId === node.id) {
          card.classList.add(
            state.connectState.type === 'negate' ? 'connect-target-negate' : 'connect-target'
          );
        }
      }
      if (state.mode === 'DELETE_LINK' && state.deleteLinkState) {
        const dlEntry = state.deleteLinkState.entries.find(
          (e) => e.kind === 'node' && e.id === node.id && e.hint.startsWith(state.deleteLinkState!.buffer)
        );
        if (dlEntry) card.classList.add('delete-link-target');
      }
      if (state.mode === 'DELETE_RANGE' && state.deleteRangeState) {
        const drEntry = state.deleteRangeState.entries.find(
          (e) => e.kind === 'node' && e.id === node.id && e.hint.startsWith(state.deleteRangeState!.buffer)
        );
        if (drEntry) card.classList.add('delete-link-target');
      }
      if (activeQuery && matchIds.has(node.id)) {
        card.classList.add('search-match');
        if (activeMatchId === node.id) card.classList.add('search-active');
      }

      // Header
      const header = document.createElement('div');
      header.className = 'node-header';

      const metaLeft = document.createElement('div');
      metaLeft.className = 'node-meta-left';

      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'type-pill';
      pill.textContent = node.type === 'question' ? 'Question' : 'Idea';
      pill.title = 'Click or press ~ / ct to switch between Question and Idea';
      pill.addEventListener('pointerdown', (e) => e.stopPropagation());
      pill.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.mode === 'NORMAL') {
          this.callbacks.onToggleNodeType(node.id);
        }
      });
      metaLeft.appendChild(pill);

      if (isNegated) {
        const np = document.createElement('span');
        np.className = 'neg-pill';
        np.textContent = '⊘ Negated';
        metaLeft.appendChild(np);
      }
      header.appendChild(metaLeft);

      const metaRight = document.createElement('div');
      metaRight.className = 'node-meta-right';

      const outStat = outgoingStats.get(node.id) ?? { total: 0, branch: 0, relate: 0, negate: 0 };
      const outBadge = document.createElement('span');
      outBadge.className = 'out-count-badge' + (outStat.total === 0 ? ' is-zero' : '');
      outBadge.dataset.outCount = String(outStat.total);
      outBadge.textContent = `→ ${outStat.total}`;
      if (outStat.total === 0) {
        outBadge.title = '0 outgoing links';
      } else {
        const parts: string[] = [];
        if (outStat.branch) parts.push(`${outStat.branch} branch${outStat.branch === 1 ? '' : 'es'}`);
        if (outStat.relate) parts.push(`${outStat.relate} relates to`);
        if (outStat.negate) parts.push(`${outStat.negate} negates`);
        outBadge.title = `${outStat.total} outgoing link${outStat.total === 1 ? '' : 's'} (${parts.join(', ')})`;
      }
      metaRight.appendChild(outBadge);

      if (isNegRoot && isNegated) {
        const hideBtn = document.createElement('button');
        hideBtn.type = 'button';
        hideBtn.className = 'node-hide-btn';
        hideBtn.textContent = 'Hide';
        hideBtn.title = 'Collapse negated branch (za)';
        hideBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
        hideBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.callbacks.onToggleBadgeExpand(node.id);
        });
        metaRight.appendChild(hideBtn);
      } else {
        const idSpan = document.createElement('span');
        idSpan.className = 'node-id-tag';
        idSpan.textContent = `^${node.id}`;
        metaRight.appendChild(idSpan);
      }
      header.appendChild(metaRight);
      card.appendChild(header);

      // Body: Embedded Markdown Editor OR Resting Rendered Card Text
      if (isEditing) {
        const editorHost = document.createElement('div');
        editorHost.className = 'node-editor-wrap';
        card.appendChild(editorHost);

        const handle = mountInlineCardEditor({
          app: this.callbacks.app ?? null,
          file: this.callbacks.getFile?.() ?? null,
          containerEl: editorHost,
          initialValue: node.text,
          placeholder: node.type === 'question' ? 'Ask a question…' : 'Write an idea…',
          initialVimMode: state.editingInitialVimMode,
          onChange: (nextText) => this.callbacks.onEditorChange(node.id, nextText),
          onCommit: () => this.callbacks.onEditorCommit(node.id),
        });
        this.activeEditorHandle = handle;
        this.activeEditorNodeId = node.id;

        const hint = document.createElement('div');
        hint.className = 'editor-hint';
        const leftHint = document.createElement('span');
        leftHint.textContent = handle.isNativeCodeMirror
          ? 'Mod+Enter save'
          : 'Enter save · ⇧Enter newline';
        const rightHint = document.createElement('span');
        rightHint.textContent = handle.isNativeCodeMirror ? 'Esc (Normal) done' : 'Esc done';
        hint.appendChild(leftHint);
        hint.appendChild(rightHint);
        card.appendChild(hint);
      } else {
        const textEl = document.createElement('div');
        const usesPlainText = !this.callbacks.renderMarkdown;
        textEl.className =
          'node-text' +
          (usesPlainText ? ' is-plain-text' : '') +
          (node.text.trim() ? '' : ' placeholder');
        if (node.text.trim()) {
          if (this.callbacks.renderMarkdown) {
            void this.callbacks.renderMarkdown(node.text, textEl);
          } else {
            appendHighlightedPlainText(textEl, node.text, activeQuery);
          }
          // Prevent native HTML5 link drag from hijacking card pointer dragging
          textEl.addEventListener('dragstart', (e) => {
            e.preventDefault();
          });
          // Wire wikilink Mod+Click and hover preview inside rendered card content
          textEl.addEventListener('click', (e) => {
            const linkEl = (e.target as HTMLElement | null)?.closest('a.internal-link') as HTMLElement | null;
            if (!linkEl) return;
            e.preventDefault();
            if (e.metaKey || e.ctrlKey) {
              e.stopPropagation();
              const href = linkEl.getAttribute('data-href') ?? linkEl.getAttribute('href') ?? linkEl.textContent ?? '';
              if (href) this.callbacks.onWikilinkModClick(href, e);
            }
          });
          textEl.addEventListener('mouseover', (e) => {
            const linkEl = (e.target as HTMLElement | null)?.closest('a.internal-link') as HTMLElement | null;
            if (!linkEl) return;
            const href = linkEl.getAttribute('data-href') ?? linkEl.getAttribute('href') ?? linkEl.textContent ?? '';
            if (href) this.callbacks.onWikilinkHover(href, linkEl, e);
          });
        } else {
          textEl.textContent =
            node.type === 'question'
              ? 'Double-click or press i to write question…'
              : 'Double-click or press i to write idea…';
        }
        card.appendChild(textEl);
      }

      // Quick action bar
      const actions = document.createElement('div');
      actions.className = 'node-actions';
      actions.addEventListener('pointerdown', (e) => e.stopPropagation());

      const mkAct = (label: string, title: string, cls: string, fn: () => void): HTMLButtonElement => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'na-btn' + (cls ? ` ${cls}` : '');
        b.textContent = label;
        b.title = title;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          fn();
        });
        return b;
      };

      actions.appendChild(mkAct('+ Idea', 'Branch new Idea (o)', '', () => this.callbacks.onSpawnChild(node.id, 'idea')));
      actions.appendChild(mkAct('+ Q', 'Branch new Question (O)', '', () => this.callbacks.onSpawnChild(node.id, 'question')));
      actions.appendChild(mkAct('Relate', 'Draw relates-to link (r)', '', () => this.callbacks.onStartConnect(node.id, 'relate')));
      if (node.type === 'idea') {
        actions.appendChild(mkAct('Negate', 'Negate an Idea or Question (!)', 'neg', () => this.callbacks.onStartConnect(node.id, 'negate')));
      }
      actions.appendChild(mkAct('Dup', 'Mark as duplicate of another card (m)', '', () => this.callbacks.onStartConnect(node.id, 'duplicate')));
      actions.appendChild(mkAct('✕', 'Delete card (dd)', 'del', () => this.callbacks.onDeleteNode(node.id)));
      card.appendChild(actions);

      // Right-edge width resize handle (drag to resize, double-click to reset to default width)
      const resizeHandle = document.createElement('div');
      resizeHandle.className = 'node-resize-handle';
      resizeHandle.title = 'Drag to resize width · Double-click to reset';
      resizeHandle.addEventListener('pointerdown', (e) =>
        this.callbacks.onCardResizePointerDown(e, node.id)
      );
      resizeHandle.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        this.callbacks.onCardResizeReset(node.id);
      });
      card.appendChild(resizeHandle);

      // Mode hint badges on card
      if (state.mode === 'JUMP' && state.jumpState) {
        const entry = state.jumpState.entries.find((e) => e.kind === 'node' && e.id === node.id);
        if (entry && entry.hint.startsWith(state.jumpState.buffer)) {
          appendHintPill(card, entry.hint, state.jumpState.buffer);
        }
      }
      if (state.mode === 'DELETE_LINK' && state.deleteLinkState) {
        const entry = state.deleteLinkState.entries.find((e) => e.kind === 'node' && e.id === node.id);
        if (entry && entry.hint.startsWith(state.deleteLinkState.buffer)) {
          appendHintPill(card, entry.hint, state.deleteLinkState.buffer, ['delete-hint']);
        }
      }
      if (state.mode === 'DELETE_RANGE' && state.deleteRangeState) {
        const entry = state.deleteRangeState.entries.find((e) => e.kind === 'node' && e.id === node.id);
        if (entry && entry.hint.startsWith(state.deleteRangeState.buffer)) {
          appendHintPill(card, entry.hint, state.deleteRangeState.buffer, ['delete-hint']);
        }
      }

      card.addEventListener('pointerdown', (e) => this.callbacks.onCardPointerDown(e, node.id));
      card.addEventListener('dblclick', (e) => {
        if (state.editingNodeId === node.id) return;
        e.stopPropagation();
        if (state.mode === 'NORMAL') {
          this.callbacks.onCardDoubleClick(node.id);
        }
      });

      frag.appendChild(card);
    }

    // Collapsed negation badges (always read live rootNode coordinates in case layout updated them)
    const nodeById = new Map<string, GraphNode>(graph.nodes.map((n) => [n.id, n]));
    for (const b of negation.collapsedBadges) {
      const rootNode = nodeById.get(b.rootId);
      const bx = rootNode ? rootNode.x : b.x;
      const by = rootNode ? rootNode.y : b.y;
      const badge = document.createElement('div');
      badge.className = 'neg-badge';
      badge.dataset.badgeRootId = b.rootId;
      badge.style.left = `${bx}px`;
      badge.style.top = `${by}px`;
      badge.title = 'Click or press za / Enter to expand negated branch';

      if (state.selectedBadgeRootId === b.rootId) badge.classList.add('selected');
      if (state.mode === 'DELETE_LINK' && state.deleteLinkState) {
        const dlEntry = state.deleteLinkState.entries.find(
          (e) => e.kind === 'badge' && e.id === b.rootId && e.hint.startsWith(state.deleteLinkState!.buffer)
        );
        if (dlEntry) badge.classList.add('delete-link-target');
      }
      if (state.mode === 'DELETE_RANGE' && state.deleteRangeState) {
        const drEntry = state.deleteRangeState.entries.find(
          (e) => e.kind === 'badge' && e.id === b.rootId && e.hint.startsWith(state.deleteRangeState!.buffer)
        );
        if (drEntry) badge.classList.add('delete-link-target');
      }

      const iconSpan = document.createElement('span');
      iconSpan.textContent = `⊘ ${b.count} hidden`;
      badge.appendChild(iconSpan);

      if (b.preview) {
        const prevSpan = document.createElement('span');
        prevSpan.className = 'neg-badge-preview';
        prevSpan.textContent = b.preview;
        badge.appendChild(prevSpan);
      }

      if (state.mode === 'JUMP' && state.jumpState) {
        const entry = state.jumpState.entries.find((e) => e.kind === 'badge' && e.id === b.rootId);
        if (entry && entry.hint.startsWith(state.jumpState.buffer)) {
          appendHintPill(badge, entry.hint, state.jumpState.buffer);
        }
      }
      if (state.mode === 'DELETE_LINK' && state.deleteLinkState) {
        const entry = state.deleteLinkState.entries.find((e) => e.kind === 'badge' && e.id === b.rootId);
        if (entry && entry.hint.startsWith(state.deleteLinkState.buffer)) {
          appendHintPill(badge, entry.hint, state.deleteLinkState.buffer, ['delete-hint']);
        }
      }
      if (state.mode === 'DELETE_RANGE' && state.deleteRangeState) {
        const entry = state.deleteRangeState.entries.find((e) => e.kind === 'badge' && e.id === b.rootId);
        if (entry && entry.hint.startsWith(state.deleteRangeState.buffer)) {
          appendHintPill(badge, entry.hint, state.deleteRangeState.buffer, ['delete-hint']);
        }
      }

      badge.addEventListener('pointerdown', (e) => this.callbacks.onBadgePointerDown(e, b.rootId));
      frag.appendChild(badge);
    }

    this.nodesLayerEl.replaceChildren(frag);
  }

  measureVisibleBodies(nodeSizes: Map<string, BodySize>): void {
    const cards = Array.from(this.nodesLayerEl.querySelectorAll<HTMLElement>('.node-card'));
    for (const card of cards) {
      const id = card.dataset.nodeId;
      if (!id) continue;
      nodeSizes.set(`node:${id}`, {
        w: card.offsetWidth || CARD_DEFAULT_W,
        h: card.offsetHeight || CARD_DEFAULT_H,
      });
    }
    const badges = Array.from(this.nodesLayerEl.querySelectorAll<HTMLElement>('.neg-badge'));
    for (const badge of badges) {
      const id = badge.dataset.badgeRootId;
      if (!id) continue;
      nodeSizes.set(`badge:${id}`, {
        w: badge.offsetWidth || BADGE_DEFAULT_W,
        h: badge.offsetHeight || BADGE_DEFAULT_H,
      });
    }
  }

  renderEdges(state: RenderStateSnapshot): VisibleEdgeLayout[] {
    const layouts = computeVisibleEdgeLayouts(
      state.graph,
      state.viewMode,
      state.negation,
      state.nodeSizes
    );
    this.lastEdgeLayouts = layouts;

    const linkHintByEdgeId = new Map<string, LinkHintEntry>();
    if (state.mode === 'LINK_HINT' && state.linkHintState) {
      for (const entry of state.linkHintState.entries) {
        if (entry.hint.startsWith(state.linkHintState.buffer)) {
          linkHintByEdgeId.set(entry.edgeId, entry);
        }
      }
    }

    const selectedBodyKey = state.selectedNodeId
      ? `node:${state.selectedNodeId}`
      : state.selectedBadgeRootId
        ? `badge:${state.selectedBadgeRootId}`
        : null;

    const normalFrag = document.createDocumentFragment();
    const elevatedFrag = document.createDocumentFragment();

    for (const item of layouts) {
      const { edge, srcEp, tgtEp, toCollapsed, d, midX, midY } = item;
      const linkHintEntry = linkHintByEdgeId.get(edge.id) ?? null;
      const isMuted =
        toCollapsed ||
        state.negation.negated.has(edge.source) ||
        state.negation.negated.has(edge.target);
      const isSelected = state.selectedEdgeId === edge.id;
      const isDeleteCandidate =
        (state.mode === 'DELETE_LINK' &&
          Boolean(state.deleteLinkState?.candidateEdgeIds.has(edge.id))) ||
        (state.mode === 'LINK_HINT' &&
          state.linkHintState?.action === 'delete' &&
          Boolean(linkHintEntry));
      const isConnected =
        selectedBodyKey !== null &&
        !isDeleteCandidate &&
        (`${srcEp.kind}:${srcEp.id}` === selectedBodyKey ||
          `${tgtEp.kind}:${tgtEp.id}` === selectedBodyKey);

      const g = document.createElementNS(SVG_NS, 'g');

      const hit = document.createElementNS(SVG_NS, 'path');
      hit.setAttribute('d', d);
      hit.setAttribute('class', 'edge-hit');
      hit.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.callbacks.onEdgeClick(edge, isDeleteCandidate, linkHintEntry);
      });
      g.appendChild(hit);

      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      let cls = `edge-path edge-${edge.type}`;
      if (isMuted && !isSelected && !isConnected && !isDeleteCandidate && !linkHintEntry) {
        cls += ' edge-muted';
      }
      if (isConnected) cls += ' edge-connected';
      if (isSelected) cls += ' edge-selected';
      if (isDeleteCandidate) cls += ' edge-delete-candidate';
      path.setAttribute('class', cls);

      const markerKey = isDeleteCandidate
        ? 'arrow-negate'
        : isConnected && edge.type === 'branch'
          ? 'arrow-focus'
          : isMuted && !isSelected && !isConnected && !linkHintEntry && edge.type !== 'negate'
            ? 'arrow-muted'
            : `arrow-${edge.type}`;
      path.setAttribute('marker-end', `url(#${this.svgPrefix}-${markerKey})`);
      g.appendChild(path);

      const displayLabel = edge.label?.trim()
        ? edge.label.trim()
        : edge.type === 'negate'
          ? '⊘ negates'
          : '';

      if (displayLabel) {
        const clipped =
          displayLabel.length > 22 ? `${displayLabel.slice(0, 21)}…` : displayLabel;
        const approxW = Math.min(168, Math.max(66, clipped.length * 6.6 + 18));

        const labelG = document.createElementNS(SVG_NS, 'g');
        labelG.setAttribute('class', 'edge-label-pill');
        if (isMuted && !isSelected && !isConnected) labelG.setAttribute('opacity', '0.7');

        const rect = document.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('x', String(midX - approxW / 2));
        rect.setAttribute('y', String(midY - 10));
        rect.setAttribute('width', String(approxW));
        rect.setAttribute('height', '20');
        rect.setAttribute('rx', '10');
        rect.setAttribute('ry', '10');
        rect.setAttribute(
          'fill',
          edge.type === 'negate' ? 'var(--tg-neg-bg)' : 'var(--tg-surface-solid)'
        );
        rect.setAttribute(
          'stroke',
          edge.type === 'negate' ? 'var(--tg-neg-border)' : 'var(--tg-border)'
        );
        rect.setAttribute('stroke-width', '1');
        labelG.appendChild(rect);

        const txt = document.createElementNS(SVG_NS, 'text');
        txt.setAttribute('x', String(midX));
        txt.setAttribute('y', String(midY + 3.5));
        txt.setAttribute('text-anchor', 'middle');
        txt.setAttribute('font-size', '11');
        txt.setAttribute('font-weight', '600');
        txt.setAttribute('font-family', 'var(--font-interface, var(--font-text, sans-serif))');
        txt.setAttribute(
          'fill',
          edge.type === 'negate' ? 'var(--tg-neg-text)' : 'var(--tg-text-secondary)'
        );
        txt.textContent = clipped;
        labelG.appendChild(txt);

        labelG.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          this.callbacks.onEdgeClick(edge, isDeleteCandidate, linkHintEntry);
        });
        g.appendChild(labelG);
      }

      if (isConnected || isSelected || isDeleteCandidate) {
        elevatedFrag.appendChild(g);
      } else {
        normalFrag.appendChild(g);
      }
    }

    this.edgesGroupEl.replaceChildren(normalFrag, elevatedFrag);
    this.renderLinkHintsOverlay(state, layouts);
    this.renderConnectPreview(state);
    return layouts;
  }

  private renderLinkHintsOverlay(
    state: RenderStateSnapshot,
    layouts: VisibleEdgeLayout[]
  ): void {
    if (state.mode !== 'LINK_HINT' || !state.linkHintState) {
      this.linkHintsLayerEl.replaceChildren();
      return;
    }

    const byEdgeId = new Map(layouts.map((l) => [l.edge.id, l]));
    const frag = document.createDocumentFragment();
    const isDelete = state.linkHintState.action === 'delete';
    const typed = state.linkHintState.buffer;

    for (const entry of state.linkHintState.entries) {
      if (!entry.hint.startsWith(typed)) continue;
      const layout = byEdgeId.get(entry.edgeId);
      const mx = layout ? layout.midX : entry.midX;
      const my = layout ? layout.midY : entry.midY;
      entry.midX = mx;
      entry.midY = my;

      const tag = document.createElement('span');
      tag.className = 'jump-hint edge-jump-hint' + (isDelete ? ' delete-hint' : '');
      tag.style.left = `${mx}px`;
      tag.style.top = `${my}px`;
      if (typed.length > 0) {
        const typedSpan = document.createElement('span');
        typedSpan.className = 'typed';
        typedSpan.textContent = typed;
        tag.appendChild(typedSpan);
      }
      const restSpan = document.createElement('span');
      restSpan.textContent = entry.hint.slice(typed.length);
      tag.appendChild(restSpan);
      tag.title = isDelete
        ? 'Click or type hint to delete link'
        : 'Click or type hint to select link';
      tag.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.callbacks.onExecuteLinkHint(entry);
      });
      frag.appendChild(tag);
    }

    this.linkHintsLayerEl.replaceChildren(frag);
  }

  renderConnectPreview(state: RenderStateSnapshot): void {
    if (state.mode !== 'CONNECT' || !state.connectState) {
      this.edgePreviewEl.style.display = 'none';
      return;
    }

    const d = computeConnectPreviewPath(
      state.graph,
      state.connectState.sourceId,
      state.connectState.targetId,
      state.connectState.cursorWorld,
      state.nodeSizes
    );
    if (!d) {
      this.edgePreviewEl.style.display = 'none';
      return;
    }

    const previewType: EdgeType =
      state.connectState.type === 'duplicate' ? 'relate' : state.connectState.type;
    this.edgePreviewEl.setAttribute('d', d);
    this.edgePreviewEl.style.stroke = `var(--tg-edge-${previewType})`;
    this.edgePreviewEl.setAttribute('marker-end', `url(#${this.svgPrefix}-arrow-${previewType})`);
    this.edgePreviewEl.style.display = '';
  }

  syncPositionsToDOM(state: RenderStateSnapshot): void {
    const nodeById = new Map<string, GraphNode>(state.graph.nodes.map((n) => [n.id, n]));
    for (const card of Array.from(this.nodesLayerEl.querySelectorAll<HTMLElement>('.node-card'))) {
      const id = card.dataset.nodeId;
      const n = id ? nodeById.get(id) : undefined;
      if (n) {
        card.style.left = `${n.x}px`;
        card.style.top = `${n.y}px`;
        card.style.width = typeof n.w === 'number' ? `${Math.round(n.w)}px` : '';
      }
    }
    for (const badge of Array.from(this.nodesLayerEl.querySelectorAll<HTMLElement>('.neg-badge'))) {
      const id = badge.dataset.badgeRootId;
      const n = id ? nodeById.get(id) : undefined;
      if (n) {
        badge.style.left = `${n.x}px`;
        badge.style.top = `${n.y}px`;
      }
    }
    this.renderEdges(state);
  }

  setResizingCardClass(nodeId: string, resizing: boolean): void {
    const cardEl = this.nodesLayerEl.querySelector<HTMLElement>(
      `.node-card[data-node-id="${nodeId}"]`
    );
    if (cardEl) {
      cardEl.classList.toggle('resizing', resizing);
    }
  }

  setDraggingCardClass(nodeId: string, dragging: boolean): void {
    const cardEl = this.nodesLayerEl.querySelector<HTMLElement>(
      `.node-card[data-node-id="${nodeId}"]`
    );
    if (cardEl) {
      cardEl.classList.toggle('dragging', dragging);
    }
  }
}
