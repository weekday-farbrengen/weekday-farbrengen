-- Explicit, admin-reviewed publishing of public hosted videos to the official channel.
-- OAuth refresh tokens and resumable upload URLs are encrypted before storage.
CREATE TABLE youtube_oauth_states (
  state_hash TEXT PRIMARY KEY CHECK (length(state_hash) = 64),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE youtube_channel_connection (
  id TEXT PRIMARY KEY CHECK (id = 'primary'),
  channel_id TEXT NOT NULL,
  channel_title TEXT NOT NULL,
  refresh_token_ciphertext TEXT NOT NULL,
  refresh_token_iv TEXT NOT NULL,
  access_token_ciphertext TEXT,
  access_token_iv TEXT,
  access_token_expires_at TEXT,
  connected_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE youtube_user_playlists (
  account_id TEXT PRIMARY KEY REFERENCES media_accounts(id) ON DELETE CASCADE,
  playlist_id TEXT UNIQUE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 100),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE youtube_publications (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  media_item_id TEXT NOT NULL UNIQUE REFERENCES media_items(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN (
    'pending_review','rejected','approved','uploading','adding_to_playlist',
    'published','failed','cancelled'
  )),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  playlist_title TEXT NOT NULL CHECK (length(playlist_title) BETWEEN 3 AND 100),
  youtube_video_id TEXT,
  upload_session_ciphertext TEXT,
  upload_session_iv TEXT,
  bytes_uploaded INTEGER NOT NULL DEFAULT 0 CHECK (bytes_uploaded >= 0),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  lease_token TEXT,
  lease_until TEXT,
  last_error_code TEXT,
  consent_version TEXT NOT NULL,
  consented_at TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  reviewed_at TEXT,
  published_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

ALTER TABLE youtube_publications ADD COLUMN next_attempt_at TEXT;

CREATE TABLE youtube_worker_lock (
  id TEXT PRIMARY KEY CHECK (id = 'primary'),
  lease_token TEXT NOT NULL,
  lease_until TEXT NOT NULL
);

CREATE INDEX idx_youtube_publications_queue
  ON youtube_publications(status, next_attempt_at, requested_at);

CREATE INDEX idx_youtube_publications_account
  ON youtube_publications(account_id, created_at DESC);

CREATE INDEX idx_youtube_oauth_states_expiry
  ON youtube_oauth_states(expires_at);
