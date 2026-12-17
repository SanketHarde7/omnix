import type {
  ChildrenResponse,
  LevelResponse,
  NeighborsResponse,
  NodeDetailsResponse,
} from "./types";

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text}`);
  }
  return (await res.json()) as T;
}

export function fetchRoots(limit = 200, offset = 0): Promise<LevelResponse> {
  return getJson<LevelResponse>(`/api/roots?limit=${limit}&offset=${offset}`);
}

export function fetchChildren(
  id: string,
  limit = 200,
  offset = 0,
): Promise<ChildrenResponse> {
  return getJson<ChildrenResponse>(
    `/api/children/${encodeURIComponent(id)}?limit=${limit}&offset=${offset}`,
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
