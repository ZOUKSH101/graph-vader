-- Graph Vader schema (Cloudflare D1 / SQLite). Safe to re-run.

-- One concept = one node. key is "<graph>/<slug>", chosen by the model that pushes it.
CREATE TABLE IF NOT EXISTS nodes (
  key       TEXT PRIMARY KEY,
  graph     TEXT NOT NULL,          -- topic graph, e.g. "math101/lecture-3" or "q3-launch"
  type      TEXT NOT NULL,          -- free-form: decision, formula, question, slip, term, ...
  text      TEXT NOT NULL DEFAULT '',
  ver       INTEGER NOT NULL DEFAULT 1,
  community INTEGER,                -- set by the nightly graphify clustering job
  created   TEXT NOT NULL,
  updated   TEXT NOT NULL,
  by        TEXT
);
CREATE INDEX IF NOT EXISTS nodes_graph ON nodes(graph);

-- Where a node came from. A second source for the same concept adds a row here, not a new node.
CREATE TABLE IF NOT EXISTS sources (
  key       TEXT NOT NULL,
  source_id TEXT NOT NULL,          -- canvas file id, drive id, url, or a chat-chosen id
  title     TEXT,
  pages     TEXT,
  added     TEXT NOT NULL,
  PRIMARY KEY (key, source_id)
);

CREATE TABLE IF NOT EXISTS edges (
  a   TEXT NOT NULL,
  b   TEXT NOT NULL,
  rel TEXT NOT NULL DEFAULT 'links',
  PRIMARY KEY (a, b)
);
CREATE INDEX IF NOT EXISTS edges_b ON edges(b);

-- Every amend keeps the old text, so corrections never pile up as duplicates.
CREATE TABLE IF NOT EXISTS history (
  id  INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,
  old TEXT,
  new TEXT,
  why TEXT,
  by  TEXT,
  at  TEXT NOT NULL
);

-- Full-text index kept in sync by the worker (delete + insert on every write).
CREATE VIRTUAL TABLE IF NOT EXISTS nodes_fts USING fts5(key, type, text, graph, tokenize = 'porter unicode61');

-- Ledger: one row per processed source, keyed by id, with a content hash so nothing is processed twice.
CREATE TABLE IF NOT EXISTS ledger (
  source_id TEXT PRIMARY KEY,
  title     TEXT,
  hash      TEXT,
  status    TEXT NOT NULL,          -- extracted | pushed | failed
  items     INTEGER NOT NULL DEFAULT 0,
  updated   TEXT NOT NULL,
  by        TEXT
);
CREATE INDEX IF NOT EXISTS ledger_hash ON ledger(hash);

-- Jobs that cost something (Gemini runs, new graphs) wait here for approval.
CREATE TABLE IF NOT EXISTS jobs (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL,       -- gemini_extract | new_graph
  graph        TEXT,
  title        TEXT,
  source       TEXT,                -- JSON: { id, title, url?, canvas_file_id?, pages? }
  note         TEXT,
  status       TEXT NOT NULL,       -- pending | running | done | failed | skipped
  snooze_until TEXT,
  requested_by TEXT,
  created      TEXT NOT NULL,
  updated      TEXT NOT NULL,
  result       TEXT
);
CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status);

-- Small key/value state shared by every surface: limits, deadlines, last brief, study state.
CREATE TABLE IF NOT EXISTS state (
  k       TEXT PRIMARY KEY,
  v       TEXT,
  updated TEXT NOT NULL,
  by      TEXT
);

-- Who touched what, so every surface can see the last activity.
CREATE TABLE IF NOT EXISTS events (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      TEXT NOT NULL,
  by      TEXT,
  tool    TEXT NOT NULL,
  summary TEXT
);
CREATE INDEX IF NOT EXISTS events_at ON events(at);

-- Indexes added after a read audit (D1 bills rows read): brief "Added", source lookups, type filters.
CREATE INDEX IF NOT EXISTS sources_added ON sources(added);
CREATE INDEX IF NOT EXISTS sources_sid ON sources(source_id);
CREATE INDEX IF NOT EXISTS sources_title ON sources(lower(title));
CREATE INDEX IF NOT EXISTS nodes_type ON nodes(type);
-- History lookups by node (query, amend, slip counts) without scanning the whole table.
CREATE INDEX IF NOT EXISTS history_key_id ON history(key, id);
