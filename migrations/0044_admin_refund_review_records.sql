-- Durable admin-issued refund audit and account-level refund review totals.
-- No foreign key to media_accounts: the audit must survive account deletion.
CREATE TABLE admin_refund_records (
  id TEXT PRIMARY KEY NOT NULL,
  stripe_refund_id TEXT UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  account_id TEXT NOT NULL,
  account_email_snapshot TEXT NOT NULL,
  payment_reference TEXT NOT NULL,
  payment_source TEXT NOT NULL CHECK (payment_source IN ('livestream_initial','livestream_final','hosted_storage')),
  payment_source_id TEXT NOT NULL,
  original_amount_cents INTEGER NOT NULL CHECK (typeof(original_amount_cents)='integer' AND original_amount_cents > 0),
  amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents)='integer' AND amount_cents > 0 AND amount_cents <= original_amount_cents),
  currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency='usd'),
  reason TEXT NOT NULL CHECK (reason IN ('unqualified_dispute','service_issue','duplicate_charge','billing_error','goodwill','other')),
  reason_details TEXT NOT NULL CHECK (length(trim(reason_details)) BETWEEN 1 AND 2000),
  admin_actor TEXT NOT NULL DEFAULT 'admin',
  status TEXT NOT NULL CHECK (status IN ('pending','succeeded','failed')),
  failure_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  provider_succeeded_at TEXT
);
CREATE INDEX idx_admin_refund_records_account_status
  ON admin_refund_records(account_id,status,created_at);
CREATE INDEX idx_admin_refund_records_payment
  ON admin_refund_records(payment_reference,status);
CREATE INDEX idx_admin_refund_records_created
  ON admin_refund_records(created_at);
