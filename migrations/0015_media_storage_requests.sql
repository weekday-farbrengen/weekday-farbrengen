-- User requests for admin-approved 2 GiB hosted-media storage increments.
-- This migration stores request metadata only; it does not grant capacity by itself.

CREATE TABLE media_storage_requests (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  requested_bytes INTEGER NOT NULL DEFAULT 2147483648
    CHECK (requested_bytes = 2147483648),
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

CREATE INDEX idx_media_storage_requests_status_created
  ON media_storage_requests(status, created_at);
CREATE INDEX idx_media_storage_requests_account_created
  ON media_storage_requests(account_id, created_at DESC);

CREATE UNIQUE INDEX idx_media_storage_requests_one_pending_per_account
  ON media_storage_requests(account_id) WHERE status = 'pending';
