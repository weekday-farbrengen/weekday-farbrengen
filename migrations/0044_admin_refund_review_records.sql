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

-- Reserve the remaining refundable balance before contacting Stripe. Pending
-- requests count as reserved; failed requests release the reservation. The
-- UNION is deduplicated by Stripe refund ID so webhook and admin copies cannot
-- make the same refund count twice.
CREATE TRIGGER admin_refund_records_prevent_over_refund
BEFORE INSERT ON admin_refund_records
WHEN NEW.status IN ('pending','requires_action','succeeded')
 AND NEW.amount_cents + COALESCE((
   SELECT SUM(amount_cents) FROM (
     SELECT MAX(amount_cents) AS amount_cents FROM (
       SELECT r.stripe_refund_id AS refund_id,r.amount_cents,
              r.status,r.payment_reference,b.account_id,
              r.stripe_refund_id AS record_id
       FROM live_broadcast_refunds r
       JOIN live_broadcasts b ON b.id=r.broadcast_id
       UNION ALL
       SELECT r.stripe_refund_id AS refund_id,r.amount_cents,
              r.status,s.payment_intent_id AS payment_reference,s.account_id,
              r.stripe_refund_id AS record_id
       FROM media_storage_refunds r
       JOIN media_storage_receipts s ON s.stripe_invoice_id=r.stripe_invoice_id
       UNION ALL
       SELECT a.stripe_refund_id AS refund_id,a.amount_cents,
              a.status,a.payment_reference,a.account_id,a.id AS record_id
       FROM admin_refund_records a
     )
     WHERE account_id=NEW.account_id
       AND payment_reference=NEW.payment_reference
       AND status IN ('pending','succeeded')
     GROUP BY COALESCE(refund_id,'pending:'||record_id)
   )
 ),0) > NEW.original_amount_cents
BEGIN
 SELECT RAISE(ABORT,'Refund exceeds the remaining refundable payment balance.');
END;
