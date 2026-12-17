-- GV-09: history lookups by node key were a full table scan.
CREATE INDEX IF NOT EXISTS history_key_id ON history(key, id);
