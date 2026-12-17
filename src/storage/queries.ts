import type Database from "better-sqlite3";
import type { EdgeKind, GraphNode, NodeKind } from "../core/types.js";

export interface NodeRow {
  id: string;
  name: string;
  kind: NodeKind;
  file: string;
  line: number;
  parent_id: string | null;
  dead: number;
  extra_json: string | null;
}

export interface AggEdge {
  from: string;
  to: string;
  count: number;
  kind?: EdgeKind | "mixed";
}

export interface LevelResponse {
  nodes: GraphNode[];
  edges: AggEdge[];
  truncated: boolean;
}

export interface ChildrenResponse extends LevelResponse {
  parent: GraphNode;
}

export interface NodeDetailsResponse extends GraphNode {
  ancestors: GraphNode[];
}

export interface NeighborEntry {
  node: GraphNode;
  edge: {
    from: string;
    to: string;
    kind: EdgeKind;
  };
}

export interface NeighborsResponse {
  node: GraphNode;
  dir: "callers" | "callees";
  neighbors: NeighborEntry[];
  truncated: boolean;
}

export interface SearchResultItem {
  node: GraphNode;
  ancestors: GraphNode[];
}

export interface SearchResponse {
  results: SearchResultItem[];
  truncated: boolean;
}

function mapNodeRow(row: NodeRow): GraphNode {
  let extra: Record<string, unknown> | undefined;
  if (row.extra_json) {
    extra = JSON.parse(row.extra_json) as Record<string, unknown>;
  }
  if (row.dead === 1) {
    extra = { ...extra, dead: true };
  }

  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    file: row.file,
    line: row.line,
    ...(row.parent_id ? { parent: row.parent_id } : {}),
    ...(extra ? { extra } : {}),
  };
}

export function getAncestors(
  db: Database.Database,
  node: GraphNode,
): GraphNode[] {
  const chain: GraphNode[] = [];
  let curParent = node.parent;
  const seen = new Set<string>([node.id]);
  const stmt = db.prepare(
    `SELECT id, name, kind, file, line, parent_id, dead, extra_json FROM nodes WHERE id = ?`,
  );

  while (curParent && !seen.has(curParent)) {
    seen.add(curParent);
    const row = stmt.get(curParent) as NodeRow | undefined;
    if (!row) {
      break;
    }
    const mapped = mapNodeRow(row);
    chain.push(mapped);
    curParent = mapped.parent;
  }

  return chain.reverse();
}

function resolveAncestorsForIds(
  db: Database.Database,
  idsToResolve: readonly string[],
  visibleSet: ReadonlySet<string>,
): Map<string, string> {
  const resolved = new Map<string, string>();
  const parentCache = new Map<string, string | null>();
  const cursor = new Map<string, string>();

  for (const id of idsToResolve) {
    if (visibleSet.has(id)) {
      resolved.set(id, id);
    } else {
      cursor.set(id, id);
    }
  }

  for (let depth = 0; depth < 16 && cursor.size > 0; depth++) {
    const needIds: string[] = [];
    for (const cur of cursor.values()) {
      if (!parentCache.has(cur)) {
        needIds.push(cur);
      }
    }

    const uniqueNeed = [...new Set(needIds)];
    for (let i = 0; i < uniqueNeed.length; i += 500) {
      const chunk = uniqueNeed.slice(i, i + 500);
      const ph = chunk.map(() => "?").join(", ");
      const rows = db
        .prepare(`SELECT id, parent_id FROM nodes WHERE id IN (${ph})`)
        .all(...chunk) as Array<{ id: string; parent_id: string | null }>;
      for (const r of rows) {
        parentCache.set(r.id, r.parent_id);
      }
    }

    for (const [origId, curId] of [...cursor.entries()]) {
      const parentId = parentCache.get(curId) ?? null;
      if (!parentId) {
        cursor.delete(origId);
      } else if (visibleSet.has(parentId)) {
        resolved.set(origId, parentId);
        cursor.delete(origId);
      } else {
        cursor.set(origId, parentId);
      }
    }
  }

  return resolved;
}

