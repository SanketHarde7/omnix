import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  PanelRightOpen,
  Search,
} from "lucide-react";
import {
  fetchChildren,
  fetchNeighbors,
  fetchNode,
  fetchRoots,
} from "./api";
import { GraphCanvas } from "./components/GraphCanvas";
import { InspectorPanel } from "./components/InspectorPanel";
import { displayNodeName } from "./components/NodeKindIcon";
import { SearchPalette } from "./components/SearchPalette";
import { SidebarTree, type TreeLevelData } from "./components/SidebarTree";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { TooltipProvider } from "./components/ui/tooltip";
import type {
  AggEdge,
  GraphNode,
  NeighborEntry,
  NodeDetailsResponse,
  RenderEdge,
  SearchResultItem,
} from "./types";

const MAX_VISIBLE_NODES = 300;
const DEFAULT_PAGE_LIMIT = 200;
const ROOT_KEY = "__root__";

interface GraphLevelState {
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
  center: NodeDetailsResponse;
  callers: NeighborEntry[];
  callees: NeighborEntry[];
  truncated: boolean;
  limitPerDir: number;
}

function isContainerKind(kind: GraphNode["kind"]): boolean {
  return kind === "folder" || kind === "module" || kind === "class";
}

function collectDescendantIds(
  parentId: string,
  levels: Record<string, GraphLevelState>,
): Set<string> {
  const result = new Set<string>();
  const queue = [parentId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const lvl = levels[cur];
    if (!lvl) {
      continue;
    }
    for (const child of lvl.nodes) {
      result.add(child.id);
      if (levels[child.id]) {
        queue.push(child.id);
      }
    }
  }
  return result;
}

