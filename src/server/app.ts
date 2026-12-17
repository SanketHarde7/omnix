import fs from "node:fs";
import path from "node:path";
import express, { type Request, type Response } from "express";
import type Database from "better-sqlite3";
import {
  getChildren,
  getNeighbors,
  getNodeDetails,
  getRoots,
  searchNodes,
} from "../storage/queries.js";

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 1000;

function parseLimitOffset(
  req: Request,
  defaultLimit = DEFAULT_LIMIT,
): { limit: number; offset: number } {
  const rawLimit = Number(req.query.limit);
  const rawOffset = Number(req.query.offset);

  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(MAX_LIMIT, Math.floor(rawLimit))
      : defaultLimit;
  const offset =
    Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

  return { limit, offset };
}

function parseIdList(raw: unknown): string[] {
  if (typeof raw !== "string" || raw.trim() === "") {
    return [];
  }
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 400);
}

function getParamId(req: Request): string {
  const raw = req.params.id;
  return Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? "");
}

export function createApp(
  db: Database.Database,
  options?: { webDistDir?: string },
): express.Express {
  const app = express();

  app.use("/api", (_req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    next();
  });

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get("/api/roots", (req: Request, res: Response) => {
    const { limit, offset } = parseLimitOffset(req);
    const peerIds = parseIdList(req.query.visible ?? req.query.peers);
    const expandedIds = parseIdList(req.query.expanded);
    const result = getRoots(db, limit, offset, peerIds, expandedIds);
    res.json(result);
  });

  app.get("/api/children/:id", (req: Request, res: Response) => {
    const id = getParamId(req);
    const { limit, offset } = parseLimitOffset(req);
    const peerIds = parseIdList(req.query.visible ?? req.query.peers);
    const expandedIds = parseIdList(req.query.expanded);
    const result = getChildren(db, id, limit, offset, peerIds, expandedIds);
    if (!result) {
      res.status(404).json({ error: `Node not found: ${id}` });
      return;
    }
    res.json(result);
  });

  app.get("/api/node/:id", (req: Request, res: Response) => {
    const id = getParamId(req);
    const node = getNodeDetails(db, id);
    if (!node) {
      res.status(404).json({ error: `Node not found: ${id}` });
      return;
    }
    res.json({ ...node, truncated: false });
  });

  app.get("/api/node/:id/neighbors", (req: Request, res: Response) => {
    const id = getParamId(req);
    const { limit, offset } = parseLimitOffset(req);
    const dirParam = req.query.dir;

    if (dirParam === "callers" || dirParam === "callees") {
      const result = getNeighbors(db, id, dirParam, limit, offset);
      if (!result) {
        res.status(404).json({ error: `Node not found: ${id}` });
        return;
      }
      res.json(result);
      return;
    }

    if (dirParam !== undefined) {
      res
        .status(400)
        .json({ error: 'Query parameter "dir" must be "callers" or "callees"' });
      return;
    }

    const halfLimit = Math.max(1, Math.floor(limit / 2));
    const callers = getNeighbors(db, id, "callers", halfLimit, offset);
    if (!callers) {
      res.status(404).json({ error: `Node not found: ${id}` });
      return;
    }
    const callees = getNeighbors(db, id, "callees", limit - halfLimit, offset)!;

    res.json({
      node: callers.node,
      callers: callers.neighbors,
      callees: callees.neighbors,
      truncated: callers.truncated || callees.truncated,
    });
  });

  app.get("/api/search", (req: Request, res: Response) => {
    const q = typeof req.query.q === "string" ? req.query.q : "";
    const { limit } = parseLimitOffset(req, 50);
    const result = searchNodes(db, q, limit);
    res.json(result);
  });

  const webDistDir = options?.webDistDir;
  if (webDistDir && fs.existsSync(webDistDir)) {
    app.use(express.static(webDistDir));
    app.get("/{*path}", (req: Request, res: Response, next) => {
      if (req.path.startsWith("/api/")) {
        next();
        return;
      }
      res.sendFile(path.join(webDistDir, "index.html"));
    });
  }

  return app;
}
