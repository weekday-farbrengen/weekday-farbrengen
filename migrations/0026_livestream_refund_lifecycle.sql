-- Track each Stripe refund independently so pending, successful, and failed
-- refund states can be reconciled from refund.created/updated/failed events.
CREATE TABLE live_broadcast_refunds (
  stripe_refund_id TEXT PRIMARY KEY NOT NULL,
  broadcast_id TEXT NOT NULL REFERENCES live_broadcasts(id) ON DELETE CASCADE,
  payment_reference TEXT NOT NULL,
  payment_stage TEXT NOT NULL CHECK (payment_stage IN ('initial','final_balance')),
  amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents)='integer' AND amount_cents > 0),
  currency TEXT NOT NULL CHECK (currency='usd'),
  status TEXT NOT NULL CHECK (status IN ('pending','succeeded','failed')),
  failure_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_live_broadcast_refunds_broadcast
  ON live_broadcast_refunds(broadcast_id,updated_at);
CREATE INDEX idx_live_broadcast_refunds_payment
  ON live_broadcast_refunds(payment_reference,status);