export function queryVisibleAggregatedEdges(
  db: Database.Database,
  primaryNodes: readonly GraphNode[],
  peerIds: readonly string[],
  expandedIds: readonly string[],
  limit: number,
): { edges: AggEdge[]; truncated: boolean } {
  const expandedSet = new Set(expandedIds);

  // Terminal visible nodes = primaryNodes + peerIds, excluding expanded container shells
  const visibleNodesById = new Map<string, GraphNode>();
  for (const n of primaryNodes) {
    if (!expandedSet.has(n.id)) {
      visibleNodesById.set(n.id, n);
    }
  }

  const missingPeerIds = peerIds.filter(
    (id) => !visibleNodesById.has(id) && !expandedSet.has(id),
  );
  if (missingPeerIds.length > 0) {
    for (let i = 0; i < missingPeerIds.length; i += 500) {
      const chunk = missingPeerIds.slice(i, i + 500);
      const ph = chunk.map(() => "?").join(", ");
      const rows = db
        .prepare(
          `SELECT id, name, kind, file, line, parent_id, dead, extra_json FROM nodes WHERE id IN (${ph})`,
        )
        .all(...chunk) as NodeRow[];
      for (const r of rows) {
        visibleNodesById.set(r.id, mapNodeRow(r));
      }
    }
  }

  const terminalIds = [...visibleNodesById.keys()];
  if (terminalIds.length === 0) {
    return { edges: [], truncated: false };
  }

  const terminalSet = new Set(terminalIds);
  const edgeMap = new Map<
    string,
    { from: string; to: string; count: number; kinds: Set<EdgeKind> }
  >();

  // 1. Pre-aggregated edges between terminal visible nodes (siblings + cross-level containers)
  const phAll = terminalIds.map(() => "?").join(", ");
  const aggRows = db
    .prepare(
      `
      SELECT from_id AS "from", to_id AS "to", count
      FROM agg_edges
      WHERE from_id IN (${phAll})
        AND to_id IN (${phAll})
      LIMIT ?
    `,
    )
    .all(...terminalIds, ...terminalIds, limit + 1) as AggEdge[];

  let truncated = aggRows.length > limit;
  const cappedAggRows = truncated ? aggRows.slice(0, limit) : aggRows;
  for (const row of cappedAggRows) {
    edgeMap.set(`${row.from}->${row.to}`, {
      from: row.from,
      to: row.to,
      count: row.count,
      kinds: new Set(),
    });
  }

  // 2. Cross-level edges involving visible leaves & expanded modules via indexed edges table.
  // When querying a single level with no external peers (peerIds empty), all sibling edges
  // among primaryNodes are already in agg_edges above; only check direct edges from expanded modules if any.
  if (peerIds.length > 0) {
    const primaryLeafIds = primaryNodes
      .filter((n) => n.kind === "function" || n.kind === "method")
      .map((n) => n.id);
    const allLeafAndDirectIds = new Set<string>(primaryLeafIds);

    for (const n of visibleNodesById.values()) {
      if (n.kind === "function" || n.kind === "method") {
        allLeafAndDirectIds.add(n.id);
      }
    }
    for (const expId of expandedSet) {
      if (expId.endsWith("#<module>")) {
        allLeafAndDirectIds.add(expId);
      }
    }

    const directSourceIds = [...allLeafAndDirectIds];
    if (directSourceIds.length > 0) {
      const phLeaf = directSourceIds.map(() => "?").join(", ");
      const outEdges = db
        .prepare(
          `SELECT from_id, to_id, kind FROM edges WHERE from_id IN (${phLeaf}) LIMIT ?`,
        )
        .all(...directSourceIds, 5000) as Array<{
        from_id: string;
        to_id: string;
        kind: EdgeKind;
      }>;
      const inEdges = db
        .prepare(
          `SELECT from_id, to_id, kind FROM edges WHERE to_id IN (${phLeaf}) LIMIT ?`,
        )
        .all(...directSourceIds, 5000) as Array<{
        from_id: string;
        to_id: string;
        kind: EdgeKind;
      }>;

      const resolutionTargets = new Set(terminalSet);
      for (const expId of expandedSet) {
        if (expId.endsWith("#<module>")) {
          resolutionTargets.add(expId);
        }
      }

      const toResolve = new Set<string>();
      for (const e of outEdges) {
        if (!resolutionTargets.has(e.to_id)) {
          toResolve.add(e.to_id);
        }
      }
      for (const e of inEdges) {
        if (!resolutionTargets.has(e.from_id)) {
          toResolve.add(e.from_id);
        }
      }

      const resolvedMap = resolveAncestorsForIds(
        db,
        [...toResolve],
        terminalSet,
      );

      const seenRaw = new Set<string>();
      const crossBuckets = new Map<
        string,
        { from: string; to: string; count: number; kinds: Set<EdgeKind> }
      >();

      const recordRaw = (fromId: string, toId: string, kind: EdgeKind): void => {
        const rawKey = `${fromId}->${toId}:${kind}`;
        if (seenRaw.has(rawKey)) {
          return;
        }
        seenRaw.add(rawKey);

        const visFrom =
          terminalSet.has(fromId) ||
          (expandedSet.has(fromId) && fromId.endsWith("#<module>"))
            ? fromId
            : resolvedMap.get(fromId);
        const visTo = terminalSet.has(toId) ? toId : resolvedMap.get(toId);

        if (!visFrom || !visTo || visFrom === visTo) {
          return;
        }

        const key = `${visFrom}->${visTo}`;
        let bucket = crossBuckets.get(key);
        if (!bucket) {
          bucket = { from: visFrom, to: visTo, count: 0, kinds: new Set() };
          crossBuckets.set(key, bucket);
        }
        bucket.count++;
        bucket.kinds.add(kind);
      };

      for (const e of outEdges) {
        recordRaw(e.from_id, e.to_id, e.kind);
      }
      for (const e of inEdges) {
        recordRaw(e.from_id, e.to_id, e.kind);
      }

      for (const [key, bucket] of crossBuckets.entries()) {
        const existing = edgeMap.get(key);
        if (!existing) {
          if (edgeMap.size >= limit) {
            truncated = true;
            continue;
          }
          edgeMap.set(key, bucket);
        } else {
          existing.count = Math.max(existing.count, bucket.count);
          for (const k of bucket.kinds) {
            existing.kinds.add(k);
          }
        }
      }
    }
  }

  // Filter edges so at least one endpoint is in primaryNodes when peerIds are supplied
  // (or return all between visible nodes if primaryNodes covers the whole visible set).
  const edges: AggEdge[] = [];
  for (const item of edgeMap.values()) {
    let kind: EdgeKind | "mixed" | undefined;
    if (item.kinds.size === 1) {
      kind = [...item.kinds][0];
    } else if (item.kinds.size > 1) {
      kind = "mixed";
    }
    edges.push({
      from: item.from,
      to: item.to,
      count: item.count,
      ...(kind ? { kind } : {}),
    });
    if (edges.length >= limit) {
      break;
    }
  }

  return {
    edges,
    truncated: truncated || edgeMap.size > limit,
  };
}

