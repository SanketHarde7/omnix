import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { Search, CornerDownLeft } from "lucide-react";
import { searchNodesApi } from "../api";
import type { SearchResultItem } from "../types";
import { displayNodeName, NodeKindIcon } from "./NodeKindIcon";
import { Badge } from "./ui/badge";
import { Skeleton } from "./ui/skeleton";

interface SearchPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectResult: (item: SearchResultItem) => void;
}

export function SearchPalette({
  open,
  onOpenChange,
  onSelectResult,
}: SearchPaletteProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setTruncated(false);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const timer = window.setTimeout(() => {
      void searchNodesApi(trimmed, 40)
        .then((res) => {
          if (cancelled) {
            return;
          }
          setResults(res.results);
          setTruncated(res.truncated);
          setLoading(false);
        })
        .catch((err) => {
          if (cancelled) {
            return;
          }
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        });
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, open]);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => {
            e.stopPropagation();
          }}
          className="fixed left-1/2 top-[16%] z-50 w-full max-w-[580px] -translate-x-1/2 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl ring-1 ring-white/10 overflow-hidden outline-none"
        >
          <Dialog.Title className="sr-only">Search symbols</Dialog.Title>
          <Command
            shouldFilter={false}
            className="flex flex-col w-full bg-transparent text-[var(--text-primary)]"
          >
            <div className="flex items-center gap-2.5 px-3.5 h-11 border-b border-[var(--border-subtle)]">
              <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
              <Command.Input
                autoFocus
                value={query}
                onValueChange={setQuery}
                placeholder="Search functions, methods, classes, modules, folders…"
                className="flex-1 bg-transparent text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
              />
              <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[var(--border-default)] text-[var(--text-muted)] bg-[var(--bg-elevated)]">
                ESC
              </kbd>
            </div>

            <Command.List className="max-h-[360px] overflow-y-auto p-1.5">
              {loading && (
                <div className="space-y-1.5 p-2">
                  <Skeleton className="h-9 w-full" />
                  <Skeleton className="h-9 w-full" />
                  <Skeleton className="h-9 w-4/5" />
                </div>
              )}

              {error && (
                <div className="p-4 text-center text-xs text-[var(--kind-dead)]">
                  Search failed: {error}
                </div>
              )}

              {!loading && !error && !query.trim() && (
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  Type a symbol or folder name to jump to it in the tree and graph.
                </div>
              )}

              {!loading && !error && query.trim() && results.length === 0 && (
                <Command.Empty className="py-8 text-center text-xs text-[var(--text-muted)]">
                  No symbols matching "{query.trim()}".
                </Command.Empty>
              )}

              {!loading &&
                !error &&
                results.map((item) => {
                  const isDead = item.node.extra?.dead === true;
                  return (
                    <Command.Item
                      key={item.node.id}
                      value={item.node.id}
                      onSelect={() => {
                        onSelectResult(item);
                        onOpenChange(false);
                      }}
                      className="flex items-center justify-between gap-3 px-2.5 py-2 rounded-[6px] cursor-pointer text-left aria-selected:bg-[var(--bg-hover)] hover:bg-[var(--bg-hover)] transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <NodeKindIcon kind={item.node.kind} dead={isDead} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[13px] font-medium text-[var(--text-primary)] truncate">
                              {displayNodeName(item.node)}
                            </span>
                            {isDead && <Badge variant="dead">dead</Badge>}
                          </div>
                          <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                            {item.node.file}
                            {item.node.line > 0 ? `:${item.node.line}` : ""}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Badge variant="subtle">{item.node.kind}</Badge>
                        <CornerDownLeft className="w-3 h-3 text-[var(--text-muted)]" />
                      </div>
                    </Command.Item>
                  );
                })}

              {!loading && truncated && (
                <div className="px-3 py-1.5 text-[11px] text-[var(--text-muted)] border-t border-[var(--border-subtle)] mt-1">
                  Showing top {results.length} matches. Refine query to narrow results.
                </div>
              )}
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
