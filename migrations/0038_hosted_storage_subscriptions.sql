-- Hosted-storage subscriptions are separate from livestream billing.
-- Stripe stores payment methods and card data; D1 stores only provider references,
-- customer consent snapshots, subscription state, idempotent event IDs, and archive metadata.

CREATE TABLE media_storage_billing_customers (
  account_id TEXT PRIMARY KEY NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  stripe_customer_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE media_storage_subscriptions (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  stripe_subscription_id TEXT UNIQUE,
  checkout_session_id TEXT UNIQUE,
  stripe_price_id TEXT NOT NULL,
  storage_blocks INTEGER NOT NULL CHECK (storage_blocks >= 1),
  allocated_bytes INTEGER NOT NULL CHECK (allocated_bytes = storage_blocks * 2000000000),
  unit_amount_cents INTEGER NOT NULL CHECK (unit_amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency = 'usd'),
  interval TEXT NOT NULL DEFAULT 'month' CHECK (interval = 'month'),
  status TEXT NOT NULL CHECK (status IN (
    'checkout_pending','incomplete','trialing','active','past_due','unpaid',
    'paused','cancel_pending','canceled','incomplete_expired'
  )),
  current_period_start TEXT,
  current_period_end TEXT,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0 CHECK (cancel_at_period_end IN (0,1)),
  cancel_requested_at TEXT,
  canceled_at TEXT,
  grace_started_at TEXT,
  grace_until TEXT,
  last_invoice_id TEXT,
  last_payment_status TEXT,
  pending_storage_blocks INTEGER CHECK (pending_storage_blocks IS NULL OR pending_storage_blocks >= 1),
  pending_allocated_bytes INTEGER CHECK (pending_allocated_bytes IS NULL OR pending_allocated_bytes = pending_storage_blocks * 2000000000),
  pending_unit_amount_cents INTEGER CHECK (pending_unit_amount_cents IS NULL OR pending_unit_amount_cents > 0),
  pending_consent_id TEXT,
  pending_effective_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((grace_started_at IS NULL AND grace_until IS NULL) OR
         (grace_started_at IS NOT NULL AND grace_until > grace_started_at))
);

CREATE UNIQUE INDEX idx_media_storage_one_live_subscription
  ON media_storage_subscriptions(account_id)
  WHERE status IN ('checkout_pending','incomplete','trialing','active','past_due','unpaid','paused','cancel_pending');

CREATE INDEX idx_media_storage_subscriptions_status_period
  ON media_storage_subscriptions(status, current_period_end);

CREATE TABLE media_storage_billing_consents (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  stripe_customer_id TEXT NOT NULL,
  stripe_price_id TEXT NOT NULL,
  storage_blocks INTEGER NOT NULL CHECK (storage_blocks >= 1),
  allocated_bytes INTEGER NOT NULL CHECK (allocated_bytes = storage_blocks * 2000000000),
  unit_amount_cents INTEGER NOT NULL CHECK (unit_amount_cents > 0),
  total_amount_cents INTEGER NOT NULL CHECK (total_amount_cents = unit_amount_cents * storage_blocks),
  currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency = 'usd'),
  billing_interval TEXT NOT NULL DEFAULT 'month' CHECK (billing_interval = 'month'),
  consent_version TEXT NOT NULL,
  accepted_at TEXT NOT NULL,
  checkout_session_id TEXT UNIQUE,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_media_storage_consents_account
  ON media_storage_billing_consents(account_id, accepted_at DESC);

CREATE TABLE media_storage_billing_events (
  stripe_event_id TEXT PRIMARY KEY NOT NULL,
  event_type TEXT NOT NULL,
  object_id TEXT,
  processing_status TEXT NOT NULL DEFAULT 'received'
    CHECK (processing_status IN ('received','processing','processed','ignored','retry')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  received_at TEXT NOT NULL,
  processing_started_at TEXT,
  processed_at TEXT,
  last_error_code TEXT
);

CREATE INDEX idx_media_storage_billing_events_status
  ON media_storage_billing_events(processing_status, received_at);

CREATE TABLE media_archive_jobs (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  subscription_id TEXT REFERENCES media_storage_subscriptions(id) ON DELETE SET NULL,
  grace_started_at TEXT NOT NULL,
  grace_until TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'scheduled','copying','verifying','verified','deleting_active',
    'completed','blocked','failed','superseded'
  )),
  started_at TEXT,
  verified_at TEXT,
  completed_at TEXT,
  cancellation_notice_at TEXT,
  day88_notice_at TEXT,
  day89_notice_at TEXT,
  day90_notice_at TEXT,
  last_error_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(account_id, grace_started_at),
  CHECK (grace_until > grace_started_at)
);

CREATE INDEX idx_media_archive_jobs_due
  ON media_archive_jobs(status, grace_until);

CREATE INDEX idx_media_archive_jobs_subscription
  ON media_archive_jobs(subscription_id);

CREATE TABLE media_archive_objects (
  id TEXT PRIMARY KEY NOT NULL,
  job_id TEXT NOT NULL REFERENCES media_archive_jobs(id) ON DELETE CASCADE,
  media_item_id TEXT NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
  source_object_key TEXT NOT NULL,
  archive_object_key TEXT NOT NULL UNIQUE,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  source_etag TEXT,
  archive_etag TEXT,
  checksum_sha256 TEXT,
  copy_offset INTEGER NOT NULL DEFAULT 0 CHECK (copy_offset >= 0),
  archive_upload_id TEXT,
  copy_parts_json TEXT,
  verification_offset INTEGER NOT NULL DEFAULT 0 CHECK (verification_offset >= 0),
  verification_state_json TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending','copied','verified','delete_pending','deleted','failed')),
  copied_at TEXT,
  verified_at TEXT,
  deleted_at TEXT,
  last_error_code TEXT,
  UNIQUE(job_id, media_item_id)
);

CREATE INDEX idx_media_archive_objects_job_status
  ON media_archive_objects(job_id, status);
