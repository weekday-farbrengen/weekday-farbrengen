-- In-website livestream sessions and payment audit metadata.
-- No payment credentials, provider secrets, stream keys, or media bytes are stored here.

CREATE TABLE live_broadcasts (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  circle_id TEXT REFERENCES circles(id) ON DELETE RESTRICT,
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
  recording_choice TEXT NOT NULL CHECK (recording_choice IN ('none', 'private', 'public')),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'awaiting_payment', 'ready', 'live', 'ending', 'ended', 'failed', 'cancelled', 'expired')),
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 128),
  draft_expires_at TEXT NOT NULL,
  max_duration_ms INTEGER NOT NULL
    CHECK (typeof(max_duration_ms) = 'integer' AND max_duration_ms BETWEEN 1800000 AND 43200000 AND max_duration_ms % 1800000 = 0),
  started_at TEXT,
  ended_at TEXT,
  hard_deadline_at TEXT,
  initial_payment_cents INTEGER NOT NULL DEFAULT 250 CHECK (initial_payment_cents = 250),
  maximum_charge_cents INTEGER NOT NULL
    CHECK (typeof(maximum_charge_cents) = 'integer' AND maximum_charge_cents = ((max_duration_ms + 1799999) / 1800000) * 250),
  billing_consent_version TEXT NOT NULL,
  billing_consent_at TEXT NOT NULL,
  payment_provider TEXT,
  provider_customer_ref TEXT,
  realtimekit_meeting_id TEXT UNIQUE,
  realtimekit_host_participant_id TEXT,
  mux_live_stream_id TEXT UNIQUE,
  mux_playback_id TEXT UNIQUE,
  mux_playback_policy TEXT CHECK (mux_playback_policy IS NULL OR mux_playback_policy IN ('public', 'signed')),
  mux_asset_id TEXT UNIQUE,
  mux_asset_cleanup_status TEXT NOT NULL DEFAULT 'pending' CHECK (mux_asset_cleanup_status IN ('pending', 'deleted')),
  initial_payment_ref TEXT,
  final_payment_ref TEXT,
  private_link_token_hash TEXT UNIQUE
    CHECK (private_link_token_hash IS NULL OR (length(private_link_token_hash) = 64 AND private_link_token_hash NOT GLOB '*[^0-9a-f]*')),
  recording_media_item_id TEXT,
  recording_import_status TEXT NOT NULL DEFAULT 'not_required'
    CHECK (recording_import_status IN ('not_required', 'pending', 'importing', 'ready', 'failed')),
  recording_import_attempts INTEGER NOT NULL DEFAULT 0
    CHECK (typeof(recording_import_attempts) = 'integer' AND recording_import_attempts BETWEEN 0 AND 1000),
  recording_import_lease_until TEXT,
  recording_import_error_code TEXT
    CHECK (recording_import_error_code IS NULL OR length(recording_import_error_code) BETWEEN 1 AND 64),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (recording_media_item_id, account_id)
    REFERENCES media_items(id, account_id) ON DELETE RESTRICT,
  CHECK (visibility <> 'public' OR circle_id IS NOT NULL),
  CHECK (visibility <> 'private' OR status NOT IN ('ready', 'live', 'ending', 'ended') OR private_link_token_hash IS NOT NULL),
  CHECK ((status IN ('live', 'ending', 'ended') AND started_at IS NOT NULL AND hard_deadline_at IS NOT NULL) OR status NOT IN ('live', 'ending', 'ended')),
  CHECK (ended_at IS NULL OR started_at IS NOT NULL),
  CHECK (status <> 'ended' OR ended_at IS NOT NULL),
  CHECK (started_at IS NULL OR hard_deadline_at IS NULL OR hard_deadline_at > started_at),
  CHECK (status <> 'ended' OR recording_choice = 'none' OR recording_media_item_id IS NOT NULL),
  CHECK (recording_choice <> 'none' OR recording_import_status = 'not_required'),
  CHECK (recording_import_status <> 'ready' OR recording_media_item_id IS NOT NULL),
  CHECK (status NOT IN ('ready', 'live', 'ending', 'ended') OR (payment_provider IS NOT NULL AND initial_payment_ref IS NOT NULL)),
  CHECK (status NOT IN ('ready', 'live', 'ending', 'ended') OR (realtimekit_meeting_id IS NOT NULL AND realtimekit_host_participant_id IS NOT NULL AND mux_live_stream_id IS NOT NULL AND mux_playback_id IS NOT NULL AND mux_playback_policy IS NOT NULL)),
  CHECK ((mux_playback_id IS NULL AND mux_playback_policy IS NULL) OR (mux_playback_id IS NOT NULL AND mux_playback_policy IS NOT NULL)),
  CHECK (mux_playback_policy IS NULL OR (visibility = 'public' AND mux_playback_policy = 'public') OR (visibility = 'private' AND mux_playback_policy = 'signed')),
  CHECK (visibility <> 'public' OR status NOT IN ('ready', 'live', 'ending', 'ended') OR mux_playback_policy = 'public'),
  CHECK (visibility <> 'private' OR status NOT IN ('ready', 'live', 'ending', 'ended') OR mux_playback_policy = 'signed'),
  CHECK (draft_expires_at > created_at),
  UNIQUE (id, account_id),
  UNIQUE (account_id, idempotency_key)
);

