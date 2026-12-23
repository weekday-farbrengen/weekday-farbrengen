-- Admin financial cost guard: auditable monthly costs and close status.
CREATE TABLE admin_cost_entries (
  id TEXT PRIMARY KEY NOT NULL,
  period_month TEXT NOT NULL CHECK (period_month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  category TEXT NOT NULL CHECK (category IN ('mux','realtimekit','r2','workers','d1','email','stripe','taxes','refunds','support','other')),
  vendor TEXT NOT NULL CHECK (length(trim(vendor)) BETWEEN 1 AND 100),
  description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 500),
  amount_cents INTEGER NOT NULL CHECK (typeof(amount_cents)='integer' AND amount_cents >= 0),
  entry_kind TEXT NOT NULL DEFAULT 'expense' CHECK (entry_kind IN ('expense','revenue','adjustment')),
  evidence_ref TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_admin_cost_entries_month ON admin_cost_entries(period_month,category,created_at);
CREATE TABLE admin_cost_month_status (
  period_month TEXT PRIMARY KEY NOT NULL CHECK (period_month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  external_costs_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (external_costs_confirmed IN (0,1)),
  confirmed_by TEXT,
  confirmed_at TEXT,
  notes TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE admin_cost_guard_settings (
  setting_key TEXT PRIMARY KEY NOT NULL,
  setting_value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO admin_cost_guard_settings(setting_key,setting_value,updated_at) VALUES
 ('minimum_gross_margin_percent','20','2026-12-23T00:00:00.000Z'),
 ('minimum_session_cushion_cents','50','2026-12-23T00:00:00.000Z'),
 ('mux_live_input_cents_per_minute','2.5','2026-12-23T00:00:00.000Z'),
 ('realtimekit_export_cents_per_minute','1','2026-12-23T00:00:00.000Z'),
 ('realtimekit_participant_cents_per_minute','0.2','2026-12-23T00:00:00.000Z'),
 ('mux_delivery_cents_per_viewer_minute','0.08','2026-12-23T00:00:00.000Z'),
 ('stripe_percent_fee','2.9','2026-12-23T00:00:00.000Z'),
 ('stripe_fixed_fee_cents_per_charge','30','2026-12-23T00:00:00.000Z'),
 ('hosted_storage_price_cents_per_2gb','76','2026-12-23T00:00:00.000Z'),
 ('hosted_storage_cloudflare_allocation_cents_per_2gb','10','2026-12-23T00:00:00.000Z');
