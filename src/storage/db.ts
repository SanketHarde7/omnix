import Database from "better-sqlite3";

export function openDatabase(
  dbPath: string,
  options?: { readonly?: boolean },
): Database.Database {
  const db = new Database(dbPath, {
    readonly: options?.readonly ?? false,
  });

  if (!options?.readonly) {
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
  }
  db.pragma("temp_store = MEMORY");

  return db;
}

export function resetSchema(db: Database.Database): void {
  db.exec(`
    DROP TABLE IF EXISTS nodes_fts;
    DROP TABLE IF EXISTS agg_edges;
    DROP TABLE IF EXISTS edges;
    DROP TABLE IF EXISTS nodes;

    CREATE TABLE nodes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      file TEXT NOT NULL,
      line INTEGER NOT NULL,
      parent_id TEXT,
      dead INTEGER NOT NULL DEFAULT 0,
      extra_json TEXT
    );

    CREATE TABLE edges (
      from_id TEXT NOT NULL,
      to_id TEXT NOT NULL,
      kind TEXT NOT NULL
    );

    CREATE TABLE agg_edges (
      from_id TEXT NOT NULL,
      to_id TEXT NOT NULL,
      count INTEGER NOT NULL,
      PRIMARY KEY (from_id, to_id)
    );

    CREATE VIRTUAL TABLE nodes_fts USING fts5(
      name,
      content='nodes',
      content_rowid='rowid',
      tokenize='trigram'
    );
  `);
}

export function createIndexes(db: Database.Database): void {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_nodes_parent_id ON nodes(parent_id, kind, name, id);
    CREATE INDEX IF NOT EXISTS idx_nodes_id_parent ON nodes(id, parent_id);
    CREATE INDEX IF NOT EXISTS idx_nodes_name_nocase ON nodes(name COLLATE NOCASE, kind, id);
    CREATE INDEX IF NOT EXISTS idx_edges_from_id ON edges(from_id, to_id, kind);
    CREATE INDEX IF NOT EXISTS idx_edges_to_id ON edges(to_id, from_id, kind);
    CREATE INDEX IF NOT EXISTS idx_agg_edges_to_id ON agg_edges(to_id);
  `);
}

export function rebuildSearchIndex(db: Database.Database): void {
  db.exec(`INSERT INTO nodes_fts(nodes_fts) VALUES ('rebuild');`);
}
