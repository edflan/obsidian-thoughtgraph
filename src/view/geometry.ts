import {
  BADGE_DEFAULT_H,
  BADGE_DEFAULT_W,
  CARD_DEFAULT_H,
  CARD_DEFAULT_W,
  type BodyKind,
  type BodySize,
  type GraphEdge,
  type GraphNode,
  type NegationState,
  type ThoughtGraphData,
  type ViewMode,
  type VisibleBody,
} from '../types';
import { computeNegationState } from '../model/negation';

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

export interface EdgeEndpoint {
  kind: BodyKind;
  id: string;
}

export interface VisibleEdgeLayout {
  edge: GraphEdge;
  edgeIds: string[];
  srcEp: EdgeEndpoint;
  tgtEp: EdgeEndpoint;
  toCollapsed: boolean;
  d: string;
  midX: number;
  midY: number;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function screenToWorld(
  clientX: number,
  clientY: number,
  viewportRect: ViewportRect,
  camera: CameraState
): Point {
  const localX = clientX - viewportRect.left;
  const localY = clientY - viewportRect.top;
  return {
    x: (localX - camera.x) / camera.zoom,
    y: (localY - camera.y) / camera.zoom,
  };
}

export function worldToScreen(
  wx: number,
  wy: number,
  camera: CameraState
): Point {
  return {
    x: wx * camera.zoom + camera.x,
    y: wy * camera.zoom + camera.y,
  };
}

export function intersectRectBoundary(from: Point, to: Point, rect: Rect): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) {
    return { x: rect.x, y: rect.y };
  }
  const hw = rect.w / 2 + 4;
  const hh = rect.h / 2 + 4;
  const tx = Math.abs(dx) > 0.001 ? hw / Math.abs(dx) : Infinity;
  const ty = Math.abs(dy) > 0.001 ? hh / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  return {
    x: rect.x + dx * t,
    y: rect.y + dy * t,
  };
}

export function buildCurvePath(
  p1: Point,
  p2: Point,
  forceAxis: 'horizontal' | 'vertical' | null = null
): { d: string; midX: number; midY: number } {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const dist = Math.hypot(dx, dy);
  const offset = Math.min(110, Math.max(36, dist * 0.28));

  let c1x: number;
  let c1y: number;
  let c2x: number;
  let c2y: number;

  const useHorizontal =
    forceAxis === 'horizontal'
      ? true
      : forceAxis === 'vertical'
        ? false
        : Math.abs(dx) >= Math.abs(dy) * 0.65;

  if (useHorizontal) {
    const dir = dx >= 0 ? 1 : -1;
    const hOff =
      forceAxis === 'horizontal'
        ? Math.min(140, Math.max(42, Math.abs(dx) * 0.48))
        : offset;
    c1x = p1.x + dir * hOff;
    c1y = p1.y;
    c2x = p2.x - dir * hOff;
    c2y = p2.y;
  } else {
    const dir = dy >= 0 ? 1 : -1;
    const vOff =
      forceAxis === 'vertical'
        ? Math.min(120, Math.max(36, Math.abs(dy) * 0.48))
        : offset;
    c1x = p1.x;
    c1y = p1.y + dir * vOff;
    c2x = p2.x;
    c2y = p2.y - dir * vOff;
  }

  const midX = 0.125 * p1.x + 0.375 * c1x + 0.375 * c2x + 0.125 * p2.x;
  const midY = 0.125 * p1.y + 0.375 * c1y + 0.375 * c2y + 0.125 * p2.y;
  return {
    d: `M ${p1.x} ${p1.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`,
    midX,
    midY,
  };
}

export function getBodyRect(
  endpoint: EdgeEndpoint,
  nodeById: ReadonlyMap<string, GraphNode>,
  nodeSizes?: ReadonlyMap<string, BodySize>
): Rect | null {
  const n = nodeById.get(endpoint.id);
  if (!n) return null;
  const defaultSz =
    endpoint.kind === 'node'
      ? { w: CARD_DEFAULT_W, h: CARD_DEFAULT_H }
      : { w: BADGE_DEFAULT_W, h: BADGE_DEFAULT_H };
  const sz = nodeSizes?.get(`${endpoint.kind}:${endpoint.id}`) ?? defaultSz;
  return { x: n.x, y: n.y, w: sz.w, h: sz.h };
}

