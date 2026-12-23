export const THOUGHTGRAPH_VIEW_TYPE = 'thoughtgraph-view';
export const THOUGHTGRAPH_FORMAT = 'brainstorm-canvas-v1';

export type NodeType = 'question' | 'idea';
export type EdgeType = 'branch' | 'relate' | 'negate';
export type ViewMode = 'freeform' | 'tree-lr' | 'tree-td' | 'force';
export type StructuredViewMode = 'tree-lr' | 'tree-td';

export const VIEW_MODES: readonly ViewMode[] = ['freeform', 'tree-lr', 'tree-td', 'force'];

export const MAX_HISTORY = 80;
export const CARD_DEFAULT_W = 248;
export const CARD_MIN_W = 180;
export const CARD_MAX_W = 640;
export const CARD_DEFAULT_H = 88;
export const BADGE_DEFAULT_W = 156;
export const BADGE_DEFAULT_H = 34;

export function isValidViewMode(value: string): value is ViewMode {
  return value === 'freeform' || value === 'tree-lr' || value === 'tree-td' || value === 'force';
}

export function isStructuredView(mode: ViewMode): mode is StructuredViewMode {
  return mode === 'tree-lr' || mode === 'tree-td';
}

export interface GraphNode {
  id: string;
  type: NodeType;
  text: string;
  x: number;
  y: number;
  /** Optional custom card width in px; omitted when using default width (`CARD_DEFAULT_W`). */
  w?: number;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  type: EdgeType;
  label: string;
}

export interface ThoughtGraphData {
  title: string;
  createdAt: string;
  updatedAt: string;
  viewMode?: ViewMode;
  nodes: GraphNode[];
  edges: GraphEdge[];
  nextQuestionNum: number;
  nextIdeaNum: number;
  nextEdgeNum: number;
}

export interface ThoughtGraphSettings {
  defaultViewMode: ViewMode;
  autoOpenFrontmatter: boolean;
  newFileFolder: string;
}

export interface CollapsedBadge {
  rootId: string;
  count: number;
  hiddenIds: Set<string>;
  x: number;
  y: number;
  preview: string;
}

export interface NegationVisibilityOptions {
  showAllNegated?: boolean;
  expandedNegatedRoots?: Set<string>;
}

export interface NegationState {
  negated: Set<string>;
  directNegated: Set<string>;
  negationRoots: string[];
  rootToChain: Map<string, Set<string>>;
  nodeToRoot: Map<string, string>;
  hiddenNodes: Set<string>;
  collapsedBadges: CollapsedBadge[];
  hiddenNodeToBadgeRoot: Map<string, string>;
  branchChildren: Map<string, Set<string>>;
  branchParents: Map<string, Set<string>>;
}

export type BodyKind = 'node' | 'badge';

export interface BodySize {
  w: number;
  h: number;
}

export interface VisibleBody {
  kind: BodyKind;
  id: string;
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  node: GraphNode;
  hiddenIds?: Set<string>;
}

export type SpatialDirection = 'left' | 'right' | 'up' | 'down';
export type ChainDirection = 'up' | 'down';

export interface HistorySnapshot {
  graph: ThoughtGraphData;
  viewMode: ViewMode;
}
