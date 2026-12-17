export type NodeKind = "function" | "method" | "class" | "module" | "folder";

export type EdgeKind = "call" | "reference";

export interface GraphNode {
  id: string;
  name: string;
  kind: NodeKind;
  file: string;
  line: number;
  parent?: string;
  extra?: Record<string, unknown>;
}

export interface AggEdge {
  from: string;
  to: string;
  count: number;
  kind?: EdgeKind | "mixed";
}

export interface LevelResponse {
  nodes: GraphNode[];
  edges: AggEdge[];
  truncated: boolean;
}

export interface ChildrenResponse extends LevelResponse {
  parent: GraphNode;
}

export interface NodeDetailsResponse extends GraphNode {
  ancestors: GraphNode[];
  truncated: boolean;
}

export interface NeighborEntry {
  node: GraphNode;
  edge: {
    from: string;
    to: string;
    kind: EdgeKind;
  };
}

export interface NeighborsResponse {
  node: GraphNode;
  dir: "callers" | "callees";
  neighbors: NeighborEntry[];
  truncated: boolean;
}

export interface SearchResultItem {
  node: GraphNode;
  ancestors: GraphNode[];
}

export interface SearchResponse {
  results: SearchResultItem[];
  truncated: boolean;
}

export interface RenderEdge {
  id: string;
  from: string;
  to: string;
  kind: "agg" | EdgeKind;
  count: number;
}