function routeEdgePoints(
  r1: Rect,
  r2: Rect,
  edgeType: GraphEdge['type'],
  viewMode: ViewMode
): { p1: Point; p2: Point; curveAxis: 'horizontal' | 'vertical' | null } {
  if (viewMode === 'tree-lr' && edgeType === 'branch' && r2.x - r2.w / 2 > r1.x + r1.w / 2 - 4) {
    return {
      p1: { x: r1.x + r1.w / 2 + 4, y: r1.y },
      p2: { x: r2.x - r2.w / 2 - 4, y: r2.y },
      curveAxis: 'horizontal',
    };
  }
  if (viewMode === 'tree-td' && edgeType === 'branch' && r2.y - r2.h / 2 > r1.y + r1.h / 2 - 4) {
    return {
      p1: { x: r1.x, y: r1.y + r1.h / 2 + 4 },
      p2: { x: r2.x, y: r2.y - r2.h / 2 - 4 },
      curveAxis: 'vertical',
    };
  }
  return {
    p1: intersectRectBoundary(r1, r2, r1),
    p2: intersectRectBoundary(r2, r1, r2),
    curveAxis: null,
  };
}

/**
 * Computes SVG Bezier paths & midpoints for all visible edges, grouping edges that
 * share collapsed badge endpoints so duplicate curves don't stack on top of each other.
 */
export function computeVisibleEdgeLayouts(
  graph: ThoughtGraphData,
  viewMode: ViewMode,
  negationState?: NegationState,
  nodeSizes?: ReadonlyMap<string, BodySize>
): VisibleEdgeLayout[] {
  const neg = negationState ?? computeNegationState(graph);
  const nodeById = new Map<string, GraphNode>(graph.nodes.map((n) => [n.id, n]));

  const resolveEndpoint = (nodeId: string): EdgeEndpoint | null => {
    if (!nodeById.has(nodeId)) return null;
    if (!neg.hiddenNodes.has(nodeId)) return { kind: 'node', id: nodeId };
    const badgeRoot = neg.hiddenNodeToBadgeRoot.get(nodeId);
    return badgeRoot ? { kind: 'badge', id: badgeRoot } : null;
  };

  const layouts: VisibleEdgeLayout[] = [];
  const collapsedGroups = new Map<string, VisibleEdgeLayout>();

  for (const edge of graph.edges) {
    const srcEp = resolveEndpoint(edge.source);
    const tgtEp = resolveEndpoint(edge.target);
    if (!srcEp || !tgtEp) continue;
    if (srcEp.kind === 'badge' && tgtEp.kind === 'badge' && srcEp.id === tgtEp.id) continue;

    const toCollapsed = srcEp.kind === 'badge' || tgtEp.kind === 'badge';
    if (toCollapsed) {
      const key = `${srcEp.kind}:${srcEp.id}->${tgtEp.kind}:${tgtEp.id}:${edge.type}`;
      const existing = collapsedGroups.get(key);
      if (existing) {
        existing.edgeIds.push(edge.id);
        continue;
      }
      const r1 = getBodyRect(srcEp, nodeById, nodeSizes);
      const r2 = getBodyRect(tgtEp, nodeById, nodeSizes);
      if (!r1 || !r2) continue;
      const { p1, p2, curveAxis } = routeEdgePoints(r1, r2, edge.type, viewMode);
      const { d, midX, midY } = buildCurvePath(p1, p2, curveAxis);
      const item: VisibleEdgeLayout = {
        edge,
        edgeIds: [edge.id],
        srcEp,
        tgtEp,
        toCollapsed,
        d,
        midX,
        midY,
      };
      collapsedGroups.set(key, item);
      layouts.push(item);
      continue;
    }

    const r1 = getBodyRect(srcEp, nodeById, nodeSizes);
    const r2 = getBodyRect(tgtEp, nodeById, nodeSizes);
    if (!r1 || !r2) continue;
    const { p1, p2, curveAxis } = routeEdgePoints(r1, r2, edge.type, viewMode);
    const { d, midX, midY } = buildCurvePath(p1, p2, curveAxis);
    layouts.push({
      edge,
      edgeIds: [edge.id],
      srcEp,
      tgtEp,
      toCollapsed,
      d,
      midX,
      midY,
    });
  }

  return layouts;
}

