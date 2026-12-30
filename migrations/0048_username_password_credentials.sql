-- Optional username/password credentials for both account types.
-- Existing email-link authentication remains available.
ALTER TABLE user_accounts ADD COLUMN username TEXT;
ALTER TABLE user_accounts ADD COLUMN password_salt TEXT;
ALTER TABLE user_accounts ADD COLUMN password_hash TEXT;
ALTER TABLE user_accounts ADD COLUMN password_iterations INTEGER;
CREATE UNIQUE INDEX idx_user_accounts_username ON user_accounts(lower(username)) WHERE username IS NOT NULL;

ALTER TABLE admin_users ADD COLUMN username TEXT;
ALTER TABLE admin_users ADD COLUMN password_salt TEXT;
ALTER TABLE admin_users ADD COLUMN password_hash TEXT;
ALTER TABLE admin_users ADD COLUMN password_iterations INTEGER;
CREATE UNIQUE INDEX idx_admin_users_username ON admin_users(lower(username)) WHERE username IS NOT NULL;

CREATE TABLE account_password_reset_tokens (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK(length(token_hash)=64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  account_type TEXT NOT NULL CHECK(account_type IN ('user','admin')),
  account_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  CHECK(expires_at>created_at)
);
CREATE INDEX idx_password_reset_account ON account_password_reset_tokens(account_type,account_id,expires_at);

CREATE TABLE admin_auth_tokens (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK(length(token_hash)=64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  email_normalized TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  CHECK(expires_at>created_at)
);
CREATE INDEX idx_admin_auth_tokens_email_expiry ON admin_auth_tokens(email_normalized,expires_at);
