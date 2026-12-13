CREATE INDEX IF NOT EXISTS sources_added ON sources(added);
CREATE INDEX IF NOT EXISTS sources_sid ON sources(source_id);
CREATE INDEX IF NOT EXISTS sources_title ON sources(lower(title));
CREATE INDEX IF NOT EXISTS nodes_type ON nodes(type);
DELETE FROM nodes_fts;
INSERT INTO nodes_fts (rowid, key, type, text, graph) SELECT rowid, key, type, text, graph FROM nodes WHERE type != 'stub' AND text != '';
INSERT INTO state (k, v, updated, by) SELECT 'touched:' || COALESCE(by, 'unknown'), MAX(at), MAX(at), by FROM events GROUP BY by ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated = excluded.updated;
DELETE FROM state WHERE k = 'cache:graphs';
