-- Authenticated hosted-media account issue requests and admin review history.
CREATE TABLE media_account_issues (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  account_email_snapshot TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN (
    'account_access','billing_payment','refund','uploads_storage',
    'livestream_recording','playback_download','privacy_security',
    'technical_problem','other'
  )),
  notes TEXT NOT NULL CHECK (length(trim(notes)) BETWEEN 10 AND 4000),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX idx_media_account_issues_status_created
  ON media_account_issues(status,created_at DESC);
CREATE INDEX idx_media_account_issues_account_created
  ON media_account_issues(account_id,created_at DESC);
