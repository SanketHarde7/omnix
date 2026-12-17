import path from "node:path";
import type Database from "better-sqlite3";
import type { Graph, GraphNode } from "../core/types.js";
import {
  createIndexes,
  openDatabase,
  rebuildSearchIndex,
  resetSchema,
} from "./db.js";

function withFolders(rawNodes: readonly GraphNode[]): GraphNode[] {
  const folderNodes = new Map<string, GraphNode>();
  const resultNodes: GraphNode[] = [];

  for (const node of rawNodes) {
    if (node.kind !== "module") {
      resultNodes.push(node);
      continue;
    }

    const normalizedFile = node.file.replace(/\\/g, "/");
    const dir = path.posix.dirname(normalizedFile);
    if (dir === "." || dir === "") {
      resultNodes.push(node);
      continue;
    }

    const segments = dir.split("/").filter(Boolean);
    for (let i = 0; i < segments.length; i++) {
      const folderPath = segments.slice(0, i + 1).join("/");
      const folderId = `folder:${folderPath}`;
      if (!folderNodes.has(folderId)) {
        const parentId =
          i > 0 ? `folder:${segments.slice(0, i).join("/")}` : undefined;
        folderNodes.set(folderId, {
          id: folderId,
          name: segments[i]!,
          kind: "folder",
          file: folderPath,
          line: 0,
          ...(parentId ? { parent: parentId } : {}),
        });
      }
    }

    resultNodes.push({
      ...node,
      parent: `folder:${dir}`,
    });
  }

  return [...folderNodes.values(), ...resultNodes];
}

export function buildAggregatedEdges(db: Database.Database): void {
  db.exec(`
    DROP INDEX IF EXISTS idx_agg_edges_to_id;
    DELETE FROM agg_edges;
    DROP TABLE IF EXISTS temp._anc;
    DROP TABLE IF EXISTS temp._cont_base;

    CREATE TEMP TABLE _anc (
      node_id TEXT NOT NULL,
      anc_id TEXT NOT NULL,
      anc_parent TEXT NOT NULL,
      anc_kind TEXT NOT NULL
    );

    WITH RECURSIVE anc(node_id, anc_id, anc_parent, anc_kind) AS (
      SELECT id, id, parent_id, kind FROM nodes
      UNION ALL
      SELECT a.node_id, n.id, n.parent_id, n.kind
      FROM anc a
      JOIN nodes n ON n.id = a.anc_parent
    )
    INSERT INTO _anc(node_id, anc_id, anc_parent, anc_kind)
    SELECT node_id, anc_id, COALESCE(anc_parent, ''), anc_kind FROM anc;

    CREATE INDEX temp._idx_anc_node ON _anc(node_id, anc_parent, anc_id);

    -- 1. Same-parent sibling edges across all node kinds (including function -> function)
    INSERT INTO agg_edges(from_id, to_id, count)
    SELECT af.anc_id, at.anc_id, COUNT(*)
    FROM edges e
    JOIN _anc af ON af.node_id = e.from_id
    JOIN _anc at ON at.node_id = e.to_id
    WHERE af.anc_id != at.anc_id
      AND af.anc_parent = at.anc_parent
    GROUP BY af.anc_id, at.anc_id;

    -- 2. Collapse every edge to its immediate container first so cross-level container aggregation stays compact
    CREATE TEMP TABLE _cont_base AS
    SELECT
      CASE WHEN nf.kind IN ('folder','module','class') THEN nf.id ELSE nf.parent_id END AS from_c,
      CASE WHEN nt.kind IN ('folder','module','class') THEN nt.id ELSE nt.parent_id END AS to_c,
      COUNT(*) AS cnt
    FROM edges e
    JOIN nodes nf ON nf.id = e.from_id
    JOIN nodes nt ON nt.id = e.to_id
    WHERE from_c IS NOT NULL AND to_c IS NOT NULL
    GROUP BY from_c, to_c;

    -- 3. Cross-level container-to-container edges across different parents
    INSERT INTO agg_edges(from_id, to_id, count)
    SELECT af.anc_id, at.anc_id, SUM(b.cnt)
    FROM _cont_base b
    JOIN _anc af ON af.node_id = b.from_c
    JOIN _anc at ON at.node_id = b.to_c
    WHERE af.anc_id != at.anc_id
      AND af.anc_parent != at.anc_parent
    GROUP BY af.anc_id, at.anc_id;

    DROP TABLE temp._cont_base;
    DROP TABLE temp._anc;
    CREATE INDEX idx_agg_edges_to_id ON agg_edges(to_id);
  `);
}

export function ingestGraph(db: Database.Database, graph: Graph): {
  nodeCount: number;
  edgeCount: number;
  aggEdgeCount: number;
} {
  const nodes = withFolders(graph.nodes);

  resetSchema(db);

  const insertNode = db.prepare(`
    INSERT INTO nodes (id, name, kind, file, line, parent_id, dead, extra_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertEdge = db.prepare(`
    INSERT INTO edges (from_id, to_id, kind)
    VALUES (?, ?, ?)
  `);

  const writeAll = db.transaction(() => {
    for (const node of nodes) {
      const dead = node.extra?.dead === true ? 1 : 0;
      const extraJson = node.extra ? JSON.stringify(node.extra) : null;
      insertNode.run(
        node.id,
        node.name,
        node.kind,
        node.file,
        node.line,
        node.parent ?? null,
        dead,
        extraJson,
      );
    }

    for (const edge of graph.edges) {
      insertEdge.run(edge.from, edge.to, edge.kind);
    }
  });

  writeAll();
  createIndexes(db);
  rebuildSearchIndex(db);
  buildAggregatedEdges(db);

  const aggRow = db
    .prepare("SELECT COUNT(*) AS count FROM agg_edges")
    .get() as { count: number };

  return {
    nodeCount: nodes.length,
    edgeCount: graph.edges.length,
    aggEdgeCount: aggRow.count,
  };
}

export function ingestToFile(dbPath: string, graph: Graph): {
  nodeCount: number;
  edgeCount: number;
  aggEdgeCount: number;
} {
  const db = openDatabase(dbPath);
  try {
    return ingestGraph(db, graph);
  } finally {
    db.close();
  }
}
