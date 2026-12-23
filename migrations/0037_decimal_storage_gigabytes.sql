-- Standardize hosted-media capacity to decimal gigabytes.
-- 1 GB = 1,000,000,000 bytes. Existing 2 GiB grants/requests become 2 GB.
-- This reduces the recorded allowance; existing media is never deleted by this migration.

UPDATE media_storage_grants
SET bytes = 2000000000
WHERE bytes = 2147483648;

CREATE TABLE media_storage_requests_decimal (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  requested_bytes INTEGER NOT NULL DEFAULT 2000000000
    CHECK (requested_bytes = 2000000000),
  reason TEXT NOT NULL
    CHECK (length(trim(reason)) BETWEEN 10 AND 500),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at TEXT NOT NULL,
  reviewed_at TEXT,
  reviewed_by TEXT,
  CHECK ((status = 'pending' AND reviewed_at IS NULL AND reviewed_by IS NULL) OR
         (status <> 'pending' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL))
);

INSERT INTO media_storage_requests_decimal
  (id, account_id, requested_bytes, reason, status, created_at, reviewed_at, reviewed_by)
SELECT id, account_id, 2000000000, reason, status, created_at, reviewed_at, reviewed_by
FROM media_storage_requests;

DROP TABLE media_storage_requests;
ALTER TABLE media_storage_requests_decimal RENAME TO media_storage_requests;

CREATE INDEX idx_media_storage_requests_status_created
  ON media_storage_requests(status, created_at);
CREATE INDEX idx_media_storage_requests_account_created
  ON media_storage_requests(account_id, created_at DESC);
CREATE UNIQUE INDEX idx_media_storage_requests_one_pending_per_account
  ON media_storage_requests(account_id) WHERE status = 'pending';
