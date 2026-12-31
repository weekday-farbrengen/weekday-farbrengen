ALTER TABLE live_broadcasts
  ADD COLUMN initial_payment_requires_action INTEGER NOT NULL DEFAULT 0
  CHECK (initial_payment_requires_action IN (0,1));

ALTER TABLE live_broadcasts
  ADD COLUMN last_payment_reconciled_at TEXT;
