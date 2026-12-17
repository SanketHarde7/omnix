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

export interface GraphEdge {
  from: string;
  to: string;
  kind: EdgeKind;
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface LanguageAdapter {
  language: string;
  extensions: string[];
  analyze(rootDir: string): Graph;
}
