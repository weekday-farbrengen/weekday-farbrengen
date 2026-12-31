-- Snapshot the grant approval boundary included in each paid storage allocation.
-- Grants approved after this point require explicit customer consent before
-- increasing recurring subscription quantity.

ALTER TABLE media_storage_subscriptions
  ADD COLUMN grant_snapshot_at TEXT;

ALTER TABLE media_storage_subscriptions
  ADD COLUMN pending_grant_snapshot_at TEXT;

-- Existing subscription quotes included grants that existed at creation.
UPDATE media_storage_subscriptions
SET grant_snapshot_at = created_at
WHERE grant_snapshot_at IS NULL;
