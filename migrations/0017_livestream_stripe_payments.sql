-- Stripe payment lifecycle state for the in-website livestream feature.
-- References and status only; card details remain with Stripe.
ALTER TABLE live_broadcasts ADD COLUMN initial_payment_status TEXT NOT NULL DEFAULT 'not_started'
  CHECK (initial_payment_status IN ('not_started','pending','succeeded','failed','refunded'));
ALTER TABLE live_broadcasts ADD COLUMN initial_payment_method_ref TEXT;
ALTER TABLE live_broadcasts ADD COLUMN final_payment_status TEXT NOT NULL DEFAULT 'not_started'
  CHECK (final_payment_status IN ('not_started','pending','succeeded','failed','refunded'));
ALTER TABLE live_broadcasts ADD COLUMN final_payment_attempted_at TEXT;
ALTER TABLE live_broadcasts ADD COLUMN final_payment_cents INTEGER
  CHECK (final_payment_cents IS NULL OR (typeof(final_payment_cents)='integer' AND final_payment_cents BETWEEN 0 AND 99999999));

CREATE INDEX idx_live_broadcasts_final_payment_retry
  ON live_broadcasts(status,final_payment_status,final_payment_attempted_at);
