import { useEffect, useRef } from "react";
import cytoscape, { type Core, type ElementDefinition } from "cytoscape";
import elk from "cytoscape-elk";
import { Maximize2, Minus, Plus, RotateCcw } from "lucide-react";
import type { GraphNode, RenderEdge } from "../types";
import {
  displayNodeName,
  getKindIconDataUri,
  KIND_HEX,
  shortLabel,
} from "./NodeKindIcon";
import { Button } from "./ui/button";
import { Skeleton } from "./ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

let elkRegistered = false;
if (!elkRegistered) {
  cytoscape.use(elk);
  elkRegistered = true;
}

interface GraphCanvasProps {
  nodes: GraphNode[];
  edges: RenderEdge[];
  focusedNodeId: string | null;
  selectedNodeId: string | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onResetToRoots: () => void;
  onNodeClick: (node: GraphNode) => void;
}

export function GraphCanvas({
  nodes,
  edges,
  focusedNodeId,
  selectedNodeId,
  loading,
  error,
  onRetry,
  onResetToRoots,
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
      wheelSensitivity: 0.2,
      minZoom: 0.15,
      maxZoom: 3,
      style: [
        {
          selector: "node",
          style: {
            label: "data(label)",
            color: "#edeff5",
            "font-size": "12px",
            "font-weight": 500,
            "font-family":
              "Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif",
            "text-valign": "center",
            "text-halign": "center",
            "text-margin-x": 9,
            "background-color": "#161922",
            "background-image": "data(icon)",
            "background-width": "14px",
            "background-height": "14px",
            "background-position-x": "12px",
            "background-position-y": "50%",
            "background-clip": "none",
            "border-color": "rgba(255, 255, 255, 0.14)",
            "border-width": 1,
            shape: "round-rectangle",
            width: "data(cardWidth)",
            height: 36,
            "transition-property": "opacity, border-color, background-color",
            "transition-duration": 150,
          },
        },
        {
          selector: 'node[kind = "folder"], node[kind = "module"], node[kind = "class"]',
          style: {
            "background-color": "#11131a",
            "background-opacity": 0.94,
            "border-color": "data(kindBorder)",
            "border-width": 1.2,
            "text-valign": "center",
            "text-halign": "center",
            "background-position-x": "12px",
            "background-position-y": "50%",
            "text-margin-x": 9,
          },
        },
        {
          selector: "node:parent",
          style: {
            "background-color": "#0d1017",
            "background-opacity": 0.85,
            "background-image": "none",
            "border-color": "data(kindBorder)",
            "border-width": 1.2,
            "text-valign": "top",
            "text-halign": "center",
            "text-margin-x": 0,
            "text-margin-y": -4,
            "text-background-color": "#090b10",
            "text-background-opacity": 1,
            "text-background-padding": "4px",
            "text-background-shape": "roundrectangle",
            "font-size": "11.5px",
            "font-weight": 600,
            color: "#d4d8e5",
            padding: "22px",
          },
        },
        {
          selector: "node[?dead]",
          style: {
            "border-color": "#f87171",
            "border-width": 1.5,
            "background-color": "#161922",
            color: "#f5d0d0",
          },
        },
        {
          selector: "node[?selected]",
          style: {
            "border-color": "#5e6ad2",
            "border-width": 2,
          },
        },
        {
          selector: "node[?focused]",
          style: {
            "background-color": "#1b2032",
            "border-color": "#818cf8",
            "border-width": 2,
          },
        },
        {
          selector: "edge",
          style: {
            width: "data(edgeWidth)",
            "curve-style": "bezier",
            "target-arrow-shape": "triangle",
            "arrow-scale": 0.85,
            "line-color": "#475569",
            "target-arrow-color": "#475569",
            opacity: 0.72,
            "transition-property": "opacity, line-color, target-arrow-color",
            "transition-duration": 150,
          },
        },
        {
          selector: 'edge[kind = "call"]',
          style: {
            "line-style": "solid",
            "line-color": "#5e6ad2",
            "target-arrow-color": "#5e6ad2",
          },
        },
        {
          selector: 'edge[kind = "reference"]',
          style: {
            "line-style": "dashed",
            "line-dash-pattern": [5, 4],
            "line-color": "#d97706",
            "target-arrow-color": "#d97706",
          },
        },
        {
          selector: ".dimmed",
          style: {
            opacity: 0.16,
          },
        },
        {
          selector: "node.highlighted",
          style: {
            opacity: 1,
            "border-color": "#a5b4fc",
            "border-width": 2,
          },
        },
        {
          selector: "edge.highlighted",
          style: {
            opacity: 1,
            "line-color": "#a5b4fc",
            "target-arrow-color": "#a5b4fc",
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

    cy.on("mouseover", "node", (evt) => {
      const hovered = evt.target;
      const connectedEdges = hovered.connectedEdges();
      const connectedNodes = connectedEdges.connectedNodes();
      cy.batch(() => {
        cy.elements().addClass("dimmed");
        hovered.removeClass("dimmed").addClass("highlighted");
        connectedEdges.removeClass("dimmed").addClass("highlighted");
        connectedNodes.removeClass("dimmed").addClass("highlighted");
        hovered.ancestors().removeClass("dimmed");
        connectedNodes.ancestors().removeClass("dimmed");
      });
    });

    cy.on("mouseout", "node", () => {
      cy.batch(() => {
        cy.elements().removeClass("dimmed highlighted");
      });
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

    // Exclude direct container -> own-descendant edges from ELK input if needed?
    // Keep edges whose endpoints are both in nodeIds, and map edges where parent -> child cleanly
    const parentOf = new Map<string, string>();
    for (const n of cappedNodes) {
      if (n.parent && nodeIds.has(n.parent)) {
        parentOf.set(n.id, n.parent);
      }
    }

    const isAncestor = (maybeAnc: string, nodeId: string): boolean => {
      let cur = parentOf.get(nodeId);
      while (cur) {
        if (cur === maybeAnc) {
          return true;
        }
        cur = parentOf.get(cur);
      }
      return false;
    };

    const elements: ElementDefinition[] = [
      ...cappedNodes.map((n) => {
        const display = shortLabel(displayNodeName(n), 28);
        const isDead = n.extra?.dead === true;
        const estimatedWidth = Math.max(116, Math.min(276, display.length * 8.4 + 52));
        return {
          data: {
            id: n.id,
            label: display,
            kind: n.kind,
            kindBorder: KIND_HEX[n.kind],
            icon: getKindIconDataUri(n.kind, isDead),
            cardWidth: estimatedWidth,
            dead: isDead,
            focused: n.id === focusedNodeId,
            selected: n.id === selectedNodeId,
            ...(n.parent && nodeIds.has(n.parent) ? { parent: n.parent } : {}),
          },
        };
      }),
      ...edges
        .filter((e) => nodeIds.has(e.from) && nodeIds.has(e.to))
        .map((e) => ({
          data: {
            id: e.id,
            source: e.from,
            target: e.to,
            kind: e.kind,
            edgeWidth: Math.min(4.8, 1.3 + Math.log1p(e.count) * 0.85),
            isHierarchyCrossing:
              isAncestor(e.from, e.to) || isAncestor(e.to, e.from),
          },
        })),
    ];

    cy.batch(() => {
      cy.elements().remove();
      cy.add(elements);
    });

    if (cappedNodes.length === 0) {
      return;
    }

    let cancelled = false;
    try {
      const layout = cy.layout({
        name: "elk",
        nodeDimensionsIncludeLabels: true,
        fit: true,
        padding: 28,
        animate: true,
        animationDuration: 240,
        elk: {
          algorithm: "layered",
          "elk.direction": "DOWN",
          "elk.hierarchyHandling": "INCLUDE_CHILDREN",
          "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
          "elk.spacing.nodeNode": 26,
          "elk.layered.spacing.nodeNodeBetweenLayers": 56,
          "elk.spacing.componentComponent": 32,
          "elk.padding": "[top=36,left=20,bottom=20,right=20]",
        },
      } as unknown as cytoscape.LayoutOptions);
      layout.run();
    } catch {
      if (!cancelled) {
        const fallback = cy.layout({
          name: "breadthfirst",
          directed: true,
          padding: 40,
          spacingFactor: 1.3,
          animate: true,
          animationDuration: 220,
        });
        fallback.run();
      }
    }

    return () => {
      cancelled = true;
    };
  }, [nodes, edges, focusedNodeId, selectedNodeId]);

  const handleZoom = (factor: number) => {
    const cy = cyRef.current;
    if (!cy) {
      return;
    }
    cy.animate(
      {
        zoom: {
          level: cy.zoom() * factor,
          renderedPosition: {
            x: cy.width() / 2,
            y: cy.height() / 2,
          },
        },
      },
      { duration: 150 },
    );
  };

  const handleFit = () => {
    const cy = cyRef.current;
    if (!cy) {
      return;
    }
    cy.animate({ fit: { eles: cy.elements(), padding: 40 } }, { duration: 200 });
  };

  return (
    <div className="relative flex-1 w-full h-full bg-[var(--bg-base)] overflow-hidden">
      <div
        className="absolute inset-0 pointer-events-none opacity-40"
        style={{
          backgroundImage:
            "radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px)",
          backgroundSize: "20px 20px",
        }}
      />

      <div ref={containerRef} className="relative w-full h-full" />

      {loading && nodes.length === 0 && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-[var(--bg-base)]/80 backdrop-blur-[2px]">
          <div className="grid grid-cols-3 gap-4">
            <Skeleton className="w-36 h-10" />
            <Skeleton className="w-36 h-10" />
            <Skeleton className="w-36 h-10" />
          </div>
          <div className="grid grid-cols-2 gap-6">
            <Skeleton className="w-40 h-10" />
            <Skeleton className="w-40 h-10" />
          </div>
        </div>
      )}

      {error && (
        <div className="absolute inset-0 z-20 flex items-center justify-center p-6 bg-[var(--bg-base)]/85 backdrop-blur-[2px]">
          <div className="max-w-md w-full rounded-[10px] border border-[rgba(248,113,113,0.35)] bg-[var(--bg-surface)] p-5 space-y-3 shadow-xl">
            <div className="text-sm font-semibold text-[var(--kind-dead)]">
              Failed to load graph slice
            </div>
            <p className="text-xs font-mono text-[var(--text-secondary)] break-words">
              {error}
            </p>
            <div className="flex items-center gap-2 pt-1">
              <Button variant="secondary" size="sm" onClick={onRetry}>
                Retry
              </Button>
              <Button variant="ghost" size="sm" onClick={onResetToRoots}>
                Back to roots
              </Button>
            </div>
          </div>
        </div>
      )}

      {!loading && !error && nodes.length === 0 && (
        <div className="absolute inset-0 z-10 flex items-center justify-center p-6">
          <div className="max-w-sm text-center rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 space-y-2.5">
            <div className="text-sm font-medium text-[var(--text-primary)]">
              No symbols to display
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              The current graph database or container has no visible nodes at this
              level.
            </p>
            <Button variant="outline" size="sm" onClick={onResetToRoots}>
              Reset to roots
            </Button>
          </div>
        </div>
      )}

      {/* Zoom & Fit Controls */}
      {!error && nodes.length > 0 && (
      <div className="absolute bottom-4 right-4 z-10 flex items-center gap-1 p-1 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-surface)]/95 backdrop-blur-sm shadow-lg">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Zoom in"
              onClick={() => handleZoom(1.25)}
            >
              <Plus className="w-3.5 h-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Zoom in</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Zoom out"
              onClick={() => handleZoom(0.8)}
            >
              <Minus className="w-3.5 h-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Zoom out</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Fit graph"
              onClick={handleFit}
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Fit view</TooltipContent>
        </Tooltip>

        <div className="w-px h-4 bg-[var(--border-subtle)] mx-0.5" />

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              aria-label="Reset to roots"
              onClick={onResetToRoots}
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Reset to roots</TooltipContent>
        </Tooltip>
      </div>
      )}

      {/* Subtle Legend */}
      {!error && nodes.length > 0 && (
      <div className="absolute bottom-4 left-4 z-10 hidden md:flex items-center gap-3 px-3 py-1.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 backdrop-blur-sm text-[11px] text-[var(--text-secondary)]">
        <span className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[var(--kind-folder)]" />
          Folder
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[var(--kind-module)]" />
          Module
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[var(--kind-class)]" />
          Class
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[var(--kind-function)]" />
          Function
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[var(--kind-dead)]" />
          Dead
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3.5 border-t border-[var(--accent)]" />
          Call
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3.5 border-t border-dashed border-amber-500" />
          Ref
        </span>
      </div>
      )}
    </div>
  );
}
