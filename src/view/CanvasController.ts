import type { App, TFile } from 'obsidian';
import {
  isStructuredView,
  VIEW_MODES,
  type BodySize,
  type ChainDirection,
  type EdgeType,
  type GraphEdge,
  type HistorySnapshot,
  type NegationState,
  type NodeType,
  type SpatialDirection,
  type ThoughtGraphData,
  type ViewMode,
} from '../types';
import {
  HistoryStack,
  cloneGraph,
  computeRangeTargets,
  createEdge,
  createFreshGraph,
  deleteBranch as deleteBranchModel,
  deleteEdge as deleteEdgeModel,
  deleteEdgesByIds,
  deleteNode as deleteNodeModel,
  executeDeleteRange as executeDeleteRangeModel,
  generateHintLabels,
  getEdge,
  getNode,
  mergeDuplicateNode as mergeDuplicateNodeModel,
  nudgeNodeWidth as nudgeNodeWidthModel,
  setNodeWidth as setNodeWidthModel,
  spawnChildNode as spawnChildNodeModel,
  spawnStandaloneQuestion as spawnStandaloneQuestionModel,
  syncCounters,
  toggleNodeType as toggleNodeTypeModel,
} from '../model/graph';
import { computeNegationState, pruneExpandedNegatedRoots } from '../model/negation';
import {
  createChainMemory,
  findSpatialFocusTarget,
  getVisibleBodies,
  moveChainFocus as moveChainFocusModel,
  moveSiblingFocus as moveSiblingFocusModel,
  nextPrimaryRootBody,
} from '../model/navigation';
import { applyStructuredLayout } from '../layout/structured';
import {
  roundSettledNodePositions,
  stepPhysicsSimulation,
  type PhysicsVelocity,
} from '../layout/physics';
import { shortPreview } from '../markdown/serializer';
import {
  computeEnsureInViewCamera,
  computeFitCamera,
  computeZoomAtCamera,
  screenToWorld,
  worldToScreen,
  type CameraState,
  type Point,
  type VisibleEdgeLayout,
} from './geometry';
import {
  handleCanvasKeydown,
  matchHintKey,
  type CanvasMode,
  type ConnectActionType,
  type ConnectState,
  type DeleteLinkState,
  type DeleteRangeEntry,
  type DeleteRangeState,
  type EditorEntryVimMode,
  type JumpState,
  type KeyboardHost,
  type LinkHintEntry,
  type LinkHintState,
  type SearchState,
} from './keyboard';
import { CanvasRenderer, type RenderStateSnapshot } from './renderer';
import { CanvasInteractions } from './interactions';
import { createShortcutsDrawer, type ShortcutsDrawerHandle } from './shortcutsDrawer';
import { reconcileSelectionAfterExternalEdit } from './sync';

const VIEW_LABELS: Record<ViewMode, string> = {
  freeform: 'Freeform',
  'tree-lr': 'Left → Right',
  'tree-td': 'Top → Down',
  force: 'Force Graph',
};

const VIEW_TOASTS: Record<ViewMode, string> = {
  freeform: 'Freeform view — drag and position cards freely',
  'tree-lr': 'Left → Right view — original questions on the left, branching outward right',
  'tree-td': 'Top → Down view — original questions at the top, branching downward',
  force: 'Force Graph view — physics auto-spacing enabled',
};

export interface CanvasEnvironment {
  app?: App | null;
  getFile?: () => TFile | null;
  notify: (message: string) => void;
  onDirty: () => void;
  onHeaderStateChange?: (info: {
    viewMode: ViewMode;
    showAllNegated: boolean;
    negatedCount: number;
    shortcutsOpen: boolean;
  }) => void;
  beforeRenderCards?: () => void;
  renderMarkdown?: (markdown: string, targetEl: HTMLElement) => void | Promise<void>;
  onWikilinkModClick?: (linkText: string, event: MouseEvent) => void;
  onWikilinkHover?: (linkText: string, targetEl: HTMLElement, event: MouseEvent) => void;
}

let nextControllerInstanceId = 1;

export class CanvasController {
  private readonly hostEl: HTMLElement;
  private readonly env: CanvasEnvironment;
  private readonly renderer: CanvasRenderer;
  private readonly interactions: CanvasInteractions;
  private readonly shortcutsDrawer: ShortcutsDrawerHandle;
  private readonly history = new HistoryStack();
  private readonly chainMemory = createChainMemory();
  private readonly nodeSizes = new Map<string, BodySize>();
  private readonly velocities = new Map<string, PhysicsVelocity>();
  private readonly expandedNegatedRoots = new Set<string>();
  private readonly unbinders: Array<() => void> = [];

  private graph: ThoughtGraphData = createFreshGraph();
  private negation: NegationState = computeNegationState(this.graph);
  private viewMode: ViewMode = 'tree-lr';
  private lastNonForceViewMode: ViewMode = 'tree-lr';
  private physicsEnabled = false;
  private physicsRaf: number | null = null;
  private lastFrameTime = 0;

  private camera: CameraState = { x: 400, y: 300, zoom: 1 };
  private mode: CanvasMode = 'NORMAL';
  private pendingKey: string | null = null;
  private pendingTimer: number | null = null;
  private remeasureRaf: number | null = null;

  private selectedNodeId: string | null = 'q1';
  private selectedBadgeRootId: string | null = null;
  private selectedEdgeId: string | null = null;
  private editingNodeId: string | null = null;
  private editingInitialVimMode: EditorEntryVimMode = 'insert';
  private showAllNegated = false;

  private connectState: ConnectState | null = null;
  private jumpState: JumpState | null = null;
  private deleteLinkState: DeleteLinkState | null = null;
  private deleteRangeState: DeleteRangeState | null = null;
  private linkHintState: LinkHintState | null = null;
  private searchState: SearchState = {
    query: '',
    includeHidden: false,
    matches: [],
    activeIndex: 0,
  };

  // Overlay DOM elements
  private readonly modePillEl: HTMLElement;
  private readonly viewPillEl: HTMLElement;
  private readonly pendingKeyEl: HTMLElement;
  private readonly statusMsgEl: HTMLElement;
  private readonly zoomReadoutEl: HTMLElement;
  private readonly searchBarEl: HTMLElement;
  private readonly searchInputEl: HTMLInputElement;
  private readonly searchCountEl: HTMLElement;
  private readonly searchHiddenBtnEl: HTMLButtonElement;
  private readonly edgeInspectorEl: HTMLElement;
  private readonly edgeTypeSelectEl: HTMLSelectElement;
  private readonly edgeLabelInputEl: HTMLInputElement;

