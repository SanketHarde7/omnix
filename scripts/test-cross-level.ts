import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { TypeScriptAdapter } from "../src/adapters/typescript.js";
import { createApp } from "../src/server/app.js";
import { openDatabase } from "../src/storage/db.js";
import { ingestGraph } from "../src/storage/ingest.js";
import type {
  ChildrenResponse,
  SearchResponse,
} from "../src/storage/queries.js";

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  assert.equal(res.status, 200, `Expected HTTP 200 for ${url}, got ${res.status}`);
  return (await res.json()) as T;
}

async function main(): Promise<void> {
  const tmpDbPath = path.join(os.tmpdir(), `omnix-cross-test-${Date.now()}.db`);
  const adapter = new TypeScriptAdapter();
  const graph = adapter.analyze(path.resolve("samples/ts-basic"));

  const db = openDatabase(tmpDbPath);
  try {
    ingestGraph(db, graph);

    const app = createApp(db);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Failed to bind ephemeral server port");
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;

    // 1. Expand orders.ts#<module> while main.ts#<module>, report.ts#<module>, utils.ts#<module> are visible
    const visibleRoots = [
      "main.ts#<module>",
      "report.ts#<module>",
      "utils.ts#<module>",
    ].join(",");

    const ordersExpanded = await fetchJson<ChildrenResponse>(
      `${baseUrl}/api/children/${encodeURIComponent("orders.ts#<module>")}?visible=${encodeURIComponent(visibleRoots)}&expanded=${encodeURIComponent("orders.ts#<module>")}`,
    );

    const edgeSet1 = new Set(
      ordersExpanded.edges.map((e) => `${e.from} -> ${e.to} (${e.count})`),
    );

    const expectedCross1 = [
      "main.ts#<module> -> orders.ts#processOrder (1)",
      "main.ts#<module> -> orders.ts#applyDiscount (1)",
      "orders.ts#processOrder -> utils.ts#<module> (1)",
      "orders.ts#calculateTotal -> utils.ts#<module> (1)",
      "orders.ts#applyDiscount -> utils.ts#<module> (1)",
      "orders.ts#Cart -> utils.ts#<module> (1)",
      "orders.ts#processOrder -> orders.ts#Cart (1)",
      "orders.ts#processOrder -> orders.ts#calculateTotal (1)",
      "orders.ts#calculateTotal -> orders.ts#Cart (1)",
      "orders.ts#calculateTotal -> orders.ts#applyDiscount (1)",
    ];

    for (const expected of expectedCross1) {
      assert.ok(
        edgeSet1.has(expected),
        `Missing cross-level/sibling edge in orders expansion: ${expected}\nActual:\n${[...edgeSet1].join("\n")}`,
      );
    }

    // 2. Expand orders.ts#Cart (depth 2) alongside orders functions & utils.ts#<module> (depth 0)
    const visibleWithOrdersFns = [
      "main.ts#<module>",
      "report.ts#<module>",
      "utils.ts#<module>",
      "orders.ts#processOrder",
      "orders.ts#calculateTotal",
      "orders.ts#applyDiscount",
      "orders.ts#legacyDiscount",
    ].join(",");

    const cartExpanded = await fetchJson<ChildrenResponse>(
      `${baseUrl}/api/children/${encodeURIComponent("orders.ts#Cart")}?visible=${encodeURIComponent(visibleWithOrdersFns)}&expanded=${encodeURIComponent("orders.ts#<module>,orders.ts#Cart")}`,
    );

    const edgeSet2 = new Set(
      cartExpanded.edges.map((e) => `${e.from} -> ${e.to}`),
    );
    assert.ok(
      edgeSet2.has("orders.ts#Cart.total -> utils.ts#<module>"),
      `Missing depth-2 -> depth-0 cross-level edge orders.ts#Cart.total -> utils.ts#<module>`,
    );
    assert.ok(
      edgeSet2.has("orders.ts#processOrder -> orders.ts#Cart.addItem"),
      `Missing cross-level edge orders.ts#processOrder -> orders.ts#Cart.addItem`,
    );
    assert.ok(
      edgeSet2.has("orders.ts#calculateTotal -> orders.ts#Cart.total"),
      `Missing cross-level edge orders.ts#calculateTotal -> orders.ts#Cart.total`,
    );

    // 3. Expand report.ts#<module> and verify reference edge kind is preserved
    const reportExpanded = await fetchJson<ChildrenResponse>(
      `${baseUrl}/api/children/${encodeURIComponent("report.ts#<module>")}?visible=${encodeURIComponent("main.ts#<module>")}&expanded=${encodeURIComponent("report.ts#<module>")}`,
    );
    const logLineRef = reportExpanded.edges.find(
      (e) =>
        e.from === "report.ts#printReport" && e.to === "report.ts#logLine",
    );
    assert.ok(logLineRef, "Expected report.ts#printReport -> report.ts#logLine edge");
    assert.equal(logLineRef.kind, "reference");
    assert.ok(
      reportExpanded.edges.some(
        (e) =>
          e.from === "main.ts#<module>" && e.to === "report.ts#printReport",
      ),
      "Expected cross-level edge main.ts#<module> -> report.ts#printReport",
    );

    // 4. Verify search endpoint returns ancestors for tree/graph reveal
    const searchRes = await fetchJson<SearchResponse>(
      `${baseUrl}/api/search?q=process`,
    );
    const procHit = searchRes.results.find(
      (r) => r.node.id === "orders.ts#processOrder",
    );
    assert.ok(procHit, "Expected search for 'process' to return orders.ts#processOrder");
    assert.deepEqual(
      procHit.ancestors.map((a) => a.id),
      ["orders.ts#<module>"],
    );

    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });

    console.log("PASS: Cross-level edges & search tests passed on samples/ts-basic.");
  } finally {
    db.close();
    for (const suffix of ["", "-wal", "-shm"]) {
      const f = `${tmpDbPath}${suffix}`;
      if (fs.existsSync(f)) {
        fs.unlinkSync(f);
      }
    }
  }
}

void main();
