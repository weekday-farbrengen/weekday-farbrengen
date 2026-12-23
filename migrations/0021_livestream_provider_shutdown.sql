-- Track provider shutdown independently from broadcast billing status.
-- An unstarted broadcast is failed immediately (so it cannot become billable),
-- but its upfront refund waits until both external providers confirm shutdown.
ALTER TABLE live_broadcasts ADD COLUMN provider_shutdown_status TEXT NOT NULL DEFAULT 'not_required'
  CHECK (provider_shutdown_status IN ('not_required','pending','succeeded'));

CREATE INDEX idx_live_broadcasts_provider_shutdown
  ON live_broadcasts(status,provider_shutdown_status,started_at);