  constructor(hostEl: HTMLElement, env: CanvasEnvironment) {
    this.hostEl = hostEl;
    this.env = env;

    const instanceId = String(nextControllerInstanceId++);
    this.renderer = new CanvasRenderer(
      hostEl,
      {
        app: env.app ?? null,
        getFile: env.getFile,
        renderMarkdown: env.renderMarkdown,
        onCardPointerDown: (e, nodeId) => this.interactions.onCardPointerDown(e, nodeId),
        onCardResizePointerDown: (e, nodeId) =>
          this.interactions.onCardResizePointerDown(e, nodeId),
        onCardResizeReset: (nodeId) => this.resetNodeWidth(nodeId),
        onCardDoubleClick: (nodeId) => this.startEditingNode(nodeId, 'normal'),
        onBadgePointerDown: (e, rootId) => this.interactions.onBadgePointerDown(e, rootId),
        onToggleNodeType: (nodeId) => {
          this.selectedNodeId = nodeId;
          this.selectedBadgeRootId = null;
          this.selectedEdgeId = null;
          this.toggleNodeType(nodeId);
        },
        onToggleBadgeExpand: (rootId) => this.toggleBadgeExpand(rootId),
        onSpawnChild: (parentId, type) => this.spawnChildNode(parentId, type),
        onStartConnect: (sourceId, type) => this.startConnectMode(sourceId, type),
        onDeleteNode: (nodeId) => this.deleteNode(nodeId),
        onEditorChange: (nodeId, nextText) => {
          const n = getNode(this.graph, nodeId);
          if (n && n.text !== nextText) {
            n.text = nextText;
            this.markDirty();
          }
        },
        onEditorCommit: (nodeId) => {
          if (this.editingNodeId === nodeId) {
            this.finishEditingNode();
          }
        },
        onEdgeClick: (edge, isDeleteCandidate, linkHintEntry) =>
          this.handleEdgeClick(edge, isDeleteCandidate, linkHintEntry),
        onExecuteLinkHint: (entry) => this.executeLinkHint(entry),
        onWikilinkModClick: (linkText, event) => env.onWikilinkModClick?.(linkText, event),
        onWikilinkHover: (linkText, targetEl, event) =>
          env.onWikilinkHover?.(linkText, targetEl, event),
      },
      instanceId
    );

    this.interactions = new CanvasInteractions({
      getViewportEl: () => this.renderer.viewportEl,
      getWorldEl: () => this.renderer.worldEl,
      getGraph: () => this.graph,
      getNegation: () => this.negation,
      getViewMode: () => this.viewMode,
      getMode: () => this.mode,
      getCamera: () => this.camera,
      setCamera: (next) => {
        this.camera = next;
        this.applyCamera();
      },
      getEditingNodeId: () => this.editingNodeId,
      getConnectState: () => this.connectState,
      finishEditingNode: () => this.finishEditingNode(),
      openCardForEdit: (nodeId) => this.startEditingNode(nodeId, 'normal'),
      focusViewport: () => this.focusViewport(),
      selectNode: (nodeId) => {
        if (
          this.selectedNodeId === nodeId &&
          this.selectedBadgeRootId === null &&
          this.selectedEdgeId === null
        ) {
          return;
        }
        this.selectedNodeId = nodeId;
        this.selectedBadgeRootId = null;
        this.selectedEdgeId = null;
        this.recomputeAndRender();
      },
      clearSelectedEdge: () => {
        if (this.selectedEdgeId) {
          this.selectedEdgeId = null;
          this.recomputeAndRender();
        }
      },
      completeConnect: (targetId) => {
        if (!this.connectState) return;
        const { sourceId, type } = this.connectState;
        this.connectState = null;
        this.mode = 'NORMAL';
        this.completeConnectAction(sourceId, targetId, type);
      },
      cancelConnectMode: () => this.cancelConnectMode(),
      handleDeleteLinkClick: (kind, id) => {
        const entry = this.deleteLinkState?.entries.find((en) => en.kind === kind && en.id === id);
        if (entry) this.deleteEdgesBetween(entry.edgeIds);
        else this.cancelDeleteLinkMode();
      },
      cancelDeleteLinkMode: () => this.cancelDeleteLinkMode(),
      handleDeleteRangeClick: (kind, id) => {
        const entry = this.deleteRangeState?.entries.find((en) => en.kind === kind && en.id === id);
        if (entry) this.executeDeleteRange(entry);
        else this.cancelDeleteRangeMode();
      },
      cancelDeleteRangeMode: () => this.cancelDeleteRangeMode(),
      cancelLinkHintMode: () => this.cancelLinkHintMode(),
      cancelJumpMode: () => {
        this.jumpState = null;
        this.mode = 'NORMAL';
        this.recomputeAndRender();
      },
      toggleBadgeExpand: (rootId) => this.toggleBadgeExpand(rootId),
      spawnStandaloneQuestionAt: (worldPt) => this.spawnStandaloneQuestion(worldPt),
      switchStructuredToFreeformOnDrag: () => {
        this.viewMode = 'freeform';
        this.lastNonForceViewMode = 'freeform';
        this.physicsEnabled = false;
        this.graph.viewMode = 'freeform';
        this.updateStatusBar();
        this.emitHeaderState();
        this.env.notify('Switched to Freeform view — press 2 for Left → Right');
      },
      commitDragSnapshot: (snapshot) => {
        this.history.push(snapshot.graph, snapshot.viewMode);
        this.markDirty();
      },
      syncPositionsToDOM: () => this.renderer.syncPositionsToDOM(this.getRenderSnapshot()),
      onCardWidthLiveChanged: () => this.handleLiveCardResize(),
      renderConnectPreview: () => this.renderer.renderConnectPreview(this.getRenderSnapshot()),
      setDraggingCardClass: (nodeId, dragging) =>
        this.renderer.setDraggingCardClass(nodeId, dragging),
      setResizingCardClass: (nodeId, resizing) =>
        this.renderer.setResizingCardClass(nodeId, resizing),
      wakePhysics: (boost) => this.wakePhysics(boost),
    });

    // Build on-demand overlays (Edge Inspector, Search Bar, Status Bar, Zoom, Shortcuts Drawer)
    const overlays = this.buildOverlays();
    this.modePillEl = overlays.modePillEl;
    this.viewPillEl = overlays.viewPillEl;
    this.pendingKeyEl = overlays.pendingKeyEl;
    this.statusMsgEl = overlays.statusMsgEl;
    this.zoomReadoutEl = overlays.zoomReadoutEl;
    this.searchBarEl = overlays.searchBarEl;
    this.searchInputEl = overlays.searchInputEl;
    this.searchCountEl = overlays.searchCountEl;
    this.searchHiddenBtnEl = overlays.searchHiddenBtnEl;
    this.edgeInspectorEl = overlays.edgeInspectorEl;
    this.edgeTypeSelectEl = overlays.edgeTypeSelectEl;
    this.edgeLabelInputEl = overlays.edgeLabelInputEl;

    this.shortcutsDrawer = createShortcutsDrawer(this.hostEl, () => {
      this.shortcutsDrawer.setOpen(false);
      this.emitHeaderState();
      this.focusViewport();
    });

    this.bindPaneKeyboard();
  }

  getGraph(): ThoughtGraphData {
    return this.graph;
  }

  getViewMode(): ViewMode {
    return this.viewMode;
  }

  getShowAllNegated(): boolean {
    return this.showAllNegated;
  }

  getNegatedCount(): number {
    return this.negation.negated.size;
  }

  isShortcutsOpen(): boolean {
    return this.shortcutsDrawer.isOpen();
  }

  focusViewport(): void {
    this.renderer.viewportEl.focus({ preventScroll: true });
  }

  /**
   * Loads a parsed graph into the canvas.
   * - `preserveView = false` (initial load): resets history/expansions, applies viewMode, fits camera.
   * - `preserveView = true` (external edit): preserves camera & selection (if present), resets history.
   */
  loadGraph(
    graph: ThoughtGraphData,
    fallbackViewMode: ViewMode,
    options: { preserveView: boolean }
  ): void {
    this.finishEditingWithoutSave();
    this.clearTransientModes();
    this.stopPhysicsLoop();
    this.history.clear();
    this.chainMemory.parentMemory.clear();
    this.chainMemory.childMemory.clear();

    const prevSelection = {
      selectedNodeId: this.selectedNodeId,
      selectedBadgeRootId: this.selectedBadgeRootId,
      selectedEdgeId: this.selectedEdgeId,
    };

    this.graph = graph;
    syncCounters(this.graph);
    const nextView = graph.viewMode ?? (options.preserveView ? this.viewMode : fallbackViewMode);
    this.viewMode = nextView;
    this.graph.viewMode = nextView;
    this.physicsEnabled = nextView === 'force';
    if (nextView !== 'force') {
      this.lastNonForceViewMode = nextView;
    }

    if (!options.preserveView) {
      this.expandedNegatedRoots.clear();
      this.showAllNegated = false;
      this.negation = computeNegationState(this.graph);
      const bodies = getVisibleBodies(this.graph, this.negation, this.nodeSizes);
      const first = bodies[0] ?? null;
      this.selectedNodeId = first?.kind === 'node' ? first.id : null;
      this.selectedBadgeRootId = first?.kind === 'badge' ? first.id : null;
      this.selectedEdgeId = null;
    } else {
      this.negation = computeNegationState(this.graph, {
        showAllNegated: this.showAllNegated,
        expandedNegatedRoots: this.expandedNegatedRoots,
      });
      pruneExpandedNegatedRoots(this.expandedNegatedRoots, this.negation);
      const reconciled = reconcileSelectionAfterExternalEdit(
        this.graph,
        this.negation,
        prevSelection
      );
      this.selectedNodeId = reconciled.selectedNodeId;
      this.selectedBadgeRootId = reconciled.selectedBadgeRootId;
      this.selectedEdgeId = reconciled.selectedEdgeId;
    }

    this.recomputeAndRender();

    if (!options.preserveView) {
      requestAnimationFrame(() => {
        this.fitToView();
      });
    } else {
      this.applyCamera();
    }

    if (this.physicsEnabled) {
      this.wakePhysics(1.0);
    }
  }

  /**
   * Called after async `MarkdownRenderer.render` finishes so edge anchors
   * hug the final measured height of multi-line Markdown cards.
   */
  scheduleRemeasure(): void {
    if (this.remeasureRaf !== null) return;
    this.remeasureRaf = requestAnimationFrame(() => {
      this.remeasureRaf = null;
      this.renderer.measureVisibleBodies(this.nodeSizes);
      if (isStructuredView(this.viewMode)) {
        const moved = applyStructuredLayout(
          this.graph,
          this.viewMode,
          this.negation,
          this.nodeSizes
        );
        if (moved) {
          this.renderer.syncPositionsToDOM(this.getRenderSnapshot());
          return;
        }
      }
      this.renderer.renderEdges(this.getRenderSnapshot());
    });
  }

  destroy(): void {
    this.stopPhysicsLoop();
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    if (this.remeasureRaf !== null) {
      cancelAnimationFrame(this.remeasureRaf);
      this.remeasureRaf = null;
    }
    this.renderer.destroyActiveEditor();
    this.interactions.destroy();
    for (const unbind of this.unbinders) {
      unbind();
    }
    this.unbinders.length = 0;
  }

  // ============================================================
  // PUBLIC VIEW & HEADER ACTIONS
  // ============================================================
  setViewMode(
    nextMode: ViewMode,
    options: { recordHistory?: boolean; fit?: boolean; announce?: boolean } = {}
  ): void {
    const recordHistory = options.recordHistory ?? true;
    const fit = options.fit ?? true;
    const announce = options.announce ?? true;
    const prevMode = this.viewMode;

    if (nextMode === prevMode) {
      if (isStructuredView(nextMode)) {
        this.recomputeAndRender();
        if (fit) this.fitToView();
        if (announce) this.env.notify(`Aligned ${VIEW_LABELS[nextMode]} view`);
      } else if (nextMode === 'force') {
        this.wakePhysics(1.0);
      }
      return;
    }

    if (recordHistory && isStructuredView(nextMode)) {
      this.pushHistory();
    }

    this.viewMode = nextMode;
    this.graph.viewMode = nextMode;
    this.physicsEnabled = nextMode === 'force';
    if (nextMode !== 'force') {
      this.lastNonForceViewMode = nextMode;
    }

    if (this.physicsEnabled) {
      this.recomputeAndRender();
      this.wakePhysics(1.0);
    } else {
      this.stopPhysicsLoop();
      this.recomputeAndRender();
      if (fit && isStructuredView(nextMode)) {
        this.fitToView();
      }
    }

    this.markDirty();
    if (announce) this.env.notify(VIEW_TOASTS[nextMode]);
  }

