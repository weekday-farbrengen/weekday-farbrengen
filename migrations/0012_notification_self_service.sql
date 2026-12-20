-- Store only a hash of the private self-service email-management token.
ALTER TABLE notifications ADD COLUMN manage_token_hash TEXT;
CREATE INDEX IF NOT EXISTS idx_notifications_manage_token ON notifications(manage_token_hash);

ALTER TABLE notifications ADD COLUMN manage_token_expires_at TEXT;
