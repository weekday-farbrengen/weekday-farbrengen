CREATE TABLE IF NOT EXISTS admin_notifications (
 id TEXT PRIMARY KEY,
 type TEXT NOT NULL,
 title TEXT NOT NULL,
 details TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL,
 read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_notifications_created ON admin_notifications(created_at DESC);
