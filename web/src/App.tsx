import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchChildren,
  fetchNeighbors,
  fetchNode,
  fetchRoots,
} from "./api";
import { GraphCanvas } from "./GraphCanvas";
import type {
  AggEdge,
  GraphNode,
  NeighborEntry,
  NodeDetailsResponse,
  RenderEdge,
} from "./types";

const MAX_VISIBLE_NODES = 300;
const DEFAULT_PAGE_LIMIT = 200;
const ROOT_KEY = "__root__";

interface LevelState {
  nodes: GraphNode[];
  edges: AggEdge[];
  truncated: boolean;
  limit: number;
}

interface BreadcrumbItem {
  id: string | null;
  name: string;
}

interface NeighborsViewState {
  center: GraphNode;
  callers: NeighborEntry[];
  callees: NeighborEntry[];
  truncated: boolean;
  limitPerDir: number;
}

function isContainerKind(kind: GraphNode["kind"]): boolean {
  return kind === "folder" || kind === "module" || kind === "class";
}

function displayNodeName(node: GraphNode): string {
  return node.kind === "module"
    ? (node.file.split("/").pop() ?? node.file)
    : node.name;
}

export function App() {
  const [mode, setMode] = useState<"hierarchy" | "neighbors">("hierarchy");
  const [levels, setLevels] = useState<Record<string, LevelState>>({});
  const [breadcrumb, setBreadcrumb] = useState<BreadcrumbItem[]>([
    { id: null, name: "Root" },
  ]);
  const [neighborsView, setNeighborsView] =
    useState<NeighborsViewState | null>(null);
  const [selectedNode, setSelectedNode] =
    useState<NodeDetailsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadRoots = useCallback(async (limit = DEFAULT_PAGE_LIMIT) => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchRoots(limit);
      setMode("hierarchy");
      setNeighborsView(null);
      setBreadcrumb([{ id: null, name: "Root" }]);
      setLevels({
        [ROOT_KEY]: {
          nodes: data.nodes,
          edges: data.edges,
          truncated: data.truncated,
          limit,
        },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRoots(DEFAULT_PAGE_LIMIT);
  }, [loadRoots]);

  const hierarchyGraph = useMemo(() => {
    const nodeMap = new Map<string, GraphNode>();
    const edgeMap = new Map<string, RenderEdge>();

    for (const [key, level] of Object.entries(levels)) {
      for (const n of level.nodes) {
        if (nodeMap.size >= MAX_VISIBLE_NODES) {
          break;
        }
        nodeMap.set(n.id, n);
      }
      for (const e of level.edges) {
        const eid = `${key}:${e.from}->${e.to}`;
        edgeMap.set(eid, {
          id: eid,
          from: e.from,
          to: e.to,
          kind: "agg",
          label: e.count > 1 ? String(e.count) : "",
        });
      }
    }

    const nodes = [...nodeMap.values()].slice(0, MAX_VISIBLE_NODES);
    const allowedIds = new Set(nodes.map((n) => n.id));
    const edges = [...edgeMap.values()].filter(
      (e) => allowedIds.has(e.from) && allowedIds.has(e.to),
    );
    const hasTruncated = Object.values(levels).some((l) => l.truncated);

    return { nodes, edges, hasTruncated };
  }, [levels]);

  const neighborsGraph = useMemo(() => {
    if (!neighborsView) {
      return { nodes: [] as GraphNode[], edges: [] as RenderEdge[] };
    }

    const nodeMap = new Map<string, GraphNode>();
    nodeMap.set(neighborsView.center.id, neighborsView.center);

    const edges: RenderEdge[] = [];
    const seenEdges = new Set<string>();

    for (const entry of neighborsView.callers) {
      if (nodeMap.size < MAX_VISIBLE_NODES) {
        nodeMap.set(entry.node.id, entry.node);
      }
      const eid = `${entry.edge.from}->${entry.edge.to}:${entry.edge.kind}`;
      if (!seenEdges.has(eid)) {
        seenEdges.add(eid);
        edges.push({
          id: eid,
          from: entry.edge.from,
          to: entry.edge.to,
          kind: entry.edge.kind,
        });
      }
    }

    for (const entry of neighborsView.callees) {
      if (nodeMap.size < MAX_VISIBLE_NODES) {
        nodeMap.set(entry.node.id, entry.node);
      }
      const eid = `${entry.edge.from}->${entry.edge.to}:${entry.edge.kind}`;
      if (!seenEdges.has(eid)) {
        seenEdges.add(eid);
        edges.push({
          id: eid,
          from: entry.edge.from,
          to: entry.edge.to,
          kind: entry.edge.kind,
        });
      }
    }

    const nodes = [...nodeMap.values()].slice(0, MAX_VISIBLE_NODES);
    const allowed = new Set(nodes.map((n) => n.id));
    return {
      nodes,
      edges: edges.filter((e) => allowed.has(e.from) && allowed.has(e.to)),
    };
  }, [neighborsView]);

  const openFunctionNeighbors = useCallback(
    async (fnId: string, limitPerDir = 149) => {
      setLoading(true);
      setError(null);
      try {
        const [details, callersRes, calleesRes] = await Promise.all([
          fetchNode(fnId),
          fetchNeighbors(fnId, "callers", limitPerDir),
          fetchNeighbors(fnId, "callees", limitPerDir),
        ]);
        setSelectedNode(details);
        setMode("neighbors");
        setNeighborsView({
          center: details,
          callers: callersRes.neighbors,
          callees: calleesRes.neighbors,
          truncated: callersRes.truncated || calleesRes.truncated,
          limitPerDir,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const expandContainer = useCallback(
    async (node: GraphNode, requestedLimit = DEFAULT_PAGE_LIMIT) => {
      setLoading(true);
      setError(null);
      try {
        const details = await fetchNode(node.id);
        setSelectedNode(details);

        const existingKey = node.id;
        const alreadyLoadedCount = Object.entries(levels)
          .filter(([k]) => k !== existingKey)
          .reduce((acc, [, lvl]) => acc + lvl.nodes.length, 0);

        const remaining = MAX_VISIBLE_NODES - alreadyLoadedCount;

        if (remaining <= 0) {
          // Isolate at this container when adding inside current view would exceed 300 nodes
          const data = await fetchChildren(
            node.id,
            Math.min(requestedLimit, MAX_VISIBLE_NODES),
          );
          setLevels({
            [node.id]: {
              nodes: data.nodes,
              edges: data.edges,
              truncated: data.truncated,
              limit: Math.min(requestedLimit, MAX_VISIBLE_NODES),
            },
          });
          setBreadcrumb((prev) => {
            const existingIdx = prev.findIndex((b) => b.id === node.id);
            if (existingIdx !== -1) {
              return prev.slice(0, existingIdx + 1);
            }
            return [...prev, { id: node.id, name: displayNodeName(node) }];
          });
          return;
        }

        const effectiveLimit = Math.min(requestedLimit, remaining);
        const data = await fetchChildren(node.id, effectiveLimit);
        setMode("hierarchy");
        setNeighborsView(null);
        setLevels((prev) => ({
          ...prev,
          [node.id]: {
            nodes: data.nodes,
            edges: data.edges,
            truncated: data.truncated,
            limit: effectiveLimit,
          },
        }));
        setBreadcrumb((prev) => {
          const existingIdx = prev.findIndex((b) => b.id === node.id);
          if (existingIdx !== -1) {
            return prev.slice(0, existingIdx + 1);
          }
          return [...prev, { id: node.id, name: displayNodeName(node) }];
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [levels],
  );

  const handleNodeClick = useCallback(
    (node: GraphNode) => {
      if (isContainerKind(node.kind)) {
        void expandContainer(node);
      } else {
        void openFunctionNeighbors(node.id);
      }
    },
    [expandContainer, openFunctionNeighbors],
  );

  const handleBreadcrumbClick = useCallback(
    (index: number) => {
      const target = breadcrumb[index];
      if (!target) {
        return;
      }

      setMode("hierarchy");
      setNeighborsView(null);

      if (index === 0) {
        void loadRoots(DEFAULT_PAGE_LIMIT);
        return;
      }

      const nextTrail = breadcrumb.slice(0, index + 1);
      const allowedKeys = new Set<string>([ROOT_KEY]);
      for (const item of nextTrail) {
        if (item.id) {
          allowedKeys.add(item.id);
        }
      }

      setBreadcrumb(nextTrail);
      setLevels((prev) => {
        const next: Record<string, LevelState> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (allowedKeys.has(k)) {
            next[k] = v;
          }
        }
        return next;
      });
    },
    [breadcrumb, loadRoots],
  );

  const activeNodes =
    mode === "neighbors" ? neighborsGraph.nodes : hierarchyGraph.nodes;
  const activeEdges =
    mode === "neighbors" ? neighborsGraph.edges : hierarchyGraph.edges;

  const activeLevelKey =
    breadcrumb[breadcrumb.length - 1]?.id ?? ROOT_KEY;
  const activeLevel = levels[activeLevelKey];

  const canShowMore =
    mode === "hierarchy"
      ? (activeLevel?.truncated || hierarchyGraph.hasTruncated) &&
        activeNodes.length < MAX_VISIBLE_NODES
      : Boolean(neighborsView?.truncated) &&
        activeNodes.length < MAX_VISIBLE_NODES;

  const handleShowMore = useCallback(() => {
    if (mode === "neighbors" && neighborsView) {
      const nextLimit = Math.min(149, neighborsView.limitPerDir + 50);
      if (nextLimit > neighborsView.limitPerDir) {
        void openFunctionNeighbors(neighborsView.center.id, nextLimit);
      }
      return;
    }

    const currentCrumb = breadcrumb[breadcrumb.length - 1];
    const remaining = MAX_VISIBLE_NODES - activeNodes.length;
    if (remaining <= 0) {
      return;
    }

    const currentLevel = levels[currentCrumb?.id ?? ROOT_KEY];
    const nextLimit = Math.min(
      MAX_VISIBLE_NODES,
      (currentLevel?.limit ?? DEFAULT_PAGE_LIMIT) + Math.min(100, remaining),
    );

    if (!currentCrumb || currentCrumb.id === null) {
      void loadRoots(nextLimit);
    } else {
      const node = activeNodes.find((n) => n.id === currentCrumb.id);
      if (node) {
        void expandContainer(node, nextLimit);
      }
    }
  }, [
    mode,
    neighborsView,
    breadcrumb,
    activeNodes,
    levels,
    loadRoots,
    expandContainer,
    openFunctionNeighbors,
  ]);

  const atHardCap = activeNodes.length >= MAX_VISIBLE_NODES;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">Omnix</div>
        <nav className="breadcrumbs" aria-label="Hierarchy Breadcrumb">
          {breadcrumb.map((item, idx) => (
            <span key={item.id ?? ROOT_KEY} className="crumb-wrap">
              {idx > 0 && <span className="crumb-sep">/</span>}
              <button
                type="button"
                className={`crumb-btn ${
                  mode === "hierarchy" && idx === breadcrumb.length - 1
                    ? "active"
                    : ""
                }`}
                onClick={() => handleBreadcrumbClick(idx)}
              >
                {item.name}
              </button>
            </span>
          ))}
          {mode === "neighbors" && neighborsView && (
            <span className="crumb-wrap">
              <span className="crumb-sep">/</span>
              <span className="crumb-focus">
                {neighborsView.center.name} (neighbors)
              </span>
            </span>
          )}
        </nav>

        <div className="status-controls">
          <span className="node-counter">
            {activeNodes.length} / {MAX_VISIBLE_NODES} nodes
          </span>
          {canShowMore && (
            <button
              type="button"
              className="action-btn"
              onClick={handleShowMore}
              disabled={loading}
            >
              Show more
            </button>
          )}
          {atHardCap && (
            <span className="cap-badge">300-node render cap reached</span>
          )}
        </div>
      </header>

      <main className="workspace">
        <section className="canvas-pane">
          {loading && <div className="banner">Loading graph slice...</div>}
          {error && <div className="banner error">{error}</div>}
          <GraphCanvas
            nodes={activeNodes}
            edges={activeEdges}
            focusedNodeId={mode === "neighbors" ? neighborsView?.center.id ?? null : null}
            selectedNodeId={selectedNode?.id ?? null}
            onNodeClick={handleNodeClick}
          />
          <footer className="legend">
            <span><i className="swatch folder" /> Folder</span>
            <span><i className="swatch module" /> Module</span>
            <span><i className="swatch class" /> Class</span>
            <span><i className="swatch fn" /> Function / Method</span>
            <span><i className="swatch dead" /> Dead</span>
            <span><i className="line solid" /> Call</span>
            <span><i className="line dashed" /> Reference</span>
          </footer>
        </section>

        <aside className="side-panel">
          <h2>Node Details</h2>
          {!selectedNode ? (
            <p className="muted">
              Click a folder, module, or class to expand its children inside it.
              Click a function or method to inspect its callers and callees.
            </p>
          ) : (
            <div className="details">
              <div className="detail-header">
                <strong>{displayNodeName(selectedNode)}</strong>
                <span className="kind-pill">{selectedNode.kind}</span>
                {selectedNode.extra?.dead === true && (
                  <span className="dead-pill">dead</span>
                )}
              </div>
              <dl className="detail-list">
                <dt>ID</dt>
                <dd className="mono">{selectedNode.id}</dd>
                <dt>File</dt>
                <dd className="mono">{selectedNode.file}</dd>
                <dt>Line</dt>
                <dd>{selectedNode.line}</dd>
                {selectedNode.parent && (
                  <>
                    <dt>Parent</dt>
                    <dd className="mono">{selectedNode.parent}</dd>
                  </>
                )}
                {selectedNode.extra && (
                  <>
                    <dt>Extra</dt>
                    <dd className="mono">
                      {JSON.stringify(selectedNode.extra)}
                    </dd>
                  </>
                )}
              </dl>

              {mode === "neighbors" && neighborsView && (
                <div className="neighbor-lists">
                  <h3>Callers ({neighborsView.callers.length})</h3>
                  {neighborsView.callers.length === 0 ? (
                    <p className="muted">No callers</p>
                  ) : (
                    <ul>
                      {neighborsView.callers.map((c) => (
                        <li key={`in-${c.node.id}-${c.edge.kind}`}>
                          <button
                            type="button"
                            className="neighbor-link"
                            onClick={() => void handleNodeClick(c.node)}
                          >
                            <span>{displayNodeName(c.node)}</span>
                            <span className="edge-tag">{c.edge.kind}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}

                  <h3>Callees ({neighborsView.callees.length})</h3>
                  {neighborsView.callees.length === 0 ? (
                    <p className="muted">No callees</p>
                  ) : (
                    <ul>
                      {neighborsView.callees.map((c) => (
                        <li key={`out-${c.node.id}-${c.edge.kind}`}>
                          <button
                            type="button"
                            className="neighbor-link"
                            onClick={() => void handleNodeClick(c.node)}
                          >
                            <span>{displayNodeName(c.node)}</span>
                            <span className="edge-tag">{c.edge.kind}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
        </aside>
      </main>
    </div>
  );
}

export default App;
