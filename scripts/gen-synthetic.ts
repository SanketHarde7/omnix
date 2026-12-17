import http from "node:http";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { createApp } from "../src/server/app.js";
import {
  createIndexes,
  openDatabase,
  rebuildSearchIndex,
  resetSchema,
} from "../src/storage/db.js";
import { buildAggregatedEdges } from "../src/storage/ingest.js";

const TARGET_NODES = 200_000;
const TARGET_EDGES = 1_000_000;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function makePrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
}

async function timedFetch(
  baseUrl: string,
  routePath: string,
): Promise<{ status: number; ms: number; body: Record<string, unknown> }> {
  const t0 = performance.now();
  const res = await fetch(`${baseUrl}${routePath}`);
  const body = (await res.json()) as Record<string, unknown>;
  const ms = performance.now() - t0;
  return { status: res.status, ms, body };
}

async function main(): Promise<void> {
  const dbPath = path.resolve(process.argv[2] ?? "synthetic.db");
  const db = openDatabase(dbPath);

  try {
    const tStart = performance.now();
    resetSchema(db);

    const insertNode = db.prepare(`
      INSERT INTO nodes (id, name, kind, file, line, parent_id, dead, extra_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertEdge = db.prepare(`
      INSERT INTO edges (from_id, to_id, kind)
      VALUES (?, ?, ?)
    `);

    const moduleIds: string[] = [];
    const functionIds: string[] = [];

    const generateAll = db.transaction(() => {
      // 20 top-level folders
      for (let p = 0; p < 20; p++) {
        const pkgPath = `pkg-${pad2(p)}`;
        const pkgId = `folder:${pkgPath}`;
        insertNode.run(pkgId, pkgPath, "folder", pkgPath, 0, null, 0, null);

        // 10 subfolders per top-level folder (200 total)
        for (let s = 0; s < 10; s++) {
          const subName = `sub-${pad2(s)}`;
          const subPath = `${pkgPath}/${subName}`;
          const subId = `folder:${subPath}`;
          insertNode.run(subId, subName, "folder", subPath, 0, pkgId, 0, null);

          // 10 modules per subfolder (2,000 total)
          for (let m = 0; m < 10; m++) {
            const file = `${subPath}/mod-${pad2(m)}.ts`;
            const modId = `${file}#<module>`;
            insertNode.run(modId, "<module>", "module", file, 1, subId, 0, null);
            moduleIds.push(modId);
          }
        }
      }

      // 197,780 functions across 2,000 modules => 200,000 nodes total
      const remainingFunctions = TARGET_NODES - (20 + 200 + 2_000);
      const firstModuleFns = 500;
      const otherModules = moduleIds.length - 1;
      const restTotal = remainingFunctions - firstModuleFns;
      const basePerModule = Math.floor(restTotal / otherModules);
      const extraRemainder = restTotal % otherModules;

      for (let mi = 0; mi < moduleIds.length; mi++) {
        const modId = moduleIds[mi]!;
        const file = modId.slice(0, modId.indexOf("#"));
        const fnCount =
          mi === 0
            ? firstModuleFns
            : basePerModule + (mi - 1 < extraRemainder ? 1 : 0);

        for (let fi = 0; fi < fnCount; fi++) {
          const name = `fn_${fi}`;
          const id = `${file}#${name}`;
          const isDead = fi % 50 === 49 ? 1 : 0;
          const extra = isDead ? '{"dead":true}' : null;
          insertNode.run(id, name, "function", file, fi + 2, modId, isDead, extra);
          functionIds.push(id);
        }
      }

      // 1,000,000 edges (hub on functionIds[0] + pseudo-random across all functions)
      let edgeCount = 0;
      const hubId = functionIds[0]!;
      for (let i = 1; i <= 1000 && edgeCount < TARGET_EDGES; i++) {
        insertEdge.run(functionIds[i]!, hubId, "call");
        edgeCount++;
        if (edgeCount < TARGET_EDGES) {
          insertEdge.run(
            hubId,
            functionIds[i + 1000]!,
            i % 10 === 0 ? "reference" : "call",
          );
          edgeCount++;
        }
      }

      const nextRand = makePrng(42);
      const fnLen = functionIds.length;
      while (edgeCount < TARGET_EDGES) {
        const fromIdx = nextRand() % fnLen;
        const toIdx =
          (edgeCount & 1) === 0
            ? (fromIdx + 1 + (nextRand() % 200)) % fnLen
            : nextRand() % fnLen;
        const kind = nextRand() % 12 === 0 ? "reference" : "call";
        insertEdge.run(functionIds[fromIdx]!, functionIds[toIdx]!, kind);
        edgeCount++;
      }
    });

    generateAll();
    const tInsert = performance.now();

    createIndexes(db);
    rebuildSearchIndex(db);
    const tIndex = performance.now();

    buildAggregatedEdges(db);
    const tAgg = performance.now();

    const nodeCountRow = db
      .prepare("SELECT COUNT(*) AS count FROM nodes")
      .get() as { count: number };
    const edgeCountRow = db
      .prepare("SELECT COUNT(*) AS count FROM edges")
      .get() as { count: number };
    const aggCountRow = db
      .prepare("SELECT COUNT(*) AS count FROM agg_edges")
      .get() as { count: number };

    console.log(`Generated ${dbPath}:`);
    console.log(`  nodes:     ${nodeCountRow.count}`);
    console.log(`  edges:     ${edgeCountRow.count}`);
    console.log(`  agg_edges: ${aggCountRow.count}`);
    console.log(
      `  build timings: insert=${(tInsert - tStart).toFixed(0)}ms, indexes+fts=${(tIndex - tInsert).toFixed(0)}ms, agg_edges=${(tAgg - tIndex).toFixed(0)}ms`,
    );

    db.pragma("wal_checkpoint(TRUNCATE)");
    db.close();

    const readDb = openDatabase(dbPath, { readonly: true });
    const app = createApp(readDb);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Failed to bind ephemeral benchmark port");
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;

    await timedFetch(baseUrl, "/api/health");

    const hubId = functionIds[0]!;
    const otherRootPeers = Array.from(
      { length: 19 },
      (_, i) => `folder:pkg-${pad2(i + 1)}`,
    ).join(",");
    const expandedChain = [
      "folder:pkg-00",
      "folder:pkg-00/sub-00",
      "pkg-00/sub-00/mod-00.ts#<module>",
    ].join(",");

    const endpoints = [
      { label: "GET /api/roots", url: "/api/roots" },
      {
        label: "GET /api/children/:id (top folder)",
        url: `/api/children/${encodeURIComponent("folder:pkg-00")}`,
      },
      {
        label: "GET /api/children/:id (subfolder)",
        url: `/api/children/${encodeURIComponent("folder:pkg-00/sub-00")}`,
      },
      {
        label: "GET /api/children/:id (500-fn module)",
        url: `/api/children/${encodeURIComponent("pkg-00/sub-00/mod-00.ts#<module>")}`,
      },
      {
        label: "GET /api/children (cross-level 200+19)",
        url: `/api/children/${encodeURIComponent("pkg-00/sub-00/mod-00.ts#<module>")}?visible=${encodeURIComponent(otherRootPeers)}&expanded=${encodeURIComponent(expandedChain)}`,
      },
      {
        label: "GET /api/node/:id",
        url: `/api/node/${encodeURIComponent(hubId)}`,
      },
      {
        label: "GET /api/node/:id/neighbors?dir=callers",
        url: `/api/node/${encodeURIComponent(hubId)}/neighbors?dir=callers`,
      },
      {
        label: "GET /api/node/:id/neighbors?dir=callees",
        url: `/api/node/${encodeURIComponent(hubId)}/neighbors?dir=callees`,
      },
      {
        label: "GET /api/search?q=fn_123 (prefix)",
        url: "/api/search?q=fn_123",
      },
      {
        label: "GET /api/search?q=123 (contains FTS5)",
        url: "/api/search?q=123",
      },
      {
        label: "GET /api/search?q=ab (short 2-char)",
        url: "/api/search?q=ab",
      },
      {
        label: "GET /api/search?q=zzzznonexistent",
        url: "/api/search?q=zzzznonexistent",
      },
    ];

    console.log("\nAPI Benchmark (cold first call / warm call):");
    let slow = false;
    for (const ep of endpoints) {
      const first = await timedFetch(baseUrl, ep.url);
      const second = await timedFetch(baseUrl, ep.url);
      const truncated = first.body.truncated;
      if (first.status !== 200 || first.ms >= 100 || second.ms >= 100) {
        slow = true;
      }
      console.log(
        `  ${ep.label.padEnd(42)} -> status=${first.status} cold=${first.ms.toFixed(2)}ms warm=${second.ms.toFixed(2)}ms truncated=${String(truncated)}`,
      );
    }

    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    readDb.close();

    if (slow) {
      console.error(
        "\nFAIL: At least one endpoint exceeded 100 ms or returned non-200.",
      );
      process.exitCode = 1;
    } else {
      console.log("\nPASS: All endpoints responded in < 100 ms.");
    }
  } finally {
    if (db.open) {
      db.close();
    }
  }
}

void main();
