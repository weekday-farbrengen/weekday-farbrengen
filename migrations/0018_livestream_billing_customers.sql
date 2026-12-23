-- One Stripe customer per hosted-media account; no card or bank details are stored here.
CREATE TABLE live_billing_customers (
  account_id TEXT PRIMARY KEY NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider = 'stripe'),
  provider_customer_ref TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
