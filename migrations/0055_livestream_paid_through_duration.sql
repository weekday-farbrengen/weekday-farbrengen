-- The selected max_duration_ms is the host's pre-authorized ceiling.
-- The initial $2.50 payment covers only the first 30 minutes; extensions advance
-- paid_through_ms without increasing the pre-authorized maximum.
ALTER TABLE live_broadcasts
  ADD COLUMN paid_through_ms INTEGER NOT NULL DEFAULT 1800000
  CHECK (typeof(paid_through_ms)='integer' AND paid_through_ms BETWEEN 1800000 AND 43200000 AND paid_through_ms % 1800000 = 0);

-- Preserve the existing deadline for broadcasts already provisioned or started.
UPDATE live_broadcasts
SET paid_through_ms=max_duration_ms
WHERE started_at IS NOT NULL OR hard_deadline_at IS NOT NULL;

-- A prepared but not-yet-started broadcast still has only its initial 30-minute
-- payment. Its Mux activation webhook establishes the deadline from actual start.
UPDATE live_broadcasts
SET paid_through_ms=1800000
WHERE status='ready' AND started_at IS NULL;
