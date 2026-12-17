import { useEffect, useRef } from "react";
import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import type { GraphNode, RenderEdge } from "./types";

interface GraphCanvasProps {
  nodes: GraphNode[];
  edges: RenderEdge[];
  focusedNodeId: string | null;
  selectedNodeId: string | null;
  onNodeClick: (node: GraphNode) => void;
}

function displayNodeLabel(node: GraphNode): string {
  const base =
    node.kind === "module"
      ? (node.file.split("/").pop() ?? node.file)
      : node.name;
  return node.extra?.dead === true ? `${base} (dead)` : base;
}

export function GraphCanvas({
  nodes,
  edges,
  focusedNodeId,
  selectedNodeId,
  onNodeClick,
}: GraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<Core | null>(null);
  const nodeMapRef = useRef<Map<string, GraphNode>>(new Map());
  const onNodeClickRef = useRef(onNodeClick);

  onNodeClickRef.current = onNodeClick;

  useEffect(() => {
    if (!containerRef.current) {
      return;
    }

    const cy = cytoscape({
      container: containerRef.current,
      elements: [],
      style: [
        {
          selector: "node",
          style: {
            label: "data(label)",
            color: "#e2e8f0",
            "font-size": "12px",
            "font-family": "ui-monospace, SFMono-Regular, Menlo, monospace",
            "text-valign": "center",
            "text-halign": "center",
            "background-color": "#334155",
            "border-color": "#64748b",
            "border-width": 1.5,
            shape: "round-rectangle",
            width: "label",
            height: 30,
            padding: "10px",
            "text-wrap": "wrap",
            "text-max-width": "180px",
          },
        },
        {
          selector: 'node[kind = "folder"]',
          style: {
            "background-color": "#1e3a8a",
            "background-opacity": 0.28,
            "border-color": "#3b82f6",
            "border-width": 2,
            "text-valign": "top",
            "text-margin-y": -6,
            padding: "22px",
            "font-weight": "bold",
          },
        },
        {
          selector: 'node[kind = "module"]',
          style: {
            "background-color": "#312e81",
            "background-opacity": 0.35,
            "border-color": "#818cf8",
            "border-width": 1.8,
            "text-valign": "top",
            "text-margin-y": -5,
            padding: "18px",
          },
        },
        {
          selector: 'node[kind = "class"]',
          style: {
            "background-color": "#134e4a",
            "background-opacity": 0.4,
            "border-color": "#2dd4bf",
            "border-width": 1.8,
            "text-valign": "top",
            "text-margin-y": -5,
            padding: "16px",
          },
        },
        {
          selector: 'node[kind = "method"]',
          style: {
            "background-color": "#1e293b",
            "border-color": "#2dd4bf",
          },
        },
        {
          selector: "node[?dead]",
          style: {
            "background-color": "#7f1d1d",
            "border-color": "#ef4444",
            "border-width": 2.5,
            color: "#fecaca",
          },
        },
        {
          selector: "node[?selected]",
          style: {
            "border-color": "#f59e0b",
            "border-width": 3,
          },
        },
        {
          selector: "node[?focused]",
          style: {
            "background-color": "#0f766e",
            "border-color": "#fbbf24",
            "border-width": 3.5,
          },
        },
        {
          selector: "edge",
          style: {
            width: 2,
            "curve-style": "bezier",
            "target-arrow-shape": "triangle",
            "arrow-scale": 1.1,
            "line-color": "#64748b",
            "target-arrow-color": "#64748b",
            color: "#cbd5e1",
            "font-size": "10px",
            "text-background-color": "#0f172a",
            "text-background-opacity": 0.8,
            "text-background-padding": "2px",
          },
        },
        {
          selector: 'edge[kind = "agg"]',
          style: {
            label: "data(label)",
            "line-color": "#64748b",
            "target-arrow-color": "#64748b",
          },
        },
        {
          selector: 'edge[kind = "call"]',
          style: {
            "line-style": "solid",
            "line-color": "#38bdf8",
            "target-arrow-color": "#38bdf8",
          },
        },
        {
          selector: 'edge[kind = "reference"]',
          style: {
            "line-style": "dashed",
            "line-dash-pattern": [6, 4],
            "line-color": "#f59e0b",
            "target-arrow-color": "#f59e0b",
            label: "ref",
          },
        },
      ],
    });

    cy.on("tap", "node", (evt) => {
      const id = evt.target.id();
      const node = nodeMapRef.current.get(id);
      if (node) {
        onNodeClickRef.current(node);
      }
    });

    cyRef.current = cy;
    return () => {
      cy.destroy();
      cyRef.current = null;
    };
  }, []);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) {
      return;
    }

    const cappedNodes = nodes.slice(0, 300);
    const nodeIds = new Set(cappedNodes.map((n) => n.id));
    nodeMapRef.current = new Map(cappedNodes.map((n) => [n.id, n]));

    const elements: ElementDefinition[] = [
      ...cappedNodes.map((n) => ({
        data: {
          id: n.id,
          label: displayNodeLabel(n),
          kind: n.kind,
          dead: n.extra?.dead === true,
          focused: n.id === focusedNodeId,
          selected: n.id === selectedNodeId,
          ...(n.parent && nodeIds.has(n.parent) ? { parent: n.parent } : {}),
        },
      })),
      ...edges
        .filter((e) => nodeIds.has(e.from) && nodeIds.has(e.to))
        .map((e) => ({
          data: {
            id: e.id,
            source: e.from,
            target: e.to,
            kind: e.kind,
            label: e.label ?? "",
          },
        })),
    ];

    cy.batch(() => {
      cy.elements().remove();
      cy.add(elements);
    });

    const layout = cy.layout({
      name: "cose",
      animate: false,
      fit: true,
      padding: 36,
      nodeRepulsion: () => 8000,
      idealEdgeLength: () => 100,
    });
    layout.run();
  }, [nodes, edges, focusedNodeId, selectedNodeId]);

  return <div ref={containerRef} className="graph-canvas" />;
}
