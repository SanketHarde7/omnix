import type {
  ChildrenResponse,
  LevelResponse,
  NeighborsResponse,
  NodeDetailsResponse,
  SearchResponse,
} from "./types";

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text}`);
  }
  return (await res.json()) as T;
}

function appendVisibilityParams(
  params: URLSearchParams,
  visible?: readonly string[],
  expanded?: readonly string[],
): void {
  if (visible && visible.length > 0) {
    params.set("visible", visible.join(","));
  }
  if (expanded && expanded.length > 0) {
    params.set("expanded", expanded.join(","));
  }
}

export function fetchRoots(
  limit = 200,
  offset = 0,
  visible?: readonly string[],
  expanded?: readonly string[],
): Promise<LevelResponse> {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  appendVisibilityParams(params, visible, expanded);
  return getJson<LevelResponse>(`/api/roots?${params.toString()}`);
}

export function fetchChildren(
  id: string,
  limit = 200,
  offset = 0,
  visible?: readonly string[],
  expanded?: readonly string[],
): Promise<ChildrenResponse> {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  });
  appendVisibilityParams(params, visible, expanded);
  return getJson<ChildrenResponse>(
    `/api/children/${encodeURIComponent(id)}?${params.toString()}`,
  );
}

export function fetchNode(id: string): Promise<NodeDetailsResponse> {
  return getJson<NodeDetailsResponse>(`/api/node/${encodeURIComponent(id)}`);
}

export function fetchNeighbors(
  id: string,
  dir: "callers" | "callees",
  limit = 149,
  offset = 0,
): Promise<NeighborsResponse> {
  return getJson<NeighborsResponse>(
    `/api/node/${encodeURIComponent(id)}/neighbors?dir=${dir}&limit=${limit}&offset=${offset}`,
  );
}

export function searchNodesApi(
  query: string,
  limit = 40,
): Promise<SearchResponse> {
  const params = new URLSearchParams({
    q: query,
    limit: String(limit),
  });
  return getJson<SearchResponse>(`/api/search?${params.toString()}`);
}
