-- Paid, on-session livestream extensions. Each successful extension extends the hard deadline
-- and is counted as prepaid time during final duration settlement.
CREATE TABLE live_broadcast_extensions (
  id TEXT PRIMARY KEY NOT NULL,
  broadcast_id TEXT NOT NULL REFERENCES live_broadcasts(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 128),
  extension_ms INTEGER NOT NULL CHECK (typeof(extension_ms) = 'integer' AND extension_ms BETWEEN 1800000 AND 43200000 AND extension_ms % 1800000 = 0),
  extension_price_cents INTEGER NOT NULL CHECK (typeof(extension_price_cents) = 'integer' AND extension_price_cents > 0),
  payment_intent_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed','refunded')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (broadcast_id, idempotency_key)
);
CREATE INDEX idx_live_broadcast_extensions_broadcast_status
  ON live_broadcast_extensions(broadcast_id, status, created_at);
CREATE INDEX idx_live_broadcast_extensions_payment_intent
  ON live_broadcast_extensions(payment_intent_id);

CREATE TABLE live_broadcast_extension_refunds (
  id TEXT PRIMARY KEY NOT NULL,
  stripe_refund_id TEXT NOT NULL UNIQUE,
  extension_id TEXT NOT NULL REFERENCES live_broadcast_extensions(id) ON DELETE CASCADE,
  broadcast_id TEXT NOT NULL REFERENCES live_broadcasts(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  payment_reference TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents)='integer' AND amount_cents > 0),
  currency TEXT NOT NULL CHECK (currency='usd'),
  status TEXT NOT NULL CHECK (status IN ('pending','succeeded','failed')),
  failure_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  provider_succeeded_at TEXT
);
CREATE INDEX idx_live_broadcast_extension_refunds_account_status
  ON live_broadcast_extension_refunds(account_id,status,updated_at);
CREATE INDEX idx_live_broadcast_extension_refunds_payment
  ON live_broadcast_extension_refunds(payment_reference,status);
