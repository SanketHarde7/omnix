import {
  Box,
  Braces,
  FileCode2,
  Folder,
  Workflow,
} from "lucide-react";
import type { GraphNode, NodeKind } from "../types";

export function displayNodeName(
  node: Pick<GraphNode, "name" | "kind" | "file">,
): string {
  if (node.kind === "module") {
    const parts = node.file.split("/");
    return parts[parts.length - 1] || node.file;
  }
  return node.name;
}

export function shortLabel(text: string, max = 26): string {
  if (text.length <= max) {
    return text;
  }
  return `${text.slice(0, max - 1)}…`;
}

export const KIND_HEX: Record<NodeKind, string> = {
  folder: "#60a5fa",
  module: "#a78bfa",
  class: "#2dd4bf",
  function: "#94a3b8",
  method: "#38bdf8",
};

export const DEAD_HEX = "#f87171";

export function NodeKindIcon({
  kind,
  dead = false,
  className = "w-3.5 h-3.5 shrink-0",
}: {
  kind: NodeKind;
  dead?: boolean;
  className?: string;
}) {
  const color = dead ? DEAD_HEX : KIND_HEX[kind];
  const style = { color };

  switch (kind) {
    case "folder":
      return <Folder className={className} style={style} />;
    case "module":
      return <FileCode2 className={className} style={style} />;
    case "class":
      return <Box className={className} style={style} />;
    case "method":
      return <Workflow className={className} style={style} />;
    case "function":
    default:
      return <Braces className={className} style={style} />;
  }
}

function encodeSvg(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const iconCache = new Map<string, string>();

export function getKindIconDataUri(kind: NodeKind, dead: boolean): string {
  const key = `${kind}:${dead ? "1" : "0"}`;
  const cached = iconCache.get(key);
  if (cached) {
    return cached;
  }

  const stroke = KIND_HEX[kind];
  let inner = "";
  switch (kind) {
    case "folder":
      inner = `<path d="M2 5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/>`;
      break;
    case "module":
      inner = `<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/><path d="M14 2v6h6" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/>`;
      break;
    case "class":
      inner = `<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12" fill="none" stroke="${stroke}" stroke-width="1.8"/>`;
      break;
    case "method":
      inner = `<rect x="3" y="3" width="6" height="6" rx="1.5" fill="none" stroke="${stroke}" stroke-width="1.8"/><rect x="15" y="15" width="6" height="6" rx="1.5" fill="none" stroke="${stroke}" stroke-width="1.8"/><path d="M9 6h3a2 2 0 0 1 2 2v8a2 2 0 0 0 2 2h-1" fill="none" stroke="${stroke}" stroke-width="1.8"/>`;
      break;
    case "function":
    default:
      inner = `<path d="M8 3H7a2 2 0 0 0-2 2v4a2 2 0 0 1-2 2 2 2 0 0 1 2 2v4a2 2 0 0 0 2 2h1M16 3h1a2 2 0 0 1 2 2v4a2 2 0 0 0 2 2 2 2 0 0 0-2 2v4a2 2 0 0 1-2 2h-1" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round"/>`;
      break;
  }

  const deadMarker = dead
    ? `<circle cx="20" cy="4" r="3.5" fill="${DEAD_HEX}" stroke="#161922" stroke-width="1.4"/>`
    : "";

  const uri = encodeSvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">${inner}${deadMarker}</svg>`,
  );
  iconCache.set(key, uri);
  return uri;
}
