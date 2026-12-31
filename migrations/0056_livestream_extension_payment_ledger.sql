-- Keep confirmed extension payments visible to settlement even when a refund is pending or fails.
ALTER TABLE live_broadcast_extensions
  ADD COLUMN payment_succeeded_at TEXT;

UPDATE live_broadcast_extensions
SET payment_succeeded_at=created_at
WHERE status IN ('succeeded','refunded') AND payment_intent_id IS NOT NULL;
