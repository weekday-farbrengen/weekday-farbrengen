-- Private hosted-media metadata and upload quota reservations.
-- This migration stores metadata only. Recording bytes remain in a private object store.
-- Do not issue upload credentials until the Worker validates ownership, quota, and object scope.

CREATE TABLE media_items (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  object_key TEXT NOT NULL UNIQUE
    CHECK (length(object_key) BETWEEN 16 AND 512)
    CHECK (instr(object_key, '..') = 0),
  display_name TEXT NOT NULL
    CHECK (length(trim(display_name)) BETWEEN 1 AND 180),
  content_type TEXT NOT NULL
    CHECK (length(content_type) BETWEEN 3 AND 128),
  size_bytes INTEGER NOT NULL DEFAULT 0
    CHECK (typeof(size_bytes) = 'integer' AND size_bytes BETWEEN 0 AND 9007199254740991),
  sha256 TEXT
    CHECK (sha256 IS NULL OR (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*')),
  visibility TEXT NOT NULL DEFAULT 'private'
    CHECK (visibility IN ('private', 'public')),
  status TEXT NOT NULL DEFAULT 'uploading'
    CHECK (status IN ('uploading', 'ready', 'deleting', 'deleted', 'quarantined')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  deleted_at TEXT,
  UNIQUE (id, account_id),
  CHECK (status <> 'ready' OR (size_bytes > 0 AND sha256 IS NOT NULL AND completed_at IS NOT NULL)),
  CHECK (visibility <> 'public' OR status = 'ready')
);

CREATE INDEX idx_media_items_account_status_created
  ON media_items(account_id, status, created_at DESC);
CREATE INDEX idx_media_items_account_visibility
  ON media_items(account_id, visibility, status);

CREATE TABLE media_upload_reservations (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  media_item_id TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL
    CHECK (length(idempotency_key) BETWEEN 16 AND 128),
  reserved_bytes INTEGER NOT NULL
    CHECK (typeof(reserved_bytes) = 'integer' AND reserved_bytes BETWEEN 1 AND 9007199254740991),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed', 'expired', 'cancelled', 'failed')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  FOREIGN KEY (media_item_id, account_id)
    REFERENCES media_items(id, account_id) ON DELETE CASCADE,
  UNIQUE (account_id, idempotency_key),
  CHECK (expires_at > created_at),
  CHECK (status <> 'completed' OR completed_at IS NOT NULL)
);

CREATE INDEX idx_media_upload_reservations_account_status_expiry
  ON media_upload_reservations(account_id, status, expires_at);
CREATE INDEX idx_media_upload_reservations_expiry
  ON media_upload_reservations(status, expires_at);

CREATE TABLE media_audit_log (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT REFERENCES media_accounts(id) ON DELETE SET NULL,
  actor_type TEXT NOT NULL
    CHECK (actor_type IN ('account', 'admin', 'system')),
  actor_id TEXT,
  action TEXT NOT NULL
    CHECK (length(trim(action)) BETWEEN 1 AND 100),
  target_type TEXT NOT NULL
    CHECK (length(trim(target_type)) BETWEEN 1 AND 60),
  target_id TEXT,
  outcome TEXT NOT NULL
    CHECK (outcome IN ('success', 'denied', 'failure')),
  request_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}'
    CHECK (length(metadata_json) <= 2000)
    CHECK (json_valid(metadata_json) AND json_type(metadata_json) = 'object'),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_media_audit_log_account_created
  ON media_audit_log(account_id, created_at DESC);
CREATE INDEX idx_media_audit_log_target_created
  ON media_audit_log(target_type, target_id, created_at DESC);
