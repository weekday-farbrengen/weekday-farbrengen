-- Unified site identities and persistent user/admin sessions.
-- Hosted-media accounts remain separately opt-in; linking is explicit and email-verified.
CREATE TABLE user_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  email_normalized TEXT NOT NULL UNIQUE CHECK(length(email_normalized) BETWEEN 3 AND 254),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','closed')),
  email_verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  closed_at TEXT,
  CHECK((status='closed' AND closed_at IS NOT NULL) OR (status<>'closed' AND closed_at IS NULL))
);
CREATE TABLE user_auth_tokens (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK(length(token_hash)=64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  email_normalized TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  CHECK(expires_at>created_at)
);
CREATE INDEX idx_user_auth_tokens_email_expiry ON user_auth_tokens(email_normalized,expires_at);
CREATE TABLE user_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK(length(token_hash)=64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  account_id TEXT NOT NULL REFERENCES user_accounts(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at TEXT,
  CHECK(expires_at>created_at)
);
CREATE INDEX idx_user_sessions_account_active ON user_sessions(account_id,revoked_at,expires_at);
CREATE TABLE admin_users (
  id TEXT PRIMARY KEY NOT NULL,
  email_normalized TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK(role IN ('owner','admin','support')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','revoked')),
  invited_by TEXT REFERENCES admin_users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT
);
CREATE TABLE admin_invites (
  id TEXT PRIMARY KEY NOT NULL,
  email_normalized TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','support')),
  token_hash TEXT NOT NULL UNIQUE CHECK(length(token_hash)=64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  invited_by TEXT NOT NULL REFERENCES admin_users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  revoked_at TEXT,
  CHECK(expires_at>created_at)
);
CREATE INDEX idx_admin_invites_email_active ON admin_invites(email_normalized,accepted_at,revoked_at,expires_at);
CREATE TABLE admin_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK(length(token_hash)=64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  admin_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at TEXT,
  CHECK(expires_at>created_at)
);
CREATE INDEX idx_admin_sessions_active ON admin_sessions(admin_id,revoked_at,expires_at);
ALTER TABLE media_accounts ADD COLUMN user_account_id TEXT REFERENCES user_accounts(id);
CREATE UNIQUE INDEX idx_media_accounts_user_account ON media_accounts(user_account_id) WHERE user_account_id IS NOT NULL;
ALTER TABLE circles ADD COLUMN owner_account_id TEXT REFERENCES user_accounts(id);
CREATE INDEX idx_circles_owner_account ON circles(owner_account_id,status);

CREATE TABLE admin_audit_log (
  id TEXT PRIMARY KEY NOT NULL,
  actor_admin_id TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK(action IN ('owner_session_created','invite_created','invite_accepted','admin_revoked')),
  subject_email TEXT,
  details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_admin_audit_log_created ON admin_audit_log(created_at DESC);
