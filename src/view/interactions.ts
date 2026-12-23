import {
  CARD_DEFAULT_W,
  isStructuredView,
  type HistorySnapshot,
  type NegationState,
  type ThoughtGraphData,
  type ViewMode,
} from '../types';
import { cloneGraph, getNode, setNodeWidth } from '../model/graph';
import {
  computeZoomAtCamera,
  screenToWorld,
  type CameraState,
  type Point,
  type ViewportRect,
} from './geometry';
import type { CanvasMode, ConnectState } from './keyboard';

export interface ActiveDragState {
  kind: 'pan' | 'node' | 'badge' | 'resize';
  id?: string;
  startClientX: number;
  startClientY: number;
  startCamX?: number;
  startCamY?: number;
  startWorldX?: number;
  startWorldY?: number;
  startWidth?: number;
  startPositions?: Map<string, Point>;
  snapshot?: HistorySnapshot;
  moved: boolean;
}

export interface InteractionHost {
  getViewportEl(): HTMLElement;
  getWorldEl(): HTMLElement;
  getGraph(): ThoughtGraphData;
  getNegation(): NegationState;
  getViewMode(): ViewMode;
  getMode(): CanvasMode;
  getCamera(): CameraState;
  setCamera(next: CameraState): void;
  getEditingNodeId(): string | null;
  getConnectState(): ConnectState | null;

  finishEditingNode(): void;
  openCardForEdit(nodeId: string): void;
  focusViewport(): void;
  selectNode(nodeId: string): void;
  clearSelectedEdge(): void;

  completeConnect(targetId: string): void;
  cancelConnectMode(): void;
  handleDeleteLinkClick(kind: 'node' | 'badge', id: string): void;
  cancelDeleteLinkMode(): void;
  handleDeleteRangeClick(kind: 'node' | 'badge', id: string): void;
  cancelDeleteRangeMode(): void;
  cancelLinkHintMode(): void;
  cancelJumpMode(): void;

  toggleBadgeExpand(rootId: string): void;
  spawnStandaloneQuestionAt(worldPt: Point): void;
  switchStructuredToFreeformOnDrag(): void;
  commitDragSnapshot(snapshot: HistorySnapshot): void;
  syncPositionsToDOM(): void;
  onCardWidthLiveChanged(nodeId: string): void;
  renderConnectPreview(): void;
  setDraggingCardClass(nodeId: string, dragging: boolean): void;
  setResizingCardClass(nodeId: string, resizing: boolean): void;
  wakePhysics(boost: number): void;
}

export class CanvasInteractions {
  private readonly host: InteractionHost;
  private dragging: ActiveDragState | null = null;
  private lastCardDown: { nodeId: string; time: number; x: number; y: number } | null = null;
  private readonly unbinders: Array<() => void> = [];

  constructor(host: InteractionHost) {
    this.host = host;
    this.bindViewportEvents();
  }

  getDraggedBodyKey(): string | null {
    if (!this.dragging || !this.dragging.id) return null;
    if (this.dragging.kind === 'node' || this.dragging.kind === 'badge') {
      return `${this.dragging.kind}:${this.dragging.id}`;
    }
    return null;
  }

  destroy(): void {
    this.dragging = null;
    for (const unbind of this.unbinders) {
      unbind();
    }
    this.unbinders.length = 0;
  }

  private getViewportRect(): ViewportRect {
    const r = this.host.getViewportEl().getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }

  private bindViewportEvents(): void {
    const viewport = this.host.getViewportEl();

    const onViewportPointerDown = (e: PointerEvent): void => {
      if (e.button !== 0 && e.button !== 1) return;
      this.host.focusViewport();
      if (this.host.getEditingNodeId()) this.host.finishEditingNode();

      const mode = this.host.getMode();
      if (mode === 'CONNECT') {
        this.host.cancelConnectMode();
        return;
      }
      if (mode === 'DELETE_LINK') {
        this.host.cancelDeleteLinkMode();
        return;
      }
      if (mode === 'DELETE_RANGE') {
        this.host.cancelDeleteRangeMode();
        return;
      }
      if (mode === 'LINK_HINT') {
        this.host.cancelLinkHintMode();
        return;
      }
      if (mode === 'JUMP') {
        this.host.cancelJumpMode();
        return;
      }

      this.host.clearSelectedEdge();
      const cam = this.host.getCamera();
      this.dragging = {
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startCamX: cam.x,
        startCamY: cam.y,
        moved: false,
      };
      viewport.classList.add('panning');
    };

    const onWindowPointerMove = (e: PointerEvent): void => {
      const connect = this.host.getConnectState();
      if (this.host.getMode() === 'CONNECT' && connect) {
        connect.cursorWorld = screenToWorld(
          e.clientX,
          e.clientY,
          this.getViewportRect(),
          this.host.getCamera()
        );
        const elAtPt = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
        const hovered = elAtPt?.closest('.node-card') as HTMLElement | null;
        const hoverId = hovered?.dataset.nodeId ?? null;
        connect.targetId = hoverId && hoverId !== connect.sourceId ? hoverId : null;
        this.host.renderConnectPreview();
      }

      if (!this.dragging) return;
      const dx = e.clientX - this.dragging.startClientX;
      const dy = e.clientY - this.dragging.startClientY;

      if (!this.dragging.moved && Math.hypot(dx, dy) > 4) {
        this.dragging.moved = true;
        this.lastCardDown = null;
        if (
          (this.dragging.kind === 'node' || this.dragging.kind === 'badge') &&
          isStructuredView(this.host.getViewMode())
        ) {
          this.host.switchStructuredToFreeformOnDrag();
        }
        if (this.dragging.kind === 'node' && this.dragging.id) {
          this.host.setDraggingCardClass(this.dragging.id, true);
        } else if (this.dragging.kind === 'resize' && this.dragging.id) {
          this.host.setResizingCardClass(this.dragging.id, true);
        }
      }

      if (!this.dragging.moved) return;

      const cam = this.host.getCamera();
      if (this.dragging.kind === 'pan') {
        this.host.setCamera({
          ...cam,
          x: (this.dragging.startCamX ?? cam.x) + dx,
          y: (this.dragging.startCamY ?? cam.y) + dy,
        });
      } else if (this.dragging.kind === 'resize' && this.dragging.id) {
        const graph = this.host.getGraph();
        const n = getNode(graph, this.dragging.id);
        if (n) {
          const startW = this.dragging.startWidth ?? CARD_DEFAULT_W;
          const rawW = startW + dx / cam.zoom;
          const appliedW = setNodeWidth(graph, n.id, rawW) ?? CARD_DEFAULT_W;
          if (!isStructuredView(this.host.getViewMode())) {
            n.x = Math.round((this.dragging.startWorldX ?? n.x) + (appliedW - startW) / 2);
          }
          this.host.onCardWidthLiveChanged(n.id);
        }
      } else if (this.dragging.kind === 'node' && this.dragging.id) {
        const n = getNode(this.host.getGraph(), this.dragging.id);
        if (n) {
          n.x = Math.round((this.dragging.startWorldX ?? n.x) + dx / cam.zoom);
          n.y = Math.round((this.dragging.startWorldY ?? n.y) + dy / cam.zoom);
          this.host.syncPositionsToDOM();
          this.host.wakePhysics(0.8);
        }
      } else if (this.dragging.kind === 'badge' && this.dragging.startPositions) {
        const wdx = Math.round(dx / cam.zoom);
        const wdy = Math.round(dy / cam.zoom);
        const graph = this.host.getGraph();
        for (const [hid, pos] of this.dragging.startPositions.entries()) {
          const hn = getNode(graph, hid);
          if (hn) {
            hn.x = pos.x + wdx;
            hn.y = pos.y + wdy;
          }
        }
        this.host.syncPositionsToDOM();
        this.host.wakePhysics(0.8);
      }
    };

    const onWindowPointerUp = (): void => {
      if (!this.dragging) return;
      const d = this.dragging;
      this.dragging = null;
      viewport.classList.remove('panning');

      if (d.kind === 'node' && d.id) {
        this.host.setDraggingCardClass(d.id, false);
        if (d.moved && d.snapshot) {
          this.host.commitDragSnapshot(d.snapshot);
        }
      } else if (d.kind === 'resize' && d.id) {
        this.host.setResizingCardClass(d.id, false);
        if (d.moved && d.snapshot) {
          this.host.commitDragSnapshot(d.snapshot);
        }
      } else if (d.kind === 'badge' && d.id) {
        if (!d.moved) {
          this.host.toggleBadgeExpand(d.id);
        } else if (d.snapshot) {
          this.host.commitDragSnapshot(d.snapshot);
        }
      }
    };

    const onViewportDblClick = (e: MouseEvent): void => {
      if (e.target !== viewport && e.target !== this.host.getWorldEl()) return;
      const pt = screenToWorld(
        e.clientX,
        e.clientY,
        this.getViewportRect(),
        this.host.getCamera()
      );
      this.host.spawnStandaloneQuestionAt(pt);
    };

    const onViewportWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const rect = this.getViewportRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.1 : 0.91;
      const next = computeZoomAtCamera(this.host.getCamera(), factor, localX, localY);
      this.host.setCamera(next);
    };

    const onViewportDragStart = (e: DragEvent): void => {
      // Prevent native HTML5 link dragging inside cards from swallowing pointerup
      if (this.host.getMode() !== 'INSERT') {
        e.preventDefault();
      }
    };