  cycleViewMode(): void {
    const idx = VIEW_MODES.indexOf(this.viewMode);
    const nextMode = VIEW_MODES[(idx + 1) % VIEW_MODES.length];
    this.setViewMode(nextMode);
  }

  togglePhysics(): void {
    if (this.viewMode === 'force') {
      const fallback =
        this.lastNonForceViewMode && this.lastNonForceViewMode !== 'force'
          ? this.lastNonForceViewMode
          : 'freeform';
      this.setViewMode(fallback, { recordHistory: false, fit: false });
    } else {
      this.setViewMode('force', { recordHistory: false, fit: false });
    }
  }

  toggleShowAllNegated(): void {
    const next = !this.showAllNegated;
    this.setShowAllNegated(next);
    this.env.notify(next ? 'Revealed all negated branches' : 'Collapsed all negated branches');
  }

  toggleShortcutsDrawer(): void {
    const next = !this.shortcutsDrawer.isOpen();
    this.shortcutsDrawer.setOpen(next);
    this.emitHeaderState();
  }

  /**
   * Triggers the same action as pressing `i` in NORMAL mode (edit selected card in Insert mode,
   * or expand selected collapsed badge). Used by Obsidian `Scope` for `F2`.
   */
  editSelectedFromKey(): boolean {
    if (this.mode !== 'NORMAL') return false;
    if (this.selectedNodeId) {
      this.startEditingNode(this.selectedNodeId, 'insert');
      return true;
    }
    if (this.selectedBadgeRootId) {
      this.toggleBadgeExpand(this.selectedBadgeRootId);
      return true;
    }
    return false;
  }

  fitToView(): void {
    this.renderer.measureVisibleBodies(this.nodeSizes);
    const bodies = getVisibleBodies(this.graph, this.negation, this.nodeSizes);
    const { width, height } = this.getViewportSize();
    const rightInset = this.shortcutsDrawer.isOpen() && width > 680 ? 330 : 0;
    this.camera = computeFitCamera(bodies, width, height, rightInset);
    this.applyCamera();
  }

  resetZoom100(): void {
    const anchorId = this.selectedNodeId ?? this.selectedBadgeRootId;
    const anchor = anchorId ? getNode(this.graph, anchorId) : undefined;
    this.camera = { ...this.camera, zoom: 1 };
    if (anchor) {
      this.centerOnWorld(anchor.x, anchor.y);
    } else {
      this.applyCamera();
    }
    this.env.notify('Zoom reset to 100%');
  }

  focusOriginalQuestions(): void {
    const currentKey = this.selectedNodeId
      ? `node:${this.selectedNodeId}`
      : this.selectedBadgeRootId
        ? `badge:${this.selectedBadgeRootId}`
        : null;
    const target = nextPrimaryRootBody(this.graph, currentKey, this.negation);
    if (!target) return;

    if (target.kind === 'node') {
      this.selectedNodeId = target.id;
      this.selectedBadgeRootId = null;
    } else {
      this.selectedBadgeRootId = target.id;
      this.selectedNodeId = null;
    }
    this.selectedEdgeId = null;
    this.recomputeAndRender();

    const { width, height } = this.getViewportSize();
    if (this.viewMode === 'tree-lr') {
      const leftPad = Math.min(220, width * 0.24);
      this.camera = {
        ...this.camera,
        x: leftPad - target.x * this.camera.zoom,
        y: height / 2 - target.y * this.camera.zoom,
      };
      this.applyCamera();
    } else if (this.viewMode === 'tree-td') {
      const rightOffset = this.shortcutsDrawer.isOpen() && width > 680 ? -160 : 0;
      this.camera = {
        ...this.camera,
        x: width / 2 + rightOffset - target.x * this.camera.zoom,
        y: 120 - target.y * this.camera.zoom,
      };
      this.applyCamera();
    } else {
      this.centerOnWorld(target.x, target.y);
    }
  }

  // ============================================================
  // INTERNAL RENDERING & CAMERA
  // ============================================================
  private getViewportSize(): { width: number; height: number } {
    const rect = this.renderer.viewportEl.getBoundingClientRect();
    return {
      width: rect.width || this.hostEl.clientWidth || 900,
      height: rect.height || this.hostEl.clientHeight || 600,
    };
  }

  private getRenderSnapshot(): RenderStateSnapshot {
    return {
      graph: this.graph,
      negation: this.negation,
      viewMode: this.viewMode,
      mode: this.mode,
      camera: this.camera,
      selectedNodeId: this.selectedNodeId,
      selectedBadgeRootId: this.selectedBadgeRootId,
      selectedEdgeId: this.selectedEdgeId,
      editingNodeId: this.editingNodeId,
      editingInitialVimMode: this.editingInitialVimMode,
      connectState: this.connectState,
      jumpState: this.jumpState,
      deleteLinkState: this.deleteLinkState,
      deleteRangeState: this.deleteRangeState,
      linkHintState: this.linkHintState,
      searchState: this.searchState,
      nodeSizes: this.nodeSizes,
    };
  }

  private recomputeAndRender(): void {
    this.negation = computeNegationState(this.graph, {
      showAllNegated: this.showAllNegated,
      expandedNegatedRoots: this.expandedNegatedRoots,
    });
    pruneExpandedNegatedRoots(this.expandedNegatedRoots, this.negation);

    if (this.selectedNodeId && !getNode(this.graph, this.selectedNodeId)) {
      this.selectedNodeId = null;
    }
    if (this.selectedNodeId && this.negation.hiddenNodes.has(this.selectedNodeId)) {
      const badgeRoot = this.negation.hiddenNodeToBadgeRoot.get(this.selectedNodeId);
      this.selectedNodeId = null;
      this.selectedBadgeRootId = badgeRoot ?? null;
    }
    if (
      this.selectedBadgeRootId &&
      !this.negation.collapsedBadges.some((b) => b.rootId === this.selectedBadgeRootId)
    ) {
      this.selectedBadgeRootId = null;
    }
    if (this.selectedEdgeId && !getEdge(this.graph, this.selectedEdgeId)) {
      this.selectedEdgeId = null;
    }

    if (isStructuredView(this.viewMode)) {
      applyStructuredLayout(this.graph, this.viewMode, this.negation, this.nodeSizes);
    }

    const hadFocusInside = this.hostEl.contains(document.activeElement);
    this.env.beforeRenderCards?.();
    this.renderer.renderNodesAndBadges(this.getRenderSnapshot());
    this.renderer.measureVisibleBodies(this.nodeSizes);

    if (isStructuredView(this.viewMode)) {
      const refined = applyStructuredLayout(
        this.graph,
        this.viewMode,
        this.negation,
        this.nodeSizes
      );
      if (refined) {
        this.renderer.syncPositionsToDOM(this.getRenderSnapshot());
      } else {
        this.renderer.renderEdges(this.getRenderSnapshot());
      }
    } else {
      this.renderer.renderEdges(this.getRenderSnapshot());
    }

    this.updateEdgeInspector();
    this.updateStatusBar();
    this.emitHeaderState();

    // If re-rendering removed a focused button inside this pane (e.g. clicking Relate/Negate),
    // restore focus to the viewport so pane-scoped keys like Escape still work immediately.
    if (
      hadFocusInside &&
      this.mode !== 'INSERT' &&
      this.mode !== 'SEARCH' &&
      !this.hostEl.contains(document.activeElement)
    ) {
      this.focusViewport();
    }
  }

  private applyCamera(): void {
    this.renderer.applyCameraTransform(this.camera);
    this.zoomReadoutEl.textContent = `${Math.round(this.camera.zoom * 100)}%`;
  }

  private centerOnWorld(wx: number, wy: number): void {
    const { width, height } = this.getViewportSize();
    const rightOffset = this.shortcutsDrawer.isOpen() && width > 680 ? -155 : 0;
    this.camera = {
      ...this.camera,
      x: width / 2 + rightOffset - wx * this.camera.zoom,
      y: height / 2 - wy * this.camera.zoom,
    };
    this.applyCamera();
  }

  private ensureNodeInView(wx: number, wy: number): void {
    const { width, height } = this.getViewportSize();
    const rightInset = this.shortcutsDrawer.isOpen() && width > 680 ? 330 : 0;
    const next = computeEnsureInViewCamera(this.camera, wx, wy, width, height, rightInset);
    if (next) {
      this.camera = next;
      this.applyCamera();
    }
  }

  private zoomBy(factor: number): void {
    const { width, height } = this.getViewportSize();
    this.camera = computeZoomAtCamera(this.camera, factor, width / 2, height / 2);
    this.applyCamera();
  }

  // ============================================================
  // HISTORY & DIRTY STATE
  // ============================================================
  private pushHistory(): void {
    this.history.push(this.graph, this.viewMode);
  }

  private markDirty(): void {
    this.graph.updatedAt = new Date().toISOString();
    this.graph.viewMode = this.viewMode;
    this.env.onDirty();
  }

  private undo(): void {
    const prev = this.history.undo(this.graph, this.viewMode);
    if (!prev) {
      this.env.notify('Nothing to undo');
      return;
    }
    this.applyHistorySnapshot(prev);
    this.env.notify('Undid last change');
  }

  private redo(): void {
    const next = this.history.redo(this.graph, this.viewMode);
    if (!next) {
      this.env.notify('Nothing to redo');
      return;
    }
    this.applyHistorySnapshot(next);
    this.env.notify('Redid change');
  }

  private applyHistorySnapshot(snap: HistorySnapshot): void {
    this.finishEditingWithoutSave();
    this.clearTransientModes();
    this.graph = cloneGraph(snap.graph);
    syncCounters(this.graph);
    this.viewMode = snap.viewMode;
    this.graph.viewMode = snap.viewMode;
    this.physicsEnabled = snap.viewMode === 'force';
    if (snap.viewMode !== 'force') {
      this.lastNonForceViewMode = snap.viewMode;
    }
    if (!this.physicsEnabled) {
      this.stopPhysicsLoop();
    }
    this.markDirty();
    this.recomputeAndRender();
    if (this.physicsEnabled) {
      this.wakePhysics(0.8);
    }
  }