export function getRoots(
  db: Database.Database,
  limit = 200,
  offset = 0,
  peerIds: readonly string[] = [],
  expandedIds: readonly string[] = [],
): LevelResponse {
  const rows = db
    .prepare(
      `
      SELECT id, name, kind, file, line, parent_id, dead, extra_json
      FROM nodes
      WHERE parent_id IS NULL
      ORDER BY kind, name, id
      LIMIT ? OFFSET ?
    `,
    )
    .all(limit + 1, offset) as NodeRow[];

  const nodesTruncated = rows.length > limit;
  if (nodesTruncated) {
    rows.pop();
  }

  const nodes = rows.map(mapNodeRow);
  const { edges, truncated: edgesTruncated } = queryVisibleAggregatedEdges(
    db,
    nodes,
    peerIds,
    expandedIds,
    limit,
  );

  return {
    nodes,
    edges,
    truncated: nodesTruncated || edgesTruncated,
  };
}

export function getChildren(
  db: Database.Database,
  parentId: string,
  limit = 200,
  offset = 0,
  peerIds: readonly string[] = [],
  expandedIds: readonly string[] = [],
): ChildrenResponse | null {
  const parentRow = db
    .prepare(
      `
      SELECT id, name, kind, file, line, parent_id, dead, extra_json
      FROM nodes
      WHERE id = ?
    `,
    )
    .get(parentId) as NodeRow | undefined;

  if (!parentRow) {
    return null;
  }

  const rows = db
    .prepare(
      `
      SELECT id, name, kind, file, line, parent_id, dead, extra_json
      FROM nodes
      WHERE parent_id = ?
      ORDER BY kind, name, id
      LIMIT ? OFFSET ?
    `,
    )
    .all(parentId, limit + 1, offset) as NodeRow[];

  const nodesTruncated = rows.length > limit;
  if (nodesTruncated) {
    rows.pop();
  }

  const nodes = rows.map(mapNodeRow);
  const effectiveExpanded = expandedIds.includes(parentId)
    ? expandedIds
    : [...expandedIds, parentId];

  const { edges, truncated: edgesTruncated } = queryVisibleAggregatedEdges(
    db,
    nodes,
    peerIds,
    effectiveExpanded,
    limit,
  );

  return {
    parent: mapNodeRow(parentRow),
    nodes,
    edges,
    truncated: nodesTruncated || edgesTruncated,
  };
}

export function getNodeDetails(
  db: Database.Database,
  nodeId: string,
): NodeDetailsResponse | null {
  const row = db
    .prepare(
      `
      SELECT id, name, kind, file, line, parent_id, dead, extra_json
      FROM nodes
      WHERE id = ?
    `,
    )
    .get(nodeId) as NodeRow | undefined;

  if (!row) {
    return null;
  }

  const node = mapNodeRow(row);
  const ancestors = getAncestors(db, node);
  return { ...node, ancestors };
}

