import { useEffect, useRef } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "../lib/utils";
import type { GraphNode } from "../types";
import { displayNodeName, NodeKindIcon } from "./NodeKindIcon";
import { Skeleton } from "./ui/skeleton";

export interface TreeLevelData {
  nodes: GraphNode[];
  truncated: boolean;
  loading: boolean;
  limit: number;
}

interface SidebarTreeProps {
  rootKey: string;
  levels: Record<string, TreeLevelData>;
  expandedIds: ReadonlySet<string>;
  selectedNodeId: string | null;
  error?: string | null;
  onToggleExpand: (node: GraphNode) => void;
  onSelectNode: (node: GraphNode) => void;
  onLoadMore: (parentId: string | null) => void;
}

function isExpandable(kind: GraphNode["kind"]): boolean {
  return kind === "folder" || kind === "module" || kind === "class";
}

function TreeBranch({
  parentId,
  depth,
  levels,
  expandedIds,
  selectedNodeId,
  onToggleExpand,
  onSelectNode,
  onLoadMore,
}: {
  parentId: string;
  depth: number;
  levels: Record<string, TreeLevelData>;
  expandedIds: ReadonlySet<string>;
  selectedNodeId: string | null;
  onToggleExpand: (node: GraphNode) => void;
  onSelectNode: (node: GraphNode) => void;
  onLoadMore: (parentId: string | null) => void;
}) {
  const level = levels[parentId];
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  useEffect(() => {
    if (selectedNodeId) {
      const el = itemRefs.current.get(selectedNodeId);
      if (el) {
        el.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    }
  }, [selectedNodeId]);

  if (!level) {
    return null;
  }

  if (level.loading && level.nodes.length === 0) {
    return (
      <div className="space-y-1 py-1" style={{ paddingLeft: `${depth * 12 + 12}px` }}>
        <Skeleton className="h-5 w-4/5" />
        <Skeleton className="h-5 w-3/5" />
        <Skeleton className="h-5 w-4/6" />
      </div>
    );
  }

  if (!level.loading && level.nodes.length === 0) {
    return (
      <div
        className="py-1 text-[11px] text-[var(--text-muted)]"
        style={{ paddingLeft: `${depth * 12 + 24}px` }}
      >
        Empty
      </div>
    );
  }

  return (
    <div>
      {level.nodes.map((node) => {
        const expandable = isExpandable(node.kind);
        const isExpanded = expandedIds.has(node.id);
        const isSelected = selectedNodeId === node.id;
        const isDead = node.extra?.dead === true;

        return (
          <div key={node.id}>
            <div
              ref={(el) => {
                if (el) {
                  itemRefs.current.set(node.id, el);
                } else {
                  itemRefs.current.delete(node.id);
                }
              }}
              className={cn(
                "group flex items-center gap-1.5 h-7 pr-2 rounded-[6px] mx-1 cursor-pointer select-none transition-colors",
                isSelected
                  ? "bg-[var(--accent-soft)] text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]",
              )}
              style={{ paddingLeft: `${depth * 12 + 6}px` }}
              onClick={() => onSelectNode(node)}
            >
              {expandable ? (
                <button
                  type="button"
                  aria-label={isExpanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
                  className="flex items-center justify-center w-4 h-4 rounded hover:bg-white/10 text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleExpand(node);
                  }}
                >
                  {isExpanded ? (
                    <ChevronDown className="w-3 h-3" />
                  ) : (
                    <ChevronRight className="w-3 h-3" />
                  )}
                </button>
              ) : (
                <span className="w-4 shrink-0" />
              )}

              <NodeKindIcon kind={node.kind} dead={isDead} />

              <span className="truncate text-[12.5px] font-medium flex-1">
                {displayNodeName(node)}
              </span>

              {isDead && (
                <span
                  title="Dead symbol (no incoming edges)"
                  className="w-1.5 h-1.5 rounded-full bg-[var(--kind-dead)] shrink-0"
                />
              )}
            </div>

            {expandable && isExpanded && (
              <TreeBranch
                parentId={node.id}
                depth={depth + 1}
                levels={levels}
                expandedIds={expandedIds}
                selectedNodeId={selectedNodeId}
                onToggleExpand={onToggleExpand}
                onSelectNode={onSelectNode}
                onLoadMore={onLoadMore}
              />
            )}
          </div>
        );
      })}

      {level.truncated && (
        <button
          type="button"
          className="text-[11px] font-medium text-[var(--accent)] hover:text-[var(--accent-hover)] py-1 cursor-pointer"
          style={{ paddingLeft: `${depth * 12 + 24}px` }}
          onClick={() => onLoadMore(parentId === "__root__" ? null : parentId)}
        >
          {level.loading ? "Loading…" : "Show more…"}
        </button>
      )}
    </div>
  );
}

export function SidebarTree({
  rootKey,
  levels,
  expandedIds,
  selectedNodeId,
  error,
  onToggleExpand,
  onSelectNode,
  onLoadMore,
}: SidebarTreeProps) {
  const rootLevel = levels[rootKey];
  const rootError = Boolean(error && (!rootLevel || rootLevel.nodes.length === 0));

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-3 h-9 border-b border-[var(--border-subtle)] shrink-0">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          Explorer
        </span>
        <span className="text-[10px] font-mono text-[var(--text-muted)]">
          Lazy tree
        </span>
      </div>
      <div className="flex-1 overflow-y-auto py-1.5">
        {rootError ? (
          <div className="px-3 py-2 text-[11px] text-[var(--kind-dead)]">
            Unable to load tree
          </div>
        ) : (
          <TreeBranch
            parentId={rootKey}
            depth={0}
            levels={levels}
            expandedIds={expandedIds}
            selectedNodeId={selectedNodeId}
            onToggleExpand={onToggleExpand}
            onSelectNode={onSelectNode}
            onLoadMore={onLoadMore}
          />
        )}
      </div>
    </div>
  );
}