export function computeConnectPreviewPath(
  graph: ThoughtGraphData,
  sourceId: string,
  targetId: string | null,
  cursorWorld: Point | null,
  nodeSizes?: ReadonlyMap<string, BodySize>
): string | null {
  const nodeById = new Map<string, GraphNode>(graph.nodes.map((n) => [n.id, n]));
  const r1 = getBodyRect({ kind: 'node', id: sourceId }, nodeById, nodeSizes);
  if (!r1) return null;

  if (targetId) {
    const r2 = getBodyRect({ kind: 'node', id: targetId }, nodeById, nodeSizes);
    if (r2) {
      const p1 = intersectRectBoundary(r1, r2, r1);
      const p2 = intersectRectBoundary(r2, r1, r2);
      return buildCurvePath(p1, p2).d;
    }
  }

  if (!cursorWorld) return null;
  const p1 = intersectRectBoundary(r1, cursorWorld, r1);
  return buildCurvePath(p1, cursorWorld).d;
}

export function computeZoomAtCamera(
  camera: CameraState,
  factor: number,
  localX: number,
  localY: number
): CameraState {
  const prevZoom = camera.zoom;
  const nextZoom = clamp(prevZoom * factor, 0.25, 2.2);
  const wx = (localX - camera.x) / prevZoom;
  const wy = (localY - camera.y) / prevZoom;
  return {
    zoom: nextZoom,
    x: localX - wx * nextZoom,
    y: localY - wy * nextZoom,
  };
}

export function computeFitCamera(
  bodies: VisibleBody[],
  viewportWidth: number,
  viewportHeight: number,
  rightInset: number = 0
): CameraState {
  const safeW = Math.max(240, viewportWidth - rightInset);
  const safeH = Math.max(200, viewportHeight);
  if (bodies.length === 0) {
    return { x: safeW / 2, y: safeH / 2, zoom: 1 };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const b of bodies) {
    minX = Math.min(minX, b.x - b.w / 2);
    maxX = Math.max(maxX, b.x + b.w / 2);
    minY = Math.min(minY, b.y - b.h / 2);
    maxY = Math.max(maxY, b.y + b.h / 2);
  }

  const contentW = Math.max(280, maxX - minX + 140);
  const contentH = Math.max(200, maxY - minY + 140);
  const usableW = Math.max(220, safeW - 60);
  const usableH = Math.max(180, safeH - 96);
  const zoom = clamp(Math.min(usableW / contentW, usableH / contentH), 0.35, 1.15);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  return {
    zoom,
    x: safeW / 2 - cx * zoom,
    y: safeH / 2 - cy * zoom,
  };
}

export function computeEnsureInViewCamera(
  camera: CameraState,
  wx: number,
  wy: number,
  viewportWidth: number,
  viewportHeight: number,
  rightInset: number = 0
): CameraState | null {
  const usableW = Math.max(240, viewportWidth - rightInset);
  const pt = worldToScreen(wx, wy, camera);
  const padX = Math.min(160, usableW * 0.25);
  const padY = Math.min(110, viewportHeight * 0.25);
  if (
    pt.x < padX ||
    pt.x > usableW - padX ||
    pt.y < padY ||
    pt.y > viewportHeight - padY
  ) {
    return {
      zoom: camera.zoom,
      x: usableW / 2 - wx * camera.zoom,
      y: viewportHeight / 2 - wy * camera.zoom,
    };
  }
  return null;
}