  // ============================================================
  // GRAPH MUTATIONS
  // ============================================================
  private spawnChildNode(parentId: string, type: NodeType): void {
    if (!getNode(this.graph, parentId)) return;
    this.pushHistory();
    const res = spawnChildNodeModel(this.graph, parentId, type, '');
    if (!res) return;
    this.selectedNodeId = res.node.id;
    this.selectedBadgeRootId = null;
    this.selectedEdgeId = null;
    this.markDirty();
    this.recomputeAndRender();
    this.wakePhysics(0.9);
    this.ensureNodeInView(res.node.x, res.node.y);
    this.startEditingNode(res.node.id, 'insert');
  }

  private spawnStandaloneQuestion(worldPt?: Point): void {
    this.pushHistory();
    let anchor = worldPt ?? null;
    if (!anchor) {
      const rect = this.renderer.viewportEl.getBoundingClientRect();
      const { width, height } = this.getViewportSize();
      const center = screenToWorld(
        rect.left + width / 2,
        rect.top + height / 2,
        { left: rect.left, top: rect.top, width, height },
        this.camera
      );
      let x = Math.round(center.x);
      let y = Math.round(center.y);
      let tries = 0;
      while (tries < 14 && this.graph.nodes.some((n) => Math.hypot(n.x - x, n.y - y) < 120)) {
        x += 48;
        y += 52;
        tries++;
      }
      anchor = { x, y };
    }
    const node = spawnStandaloneQuestionModel(this.graph, anchor, '');
    this.selectedNodeId = node.id;
    this.selectedBadgeRootId = null;
    this.selectedEdgeId = null;
    this.markDirty();
    this.recomputeAndRender();
    this.wakePhysics(0.9);
    this.ensureNodeInView(node.x, node.y);
    this.startEditingNode(node.id, 'insert');
  }

  private handleLiveCardResize(): void {
    this.renderer.syncPositionsToDOM(this.getRenderSnapshot());
    this.renderer.measureVisibleBodies(this.nodeSizes);
    if (isStructuredView(this.viewMode)) {
      applyStructuredLayout(this.graph, this.viewMode, this.negation, this.nodeSizes);
      this.renderer.syncPositionsToDOM(this.getRenderSnapshot());
    } else {
      this.renderer.renderEdges(this.getRenderSnapshot());
    }
    this.wakePhysics(0.5);
  }

  private resetNodeWidth(nodeId: string): void {
    const node = getNode(this.graph, nodeId);
    if (!node || node.w === undefined) return;
    this.pushHistory();
    setNodeWidthModel(this.graph, nodeId, null);
    this.markDirty();
    this.recomputeAndRender();
    this.wakePhysics(0.5);
    this.env.notify('Reset card width to default');
  }

  private nudgeNodeWidth(nodeId: string, delta: number): void {
    const node = getNode(this.graph, nodeId);
    if (!node) return;
    const prevW = node.w;
    const snap = cloneGraph(this.graph);
    const nextW = nudgeNodeWidthModel(this.graph, nodeId, delta);
    if (nextW === prevW) return;
    this.history.push(snap, this.viewMode);
    this.markDirty();
    this.recomputeAndRender();
    this.wakePhysics(0.5);
  }

  private toggleNodeType(nodeId: string): void {
    if (!getNode(this.graph, nodeId)) return;
    this.pushHistory();
    const res = toggleNodeTypeModel(this.graph, nodeId);
    if (!res) return;
    this.markDirty();
    this.recomputeAndRender();
    this.wakePhysics(0.6);

    const typeName = res.nextType === 'question' ? 'Question' : 'Idea';
    if (res.convertedNegates > 0) {
      this.env.notify(
        `Switched to ${typeName} — ${res.convertedNegates} negates link${res.convertedNegates > 1 ? 's' : ''} converted to relates to (u to undo)`
      );
    } else {
      this.env.notify(`Switched to ${typeName} (u to undo)`);
    }
  }

  private completeConnectAction(sourceId: string, targetId: string, type: ConnectActionType): void {
    if (type === 'duplicate') {
      const target = getNode(this.graph, targetId);
      if (!target) return;
      this.pushHistory();
      const res = mergeDuplicateNodeModel(this.graph, sourceId, targetId);
      if (!res) return;
      this.expandedNegatedRoots.delete(sourceId);
      this.selectedNodeId = targetId;
      this.selectedBadgeRootId = null;
      this.selectedEdgeId = null;
      this.markDirty();
      this.recomputeAndRender();
      this.wakePhysics(0.8);
      this.ensureNodeInView(target.x, target.y);

      const parts: string[] = [];
      if (res.movedSubtrees > 0) {
        parts.push(`${res.movedSubtrees} branch${res.movedSubtrees === 1 ? '' : 'es'} moved`);
      }
      if (res.convertedNegates > 0) {
        parts.push(`${res.convertedNegates} negate→relate`);
      }
      parts.push('u to undo');
      this.env.notify(
        `Merged duplicate into "${shortPreview(target.text, 28)}" (${parts.join(' · ')})`
      );
      return;
    }

    const src = getNode(this.graph, sourceId);
    if (!src) return;
    if (type === 'negate' && src.type !== 'idea') {
      this.env.notify('Only an Idea card can draw a negates link.');
      return;
    }

    const beforeSnap = cloneGraph(this.graph);
    const res = createEdge(this.graph, sourceId, targetId, type);
    if (!res.ok) {
      if (res.reason === 'duplicate') this.env.notify('That link already exists.');
      return;
    }
    this.history.push(beforeSnap, this.viewMode);
    this.markDirty();
    this.recomputeAndRender();
    this.wakePhysics(0.8);

    if (type === 'negate') {
      const hiddenBadge = this.negation.collapsedBadges.find(
        (b) => b.rootId === targetId || b.hiddenIds.has(targetId)
      );
      if (hiddenBadge) {
        this.env.notify(
          `Negated & collapsed (${hiddenBadge.count} hidden). Click badge or press za to inspect.`
        );
      }
    }
  }

  private deleteNode(nodeId: string): void {
    if (!getNode(this.graph, nodeId)) return;
    this.pushHistory();
    const res = deleteNodeModel(this.graph, nodeId);
    if (!res) return;
    this.expandedNegatedRoots.delete(nodeId);
    this.selectedNodeId = res.nextFocusId;
    this.selectedBadgeRootId = null;
    this.selectedEdgeId = null;
    this.markDirty();
    this.recomputeAndRender();
    this.wakePhysics(0.6);
    this.env.notify('Deleted card (press u to undo)');
  }

  private deleteBranch(rootId: string): void {
    if (!getNode(this.graph, rootId)) return;
    this.pushHistory();
    const res = deleteBranchModel(this.graph, rootId);
    if (!res) return;
    for (const id of res.deletedIds) this.expandedNegatedRoots.delete(id);
    this.selectedNodeId = res.nextFocusId;
    this.selectedBadgeRootId = null;
    this.selectedEdgeId = null;
    this.markDirty();
    this.recomputeAndRender();
    this.wakePhysics(0.7);

    const delCount = res.deletedIds.size;
    const savedPart =
      res.savedSharedIds.size > 0 ? ` · ${res.savedSharedIds.size} shared saved` : '';
    this.env.notify(
      `Deleted branch (${delCount} card${delCount === 1 ? '' : 's'}${savedPart} · u to undo)`
    );
  }

  private deleteEdge(edgeId: string): void {
    const edge = getEdge(this.graph, edgeId);
    if (!edge) return;
    this.pushHistory();
    const res = deleteEdgeModel(this.graph, edgeId);
    if (!res) return;
    this.selectedEdgeId = null;
    this.markDirty();
    this.recomputeAndRender();
    this.wakePhysics(0.6);
    this.env.notify(
      res.hadNegate ? 'Removed negation — chain restored' : 'Deleted link (press u to undo)'
    );
  }

  private deleteEdgesBetween(edgeIds: string[]): void {
    const wasBadgeAnchor =
      this.deleteLinkState?.anchor.kind === 'badge' ? this.deleteLinkState.anchor.id : null;
    const beforeSnap = cloneGraph(this.graph);
    const res = deleteEdgesByIds(this.graph, edgeIds);
    if (!res) {
      this.cancelDeleteLinkMode();
      return;
    }

    this.history.push(beforeSnap, this.viewMode);
    this.deleteLinkState = null;
    this.selectedEdgeId = null;
    this.mode = 'NORMAL';
    this.markDirty();
    this.recomputeAndRender();

    if (wasBadgeAnchor && !this.negation.hiddenNodes.has(wasBadgeAnchor)) {
      this.selectedNodeId = wasBadgeAnchor;
      this.selectedBadgeRootId = null;
      this.recomputeAndRender();
    }

    this.wakePhysics(0.6);
    const label =
      res.removedEdges.length === 1
        ? res.removedEdges[0].type === 'branch'
          ? 'branches'
          : res.removedEdges[0].type === 'relate'
            ? 'relates to'
            : 'negates'
        : `${res.removedEdges.length} links`;
    this.env.notify(
      res.hadNegate
        ? `Removed ${label} link — chain restored (u to undo)`
        : `Removed ${label} link (u to undo)`
    );
  }

