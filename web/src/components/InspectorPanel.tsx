import { useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Copy,
  FileText,
  PanelRightClose,
} from "lucide-react";
import type { NeighborEntry, NodeDetailsResponse } from "../types";
import { displayNodeName, NodeKindIcon } from "./NodeKindIcon";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Skeleton } from "./ui/skeleton";

interface InspectorPanelProps {
  node: NodeDetailsResponse | null;
  callers: NeighborEntry[];
  callees: NeighborEntry[];
  neighborsLoading: boolean;
  onSelectNeighbor: (node: NeighborEntry["node"]) => void;
  onCollapse: () => void;
}

export function InspectorPanel({
  node,
  callers,
  callees,
  neighborsLoading,
  onSelectNeighbor,
  onCollapse,
}: InspectorPanelProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyId = () => {
    if (!node) {
      return;
    }
    void navigator.clipboard?.writeText(node.id);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div className="flex flex-col h-full bg-[var(--bg-surface)]">
      <div className="flex items-center justify-between px-3 h-9 border-b border-[var(--border-subtle)] shrink-0">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          Inspector
        </span>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Collapse inspector"
          onClick={onCollapse}
        >
          <PanelRightClose className="w-3.5 h-3.5" />
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {!node ? (
          <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs text-[var(--text-muted)] leading-relaxed">
            Select a folder, module, or class to expand it in the graph, or select
            a function or method to inspect its callers, callees, and location.
          </div>
        ) : (
          <>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <NodeKindIcon
                    kind={node.kind}
                    dead={node.extra?.dead === true}
                    className="w-4 h-4 shrink-0"
                  />
                  <h2 className="text-[14px] font-semibold text-[var(--text-primary)] truncate">
                    {displayNodeName(node)}
                  </h2>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Badge variant="default">{node.kind}</Badge>
                  {node.extra?.dead === true && (
                    <Badge variant="dead">dead</Badge>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-base)] px-2.5 py-1.5">
                <span className="text-[11px] font-mono text-[var(--text-secondary)] truncate">
                  {node.id}
                </span>
                <button
                  type="button"
                  onClick={handleCopyId}
                  aria-label="Copy symbol id"
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] divide-y divide-[var(--border-subtle)] text-xs">
              <div className="flex items-center justify-between px-2.5 py-2 gap-2">
                <span className="text-[var(--text-muted)] flex items-center gap-1.5 shrink-0">
                  <FileText className="w-3 h-3" />
                  Location
                </span>
                <span className="font-mono text-[11px] text-[var(--text-primary)] truncate">
                  {node.file}
                  {node.line > 0 ? `:${node.line}` : ""}
                </span>
              </div>

              {node.ancestors && node.ancestors.length > 0 && (
                <div className="px-2.5 py-2 space-y-1">
                  <div className="text-[var(--text-muted)]">Hierarchy</div>
                  <div className="font-mono text-[11px] text-[var(--text-secondary)] break-all">
                    {node.ancestors.map((a) => displayNodeName(a)).join(" / ")}
                  </div>
                </div>
              )}

              {node.extra && (
                <div className="px-2.5 py-2 space-y-1">
                  <div className="text-[var(--text-muted)]">Metadata</div>
                  <div className="font-mono text-[11px] text-[var(--text-secondary)] break-all">
                    {JSON.stringify(node.extra)}
                  </div>
                </div>
              )}
            </div>

            {(node.kind === "function" ||
              node.kind === "method" ||
              (node.kind === "module" &&
                (callers.length > 0 || callees.length > 0))) && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)]">
                    <span className="flex items-center gap-1.5">
                      <ArrowDownLeft className="w-3.5 h-3.5 text-[var(--accent)]" />
                      Callers
                    </span>
                    <span className="font-mono text-[var(--text-muted)]">
                      {callers.length}
                    </span>
                  </div>

                  {neighborsLoading ? (
                    <div className="space-y-1">
                      <Skeleton className="h-7 w-full" />
                      <Skeleton className="h-7 w-4/5" />
                    </div>
                  ) : callers.length === 0 ? (
                    <div className="text-[11px] text-[var(--text-muted)] px-2 py-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-base)]">
                      No direct callers
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {callers.map((entry) => (
                        <button
                          key={`caller-${entry.node.id}-${entry.edge.kind}`}
                          type="button"
                          onClick={() => onSelectNeighbor(entry.node)}
                          className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-base)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-default)] transition-colors text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <NodeKindIcon
                              kind={entry.node.kind}
                              dead={entry.node.extra?.dead === true}
                            />
                            <div className="min-w-0">
                              <div className="text-[12px] font-medium text-[var(--text-primary)] truncate">
                                {displayNodeName(entry.node)}
                              </div>
                              <div className="text-[10px] font-mono text-[var(--text-muted)] truncate">
                                {entry.node.file}:{entry.node.line}
                              </div>
                            </div>
                          </div>
                          <Badge
                            variant={
                              entry.edge.kind === "reference"
                                ? "accent"
                                : "subtle"
                            }
                          >
                            {entry.edge.kind}
                          </Badge>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)]">
                    <span className="flex items-center gap-1.5">
                      <ArrowUpRight className="w-3.5 h-3.5 text-[#38bdf8]" />
                      Callees
                    </span>
                    <span className="font-mono text-[var(--text-muted)]">
                      {callees.length}
                    </span>
                  </div>

                  {neighborsLoading ? (
                    <div className="space-y-1">
                      <Skeleton className="h-7 w-full" />
                      <Skeleton className="h-7 w-4/5" />
                    </div>
                  ) : callees.length === 0 ? (
                    <div className="text-[11px] text-[var(--text-muted)] px-2 py-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-base)]">
                      No direct callees
                    </div>
                  ) : (
                    <div className="space-y-1">
                      {callees.map((entry) => (
                        <button
                          key={`callee-${entry.node.id}-${entry.edge.kind}`}
                          type="button"
                          onClick={() => onSelectNeighbor(entry.node)}
                          className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-base)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-default)] transition-colors text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <NodeKindIcon
                              kind={entry.node.kind}
                              dead={entry.node.extra?.dead === true}
                            />
                            <div className="min-w-0">
                              <div className="text-[12px] font-medium text-[var(--text-primary)] truncate">
                                {displayNodeName(entry.node)}
                              </div>
                              <div className="text-[10px] font-mono text-[var(--text-muted)] truncate">
                                {entry.node.file}:{entry.node.line}
                              </div>
                            </div>
                          </div>
                          <Badge
                            variant={
                              entry.edge.kind === "reference"
                                ? "accent"
                                : "subtle"
                            }
                          >
                            {entry.edge.kind}
                          </Badge>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
