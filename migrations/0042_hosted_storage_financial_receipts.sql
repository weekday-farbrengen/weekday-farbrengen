-- Actual recurring hosted-storage receipts and refunds, kept separate from modeled costs.
CREATE TABLE media_storage_receipts (
  stripe_invoice_id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  payment_intent_id TEXT UNIQUE,
  amount_paid_cents INTEGER NOT NULL CHECK (amount_paid_cents > 0),
  currency TEXT NOT NULL CHECK (currency = 'usd'),
  paid_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_media_storage_receipts_paid_at
  ON media_storage_receipts(paid_at, currency);

CREATE TABLE media_storage_refunds (
  stripe_refund_id TEXT PRIMARY KEY NOT NULL,
  stripe_invoice_id TEXT NOT NULL REFERENCES media_storage_receipts(stripe_invoice_id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL CHECK (currency = 'usd'),
  status TEXT NOT NULL CHECK (status IN ('pending','requires_action','succeeded','failed','canceled')),
  refund_created_at TEXT NOT NULL,
  status_updated_at TEXT NOT NULL,
  last_event_created INTEGER NOT NULL CHECK (last_event_created > 0)
);
CREATE INDEX idx_media_storage_refunds_status_updated
  ON media_storage_refunds(status, status_updated_at, currency);