  private toggleBadgeExpand(rootId: string): void {
    if (!rootId) return;
    if (this.showAllNegated) {
      for (const r of this.negation.negationRoots) {
        if (r !== rootId) this.expandedNegatedRoots.add(r);
      }
      this.expandedNegatedRoots.delete(rootId);
      this.showAllNegated = false;
      this.selectedNodeId = null;
      this.selectedBadgeRootId = rootId;
    } else if (this.expandedNegatedRoots.has(rootId)) {
      this.expandedNegatedRoots.delete(rootId);
      this.selectedNodeId = null;
      this.selectedBadgeRootId = rootId;
    } else {
      this.expandedNegatedRoots.add(rootId);
      this.selectedBadgeRootId = null;
      this.selectedNodeId = rootId;
    }
    this.recomputeAndRender();
    this.wakePhysics(0.6);
  }

  private setShowAllNegated(show: boolean): void {
    this.showAllNegated = show;
    if (!show) {
      this.expandedNegatedRoots.clear();
      if (this.selectedNodeId && this.negation.negated.has(this.selectedNodeId)) {
        const rootId = this.negation.nodeToRoot.get(this.selectedNodeId);
        this.selectedNodeId = null;
        this.selectedBadgeRootId = rootId ?? null;
      }
    } else if (this.selectedBadgeRootId) {
      this.selectedNodeId = this.selectedBadgeRootId;
      this.selectedBadgeRootId = null;
    }
    this.recomputeAndRender();
    this.wakePhysics(0.6);
  }

  // ============================================================
  // EDITING, CONNECT, SEARCH & HINT MODES
  // ============================================================
  private startEditingNode(nodeId: string, initialVimMode: EditorEntryVimMode): void {
    if (!getNode(this.graph, nodeId)) return;
    this.pushHistory();
    this.editingNodeId = nodeId;
    this.editingInitialVimMode = initialVimMode;
    this.selectedNodeId = nodeId;
    this.selectedBadgeRootId = null;
    this.selectedEdgeId = null;
    this.mode = 'INSERT';
    this.recomputeAndRender();
  }

  private finishEditingNode(): void {
    if (!this.editingNodeId) return;
    const node = getNode(this.graph, this.editingNodeId);
    const editorVal = this.renderer.getActiveEditorValue();
    if (node && editorVal !== null) {
      node.text = editorVal.trimEnd();
    }
    this.renderer.destroyActiveEditor();
    this.editingNodeId = null;
    this.mode = 'NORMAL';
    this.markDirty();
    this.recomputeAndRender();
    this.focusViewport();
  }

  private finishEditingWithoutSave(): void {
    if (!this.editingNodeId) return;
    this.renderer.destroyActiveEditor();
    this.editingNodeId = null;
    this.mode = 'NORMAL';
  }

  private clearTransientModes(): void {
    this.connectState = null;
    this.jumpState = null;
    this.deleteLinkState = null;
    this.deleteRangeState = null;
    this.linkHintState = null;
    this.pendingKey = null;
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    this.searchBarEl.classList.remove('open');
    if (this.mode !== 'INSERT') {
      this.mode = 'NORMAL';
    }
  }

  private startConnectMode(sourceId: string, type: ConnectActionType): void {
    const src = getNode(this.graph, sourceId);
    if (!src) return;
    if (type === 'negate' && src.type !== 'idea') {
      this.env.notify('Only an Idea card can originate a negates link.');
      return;
    }
    if (type === 'duplicate' && this.graph.nodes.length < 2) {
      this.env.notify('Need at least two cards to mark a duplicate.');
      return;
    }
    this.mode = 'CONNECT';
    this.connectState = { sourceId, type, targetId: null, cursorWorld: null };
    this.recomputeAndRender();
    this.focusViewport();
  }

  private cancelConnectMode(): void {
    this.connectState = null;
    this.mode = 'NORMAL';
    this.recomputeAndRender();
  }

  private openSearchMode(): void {
    this.mode = 'SEARCH';
    this.searchBarEl.classList.add('open');
    this.searchInputEl.value = this.searchState.query;
    this.updateStatusBar();
    this.searchInputEl.focus();
    this.searchInputEl.select();
    this.runSearch(false);
  }

  private closeSearchMode(commitMatch: boolean): void {
    this.searchBarEl.classList.remove('open');
    this.mode = 'NORMAL';
    if (!commitMatch) {
      this.searchState.query = '';
      this.searchState.matches = [];
      this.searchState.activeIndex = 0;
    }
    this.recomputeAndRender();
    this.focusViewport();
  }

  private runSearch(panToActive: boolean): void {
    const q = this.searchInputEl.value.trim().toLowerCase();
    this.searchState.query = this.searchInputEl.value;
    if (!q) {
      this.searchState.matches = [];
      this.searchState.activeIndex = 0;
      this.searchCountEl.textContent = '0 / 0';
      this.recomputeAndRender();
      return;
    }
    const matches: string[] = [];
    for (const n of this.graph.nodes) {
      if (!this.searchState.includeHidden && this.negation.hiddenNodes.has(n.id)) continue;
      if (n.text.toLowerCase().includes(q) || n.id.toLowerCase().includes(q)) {
        matches.push(n.id);
      }
    }
    this.searchState.matches = matches;
    this.searchState.activeIndex = 0;
    this.searchCountEl.textContent = matches.length ? `1 / ${matches.length}` : '0 / 0';
    if (panToActive && matches.length > 0) {
      this.focusSearchMatch(0);
    } else {
      this.recomputeAndRender();
    }
  }

  private focusSearchMatch(index: number): void {
    const m = this.searchState.matches;
    if (m.length === 0) return;
    this.searchState.activeIndex = ((index % m.length) + m.length) % m.length;
    const nodeId = m[this.searchState.activeIndex];
    this.searchCountEl.textContent = `${this.searchState.activeIndex + 1} / ${m.length}`;

    if (this.negation.hiddenNodes.has(nodeId)) {
      const rootId = this.negation.nodeToRoot.get(nodeId);
      if (rootId) this.expandedNegatedRoots.add(rootId);
    }

    this.selectedNodeId = nodeId;
    this.selectedBadgeRootId = null;
    this.selectedEdgeId = null;
    const node = getNode(this.graph, nodeId);
    if (node) this.centerOnWorld(node.x, node.y);
    this.recomputeAndRender();
  }

  private startJumpMode(returnMode: 'NORMAL' | 'CONNECT'): void {
    const bodies = getVisibleBodies(this.graph, this.negation, this.nodeSizes);
    const { width, height } = this.getViewportSize();

    const allowed = bodies.filter(
      (b) => !(returnMode === 'CONNECT' && (b.kind !== 'node' || b.id === this.connectState?.sourceId))
    );
    const onScreen = allowed.filter((b) => {
      const pt = worldToScreen(b.x, b.y, this.camera);
      return pt.x > -100 && pt.x < width + 100 && pt.y > -60 && pt.y < height + 60;
    });
    const targets = onScreen.length > 0 ? onScreen : allowed;
    if (targets.length === 0) {
      this.env.notify('No visible cards to jump to.');
      return;
    }

    targets.sort((a, b) => a.y - b.y || a.x - b.x);
    const hints = generateHintLabels(targets.length);
    this.jumpState = {
      returnMode,
      buffer: '',
      entries: targets.map((b, i) => ({ hint: hints[i], kind: b.kind, id: b.id })),
    };
    this.mode = 'JUMP';
    this.recomputeAndRender();
  }

  private handleJumpKey(key: string): void {
    if (!this.jumpState) return;
    const res = matchHintKey(key, this.jumpState.buffer, this.jumpState.entries);
    if (res.status === 'cancel') {
      const ret = this.jumpState.returnMode;
      this.jumpState = null;
      this.mode = ret;
      this.recomputeAndRender();
      return;
    }
    if (res.status === 'backspace' || res.status === 'prefix') {
      this.jumpState.buffer = res.nextBuffer;
      this.recomputeAndRender();
      return;
    }
    if (res.status === 'exact' && res.matched) {
      const exact = res.matched;
      const ret = this.jumpState.returnMode;
      this.jumpState = null;
      if (ret === 'CONNECT' && this.connectState && exact.kind === 'node') {
        const { sourceId, type } = this.connectState;
        this.connectState = null;
        this.mode = 'NORMAL';
        this.completeConnectAction(sourceId, exact.id, type);
      } else {
        this.mode = 'NORMAL';
        if (exact.kind === 'node') {
          this.selectedNodeId = exact.id;
          this.selectedBadgeRootId = null;
        } else {
          this.selectedBadgeRootId = exact.id;
          this.selectedNodeId = null;
        }
        this.selectedEdgeId = null;
        const n = getNode(this.graph, exact.id);
        if (n) this.ensureNodeInView(n.x, n.y);
        this.recomputeAndRender();
      }
    }
  }

