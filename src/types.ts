export const THOUGHTGRAPH_VIEW_TYPE = 'thoughtgraph-view';
export const THOUGHTGRAPH_FORMAT = 'brainstorm-canvas-v1';

export type NodeType = 'question' | 'idea';
export type EdgeType = 'branch' | 'relate' | 'negate';
export type ViewMode = 'freeform' | 'tree-lr' | 'tree-td' | 'force';

export interface GraphNode {
  id: string;
  type: NodeType;
  text: string;
  x: number;
  y: number;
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
