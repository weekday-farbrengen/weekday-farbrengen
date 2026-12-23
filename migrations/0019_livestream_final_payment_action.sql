-- Tracks whether an off-session final livestream balance needs customer authentication.
ALTER TABLE live_broadcasts ADD COLUMN final_payment_requires_action INTEGER NOT NULL DEFAULT 0
  CHECK (typeof(final_payment_requires_action) = 'integer' AND final_payment_requires_action IN (0,1));
