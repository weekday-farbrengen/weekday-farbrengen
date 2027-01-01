-- Mark whether a user account can authenticate or recover access by email.
-- Password-only accounts use an internal non-deliverable placeholder identity.
ALTER TABLE user_accounts ADD COLUMN email_login_enabled INTEGER NOT NULL DEFAULT 1 CHECK(email_login_enabled IN (0,1));
