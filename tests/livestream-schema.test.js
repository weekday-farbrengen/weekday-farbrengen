import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationUrl = new URL("../migrations/0016_live_broadcasts.sql", import.meta.url);

test("livestream schema binds broadcasts to one account, circle, and account-owned recording", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.ok(sql.includes("CREATE TABLE live_broadcasts"));
  assert.ok(sql.includes("account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE"));
  assert.ok(sql.includes("circle_id TEXT REFERENCES circles(id) ON DELETE RESTRICT"));
  assert.ok(sql.includes("FOREIGN KEY (recording_media_item_id, account_id)"));
  assert.ok(sql.includes("REFERENCES media_items(id, account_id) ON DELETE RESTRICT"));
  assert.ok(sql.includes("recording_choice IN ('none', 'private', 'public')"));
  assert.ok(sql.includes("visibility IN ('public', 'private')"));
});

test("livestream schema stores private-link hashes and provider references, not secrets", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.ok(sql.includes("private_link_token_hash TEXT UNIQUE"));
  assert.ok(sql.includes("length(private_link_token_hash) = 64"));
  assert.ok(sql.includes("provider_customer_ref TEXT"));
  assert.ok(sql.includes("initial_payment_ref TEXT"));
  assert.ok(sql.includes("realtimekit_meeting_id TEXT UNIQUE"));
  assert.ok(sql.includes("mux_live_stream_id TEXT UNIQUE"));
  assert.ok(sql.includes("mux_playback_id TEXT UNIQUE"));
  assert.ok(sql.includes("mux_asset_cleanup_status TEXT NOT NULL DEFAULT 'pending'"));
  assert.ok(sql.includes("private_link_token_hash IS NOT NULL"));
  assert.doesNotMatch(sql, /card_number|cvv|secret_key|raw_private_link/i);
});

test("livestream schema enforces exact half-hour duration pricing and upfront payment", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.ok(sql.includes("max_duration_ms BETWEEN 1800000 AND 43200000"));
  assert.ok(sql.includes("max_duration_ms % 1800000 = 0"));
  assert.ok(sql.includes("maximum_charge_cents = ((max_duration_ms + 1799999) / 1800000) * 250"));
  assert.ok(sql.includes("initial_payment_cents INTEGER NOT NULL DEFAULT 250"));
  assert.ok(sql.includes("payment_provider IS NOT NULL AND initial_payment_ref IS NOT NULL"));
  assert.ok(sql.includes("hard_deadline_at TEXT"));
});

test("livestream payment events are idempotent per provider event ID", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.ok(sql.includes("provider_event_id TEXT NOT NULL"));
  assert.ok(sql.includes("UNIQUE (provider, provider_event_id)"));
  assert.ok(sql.includes("status IN ('succeeded', 'failed', 'refunded', 'pending')"));
});

test("livestream storage reservations are account-bound and expire safely", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.ok(sql.includes("CREATE TABLE live_broadcast_storage_reservations"));
  assert.ok(sql.includes("broadcast_id TEXT NOT NULL UNIQUE"));
  assert.ok(sql.includes("FOREIGN KEY (broadcast_id, account_id)"));
  assert.ok(sql.includes("REFERENCES live_broadcasts(id, account_id) ON DELETE CASCADE"));
  assert.ok(sql.includes("status IN ('active', 'completed', 'released', 'failed')"));
  assert.ok(sql.includes("actual_bytes <= reserved_bytes"));
});

test("livestream paid-through duration is separate from the selected maximum ceiling", async () => {
  const sql = await readFile(new URL("../migrations/0055_livestream_paid_through_duration.sql", import.meta.url), "utf8");
  assert.ok(sql.includes("ADD COLUMN paid_through_ms"));
  assert.ok(sql.includes("DEFAULT 1800000"));
  assert.ok(sql.includes("paid_through_ms BETWEEN 1800000 AND 43200000"));
  assert.ok(sql.includes("SET paid_through_ms=max_duration_ms"));
  assert.ok(sql.includes("WHERE started_at IS NOT NULL OR hard_deadline_at IS NOT NULL"));
});

test("confirmed extension payments remain in the settlement ledger after refund-state changes", async () => {
  const sql = await readFile(new URL("../migrations/0056_livestream_extension_payment_ledger.sql", import.meta.url), "utf8");
  assert.ok(sql.includes("ADD COLUMN payment_succeeded_at"));
  assert.ok(sql.includes("WHERE status IN ('succeeded','refunded')"));
});
