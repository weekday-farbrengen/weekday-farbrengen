-- Optional future start time for paid livestreams. The host still joins and starts manually.
ALTER TABLE live_broadcasts ADD COLUMN scheduled_start_at TEXT
  CHECK (scheduled_start_at IS NULL OR (
    length(scheduled_start_at) = 24 AND
    substr(scheduled_start_at, 11, 1) = 'T' AND
    substr(scheduled_start_at, 20, 1) = '.' AND
    substr(scheduled_start_at, 24, 1) = 'Z'
  ));

CREATE INDEX idx_live_broadcasts_scheduled_public
  ON live_broadcasts(visibility, status, initial_payment_status, scheduled_start_at);
