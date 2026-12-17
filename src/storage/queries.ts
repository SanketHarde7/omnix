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
}

export interface LevelResponse {
  nodes: GraphNode[];
  edges: AggEdge[];
  truncated: boolean;
}

export interface ChildrenResponse extends LevelResponse {
  parent: GraphNode;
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

function queryAggEdgesBetween(
  db: Database.Database,
  nodeIds: readonly string[],
  limit: number,
): { edges: AggEdge[]; truncated: boolean } {
  if (nodeIds.length === 0) {
    return { edges: [], truncated: false };
  }

  const placeholders = nodeIds.map(() => "?").join(", ");
  const sql = `
    SELECT from_id AS "from", to_id AS "to", count
    FROM agg_edges
    WHERE from_id IN (${placeholders})
      AND to_id IN (${placeholders})
    LIMIT ?
  `;
  const rows = db
    .prepare(sql)
    .all(...nodeIds, ...nodeIds, limit + 1) as AggEdge[];

  const truncated = rows.length > limit;
  if (truncated) {
    rows.pop();
  }
  return { edges: rows, truncated };
}

export function getRoots(
  db: Database.Database,
  limit = 200,
  offset = 0,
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
  const { edges, truncated: edgesTruncated } = queryAggEdgesBetween(
    db,
    nodes.map((n) => n.id),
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
  const { edges, truncated: edgesTruncated } = queryAggEdgesBetween(
    db,
    nodes.map((n) => n.id),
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
): GraphNode | null {
  const row = db
    .prepare(
      `
      SELECT id, name, kind, file, line, parent_id, dead, extra_json
      FROM nodes
      WHERE id = ?
    `,
    )
    .get(nodeId) as NodeRow | undefined;

  return row ? mapNodeRow(row) : null;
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
