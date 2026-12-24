-- Preserve provider-side transaction dates so delayed webhook delivery does not move actuals between months.
ALTER TABLE live_broadcast_payment_events
  ADD COLUMN provider_occurred_at TEXT;

ALTER TABLE live_broadcast_refunds
  ADD COLUMN provider_succeeded_at TEXT;