-- The recording reference must belong to the same media account as the broadcast.
-- Migration 0014 already provides UNIQUE(id, account_id) for this composite FK.
CREATE INDEX idx_live_broadcasts_draft_expiry
  ON live_broadcasts(status, draft_expires_at);
CREATE INDEX idx_live_broadcasts_public_status
  ON live_broadcasts(visibility, status, created_at DESC);
CREATE INDEX idx_live_broadcasts_account_status
  ON live_broadcasts(account_id, status, created_at DESC);
CREATE INDEX idx_live_broadcasts_circle_status
  ON live_broadcasts(circle_id, status, created_at DESC);
CREATE INDEX idx_live_broadcasts_deadline
  ON live_broadcasts(status, hard_deadline_at);
CREATE INDEX idx_live_broadcasts_recording_import
  ON live_broadcasts(recording_import_status, recording_import_lease_until, updated_at);

CREATE TABLE live_broadcast_storage_reservations (
  id TEXT PRIMARY KEY NOT NULL,
  broadcast_id TEXT NOT NULL UNIQUE,
  account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  reserved_bytes INTEGER NOT NULL
    CHECK (typeof(reserved_bytes) = 'integer' AND reserved_bytes BETWEEN 1 AND 9007199254740991),
  actual_bytes INTEGER
    CHECK (actual_bytes IS NULL OR (typeof(actual_bytes) = 'integer' AND actual_bytes BETWEEN 0 AND 9007199254740991)),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed', 'released', 'failed')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  FOREIGN KEY (broadcast_id, account_id)
    REFERENCES live_broadcasts(id, account_id) ON DELETE CASCADE,
  CHECK (expires_at > created_at),
  CHECK (status <> 'completed' OR (actual_bytes IS NOT NULL AND actual_bytes <= reserved_bytes AND completed_at IS NOT NULL))
);

CREATE INDEX idx_live_broadcast_storage_reservations_account_status_expiry
  ON live_broadcast_storage_reservations(account_id, status, expires_at);

CREATE TABLE live_broadcast_payment_events (
  id TEXT PRIMARY KEY NOT NULL,
  broadcast_id TEXT NOT NULL REFERENCES live_broadcasts(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (length(trim(event_type)) BETWEEN 1 AND 100),
  payment_reference TEXT,
  amount_cents INTEGER CHECK (amount_cents IS NULL OR (typeof(amount_cents) = 'integer' AND amount_cents >= 0)),
  status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed', 'refunded', 'pending')),
  created_at TEXT NOT NULL,
  processed_at TEXT,
  UNIQUE (provider, provider_event_id)
);

CREATE INDEX idx_live_broadcast_payment_events_broadcast
  ON live_broadcast_payment_events(broadcast_id, created_at);
