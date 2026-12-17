ALTER TABLE circles ADD COLUMN event_type TEXT NOT NULL DEFAULT 'series';
ALTER TABLE circles ADD COLUMN end_date TEXT;
ALTER TABLE circles ADD COLUMN end_time TEXT;
ALTER TABLE circles ADD COLUMN host_token_hash TEXT;
ALTER TABLE join_requests ADD COLUMN email TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS circle_change_requests (
  id TEXT PRIMARY KEY,
  circle_id TEXT NOT NULL REFERENCES circles(id),
  changes_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  created_at TEXT NOT NULL,
  reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_circle_change_requests_status ON circle_change_requests(status,created_at);