  private startDeleteLinkMode(): void {
    const anchor = this.selectedNodeId
      ? { kind: 'node' as const, id: this.selectedNodeId }
      : this.selectedBadgeRootId
        ? { kind: 'badge' as const, id: this.selectedBadgeRootId }
        : null;
    if (!anchor) {
      this.env.notify('Select a card or collapsed badge first.');
      return;
    }

    const resolveEp = (nodeId: string): { kind: 'node' | 'badge'; id: string } | null => {
      if (!this.negation.hiddenNodes.has(nodeId)) return { kind: 'node', id: nodeId };
      const badgeRoot = this.negation.hiddenNodeToBadgeRoot.get(nodeId);
      return badgeRoot ? { kind: 'badge', id: badgeRoot } : null;
    };

    const anchorKey = `${anchor.kind}:${anchor.id}`;
    const grouped = new Map<
      string,
      { kind: 'node' | 'badge'; id: string; x: number; y: number; edgeIds: string[] }
    >();
    const candidateEdgeIds = new Set<string>();

    for (const edge of this.graph.edges) {
      const srcEp = resolveEp(edge.source);
      const tgtEp = resolveEp(edge.target);
      if (!srcEp || !tgtEp) continue;
      const srcKey = `${srcEp.kind}:${srcEp.id}`;
      const tgtKey = `${tgtEp.kind}:${tgtEp.id}`;
      if (srcKey === tgtKey) continue;

      let other: { kind: 'node' | 'badge'; id: string } | null = null;
      if (srcKey === anchorKey) other = tgtEp;
      else if (tgtKey === anchorKey) other = srcEp;
      else continue;

      const otherKey = `${other.kind}:${other.id}`;
      const otherNode = getNode(this.graph, other.id);
      if (!otherNode) continue;

      if (!grouped.has(otherKey)) {
        grouped.set(otherKey, {
          kind: other.kind,
          id: other.id,
          x: otherNode.x,
          y: otherNode.y,
          edgeIds: [],
        });
      }
      grouped.get(otherKey)!.edgeIds.push(edge.id);
      candidateEdgeIds.add(edge.id);
    }

    const targets = [...grouped.values()];
    if (targets.length === 0) {
      this.env.notify('No connected links on this box.');
      return;
    }

    targets.sort((a, b) => a.y - b.y || a.x - b.x);
    // Exclude 'f' from charset so both `de<letter>` and `def<letter>` work seamlessly
    const hints = generateHintLabels(targets.length, 'asdghjklqweruiopzxcvbnm');

    this.deleteLinkState = {
      anchor,
      buffer: '',
      entries: targets.map((t, i) => ({
        hint: hints[i],
        kind: t.kind,
        id: t.id,
        edgeIds: t.edgeIds,
      })),
      candidateEdgeIds,
    };
    this.selectedEdgeId = null;
    this.mode = 'DELETE_LINK';
    this.recomputeAndRender();
  }

  private cancelDeleteLinkMode(): void {
    this.deleteLinkState = null;
    this.mode = 'NORMAL';
    this.recomputeAndRender();
  }

  private handleDeleteLinkKey(key: string): void {
    if (!this.deleteLinkState) return;
    const res = matchHintKey(key, this.deleteLinkState.buffer, this.deleteLinkState.entries, {
      allowLeadingFPrefix: true,
    });
    if (res.status === 'cancel') {
      this.cancelDeleteLinkMode();
      return;
    }
    if (res.status === 'backspace' || res.status === 'prefix') {
      this.deleteLinkState.buffer = res.nextBuffer;
      this.recomputeAndRender();
      return;
    }
    if (res.status === 'exact' && res.matched) {
      this.deleteEdgesBetween(res.matched.edgeIds);
    }
  }

  private startDeleteRangeMode(inclusive: boolean): void {
    const anchorKey = this.selectedNodeId
      ? `node:${this.selectedNodeId}`
      : this.selectedBadgeRootId
        ? `badge:${this.selectedBadgeRootId}`
        : null;
    if (!anchorKey) {
      this.env.notify('Select a card or collapsed badge first.');
      return;
    }

    const targets = computeRangeTargets(this.graph, anchorKey, this.negation);
    if (targets.length === 0) {
      this.env.notify('No connected upstream or downstream cards to delete to.');
      return;
    }

    const hints = generateHintLabels(targets.length);
    this.deleteRangeState = {
      anchorKey,
      inclusive,
      buffer: '',
      entries: targets.map((t, i) => ({ ...t, hint: hints[i] })),
    };
    this.selectedEdgeId = null;
    this.mode = 'DELETE_RANGE';
    this.recomputeAndRender();
  }

  private cancelDeleteRangeMode(): void {
    this.deleteRangeState = null;
    this.mode = 'NORMAL';
    this.recomputeAndRender();
  }

  private executeDeleteRange(entry: DeleteRangeEntry): void {
    if (!this.deleteRangeState) return;
    const { inclusive } = this.deleteRangeState;
    const beforeSnap = cloneGraph(this.graph);
    const res = executeDeleteRangeModel(this.graph, entry, inclusive, this.negation);
    if (!res) {
      this.cancelDeleteRangeMode();
      return;
    }

    this.history.push(beforeSnap, this.viewMode);
    for (const id of res.deletedNodeIds) this.expandedNegatedRoots.delete(id);

    this.deleteRangeState = null;
    this.mode = 'NORMAL';
    this.selectedEdgeId = null;
    if (res.nextSelection) {
      this.selectedNodeId = res.nextSelection.kind === 'node' ? res.nextSelection.id : null;
      this.selectedBadgeRootId = res.nextSelection.kind === 'badge' ? res.nextSelection.id : null;
    } else {
      this.selectedNodeId = null;
      this.selectedBadgeRootId = null;
    }

    this.markDirty();
    this.recomputeAndRender();
    this.wakePhysics(0.7);

    const delCount = res.deletedNodeIds.size;
    const relinkPart = res.relinkedCount > 0 ? ` · re-linked ${res.relinkedCount}` : '';
    this.env.notify(`Deleted ${delCount} card${delCount === 1 ? '' : 's'}${relinkPart} (u to undo)`);
  }

  private handleDeleteRangeKey(key: string): void {
    if (!this.deleteRangeState) return;
    const res = matchHintKey(key, this.deleteRangeState.buffer, this.deleteRangeState.entries);
    if (res.status === 'cancel') {
      this.cancelDeleteRangeMode();
      return;
    }
    if (res.status === 'backspace' || res.status === 'prefix') {
      this.deleteRangeState.buffer = res.nextBuffer;
      this.recomputeAndRender();
      return;
    }
    if (res.status === 'exact' && res.matched) {
      this.executeDeleteRange(res.matched);
    }
  }

  private startLinkHintMode(action: 'select' | 'delete'): void {
    const layouts: VisibleEdgeLayout[] = this.renderer.getLastEdgeLayouts();
    if (layouts.length === 0) {
      this.env.notify('No visible links on canvas.');
      return;
    }

    const { width, height } = this.getViewportSize();
    const inView = layouts.filter((l) => {
      const pt = worldToScreen(l.midX, l.midY, this.camera);
      return pt.x > -40 && pt.x < width + 40 && pt.y > 20 && pt.y < height + 40;
    });
    const targets = (inView.length ? inView : layouts).slice();
    targets.sort((a, b) => a.midY - b.midY || a.midX - b.midX);

    const hints = generateHintLabels(targets.length);
    this.linkHintState = {
      action,
      buffer: '',
      entries: targets.map((l, i) => ({
        hint: hints[i],
        edgeId: l.edge.id,
        edgeIds: l.edgeIds,
        midX: l.midX,
        midY: l.midY,
      })),
    };
    this.selectedEdgeId = null;
    this.mode = 'LINK_HINT';
    this.recomputeAndRender();
  }

  private cancelLinkHintMode(): void {
    this.linkHintState = null;
    this.mode = 'NORMAL';
    this.recomputeAndRender();
  }

  private executeLinkHint(entry: LinkHintEntry): void {
    if (!this.linkHintState) return;
    const action = this.linkHintState.action;
    this.linkHintState = null;
    this.mode = 'NORMAL';

    if (action === 'delete') {
      this.deleteEdgesBetween(entry.edgeIds);
    } else {
      this.selectedEdgeId = entry.edgeId;
      this.selectedNodeId = null;
      this.selectedBadgeRootId = null;
      this.ensureNodeInView(entry.midX, entry.midY);
      this.recomputeAndRender();
    }
  }

  private handleLinkHintKey(key: string): void {
    if (!this.linkHintState) return;
    const res = matchHintKey(key, this.linkHintState.buffer, this.linkHintState.entries);
    if (res.status === 'cancel') {
      this.cancelLinkHintMode();
      return;
    }
    if (res.status === 'backspace' || res.status === 'prefix') {
      this.linkHintState.buffer = res.nextBuffer;
      this.recomputeAndRender();
      return;
    }
    if (res.status === 'exact' && res.matched) {
      this.executeLinkHint(res.matched);
    }
  }

  private handleEdgeClick(
    edge: GraphEdge,
    isDeleteCandidate: boolean,
    linkHintEntry: LinkHintEntry | null
  ): void {
    this.focusViewport();
    if (this.mode === 'CONNECT') return;
    if (this.mode === 'DELETE_LINK') {
      if (isDeleteCandidate) this.deleteEdgesBetween([edge.id]);
      return;
    }
    if (this.mode === 'LINK_HINT' && linkHintEntry) {
      this.executeLinkHint(linkHintEntry);
      return;
    }
    if (this.mode === 'DELETE_RANGE') {
      this.cancelDeleteRangeMode();
      return;
    }
    this.selectedEdgeId = edge.id;
    this.selectedNodeId = null;
    this.selectedBadgeRootId = null;
    this.recomputeAndRender();
  }

  // ============================================================
  // SPATIAL & CHAIN NAVIGATION
  // ============================================================
  private moveSpatialFocus(dir: SpatialDirection): void {
    const bodies = getVisibleBodies(this.graph, this.negation, this.nodeSizes);
    const inConnect = this.mode === 'CONNECT' && this.connectState !== null;
    const curKey = inConnect
      ? `node:${this.connectState!.targetId ?? this.connectState!.sourceId}`
      : this.selectedNodeId
        ? `node:${this.selectedNodeId}`
        : this.selectedBadgeRootId
          ? `badge:${this.selectedBadgeRootId}`
          : null;

    const best = findSpatialFocusTarget(bodies, curKey, dir, {
      nodesOnly: inConnect,
      excludeNodeId: inConnect ? this.connectState!.sourceId : null,
    });
    if (!best) return;

    if (inConnect && this.connectState) {
      this.connectState.targetId = best.id;
    } else {
      if (best.kind === 'node') {
        this.selectedNodeId = best.id;
        this.selectedBadgeRootId = null;
      } else {
        this.selectedBadgeRootId = best.id;
        this.selectedNodeId = null;
      }
      this.selectedEdgeId = null;
    }
    this.ensureNodeInView(best.x, best.y);
    this.recomputeAndRender();
  }

