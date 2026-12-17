import fs from "node:fs";
import path from "node:path";
import { TypeScriptAdapter } from "./adapters/typescript.js";
import { startServer } from "./server/index.js";
import { ingestToFile } from "./storage/ingest.js";

function printUsage(): void {
  console.error(
    [
      "Usage:",
      "  tsx src/cli.ts ingest <target-dir> [--db <omnix.db>] [--json [graph.json]]",
      "  tsx src/cli.ts serve [omnix.db] [port]",
      "  tsx src/cli.ts <target-dir> [graph.json]",
    ].join("\n"),
  );
}

function assertDirectory(dirPath: string): string {
  const resolved = path.resolve(dirPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    console.error(`Target directory does not exist: ${resolved}`);
    process.exit(1);
  }
  return resolved;
}

function runIngest(args: readonly string[]): void {
  const targetArg = args[0];
  if (!targetArg) {
    printUsage();
    process.exit(1);
  }

  const targetDir = assertDirectory(targetArg);
  let dbPath = "omnix.db";
  let jsonOut: string | undefined;

  for (let i = 1; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--db" && args[i + 1]) {
      dbPath = args[++i]!;
    } else if (arg === "--json") {
      const next = args[i + 1];
      if (next && !next.startsWith("--")) {
        jsonOut = next;
        i++;
      } else {
        jsonOut = "graph.json";
      }
    } else if (!arg.startsWith("--") && dbPath === "omnix.db") {
      dbPath = arg;
    }
  }

  const adapter = new TypeScriptAdapter();
  const graph = adapter.analyze(targetDir);

  const resolvedDb = path.resolve(dbPath);
  const stats = ingestToFile(resolvedDb, graph);
  console.log(
    `Ingested into ${resolvedDb} (${stats.nodeCount} nodes, ${stats.edgeCount} edges, ${stats.aggEdgeCount} agg_edges)`,
  );

  if (jsonOut) {
    const resolvedJson = path.resolve(jsonOut);
    fs.writeFileSync(resolvedJson, JSON.stringify(graph, null, 2) + "\n", "utf8");
    console.log(
      `Wrote ${resolvedJson} (${graph.nodes.length} nodes, ${graph.edges.length} edges)`,
    );
  }
}

function main(): void {
  const cmd = process.argv[2];
  if (!cmd) {
    printUsage();
    process.exit(1);
  }

  if (cmd === "ingest") {
    runIngest(process.argv.slice(3));
    return;
  }

  if (cmd === "serve") {
    const dbArg = process.argv[3] ?? "omnix.db";
    const portArg = process.argv[4] ? Number(process.argv[4]) : undefined;
    startServer(dbArg, portArg);
    return;
  }

  const targetDir = assertDirectory(cmd);
  const outFile = path.resolve(process.argv[3] ?? "graph.json");
  const adapter = new TypeScriptAdapter();
  const graph = adapter.analyze(targetDir);

  fs.writeFileSync(outFile, JSON.stringify(graph, null, 2) + "\n", "utf8");
  console.log(
    `Wrote ${outFile} (${graph.nodes.length} nodes, ${graph.edges.length} edges)`,
  );
}

main();
