import fs from "node:fs";
import path from "node:path";
import type { EdgeKind, Graph } from "../src/core/types.js";

interface ExpectedCall {
  caller: string;
  callee: string;
  kind: EdgeKind;
}

function toNodeId(expectedRef: string): string {
  const colonIdx = expectedRef.indexOf(":");
  if (colonIdx === -1) {
    return expectedRef;
  }
  return `${expectedRef.slice(0, colonIdx)}#${expectedRef.slice(colonIdx + 1)}`;
}

function edgeKey(from: string, to: string, kind: EdgeKind): string {
  return `${from} -> ${to} [${kind}]`;
}

function main(): void {
  const graphPath = path.resolve(process.argv[2] ?? "graph.json");
  const expectedPath = path.resolve(
    process.argv[3] ?? "samples/ts-basic/expected-calls.json",
  );

  const graph = JSON.parse(fs.readFileSync(graphPath, "utf8")) as Graph;
  const expectedCalls = JSON.parse(
    fs.readFileSync(expectedPath, "utf8"),
  ) as ExpectedCall[];

  const actualEdgeSet = new Set(
    graph.edges.map((edge) => edgeKey(edge.from, edge.to, edge.kind)),
  );
  const expectedEdgeSet = new Set(
    expectedCalls.map((call) =>
      edgeKey(toNodeId(call.caller), toNodeId(call.callee), call.kind),
    ),
  );

  const missing = [...expectedEdgeSet].filter((e) => !actualEdgeSet.has(e));
  const extra = [...actualEdgeSet].filter((e) => !expectedEdgeSet.has(e));

  console.log(`Missing edges (${missing.length}):`);
  for (const edge of missing) {
    console.log(`  - ${edge}`);
  }

  console.log(`Extra edges (${extra.length}):`);
  for (const edge of extra) {
    console.log(`  + ${edge}`);
  }

  const deadNodes = graph.nodes.filter((n) => n.extra?.dead === true);
  const legacyNode = graph.nodes.find((n) => n.name === "legacyDiscount");
  const isLegacyDead = legacyNode?.extra?.dead === true;

  console.log(
    `Dead nodes (${deadNodes.length}): ${deadNodes.map((n) => n.id).join(", ") || "none"}`,
  );
  console.log(`legacyDiscount marked dead: ${isLegacyDead}`);

  if (missing.length > 0 || extra.length > 0 || !isLegacyDead) {
    process.exit(1);
  }
}

main();