    viewport.addEventListener('pointerdown', onViewportPointerDown);
    viewport.addEventListener('dblclick', onViewportDblClick);
    viewport.addEventListener('wheel', onViewportWheel, { passive: false });
    viewport.addEventListener('dragstart', onViewportDragStart);
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);
    window.addEventListener('blur', onWindowPointerUp);

    this.unbinders.push(
      () => viewport.removeEventListener('pointerdown', onViewportPointerDown),
      () => viewport.removeEventListener('dblclick', onViewportDblClick),
      () => viewport.removeEventListener('wheel', onViewportWheel),
      () => viewport.removeEventListener('dragstart', onViewportDragStart),
      () => window.removeEventListener('pointermove', onWindowPointerMove),
      () => window.removeEventListener('pointerup', onWindowPointerUp),
      () => window.removeEventListener('pointercancel', onWindowPointerUp),
      () => window.removeEventListener('blur', onWindowPointerUp)
    );
  }

  onCardResizePointerDown(e: PointerEvent, nodeId: string): void {
    if (e.button !== 0) return;
    if (this.host.getMode() !== 'NORMAL') return;
    e.stopPropagation();
    e.preventDefault();
    this.host.focusViewport();

    const graph = this.host.getGraph();
    const node = getNode(graph, nodeId);
    if (!node) return;

    this.host.selectNode(nodeId);
    this.lastCardDown = null;
    this.dragging = {
      kind: 'resize',
      id: nodeId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startWorldX: node.x,
      startWorldY: node.y,
      startWidth: node.w ?? CARD_DEFAULT_W,
      snapshot: {
        graph: cloneGraph(graph),
        viewMode: this.host.getViewMode(),
      },
      moved: false,
    };
  }

  onCardPointerDown(e: PointerEvent, nodeId: string): void {
    if (e.button !== 0) return;
    if (this.host.getEditingNodeId() === nodeId) return;

    // Allow Mod+Click on internal [[wikilinks]] to open note without initiating card drag
    const targetEl = e.target as HTMLElement | null;
    if ((e.metaKey || e.ctrlKey) && targetEl?.closest('a.internal-link')) {
      e.stopPropagation();
      return;
    }

    e.stopPropagation();
    this.host.focusViewport();

    const mode = this.host.getMode();
    if (mode === 'CONNECT') {
      const connect = this.host.getConnectState();
      if (connect && nodeId !== connect.sourceId) {
        this.host.completeConnect(nodeId);
      }
      return;
    }
    if (mode === 'DELETE_LINK') {
      this.host.handleDeleteLinkClick('node', nodeId);
      return;
    }
    if (mode === 'DELETE_RANGE') {
      this.host.handleDeleteRangeClick('node', nodeId);
      return;
    }
    if (mode === 'LINK_HINT') {
      this.host.cancelLinkHintMode();
      return;
    }

    if (this.host.getEditingNodeId()) {
      this.host.finishEditingNode();
    }

    // Reliable double-click detection even if click #1 triggers a DOM re-render
    const now = performance.now();
    if (
      mode === 'NORMAL' &&
      this.lastCardDown &&
      this.lastCardDown.nodeId === nodeId &&
      now - this.lastCardDown.time < 380 &&
      Math.hypot(e.clientX - this.lastCardDown.x, e.clientY - this.lastCardDown.y) < 8
    ) {
      this.lastCardDown = null;
      this.dragging = null;
      this.host.openCardForEdit(nodeId);
      return;
    }
    this.lastCardDown = { nodeId, time: now, x: e.clientX, y: e.clientY };

    this.host.selectNode(nodeId);
    const node = getNode(this.host.getGraph(), nodeId);
    if (!node) return;

    this.dragging = {
      kind: 'node',
      id: nodeId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startWorldX: node.x,
      startWorldY: node.y,
      snapshot: {
        graph: cloneGraph(this.host.getGraph()),
        viewMode: this.host.getViewMode(),
      },
      moved: false,
    };
  }

  onBadgePointerDown(e: PointerEvent, rootId: string): void {
    if (e.button !== 0) return;
    e.stopPropagation();
    this.host.focusViewport();

    const mode = this.host.getMode();
    if (mode === 'CONNECT') return;
    if (mode === 'DELETE_LINK') {
      this.host.handleDeleteLinkClick('badge', rootId);
      return;
    }
    if (mode === 'DELETE_RANGE') {
      this.host.handleDeleteRangeClick('badge', rootId);
      return;
    }
    if (mode === 'LINK_HINT') {
      this.host.cancelLinkHintMode();
      return;
    }

    if (this.host.getEditingNodeId()) {
      this.host.finishEditingNode();
    }

    const graph = this.host.getGraph();
    const node = getNode(graph, rootId);
    if (!node) return;

    const badge = this.host.getNegation().collapsedBadges.find((b) => b.rootId === rootId);
    const startPositions = new Map<string, Point>();
    if (badge) {
      for (const hid of badge.hiddenIds) {
        const hn = getNode(graph, hid);
        if (hn) startPositions.set(hid, { x: hn.x, y: hn.y });
      }
    }

    this.dragging = {
      kind: 'badge',
      id: rootId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startWorldX: node.x,
      startWorldY: node.y,
      startPositions,
      snapshot: {
        graph: cloneGraph(graph),
        viewMode: this.host.getViewMode(),
      },
      moved: false,
    };
  }
}