export function App() {
  // Layout & panels
  const [leftWidth, setLeftWidth] = useState(264);
  const [rightWidth, setRightWidth] = useState(324);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);

  // Lazy tree state
  const [treeLevels, setTreeLevels] = useState<Record<string, TreeLevelData>>({});
  const [treeExpandedIds, setTreeExpandedIds] = useState<Set<string>>(
    () => new Set(),
  );

  // Graph state
  const [mode, setMode] = useState<"hierarchy" | "neighbors">("hierarchy");
  const [graphLevels, setGraphLevels] = useState<
    Record<string, GraphLevelState>
  >({});
  const [graphExpandedIds, setGraphExpandedIds] = useState<string[]>([]);
  const [breadcrumb, setBreadcrumb] = useState<BreadcrumbItem[]>([
    { id: null, name: "Root" },
  ]);
  const [neighborsView, setNeighborsView] =
    useState<NeighborsViewState | null>(null);

  // Selection & inspector
  const [selectedNode, setSelectedNode] =
    useState<NodeDetailsResponse | null>(null);
  const [inspectorCallers, setInspectorCallers] = useState<NeighborEntry[]>([]);
  const [inspectorCallees, setInspectorCallees] = useState<NeighborEntry[]>([]);
  const [neighborsLoading, setNeighborsLoading] = useState(false);

  // Loading & error
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadInspectorDetails = useCallback(async (nodeId: string) => {
    setNeighborsLoading(true);
    try {
      const details = await fetchNode(nodeId);
      setSelectedNode(details);

      if (
        details.kind === "function" ||
        details.kind === "method" ||
        details.kind === "module"
      ) {
        const [callersRes, calleesRes] = await Promise.all([
          fetchNeighbors(nodeId, "callers", 149),
          fetchNeighbors(nodeId, "callees", 149),
        ]);
        setInspectorCallers(callersRes.neighbors);
        setInspectorCallees(calleesRes.neighbors);
      } else {
        setInspectorCallers([]);
        setInspectorCallees([]);
      }
    } catch {
      // Keep UI responsive even if secondary inspector call fails
    } finally {
      setNeighborsLoading(false);
    }
  }, []);

  const loadRoots = useCallback(async (limit = DEFAULT_PAGE_LIMIT) => {
    setLoading(true);
    setError(null);
    setTreeLevels((prev) => ({
      ...prev,
      [ROOT_KEY]: {
        nodes: prev[ROOT_KEY]?.nodes ?? [],
        truncated: prev[ROOT_KEY]?.truncated ?? false,
        loading: true,
        limit,
      },
    }));

    try {
      const data = await fetchRoots(limit);
      setMode("hierarchy");
      setNeighborsView(null);
      setGraphExpandedIds([]);
      setBreadcrumb([{ id: null, name: "Root" }]);
      setGraphLevels({
        [ROOT_KEY]: {
          nodes: data.nodes,
          edges: data.edges,
          truncated: data.truncated,
          limit,
        },
      });
      setTreeLevels((prev) => ({
        ...prev,
        [ROOT_KEY]: {
          nodes: data.nodes,
          truncated: data.truncated,
          loading: false,
          limit,
        },
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setTreeLevels((prev) => ({
        ...prev,
        [ROOT_KEY]: {
          nodes: prev[ROOT_KEY]?.nodes ?? [],
          truncated: false,
          loading: false,
          limit,
        },
      }));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRoots(DEFAULT_PAGE_LIMIT);
  }, [loadRoots]);

  const computeTerminalIds = useCallback(
    (
      levels: Record<string, GraphLevelState>,
      expandedList: readonly string[],
    ): string[] => {
      const expSet = new Set(expandedList);
      const ids: string[] = [];
      for (const lvl of Object.values(levels)) {
        for (const n of lvl.nodes) {
          if (!expSet.has(n.id)) {
            ids.push(n.id);
          }
        }
      }
      return ids;
    },
    [],
  );

  const hierarchyGraph = useMemo(() => {
    const nodeMap = new Map<string, GraphNode>();
    const edgeMap = new Map<string, RenderEdge>();

    for (const lvl of Object.values(graphLevels)) {
      for (const n of lvl.nodes) {
        if (nodeMap.size >= MAX_VISIBLE_NODES) {
          break;
        }
        nodeMap.set(n.id, n);
      }
    }

    for (const lvl of Object.values(graphLevels)) {
      for (const e of lvl.edges) {
        const edgeKind =
          e.kind === "reference"
            ? "reference"
            : e.kind === "call"
              ? "call"
              : "agg";
        const key = `${e.from}->${e.to}`;
        const existing = edgeMap.get(key);
        if (!existing || e.count >= existing.count) {
          edgeMap.set(key, {
            id: key,
            from: e.from,
            to: e.to,
            kind: edgeKind,
            count: e.count,
          });
        }
      }
    }

    const nodes = [...nodeMap.values()].slice(0, MAX_VISIBLE_NODES);
    const allowedIds = new Set(nodes.map((n) => n.id));
    const edges = [...edgeMap.values()].filter(
      (e) => allowedIds.has(e.from) && allowedIds.has(e.to),
    );
    const hasTruncated = Object.values(graphLevels).some((l) => l.truncated);

    return { nodes, edges, hasTruncated };
  }, [graphLevels]);

  const neighborsGraph = useMemo(() => {
    if (!neighborsView) {
      return { nodes: [] as GraphNode[], edges: [] as RenderEdge[] };
    }

    const nodeMap = new Map<string, GraphNode>();
    nodeMap.set(neighborsView.center.id, neighborsView.center);

    const edges: RenderEdge[] = [];
    const seen = new Set<string>();

    for (const entry of [
      ...neighborsView.callers,
      ...neighborsView.callees,
    ]) {
      if (nodeMap.size < MAX_VISIBLE_NODES) {
        nodeMap.set(entry.node.id, entry.node);
      }
      const eid = `${entry.edge.from}->${entry.edge.to}:${entry.edge.kind}`;
      if (!seen.has(eid)) {
        seen.add(eid);
        edges.push({
          id: eid,
          from: entry.edge.from,
          to: entry.edge.to,
          kind: entry.edge.kind,
          count: 1,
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
      setNeighborsLoading(true);
      try {
        const [details, callersRes, calleesRes] = await Promise.all([
          fetchNode(fnId),
          fetchNeighbors(fnId, "callers", limitPerDir),
          fetchNeighbors(fnId, "callees", limitPerDir),
        ]);
        setSelectedNode(details);
        setInspectorCallers(callersRes.neighbors);
        setInspectorCallees(calleesRes.neighbors);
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
        setNeighborsLoading(false);
      }
    },
    [],
  );

  const expandGraphContainer = useCallback(
    async (node: GraphNode, requestedLimit = DEFAULT_PAGE_LIMIT) => {
      setLoading(true);
      setError(null);
      void loadInspectorDetails(node.id);

      try {
        const currentVisibleCount = Object.values(graphLevels).reduce(
          (sum, lvl) => sum + lvl.nodes.length,
          0,
        );
        const existingLvlCount = graphLevels[node.id]?.nodes.length ?? 0;
        const otherNodesCount = currentVisibleCount - existingLvlCount;
        const remaining = MAX_VISIBLE_NODES - otherNodesCount;

        const nextExpanded = graphExpandedIds.includes(node.id)
          ? graphExpandedIds
          : [...graphExpandedIds, node.id];

        if (remaining <= 0) {
          // Isolate at this container when adding in-place would exceed 300 nodes
          const data = await fetchChildren(
            node.id,
            Math.min(requestedLimit, MAX_VISIBLE_NODES),
            0,
            [],
            [node.id],
          );
          setMode("hierarchy");
          setNeighborsView(null);
          setGraphExpandedIds([node.id]);
          setGraphLevels({
            [node.id]: {
              nodes: data.nodes,
              edges: data.edges,
              truncated: data.truncated,
              limit: Math.min(requestedLimit, MAX_VISIBLE_NODES),
            },
          });
        } else {
          const otherTerminals = computeTerminalIds(graphLevels, nextExpanded);
          const effectiveLimit = Math.min(requestedLimit, remaining);
          const data = await fetchChildren(
            node.id,
            effectiveLimit,
            0,
            otherTerminals,
            nextExpanded,
          );

          setMode("hierarchy");
          setNeighborsView(null);
          setGraphExpandedIds(nextExpanded);
          setGraphLevels((prev) => {
            const next: Record<string, GraphLevelState> = {};
            for (const [key, lvl] of Object.entries(prev)) {
              if (key === node.id) {
                continue;
              }
              next[key] = {
                ...lvl,
                edges: lvl.edges.filter(
                  (e) => e.from !== node.id && e.to !== node.id,
                ),
              };
            }
            next[node.id] = {
              nodes: data.nodes,
              edges: data.edges,
              truncated: data.truncated,
              limit: effectiveLimit,
            };
            return next;
          });
        }

        setTreeExpandedIds((prev) => {
          const next = new Set(prev);
          next.add(node.id);
          return next;
        });

        setBreadcrumb((prev) => {
          const idx = prev.findIndex((b) => b.id === node.id);
          if (idx !== -1) {
            return prev.slice(0, idx + 1);
          }
          return [...prev, { id: node.id, name: displayNodeName(node) }];
        });

        // Also sync children into tree cache
        const treeCached = treeLevels[node.id];
        if (!treeCached || treeCached.nodes.length === 0) {
          const treeRes = await fetchChildren(node.id, DEFAULT_PAGE_LIMIT);
          setTreeLevels((prev) => ({
            ...prev,
            [node.id]: {
              nodes: treeRes.nodes,
              truncated: treeRes.truncated,
              loading: false,
              limit: DEFAULT_PAGE_LIMIT,
            },
          }));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [
      computeTerminalIds,
      graphExpandedIds,
      graphLevels,
      loadInspectorDetails,
      treeLevels,
    ],
  );

  const collapseGraphContainer = useCallback(
    async (node: GraphNode) => {
      const descendants = collectDescendantIds(node.id, graphLevels);
      descendants.add(node.id);

      const nextLevels: Record<string, GraphLevelState> = {};
      for (const [key, lvl] of Object.entries(graphLevels)) {
        if (!descendants.has(key)) {
          nextLevels[key] = lvl;
        }
      }

      const nextExpanded = graphExpandedIds.filter((id) => !descendants.has(id));
      const rootKeyTarget = nextLevels[ROOT_KEY]
        ? ROOT_KEY
        : Object.keys(nextLevels)[0];

      setGraphLevels(nextLevels);
      setGraphExpandedIds(nextExpanded);
      setMode("hierarchy");
      setNeighborsView(null);

      setBreadcrumb((prev) => {
        const idx = prev.findIndex((b) => b.id === node.id);
        if (idx > 0) {
          return prev.slice(0, idx);
        }
        return prev.filter((b) => !b.id || !descendants.has(b.id));
      });

      void loadInspectorDetails(node.id);

      // Refresh lifted edges for the collapsed node + remaining visible terminals
      if (rootKeyTarget) {
        const remainingTerminals = computeTerminalIds(nextLevels, nextExpanded);
        try {
          const refreshed =
            rootKeyTarget === ROOT_KEY
              ? await fetchRoots(
                  nextLevels[ROOT_KEY]!.limit,
                  0,
                  remainingTerminals,
                  nextExpanded,
                )
              : await fetchChildren(
                  rootKeyTarget,
                  nextLevels[rootKeyTarget]!.limit,
                  0,
                  remainingTerminals,
                  nextExpanded,
                );
          setGraphLevels((prev) => {
            if (!prev[rootKeyTarget]) {
              return prev;
            }
            return {
              ...prev,
              [rootKeyTarget]: {
                ...prev[rootKeyTarget]!,
                edges: refreshed.edges,
              },
            };
          });
        } catch {
          // Ignore transient refresh failure
        }
      }
    },
    [computeTerminalIds, graphExpandedIds, graphLevels, loadInspectorDetails],
  );

  const handleGraphNodeClick = useCallback(
    (node: GraphNode) => {
      if (isContainerKind(node.kind)) {
        if (mode === "hierarchy" && graphExpandedIds.includes(node.id)) {
          void collapseGraphContainer(node);
        } else {
          void expandGraphContainer(node);
        }
      } else {
        void openFunctionNeighbors(node.id);
      }
    },
    [
      collapseGraphContainer,
      expandGraphContainer,
      graphExpandedIds,
      mode,
      openFunctionNeighbors,
    ],
  );

  const handleTreeToggleExpand = useCallback(
    async (node: GraphNode) => {
      const isExpanded = treeExpandedIds.has(node.id);
      if (isExpanded) {
        setTreeExpandedIds((prev) => {
          const next = new Set(prev);
          next.delete(node.id);
          return next;
        });
        return;
      }

      setTreeExpandedIds((prev) => {
        const next = new Set(prev);
        next.add(node.id);
        return next;
      });

      if (!treeLevels[node.id]) {
        setTreeLevels((prev) => ({
          ...prev,
          [node.id]: {
            nodes: [],
            truncated: false,
            loading: true,
            limit: DEFAULT_PAGE_LIMIT,
          },
        }));
        try {
          const res = await fetchChildren(node.id, DEFAULT_PAGE_LIMIT);
          setTreeLevels((prev) => ({
            ...prev,
            [node.id]: {
              nodes: res.nodes,
              truncated: res.truncated,
              loading: false,
              limit: DEFAULT_PAGE_LIMIT,
            },
          }));
        } catch {
          setTreeLevels((prev) => ({
            ...prev,
            [node.id]: {
              nodes: [],
              truncated: false,
              loading: false,
              limit: DEFAULT_PAGE_LIMIT,
            },
          }));
        }
      }
    },
    [treeExpandedIds, treeLevels],
  );

  const handleTreeLoadMore = useCallback(
    async (parentId: string | null) => {
      const key = parentId ?? ROOT_KEY;
      const cur = treeLevels[key];
      const nextLimit = Math.min(1000, (cur?.limit ?? DEFAULT_PAGE_LIMIT) + 200);
      setTreeLevels((prev) => ({
        ...prev,
        [key]: {
          nodes: cur?.nodes ?? [],
          truncated: cur?.truncated ?? false,
          loading: true,
          limit: nextLimit,
        },
      }));
      try {
        const res =
          parentId === null
            ? await fetchRoots(nextLimit)
            : await fetchChildren(parentId, nextLimit);
        setTreeLevels((prev) => ({
          ...prev,
          [key]: {
            nodes: res.nodes,
            truncated: res.truncated,
            loading: false,
            limit: nextLimit,
          },
        }));
      } catch {
        setTreeLevels((prev) => ({
          ...prev,
          [key]: {
            nodes: cur?.nodes ?? [],
            truncated: false,
            loading: false,
            limit: nextLimit,
          },
        }));
      }
    },
    [treeLevels],
  );

  const handleBreadcrumbClick = useCallback(
    (index: number) => {
      const target = breadcrumb[index];
      if (!target) {
        return;
      }

      if (index === 0) {
        void loadRoots(DEFAULT_PAGE_LIMIT);
        return;
      }

      setMode("hierarchy");
      setNeighborsView(null);
      const nextTrail = breadcrumb.slice(0, index + 1);
      const allowedKeys = new Set<string>([ROOT_KEY]);
      const nextExpanded: string[] = [];
      for (const item of nextTrail) {
        if (item.id) {
          allowedKeys.add(item.id);
          nextExpanded.push(item.id);
        }
      }

      setBreadcrumb(nextTrail);
      setGraphExpandedIds(nextExpanded);
      setGraphLevels((prev) => {
        const next: Record<string, GraphLevelState> = {};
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

  const handleGoUpOneLevel = useCallback(() => {
    if (mode === "neighbors") {
      handleBreadcrumbClick(breadcrumb.length - 1);
      return;
    }
    if (breadcrumb.length > 1) {
      handleBreadcrumbClick(breadcrumb.length - 2);
    } else if (graphExpandedIds.length > 0) {
      void loadRoots(DEFAULT_PAGE_LIMIT);
    }
  }, [
    breadcrumb.length,
    graphExpandedIds.length,
    handleBreadcrumbClick,
    loadRoots,
    mode,
  ]);

  // Global keyboard shortcuts: Ctrl+K (search) and Esc (up one level)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
        return;
      }
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !searchOpen &&
        !document.querySelector('[role="dialog"]')
      ) {
        handleGoUpOneLevel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleGoUpOneLevel, searchOpen]);

  const revealAncestorsInTree = useCallback(
    async (ancestors: readonly GraphNode[]) => {
      const updates: Record<string, TreeLevelData> = {};
      if (!treeLevels[ROOT_KEY]) {
        const roots = await fetchRoots(DEFAULT_PAGE_LIMIT);
        updates[ROOT_KEY] = {
          nodes: roots.nodes,
          truncated: roots.truncated,
          loading: false,
          limit: DEFAULT_PAGE_LIMIT,
        };
      }

      for (const anc of ancestors) {
        if (!treeLevels[anc.id]) {
          const children = await fetchChildren(anc.id, DEFAULT_PAGE_LIMIT);
          updates[anc.id] = {
            nodes: children.nodes,
            truncated: children.truncated,
            loading: false,
            limit: DEFAULT_PAGE_LIMIT,
          };
        }
      }

      if (Object.keys(updates).length > 0) {
        setTreeLevels((prev) => ({ ...prev, ...updates }));
      }

      setTreeExpandedIds((prev) => {
        const next = new Set(prev);
        for (const anc of ancestors) {
          next.add(anc.id);
        }
        return next;
      });
    },
    [treeLevels],
  );

  const handleSelectSearchResult = useCallback(
    async (item: SearchResultItem) => {
      setLoading(true);
      setError(null);
      try {
        await revealAncestorsInTree(item.ancestors);

        if (isContainerKind(item.node.kind)) {
          // Build compound hierarchy along ancestor path down to the selected container
          const roots = await fetchRoots(DEFAULT_PAGE_LIMIT);
          const nextLevels: Record<string, GraphLevelState> = {
            [ROOT_KEY]: {
              nodes: roots.nodes,
              edges: roots.edges,
              truncated: roots.truncated,
              limit: DEFAULT_PAGE_LIMIT,
            },
          };
          const chain = [...item.ancestors, item.node];
          const nextExpanded: string[] = [];
          const nextCrumbs: BreadcrumbItem[] = [{ id: null, name: "Root" }];

          for (const container of chain) {
            const totalSoFar = Object.values(nextLevels).reduce(
              (s, l) => s + l.nodes.length,
              0,
            );
            const remaining = MAX_VISIBLE_NODES - totalSoFar;
            if (remaining <= 0) {
              break;
            }
            nextExpanded.push(container.id);
            const peers = computeTerminalIds(nextLevels, nextExpanded);
            const childRes = await fetchChildren(
              container.id,
              Math.min(DEFAULT_PAGE_LIMIT, remaining),
              0,
              peers,
              nextExpanded,
            );
            nextLevels[container.id] = {
              nodes: childRes.nodes,
              edges: childRes.edges,
              truncated: childRes.truncated,
              limit: Math.min(DEFAULT_PAGE_LIMIT, remaining),
            };
            nextCrumbs.push({
              id: container.id,
              name: displayNodeName(container),
            });
          }

          setMode("hierarchy");
          setNeighborsView(null);
          setGraphLevels(nextLevels);
          setGraphExpandedIds(nextExpanded);
          setBreadcrumb(nextCrumbs);
          void loadInspectorDetails(item.node.id);
        } else {
          const nextCrumbs: BreadcrumbItem[] = [
            { id: null, name: "Root" },
            ...item.ancestors.map((a) => ({
              id: a.id,
              name: displayNodeName(a),
            })),
          ];
          setBreadcrumb(nextCrumbs);
          await openFunctionNeighbors(item.node.id);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [
      computeTerminalIds,
      loadInspectorDetails,
      openFunctionNeighbors,
      revealAncestorsInTree,
    ],
  );

  const handleTreeSelectNode = useCallback(
    (node: GraphNode) => {
      if (isContainerKind(node.kind)) {
        if (mode === "hierarchy" && graphExpandedIds.includes(node.id)) {
          void loadInspectorDetails(node.id);
        } else {
          void expandGraphContainer(node);
        }
      } else {
        void openFunctionNeighbors(node.id);
      }
    },
    [
      expandGraphContainer,
      graphExpandedIds,
      loadInspectorDetails,
      mode,
      openFunctionNeighbors,
    ],
  );

  const activeNodes =
    mode === "neighbors" ? neighborsGraph.nodes : hierarchyGraph.nodes;
  const activeEdges =
    mode === "neighbors" ? neighborsGraph.edges : hierarchyGraph.edges;

  const activeLevelKey =
    breadcrumb[breadcrumb.length - 1]?.id ?? ROOT_KEY;
  const activeLevel = graphLevels[activeLevelKey];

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

    const curLvl = graphLevels[currentCrumb?.id ?? ROOT_KEY];
    const nextLimit = Math.min(
      MAX_VISIBLE_NODES,
      (curLvl?.limit ?? DEFAULT_PAGE_LIMIT) + Math.min(100, remaining),
    );

    if (!currentCrumb || currentCrumb.id === null) {
      void loadRoots(nextLimit);
    } else {
      const node = activeNodes.find((n) => n.id === currentCrumb.id);
      if (node) {
        void expandGraphContainer(node, nextLimit);
      }
    }
  }, [
    activeNodes,
    breadcrumb,
    expandGraphContainer,
    graphLevels,
    loadRoots,
    mode,
    neighborsView,
    openFunctionNeighbors,
  ]);

  // Resizer drag logic
  const dragState = useRef<{
    side: "left" | "right";
    startX: number;
    startWidth: number;
  } | null>(null);

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      const d = dragState.current;
      if (!d) {
        return;
      }
      if (d.side === "left") {
        const next = Math.max(200, Math.min(420, d.startWidth + (e.clientX - d.startX)));
        setLeftWidth(next);
      } else {
        const next = Math.max(240, Math.min(480, d.startWidth - (e.clientX - d.startX)));
        setRightWidth(next);
      }
    };
    const onMouseUp = () => {
      dragState.current = null;
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, []);

  return (
    <TooltipProvider delayDuration={250}>
      <div className="flex flex-col h-screen w-screen bg-[var(--bg-base)] text-[var(--text-primary)] select-none">
        {/* Top Bar */}
        <header className="flex items-center justify-between gap-3 h-11 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => void loadRoots(DEFAULT_PAGE_LIMIT)}
              className="flex items-center gap-2 shrink-0 cursor-pointer group"
            >
              <div className="w-5 h-5 rounded-[6px] bg-[var(--accent)] flex items-center justify-center text-[11px] font-bold text-white shadow-sm">
                O
              </div>
              <span className="text-[13px] font-semibold tracking-tight text-[var(--text-primary)] group-hover:text-white">
                Omnix
              </span>
            </button>

            <div className="w-px h-4 bg-[var(--border-subtle)] shrink-0" />

            <nav
              aria-label="Breadcrumb"
              className="flex items-center gap-1 min-w-0 overflow-x-auto"
            >
              {breadcrumb.map((item, idx) => {
                const isActive =
                  mode === "hierarchy" && idx === breadcrumb.length - 1;
                return (
                  <div
                    key={item.id ?? ROOT_KEY}
                    className="flex items-center gap-1 shrink-0"
                  >
                    {idx > 0 && (
                      <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    )}
                    <button
                      type="button"
                      onClick={() => handleBreadcrumbClick(idx)}
                      className={`px-2 py-1 rounded-[6px] text-xs font-medium transition-colors cursor-pointer ${
                        isActive
                          ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-default)]"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      {item.name}
                    </button>
                  </div>
                );
              })}

              {mode === "neighbors" && neighborsView && (
                <div className="flex items-center gap-1 shrink-0">
                  <ChevronRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  <span className="px-2 py-1 rounded-[6px] text-xs font-medium bg-[var(--accent-soft)] text-[#c7d2fe] border border-[rgba(94,106,210,0.35)]">
                    {displayNodeName(neighborsView.center)}
                  </span>
                </div>
              )}
            </nav>
          </div>

          {/* Search trigger & status */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="flex items-center justify-between gap-4 h-7 w-56 px-2.5 rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-base)] hover:bg-[var(--bg-hover)] text-xs text-[var(--text-muted)] transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Search className="w-3.5 h-3.5" />
                <span>Search symbols…</span>
              </span>
              <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                Ctrl K
              </kbd>
            </button>

            <Badge variant="subtle" className="font-mono h-6 px-2">
              {activeNodes.length} / {MAX_VISIBLE_NODES}
            </Badge>

            {canShowMore && (
              <Button
                variant="default"
                size="sm"
                onClick={handleShowMore}
                disabled={loading}
              >
                Show more
              </Button>
            )}

            {activeNodes.length >= MAX_VISIBLE_NODES && (
              <Badge variant="accent">Cap 300</Badge>
            )}

            {!inspectorOpen && (
              <Button
                size="icon"
                variant="outline"
                aria-label="Open inspector"
                onClick={() => setInspectorOpen(true)}
              >
                <PanelRightOpen className="w-3.5 h-3.5" />
              </Button>
            )}
          </div>
        </header>

        {/* Main 3-pane workspace */}
        <div className="flex flex-1 min-h-0">
          {/* Left lazy-loaded sidebar tree */}
          <aside
            style={{ width: `${leftWidth}px` }}
            className="shrink-0 bg-[var(--bg-surface)] border-r border-[var(--border-subtle)] flex flex-col min-h-0"
          >
            <SidebarTree
              rootKey={ROOT_KEY}
              levels={treeLevels}
              expandedIds={treeExpandedIds}
              selectedNodeId={selectedNode?.id ?? null}
              error={error}
              onToggleExpand={(n) => void handleTreeToggleExpand(n)}
              onSelectNode={handleTreeSelectNode}
              onLoadMore={(pid) => void handleTreeLoadMore(pid)}
            />
          </aside>

          {/* Left resizer */}
          <div
            role="separator"
            aria-orientation="vertical"
            onMouseDown={(e) => {
              dragState.current = {
                side: "left",
                startX: e.clientX,
                startWidth: leftWidth,
              };
            }}
            className="w-1 cursor-col-resize hover:bg-[var(--accent)]/60 transition-colors shrink-0"
          />

          {/* Center Graph Canvas */}
          <main className="flex-1 flex flex-col min-w-0 min-h-0 relative">
            <GraphCanvas
              nodes={activeNodes}
              edges={activeEdges}
              focusedNodeId={
                mode === "neighbors" ? (neighborsView?.center.id ?? null) : null
              }
              selectedNodeId={selectedNode?.id ?? null}
              loading={loading}
              error={error}
              onRetry={() => void loadRoots(DEFAULT_PAGE_LIMIT)}
              onResetToRoots={() => void loadRoots(DEFAULT_PAGE_LIMIT)}
              onNodeClick={handleGraphNodeClick}
            />
          </main>

          {/* Right Inspector (collapsible + resizable) */}
          {inspectorOpen && (
            <>
              <div
                role="separator"
                aria-orientation="vertical"
                onMouseDown={(e) => {
                  dragState.current = {
                    side: "right",
                    startX: e.clientX,
                    startWidth: rightWidth,
                  };
                }}
                className="w-1 cursor-col-resize hover:bg-[var(--accent)]/60 transition-colors shrink-0"
              />
              <aside
                style={{ width: `${rightWidth}px` }}
                className="shrink-0 border-l border-[var(--border-subtle)] flex flex-col min-h-0"
              >
                <InspectorPanel
                  node={selectedNode}
                  callers={inspectorCallers}
                  callees={inspectorCallees}
                  neighborsLoading={neighborsLoading}
                  onSelectNeighbor={(n) => void handleGraphNodeClick(n)}
                  onCollapse={() => setInspectorOpen(false)}
                />
              </aside>
            </>
          )}
        </div>

        <SearchPalette
          open={searchOpen}
          onOpenChange={setSearchOpen}
          onSelectResult={(item) => void handleSelectSearchResult(item)}
        />
      </div>
    </TooltipProvider>
  );
}

export default App;
