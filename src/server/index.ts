import path from "node:path";
import { openDatabase } from "../storage/db.js";
import { createApp } from "./app.js";

export function startServer(
  dbPath = "omnix.db",
  port = Number(process.env.PORT ?? 3001),
): void {
  const resolvedDb = path.resolve(dbPath);
  const db = openDatabase(resolvedDb, { readonly: true });
  const webDistDir = path.resolve("web/dist");
  const app = createApp(db, { webDistDir });

  const server = app.listen(port, "127.0.0.1", () => {
    console.log(
      `Omnix server listening on http://127.0.0.1:${port} (db: ${resolvedDb})`,
    );
  });

  const shutdown = (): void => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() ===
    path.resolve(import.meta.filename).toLowerCase();

if (isDirectRun) {
  const dbArg = process.argv[2] ?? "omnix.db";
  const portArg = process.argv[3] ? Number(process.argv[3]) : undefined;
  startServer(dbArg, portArg);
}