export function getNeighbors(
  db: Database.Database,
  nodeId: string,
  dir: "callers" | "callees",
  limit = 200,
  offset = 0,
): NeighborsResponse | null {
  const node = getNodeDetails(db, nodeId);
  if (!node) {
    return null;
  }

  const sql =
    dir === "callers"
      ? `
        SELECT
          e.from_id, e.to_id, e.kind AS edge_kind,
          n.id, n.name, n.kind, n.file, n.line, n.parent_id, n.dead, n.extra_json
        FROM edges e
        JOIN nodes n ON n.id = e.from_id
        WHERE e.to_id = ?
        LIMIT ? OFFSET ?
      `
      : `
        SELECT
          e.from_id, e.to_id, e.kind AS edge_kind,
          n.id, n.name, n.kind, n.file, n.line, n.parent_id, n.dead, n.extra_json
        FROM edges e
        JOIN nodes n ON n.id = e.to_id
        WHERE e.from_id = ?
        LIMIT ? OFFSET ?
      `;

  const rows = db.prepare(sql).all(nodeId, limit + 1, offset) as Array<
    NodeRow & { from_id: string; to_id: string; edge_kind: EdgeKind }
  >;

  const truncated = rows.length > limit;
  if (truncated) {
    rows.pop();
  }

  const neighbors: NeighborEntry[] = rows.map((row) => ({
    node: mapNodeRow(row),
    edge: {
      from: row.from_id,
      to: row.to_id,
      kind: row.edge_kind,
    },
  }));

  return {
    node,
    dir,
    neighbors,
    truncated,
  };
}

function prefixBoundsNocase(q: string): [string, string] {
  const lastUpper = q.toUpperCase().charCodeAt(q.length - 1);
  return [q, q.slice(0, -1) + String.fromCharCode(lastUpper + 1)];
}

export function searchNodes(
  db: Database.Database,
  rawQuery: string,
  limit = 50,
): SearchResponse {
  const q = rawQuery.trim();
  if (!q) {
    return { results: [], truncated: false };
  }

  const [lo, hi] = prefixBoundsNocase(q);
  const rows = db
    .prepare(
      `
      SELECT id, name, kind, file, line, parent_id, dead, extra_json
      FROM nodes
      WHERE name >= ? COLLATE NOCASE AND name < ? COLLATE NOCASE
      LIMIT ?
    `,
    )
    .all(lo, hi, limit + 1) as NodeRow[];

  if (rows.length <= limit) {
    const seen = new Set(rows.map((r) => r.id));

    if (q.length >= 3) {
      const escaped = `"${q.replace(/"/g, '""')}"`;
      const extra = db
        .prepare(
          `
          SELECT n.id, n.name, n.kind, n.file, n.line, n.parent_id, n.dead, n.extra_json
          FROM nodes_fts f
          JOIN nodes n ON n.rowid = f.rowid
          WHERE nodes_fts MATCH ?
          LIMIT ?
        `,
        )
        .all(escaped, limit + 1) as NodeRow[];
      for (const r of extra) {
        if (!seen.has(r.id)) {
          seen.add(r.id);
          rows.push(r);
          if (rows.length > limit) {
            break;
          }
        }
      }
    } else {
      const likePat = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
      const rowids = db
        .prepare(
          `
          SELECT rowid
          FROM nodes INDEXED BY idx_nodes_name_nocase
          WHERE name LIKE ? ESCAPE '\\'
          LIMIT ?
        `,
        )
        .all(likePat, limit + 1) as Array<{ rowid: number }>;
      if (rowids.length > 0) {
        const ph = rowids.map(() => "?").join(", ");
        const extra = db
          .prepare(
            `
            SELECT id, name, kind, file, line, parent_id, dead, extra_json
            FROM nodes
            WHERE rowid IN (${ph})
          `,
          )
          .all(...rowids.map((r) => r.rowid)) as NodeRow[];
        for (const r of extra) {
          if (!seen.has(r.id)) {
            seen.add(r.id);
            rows.push(r);
            if (rows.length > limit) {
              break;
            }
          }
        }
      }
    }
  }

  const truncated = rows.length > limit;
  const sliced = truncated ? rows.slice(0, limit) : rows;
  const results: SearchResultItem[] = sliced.map((row) => {
    const node = mapNodeRow(row);
    return {
      node,
      ancestors: getAncestors(db, node),
    };
  });

  return { results, truncated };
}