  private moveChainFocus(dir: ChainDirection): void {
    const res = moveChainFocusModel(
      this.graph,
      {
        selectedNodeId: this.selectedNodeId,
        selectedBadgeRootId: this.selectedBadgeRootId,
        selectedEdgeId: this.selectedEdgeId,
      },
      dir,
      this.chainMemory,
      this.negation
    );
    if (res.kind === 'collapsed-badge') {
      this.env.notify('Collapsed branch — press za to reveal hidden cards');
      return;
    }
    if (res.kind === 'moved') {
      if (res.target.kind === 'node') {
        this.selectedNodeId = res.target.id;
        this.selectedBadgeRootId = null;
      } else {
        this.selectedBadgeRootId = res.target.id;
        this.selectedNodeId = null;
      }
      this.selectedEdgeId = null;
      this.ensureNodeInView(res.target.x, res.target.y);
      this.recomputeAndRender();
      if (res.edgeKindUsed === 'relate') this.env.notify('Followed "relates to" link');
      else if (res.edgeKindUsed === 'negate') this.env.notify('Followed "negates" link');
    }
  }

  private moveSiblingFocus(step: 1 | -1): void {
    const target = moveSiblingFocusModel(
      this.graph,
      {
        selectedNodeId: this.selectedNodeId,
        selectedBadgeRootId: this.selectedBadgeRootId,
      },
      step,
      this.chainMemory,
      this.negation
    );
    if (!target) return;
    if (target.kind === 'node') {
      this.selectedNodeId = target.id;
      this.selectedBadgeRootId = null;
    } else {
      this.selectedBadgeRootId = target.id;
      this.selectedNodeId = null;
    }
    this.selectedEdgeId = null;
    this.ensureNodeInView(target.x, target.y);
    this.recomputeAndRender();
  }

  // ============================================================
  // FORCE PHYSICS LOOP
  // ============================================================
  private wakePhysics(_boost: number): void {
    if (!this.physicsEnabled) return;
    if (this.physicsRaf === null) {
      this.lastFrameTime = performance.now();
      this.physicsRaf = requestAnimationFrame((now) => this.stepPhysics(now));
    }
  }

  private stopPhysicsLoop(): void {
    if (this.physicsRaf !== null) {
      cancelAnimationFrame(this.physicsRaf);
      this.physicsRaf = null;
    }
    this.velocities.clear();
  }

  private stepPhysics(now: number): void {
    this.physicsRaf = null;
    if (!this.physicsEnabled) return;

    const dtSeconds = (now - this.lastFrameTime) / 1000;
    this.lastFrameTime = now;
    const draggedKey = this.interactions.getDraggedBodyKey();
    const res = stepPhysicsSimulation(this.graph, this.velocities, {
      dtSeconds,
      negationState: this.negation,
      nodeSizes: this.nodeSizes,
      draggedKey,
    });

    this.renderer.syncPositionsToDOM(this.getRenderSnapshot());
    if (!res.settled) {
      this.physicsRaf = requestAnimationFrame((t) => this.stepPhysics(t));
    } else {
      roundSettledNodePositions(this.graph);
      this.markDirty();
    }
  }

  // ============================================================
  // PANE-SCOPED VIM KEYBOARD BINDING
  // ============================================================
  private setPendingKey(key: string | null): void {
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    this.pendingKey = key;
    this.updateStatusBar();
    if (key) {
      this.pendingTimer = window.setTimeout(() => {
        this.pendingKey = null;
        this.pendingTimer = null;
        this.updateStatusBar();
      }, 800);
    }
  }

