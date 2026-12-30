CREATE TABLE IF NOT EXISTS update_queue (
  id TEXT PRIMARY KEY,
  text_id TEXT,
  reason TEXT,
  queued_at TEXT NOT NULL
);
