-- Durable, idempotent email delivery for livestream payment and refund events.
CREATE TABLE live_broadcast_email_outbox (
  id TEXT PRIMARY KEY NOT NULL,
  broadcast_id TEXT NOT NULL REFERENCES live_broadcasts(id) ON DELETE CASCADE,
  dedupe_key TEXT NOT NULL UNIQUE,
  recipient TEXT NOT NULL CHECK (length(trim(recipient)) BETWEEN 3 AND 254),
  subject TEXT NOT NULL CHECK (length(trim(subject)) BETWEEN 1 AND 200),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','sending','sent','dead')),
  attempts INTEGER NOT NULL DEFAULT 0
    CHECK (typeof(attempts)='integer' AND attempts BETWEEN 0 AND 1000),
  available_at TEXT NOT NULL,
  lease_until TEXT,
  sent_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((status='sending' AND lease_until IS NOT NULL) OR status<>'sending'),
  CHECK ((status='sent' AND sent_at IS NOT NULL) OR status<>'sent')
);
CREATE INDEX idx_live_broadcast_email_outbox_due
  ON live_broadcast_email_outbox(status,available_at,lease_until,created_at);
CREATE INDEX idx_live_broadcast_email_outbox_broadcast
  ON live_broadcast_email_outbox(broadcast_id,created_at);