  private bindPaneKeyboard(): void {
    const keyboardHost: KeyboardHost = {
      getMode: () => this.mode,
      getPendingKey: () => this.pendingKey,
      setPendingKey: (k) => this.setPendingKey(k),
      getSelectedNodeId: () => this.selectedNodeId,
      getSelectedBadgeRootId: () => this.selectedBadgeRootId,
      getSelectedEdgeId: () => this.selectedEdgeId,
      getConnectTargetId: () => this.connectState?.targetId ?? null,
      getSearchMatchCount: () => this.searchState.matches.length,
      getSearchActiveIndex: () => this.searchState.activeIndex,
      isShortcutsOpen: () => this.shortcutsDrawer.isOpen(),
      isNodeNegated: (id) => this.negation.negated.has(id),
      getNegationRootForNode: (id) => this.negation.nodeToRoot.get(id) ?? null,

      undo: () => this.undo(),
      redo: () => this.redo(),
      openSearchMode: () => this.openSearchMode(),
      closeSearchMode: (commit) => this.closeSearchMode(commit),
      focusSearchMatch: (idx) => {
        this.focusSearchMatch(idx);
        if (this.mode === 'SEARCH') this.searchInputEl.focus();
      },
      handleJumpKey: (k) => this.handleJumpKey(k),
      handleDeleteLinkKey: (k) => this.handleDeleteLinkKey(k),
      handleDeleteRangeKey: (k) => this.handleDeleteRangeKey(k),
      handleLinkHintKey: (k) => this.handleLinkHintKey(k),

      cancelConnectMode: () => this.cancelConnectMode(),
      commitConnectMode: () => {
        if (!this.connectState?.targetId) return;
        const { sourceId, targetId, type } = this.connectState;
        this.connectState = null;
        this.mode = 'NORMAL';
        this.completeConnectAction(sourceId, targetId, type);
      },
      startJumpMode: (ret) => this.startJumpMode(ret),
      startConnectMode: (src, type) => this.startConnectMode(src, type),
      startDeleteLinkMode: () => this.startDeleteLinkMode(),
      startDeleteRangeMode: (inc) => this.startDeleteRangeMode(inc),
      startLinkHintMode: (act) => this.startLinkHintMode(act),

      moveSpatialFocus: (dir) => this.moveSpatialFocus(dir),
      moveChainFocus: (dir) => this.moveChainFocus(dir),
      moveSiblingFocus: (step) => this.moveSiblingFocus(step),
      focusOriginalQuestions: () => this.focusOriginalQuestions(),
      centerOnSelected: () => {
        const id = this.selectedNodeId ?? this.selectedBadgeRootId;
        const n = id ? getNode(this.graph, id) : undefined;
        if (n) this.centerOnWorld(n.x, n.y);
      },
      panBy: (dx, dy) => {
        this.camera = { ...this.camera, x: this.camera.x + dx, y: this.camera.y + dy };
        this.applyCamera();
      },
      zoomBy: (factor) => this.zoomBy(factor),
      fitToView: () => this.fitToView(),

      setViewMode: (m) => this.setViewMode(m),
      cycleViewMode: () => this.cycleViewMode(),
      togglePhysics: () => this.togglePhysics(),

      startEditingNode: (id, vimMode) => this.startEditingNode(id, vimMode),
      spawnChildNode: (pid, type) => this.spawnChildNode(pid, type),
      spawnStandaloneQuestion: () => this.spawnStandaloneQuestion(),
      toggleNodeType: (id) => this.toggleNodeType(id),
      nudgeNodeWidth: (id, delta) => this.nudgeNodeWidth(id, delta),
      deleteNode: (id) => this.deleteNode(id),
      deleteBranch: (id) => this.deleteBranch(id),
      deleteEdge: (id) => this.deleteEdge(id),
      toggleBadgeExpand: (id) => this.toggleBadgeExpand(id),
      setShowAllNegated: (show) => {
        this.setShowAllNegated(show);
        this.env.notify(show ? 'Revealed all negated branches' : 'Collapsed all negated branches');
      },

      toggleShortcutsDrawer: () => this.toggleShortcutsDrawer(),
      closeShortcutsDrawer: () => {
        this.shortcutsDrawer.setOpen(false);
        this.emitHeaderState();
      },
      clearSelectedEdge: () => {
        this.selectedEdgeId = null;
        this.recomputeAndRender();
      },
      hasSearchQuery: () => this.searchState.query.trim().length > 0,
      clearSearchHighlights: () => {
        this.searchState.query = '';
        this.searchState.matches = [];
        this.searchState.activeIndex = 0;
        this.recomputeAndRender();
      },
    };

    const onKeydown = (e: KeyboardEvent): void => {
      // Never intercept keys if an Obsidian modal is open above the workspace
      if (document.querySelector('.modal-container')) return;

      const active = document.activeElement as HTMLElement | null;
      const tag = active?.tagName;
      const isTextInput =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(active?.isContentEditable);

      const handled = handleCanvasKeydown(
        {
          key: e.key,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
          shiftKey: e.shiftKey,
          isTextInput,
        },
        keyboardHost
      );

      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    this.hostEl.addEventListener('keydown', onKeydown);
    this.unbinders.push(() => this.hostEl.removeEventListener('keydown', onKeydown));
  }

  // ============================================================
  // OVERLAY BUILDERS & UI SYNC
  // ============================================================
  private buildOverlays() {
    // 1. Edge Inspector (floating bottom center, on-demand)
    const edgeInspectorEl = document.createElement('div');
    edgeInspectorEl.className = 'edge-inspector';
    edgeInspectorEl.addEventListener('pointerdown', (e) => e.stopPropagation());

    const edgeTypeSelectEl = document.createElement('select');
    edgeTypeSelectEl.setAttribute('aria-label', 'Link type');
    for (const [val, label] of [
      ['branch', 'branches'],
      ['relate', 'relates to'],
      ['negate', 'negates'],
    ] as const) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      edgeTypeSelectEl.appendChild(opt);
    }
    edgeTypeSelectEl.addEventListener('change', () => {
      const edge = this.selectedEdgeId ? getEdge(this.graph, this.selectedEdgeId) : undefined;
      if (!edge) return;
      const nextType = edgeTypeSelectEl.value as EdgeType;
      const src = getNode(this.graph, edge.source);
      if (nextType === 'negate' && src?.type !== 'idea') {
        edgeTypeSelectEl.value = edge.type;
        this.env.notify('Only an Idea card can originate a negates link.');
        return;
      }
      this.pushHistory();
      edge.type = nextType;
      this.markDirty();
      this.recomputeAndRender();
      this.wakePhysics(0.6);
    });
    edgeInspectorEl.appendChild(edgeTypeSelectEl);

    const edgeLabelInputEl = document.createElement('input');
    edgeLabelInputEl.type = 'text';
    edgeLabelInputEl.placeholder = 'Optional link label…';
    edgeLabelInputEl.addEventListener('input', () => {
      const edge = this.selectedEdgeId ? getEdge(this.graph, this.selectedEdgeId) : undefined;
      if (!edge) return;
      edge.label = edgeLabelInputEl.value;
      this.markDirty();
      this.renderer.renderEdges(this.getRenderSnapshot());
    });
    edgeLabelInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        edgeLabelInputEl.blur();
        this.focusViewport();
      }
    });
    edgeInspectorEl.appendChild(edgeLabelInputEl);

    const edgeDeleteBtn = document.createElement('button');
    edgeDeleteBtn.type = 'button';
    edgeDeleteBtn.textContent = 'Delete';
    edgeDeleteBtn.addEventListener('click', () => {
      if (this.selectedEdgeId) this.deleteEdge(this.selectedEdgeId);
    });
    edgeInspectorEl.appendChild(edgeDeleteBtn);
    this.hostEl.appendChild(edgeInspectorEl);

    // 2. Search Bar (floating bottom center, on-demand via `/` or `Mod+F`)
    const searchBarEl = document.createElement('div');
    searchBarEl.className = 'search-bar';
    searchBarEl.addEventListener('pointerdown', (e) => e.stopPropagation());

    const slashSpan = document.createElement('span');
    slashSpan.className = 'search-slash';
    slashSpan.textContent = '/';
    searchBarEl.appendChild(slashSpan);

    const searchInputEl = document.createElement('input');
    searchInputEl.type = 'text';
    searchInputEl.className = 'search-input';
    searchInputEl.placeholder = 'Search cards… (Enter to focus, Esc to cancel)';
    searchInputEl.addEventListener('input', () => this.runSearch(true));
    searchBarEl.appendChild(searchInputEl);

    const searchCountEl = document.createElement('span');
    searchCountEl.className = 'search-count';
    searchCountEl.textContent = '0 / 0';
    searchBarEl.appendChild(searchCountEl);

    const searchHiddenBtnEl = document.createElement('button');
    searchHiddenBtnEl.type = 'button';
    searchHiddenBtnEl.className = 'search-toggle-hidden';
    searchHiddenBtnEl.textContent = 'Include negated';
    searchHiddenBtnEl.addEventListener('click', () => {
      this.searchState.includeHidden = !this.searchState.includeHidden;
      searchHiddenBtnEl.classList.toggle('on', this.searchState.includeHidden);
      this.runSearch(true);
      searchInputEl.focus();
    });
    searchBarEl.appendChild(searchHiddenBtnEl);
    this.hostEl.appendChild(searchBarEl);

    // 3. Slim Bottom Vim Status Bar
    const statusBarEl = document.createElement('div');
    statusBarEl.className = 'status-bar';
    statusBarEl.addEventListener('pointerdown', (e) => e.stopPropagation());

    const modePillEl = document.createElement('span');
    modePillEl.className = 'mode-pill';
    modePillEl.textContent = 'NORMAL';
    statusBarEl.appendChild(modePillEl);

    const viewPillEl = document.createElement('span');
    viewPillEl.className = 'status-view-pill';
    viewPillEl.textContent = VIEW_LABELS[this.viewMode];
    statusBarEl.appendChild(viewPillEl);

    const pendingKeyEl = document.createElement('span');
    pendingKeyEl.className = 'pending-key';
    statusBarEl.appendChild(pendingKeyEl);

    const statusMsgEl = document.createElement('span');
    statusMsgEl.className = 'status-msg';
    statusBarEl.appendChild(statusMsgEl);
    this.hostEl.appendChild(statusBarEl);

    // 4. Compact Bottom-Right Zoom Controls
    const zoomControlsEl = document.createElement('div');
    zoomControlsEl.className = 'zoom-controls';
    zoomControlsEl.addEventListener('pointerdown', (e) => e.stopPropagation());

    const mkZoomBtn = (text: string, title: string, fn: () => void): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'zoom-btn';
      btn.textContent = text;
      btn.title = title;
      btn.addEventListener('click', fn);
      return btn;
    };

    zoomControlsEl.appendChild(mkZoomBtn('−', 'Zoom out (-)', () => this.zoomBy(0.87)));
    const zoomReadoutEl = document.createElement('span');
    zoomReadoutEl.className = 'zoom-readout';
    zoomReadoutEl.textContent = '100%';
    zoomControlsEl.appendChild(zoomReadoutEl);
    zoomControlsEl.appendChild(mkZoomBtn('+', 'Zoom in (+)', () => this.zoomBy(1.15)));
    zoomControlsEl.appendChild(mkZoomBtn('⊡', 'Fit all (0)', () => this.fitToView()));
    this.hostEl.appendChild(zoomControlsEl);

    return {
      modePillEl,
      viewPillEl,
      pendingKeyEl,
      statusMsgEl,
      zoomReadoutEl,
      searchBarEl,
      searchInputEl,
      searchCountEl,
      searchHiddenBtnEl,
      edgeInspectorEl,
      edgeTypeSelectEl,
      edgeLabelInputEl,
    };
  }

  private updateEdgeInspector(): void {
    const edge = this.selectedEdgeId ? getEdge(this.graph, this.selectedEdgeId) : undefined;
    if (!edge) {
      this.edgeInspectorEl.classList.remove('open');
      return;
    }
    this.edgeInspectorEl.classList.add('open');
    this.edgeTypeSelectEl.value = edge.type;
    if (document.activeElement !== this.edgeLabelInputEl) {
      this.edgeLabelInputEl.value = edge.label || '';
    }
  }

  private updateStatusBar(): void {
    let pillClass: string = this.mode;
    let pillLabel: string = this.mode;

    if (this.mode === 'CONNECT' && this.connectState?.type === 'duplicate') {
      pillLabel = 'DUPLICATE';
    } else if (this.mode === 'DELETE_LINK') {
      pillLabel = 'DELETE LINK';
    } else if (this.mode === 'DELETE_RANGE') {
      pillLabel = this.deleteRangeState?.inclusive ? 'DELETE THROUGH' : 'DELETE TILL';
    } else if (this.mode === 'LINK_HINT') {
      if (this.linkHintState?.action === 'delete') {
        pillClass = 'LINK_HINT_DELETE';
        pillLabel = 'DELETE LINK';
      } else {
        pillLabel = 'LINK JUMP';
      }
    }

    this.modePillEl.className = `mode-pill ${pillClass}`;
    this.modePillEl.textContent = pillLabel;
    this.viewPillEl.textContent = VIEW_LABELS[this.viewMode];

    this.pendingKeyEl.textContent = this.pendingKey ?? '';
    this.pendingKeyEl.classList.toggle('visible', Boolean(this.pendingKey));

    if (this.mode === 'INSERT') {
      this.statusMsgEl.textContent = 'Editing card · Mod+Enter or Esc (Normal) to finish';
    } else if (this.mode === 'CONNECT' && this.connectState) {
      if (this.connectState.type === 'duplicate') {
        this.statusMsgEl.textContent =
          'Select original card to merge into (click, hjkl+Enter, or f) · Esc cancel';
      } else {
        const label =
          this.connectState.type === 'branch'
            ? 'branch'
            : this.connectState.type === 'relate'
              ? 'relate'
              : 'negate';
        this.statusMsgEl.textContent = `Pick target to ${label} (click, hjkl+Enter, or f) · Esc cancel`;
      }
    } else if (this.mode === 'JUMP') {
      this.statusMsgEl.textContent = 'Type hint letters to jump · Esc cancel';
    } else if (this.mode === 'DELETE_LINK') {
      this.statusMsgEl.textContent = 'Type hint on connected box or click link to delete · Esc cancel';
    } else if (this.mode === 'DELETE_RANGE') {
      const modeWord = this.deleteRangeState?.inclusive ? 'through (inclusive)' : 'till (exclusive)';
      this.statusMsgEl.textContent = `Delete ${modeWord}: type hint on target card · Esc cancel`;
    } else if (this.mode === 'LINK_HINT') {
      const actWord = this.linkHintState?.action === 'delete' ? 'delete' : 'select';
      this.statusMsgEl.textContent = `Type hint on link curve to ${actWord} · Esc cancel`;
    } else if (this.mode === 'SEARCH') {
      this.statusMsgEl.textContent = 'Search · Ctrl+N / Ctrl+P cycle · Enter focus · Esc clear';
    } else {
      const total = this.graph.nodes.length;
      const negCount = this.negation.negated.size;
      const negText = negCount > 0 ? ` · ${negCount} negated` : '';
      this.statusMsgEl.textContent = `${total} card${total === 1 ? '' : 's'}${negText} · ? shortcuts`;
    }
  }

  private emitHeaderState(): void {
    this.env.onHeaderStateChange?.({
      viewMode: this.viewMode,
      showAllNegated: this.showAllNegated,
      negatedCount: this.negation.negated.size,
      shortcutsOpen: this.shortcutsDrawer.isOpen(),
    });
  }
}
