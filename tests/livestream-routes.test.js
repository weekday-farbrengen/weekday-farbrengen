import test from "node:test";
import assert from "node:assert/strict";
import { handleLivestreamRoute } from "../src/livestream/routes.js";
import { SESSION_COOKIE_NAME, createOpaqueToken, hashOpaqueToken } from "../src/media/foundation.js";
import { generateKeyPairSync } from "node:crypto";
import { calculateMaximumLivestreamCharge } from "../src/livestream/security.js";
import { DEFAULT_LIVESTREAM_MAX_DURATION_MS } from "../src/livestream/billing.js";

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

function makeEnv({ account = true, circle = true, outstandingBalance = null, storage = { quota_bytes: 10 * 1024 ** 3, used_bytes: 0, upload_reserved_bytes: 0, livestream_reserved_bytes: 0 } } = {}) {
  const calls = [];
  const rows = [];
  const liveRows = [];
  const storageReservations = [];
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              calls.push({ sql, args, method: "first" });
              if (sql.includes("AS quota_bytes")) {
                const reserved = storageReservations
                  .filter(item => item.status === "active" && item.expires_at > args[1])
                  .reduce((sum, item) => sum + item.reserved_bytes, 0);
                return { ...storage, livestream_reserved_bytes: Number(storage.livestream_reserved_bytes || 0) + reserved };
              }
              if (sql.includes("FROM live_broadcast_storage_reservations")) {
                return storageReservations.find(item => item.broadcast_id === args[0] && item.account_id === args[1]) || null;
              }
              if (sql.includes("FROM media_sessions")) return account ? { id: "acct-1", email_normalized: "host@example.com" } : null;
              if (sql.includes("FROM live_broadcasts WHERE account_id=?") && sql.includes("initial_payment_status")) return outstandingBalance;
              if (sql.includes("FROM circles")) return circle ? { id: args[0] } : null;
              if (sql.includes("COUNT(*) AS count") && sql.includes("FROM live_broadcasts")) {
                return { count: rows.filter(row => row.account_id === args[0] && row.status === "draft" && row.draft_expires_at > args[1]).length };
              }
              if (sql.includes("private_link_token_hash")) {
                return liveRows.find(row => row.private_link_token_hash === args[1] && row.hard_deadline_at > args[0]) || null;
              }
              if (sql.includes("FROM live_broadcasts b") && sql.includes("WHERE b.id=?")) {
                return liveRows.find(row => row.id === args[0] && row.visibility === "public" && row.status === "live" && row.hard_deadline_at > args[1]) || null;
              }
              if (sql.includes("FROM live_broadcasts") && sql.includes("idempotency_key")) {
                return rows.find(row => row.account_id === args[0] && row.idempotency_key === args[1]) || null;
              }
              if (sql.includes("recording_import_status") && sql.includes("FROM live_broadcasts WHERE id=? AND account_id=?")) {
                return liveRows.find(row => row.id === args[0] && row.account_id === args[1]) || null;
              }
              if (sql.includes("SELECT id,visibility,status FROM live_broadcasts WHERE id=? AND account_id=?")) {
                return liveRows.find(row => row.id === args[0] && row.account_id === args[1]) || null;
              }
              if (sql.includes("realtimekit_meeting_id") && sql.includes("FROM live_broadcasts")) {
                return liveRows.find(row => row.id === args[0] && row.account_id === args[1]) || null;
              }
              if (sql.includes("FROM live_broadcasts") && sql.includes("WHERE id=? AND account_id=?")) {
                return rows.find(row => row.id === args[0] && row.account_id === args[1]) ||
                  liveRows.find(row => row.id === args[0] && row.account_id === args[1]) || null;
              }
              return null;
            },
            async run() {
              calls.push({ sql, args, method: "run" });
              if (sql.includes("UPDATE live_broadcasts SET final_payment_ref=?") &&
                  sql.includes("final_payment_status=?")) {
                const row = liveRows.find(item => item.id === args[3] && item.account_id === args[4] &&
                  ["pending", "failed"].includes(item.final_payment_status) && item.final_payment_ref === args[5] &&
                  item.final_payment_requires_action === 1 && Number(item.final_payment_cents) === args[6]);
                if (row) {
                  row.final_payment_ref = args[0]; row.final_payment_status = args[1];
                  row.final_payment_requires_action = 1; row.updated_at = args[2];
                }
                return { meta: { changes: row ? 1 : 0 } };
              }
              if (sql.includes("UPDATE live_broadcasts SET final_payment_ref=?") &&
                  sql.includes("final_payment_status='pending'")) {
                const row = liveRows.find(item => item.id === args[2] && item.account_id === args[3] &&
                  item.final_payment_status === "refunded" && item.final_payment_ref === args[4] &&
                  Number(item.final_payment_cents) === args[5]);
                if (row) {
                  row.final_payment_ref = args[0]; row.final_payment_status = "pending";
                  row.final_payment_requires_action = 1; row.updated_at = args[1];
                }
                return { meta: { changes: row ? 1 : 0 } };
              }
              if (sql.includes("UPDATE live_broadcasts SET status=CASE")) {
                const broadcast = liveRows.find(row => row.id === args[1]);
                if (broadcast) broadcast.status = "ending";
                return { meta: { changes: broadcast ? 1 : 0 } };
              }
              if (sql.includes("UPDATE live_broadcasts SET private_link_token_hash=?")) {
                const row = liveRows.find(item => item.id === args[2] && item.account_id === args[3] &&
                  item.visibility === "private" && ["ready", "live"].includes(item.status));
                if (row) { row.private_link_token_hash = args[0]; row.updated_at = args[1]; }
                return { meta: { changes: row ? 1 : 0 } };
              }
              if (sql.includes("INSERT OR IGNORE INTO live_broadcast_storage_reservations")) {
                const [id, broadcastId, accountId, reservedBytes, expiresAt, createdAt, updatedAt] = args;
                const existing = storageReservations.find(item => item.broadcast_id === broadcastId);
                const broadcast = rows.find(item => item.id === broadcastId && item.account_id === accountId &&
                  ["private", "public"].includes(item.recording_choice) && ["draft", "awaiting_payment", "ready", "live"].includes(item.status));
                const activeReservations = storageReservations
                  .filter(item => item.account_id === accountId && item.status === "active" && item.expires_at > createdAt)
                  .reduce((sum, item) => sum + item.reserved_bytes, 0);
                const available = Number(storage.quota_bytes || 0) - Number(storage.used_bytes || 0) -
                  Number(storage.upload_reserved_bytes || 0) - Number(storage.livestream_reserved_bytes || 0) - activeReservations;
                if (!existing && broadcast && reservedBytes <= available) {
                  storageReservations.push({ id, broadcast_id: broadcastId, account_id: accountId, reserved_bytes: reservedBytes, status: "active", expires_at: expiresAt, created_at: createdAt, updated_at: updatedAt });
                  return { meta: { changes: 1 } };
                }
                return { meta: { changes: 0 } };
              }
              if (sql.includes("INSERT INTO live_broadcast_storage_reservations")) {
                const [id, broadcastId, accountId, reservedBytes, expiresAt, createdAt, updatedAt] = args;
                const existing = storageReservations.find(item => item.broadcast_id === broadcastId);
                if (!existing) storageReservations.push({ id, broadcast_id: broadcastId, account_id: accountId, reserved_bytes: reservedBytes, status: "active", expires_at: expiresAt, created_at: createdAt, updated_at: updatedAt });
                else if (["released", "failed"].includes(existing.status)) Object.assign(existing, { reserved_bytes: reservedBytes, status: "active", expires_at: expiresAt, updated_at: updatedAt });
                return { meta: { changes: existing ? 0 : 1 } };
              }
              if (sql.includes("UPDATE live_broadcast_storage_reservations SET status='released'")) {
                let changes = 0;
                for (const item of storageReservations) {
                  const matches = sql.includes("expires_at<=?")
                    ? item.account_id === args[1] && item.status === "active" && item.expires_at <= args[2]
                    : item.broadcast_id === args[1] && item.account_id === args[2] && item.status === "active";
                  if (matches) { item.status = "released"; item.updated_at = args[0]; changes++; }
                }
                return { meta: { changes } };
              }
              if (sql.includes("INSERT INTO live_broadcasts")) {
                const duplicate = rows.some(row => row.account_id === args[1] && row.idempotency_key === args[5]);
                if (!duplicate) {
                  rows.push({
                    id: args[0], account_id: args[1], circle_id: args[2], visibility: args[3],
                    recording_choice: args[4], status: "draft", idempotency_key: args[5],
                    draft_expires_at: args[6], scheduled_start_at: args[7], max_duration_ms: args[8],
                    initial_payment_cents: args[9], maximum_charge_cents: args[10],
                    billing_consent_version: args[11], billing_consent_at: args[12],
                    created_at: args[13], updated_at: args[14], private_link_token_hash: null
                  });
                }
                return { meta: { changes: duplicate ? 0 : 1 } };
              }
              if (sql.includes("SET status='expired'")) {
                let changes = 0;
                for (const row of rows) if (row.account_id === args[1] && row.status === "draft" && row.draft_expires_at <= args[2]) { row.status = "expired"; row.updated_at = args[0]; changes++; }
                return { meta: { changes } };
              }
              if (sql.includes("SET status='cancelled'")) {
                const row = rows.find(item => item.id === args[1] && item.account_id === args[2] && item.status === "draft");
                if (row) { row.status = "cancelled"; row.updated_at = args[0]; }
                return { meta: { changes: row ? 1 : 0 } };
              }
              return { meta: { changes: 0 } };
            },
            async all() {
              calls.push({ sql, args, method: "all" });
              if (sql.includes("FROM circles")) return circle ? { results: [{ id: "circle-1", name: "My Circle", neighborhood: "Brooklyn" }] } : { results: [] };
              if (sql.includes("FROM live_broadcasts b JOIN circles") && sql.includes("scheduled_start_at")) {
                return { results: rows.filter(row => row.visibility === "public" && row.status === "awaiting_payment" &&
                  row.initial_payment_status === "succeeded" && row.scheduled_start_at > args[0] && row.draft_expires_at > args[1])
                  .map(row => ({ ...row, circle_id: row.circle_id, circle_name: "My Circle", circle_neighborhood: "Brooklyn" })) };
              }
              if (sql.includes("FROM live_broadcasts b JOIN circles")) {
                return { results: liveRows.filter(row => row.visibility === "public" && row.status === "live" && row.hard_deadline_at > args[0] && row.mux_playback_policy === "public") };
              }
              if (sql.includes("FROM live_broadcasts")) return { results: rows.filter(row => row.account_id === args[0]) };
              return { results: [] };
            }
          };
        }
      };
    }
  };
  return { env: { DB }, calls, rows, liveRows, storageReservations };
}

function enableCheckout(env) {
  Object.assign(env, {
    STRIPE_SECRET_KEY: "sk_test_123456789",
    STRIPE_PUBLISHABLE_KEY: "pk_test_123456789",
    MUX_TOKEN_ID: "mux-test-id",
    MUX_TOKEN_SECRET: "mux-test-secret",
    REALTIMEKIT_ACCOUNT_ID: "realtime-account",
    REALTIMEKIT_APP_ID: "realtime-app",
    REALTIMEKIT_API_TOKEN: "realtime-token",
    REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED: "true"
  });
  return env;
}

function setup(overrides = {}) {
  return {
    visibility: "public",
    circleId: "circle-1",
    recordingChoice: "private",
    maxDurationMs: DEFAULT_LIVESTREAM_MAX_DURATION_MS,
    acknowledgedAutomaticEnd: true,
    authorizeFinalCharge: true,
    maximumChargeCents: calculateMaximumLivestreamCharge(DEFAULT_LIVESTREAM_MAX_DURATION_MS),
    ...overrides
  };
}

function request(path, { method = "POST", token = createOpaqueToken(), payload, idempotencyKey } = {}) {
  const headers = { cookie: SESSION_COOKIE_NAME + "=" + token };
  if (payload !== undefined) headers["content-type"] = "application/json";
  if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
  return new Request("https://example.com" + path, {
    method, headers, ...(payload !== undefined ? { body: JSON.stringify(payload) } : {})
  });
}

test("a live host can prepare a paid 30-minute extension with an account-bound Stripe intent", async () => {
  const token = createOpaqueToken();
  const account = { id: "acct_extension_123456", email_normalized: "host@example.com" };
  const broadcast = {
    id: "12345678-1234-4234-8234-123456789abc",
    status: "live",
    started_at: "2026-12-31T08:00:00.000Z",
    hard_deadline_at: "2026-12-31T08:30:00.000Z",
    paid_through_ms: 1800000,
    max_duration_ms: 21600000,
    maximum_charge_cents: 3000,
    provider_customer_ref: "cus_extension123456"
  };
  const calls = [];
  let extensionRow = null;
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            first: async () => {
              calls.push({ method: "first", sql, args });
              if (sql.includes("FROM media_sessions")) return account;
              if (sql.includes("FROM live_broadcasts WHERE id=? AND account_id=?")) return args[0] === broadcast.id ? broadcast : null;
              if (sql.includes("FROM live_broadcast_extensions WHERE broadcast_id=? AND account_id=? AND idempotency_key=?")) return extensionRow;
              if (sql.includes("FROM live_broadcast_extensions WHERE broadcast_id=? AND account_id=? AND status='pending'")) return extensionRow;
              return null;
            },
            run: async () => {
              calls.push({ method: "run", sql, args });
              if (sql.includes("INSERT INTO live_broadcast_extensions")) {
                extensionRow = { id: args[0], extension_ms: args[2], extension_price_cents: args[3], payment_intent_id: null, status: "pending" };
              }
              if (sql.includes("UPDATE live_broadcast_extensions SET payment_intent_id=?")) {
                extensionRow.payment_intent_id = args[0];
              }
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  const env = {
    DB,
    STRIPE_SECRET_KEY: "sk_test_123456789",
    STRIPE_PUBLISHABLE_KEY: "pk_test_123456789"
  };
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + broadcast.id + "/extension-session", {
      token, payload: { extensionMs: 1800000, idempotencyKey: "wf-extension-request-123456", consent: true }
    }),
    env, json: jsonResponse, nowMs: Date.parse("2026-12-31T08:15:00.000Z"),
    fetchImpl: async (_url, options) => {
      const params = new URLSearchParams(options.body);
      assert.equal(params.get("amount"), "250");
      assert.equal(params.get("metadata[payment_stage]"), "extension");
      assert.equal(params.get("metadata[broadcast_id]"), broadcast.id);
      assert.equal(params.get("metadata[account_id]"), account.id);
      return jsonResponse({
        id: "pi_extension123456", client_secret: "pi_extension_secret",
        amount: 250, currency: "usd", customer: broadcast.provider_customer_ref,
        status: "requires_payment_method",
        metadata: {
          broadcast_id: broadcast.id, account_id: account.id,
          extension_id: extensionRow.id, payment_stage: "extension"
        }
      });
    }
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.extensionMs, 1800000);
  assert.equal(payload.amountCents, 250);
  assert.equal(payload.extensionId, extensionRow.id);
  assert.equal(payload.paymentIntentId, "pi_extension123456");
  assert.equal(extensionRow.payment_intent_id, "pi_extension123456");
});

test("livestream handler ignores unrelated routes without database access", async () => {
  const result = await handleLivestreamRoute({ request: new Request("https://example.com/api/other"), env: {}, json: jsonResponse });
  assert.equal(result, null);
});

test("preflight requires the existing shared account session", async () => {
  const { env } = makeEnv({ account: false });
  const result = await handleLivestreamRoute({ request: request("/api/livestream/preflight", { payload: setup() }), env, json: jsonResponse });
  assert.equal(result.status, 401);
});

test("public preflight requires an active circle owned by this account", async () => {
  const { env } = makeEnv({ circle: false });
  const result = await handleLivestreamRoute({ request: request("/api/livestream/preflight", { payload: setup() }), env, json: jsonResponse });
  assert.equal(result.status, 404);
});

test("payment intent fails closed with 503 before any Stripe call when broadcast providers are unverified", async () => {
  const { env, rows } = makeEnv();
  const id = "11111111-1111-4111-8111-111111111111";
  rows.push({
    id, account_id: "acct-1", status: "draft",
    draft_expires_at: new Date(Date.now() + 60_000).toISOString(),
    initial_payment_status: "not_started", initial_payment_cents: 250,
    maximum_charge_cents: 3000
  });
  let providerCalls = 0;
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/drafts/" + id + "/payment-intent", {
      payload: {}, idempotencyKey: "wf-pay-test-123456789"
    }),
    env, json: jsonResponse,
    fetchImpl: async () => { providerCalls++; throw new Error("Stripe must not be called"); }
  });
  const payload = await result.json();
  assert.equal(result.status, 503);
  assert.equal(payload.blockedBy, "broadcast_providers_not_integrated");
  assert.match(payload.error, /no payment will be taken/i);
  assert.equal(providerCalls, 0);
});

test("valid preflight returns the maximum quote but never starts or charges", async () => {
  const { env } = makeEnv();
  const result = await handleLivestreamRoute({ request: request("/api/livestream/preflight", { payload: setup() }), env, json: jsonResponse });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.preflightOnly, true);
  assert.equal(payload.canStart, false);
  assert.equal(payload.quote.initialPaymentCents, 250);
  assert.equal(payload.quote.maximumAuthorizedChargeCents, 3000);
  assert.equal(payload.blockedBy, "broadcast_providers_not_integrated");
  assert.equal(payload.paymentAvailable, false);
  assert.match(payload.message, /no payment will be taken/i);
  assert.equal(payload.estimatedRecordingBytes, 6210000000);
});

test("preflight reports checkout as available only when Stripe and both verified broadcast providers are configured", async () => {
  const { env } = makeEnv();
  Object.assign(env, {
    STRIPE_SECRET_KEY: "sk_test_123456789",
    STRIPE_PUBLISHABLE_KEY: "pk_test_123456789",
    MUX_TOKEN_ID: "mux-test-id",
    MUX_TOKEN_SECRET: "mux-test-secret",
    REALTIMEKIT_ACCOUNT_ID: "realtime-account",
    REALTIMEKIT_APP_ID: "realtime-app",
    REALTIMEKIT_API_TOKEN: "realtime-token",
    REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED: "true"
  });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/preflight", { payload: setup() }),
    env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.paymentAvailable, true);
  assert.equal(payload.blockedBy, null);
  assert.match(payload.message, /preflight does not charge/i);
});

test("private preflight does not query a public circle", async () => {
  const { env, calls } = makeEnv({ circle: false });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/preflight", { payload: setup({ visibility: "private", circleId: null }) }),
    env, json: jsonResponse
  });
  assert.equal(result.status, 200);
  assert.equal(calls.some(call => call.sql.includes("FROM circles")), false);
});

test("draft creation is rejected until paid checkout and broadcast providers are ready", async () => {
  const { env, rows, storageReservations } = makeEnv();
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/drafts", { payload: setup(), idempotencyKey: "request-key-000001" }),
    env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 503);
  assert.equal(payload.paymentAvailable, false);
  assert.equal(payload.blockedBy, "broadcast_providers_not_integrated");
  assert.match(payload.error, /no payment will be taken/i);
  assert.equal(rows.length, 0);
  assert.equal(storageReservations.length, 0);
});

test("draft creation persists setup and consent only after checkout and providers are ready", async () => {
  const { env, rows, storageReservations } = makeEnv();
  enableCheckout(env);
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/drafts", { payload: setup(), idempotencyKey: "request-key-ready-01" }),
    env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 201);
  assert.equal(payload.canStart, false);
  assert.equal(payload.draft.status, "draft");
  assert.equal(payload.paymentAvailable, true);
  assert.equal(payload.draft.paymentAvailable, true);
  assert.equal(payload.paymentBlockedBy, null);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].billing_consent_version, "2026-12-21-v1");
  assert.equal(rows[0].private_link_token_hash, null);
  assert.equal(rows[0].initial_payment_ref, undefined);
  assert.equal(storageReservations.length, 1);
  assert.equal(storageReservations[0].reserved_bytes, 6210000000);
  assert.equal(payload.estimatedRecordingBytes, 6210000000);
});

test("draft creation is idempotent for the same setup and key", async () => {
  const { env, rows, storageReservations } = makeEnv();
  enableCheckout(env);
  const first = await handleLivestreamRoute({
    request: request("/api/livestream/drafts", { payload: setup(), idempotencyKey: "request-key-000002" }),
    env, json: jsonResponse
  });
  const second = await handleLivestreamRoute({
    request: request("/api/livestream/drafts", { payload: setup(), idempotencyKey: "request-key-000002" }),
    env, json: jsonResponse
  });
  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  assert.equal((await second.json()).draft.id, (await first.json()).draft.id);
  assert.equal(rows.length, 1);
  assert.equal(storageReservations.length, 1);
});

test("reusing an idempotency key for different choices is rejected", async () => {
  const { env } = makeEnv();
  enableCheckout(env);
  await handleLivestreamRoute({
    request: request("/api/livestream/drafts", { payload: setup(), idempotencyKey: "request-key-000003" }),
    env, json: jsonResponse
  });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/drafts", {
      payload: setup({ recordingChoice: "none" }), idempotencyKey: "request-key-000003"
    }),
    env, json: jsonResponse
  });
  assert.equal(result.status, 409);
});

test("draft creation requires a valid idempotency key", async () => {
  const { env } = makeEnv();
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/drafts", { payload: setup() }), env, json: jsonResponse
  });
  assert.equal(result.status, 400);
});

test("private draft creation does not query or require a circle", async () => {
  const { env, calls, rows } = makeEnv({ circle: false });
  enableCheckout(env);
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/drafts", {
      payload: setup({ visibility: "private", circleId: null }), idempotencyKey: "request-key-000004"
    }),
    env, json: jsonResponse
  });
  assert.equal(result.status, 201);
  assert.equal(rows[0].circle_id, null);
  assert.equal(calls.some(call => call.sql.includes("FROM circles")), false);
});

test("public livestream directory lists only confirmed-paid upcoming public events", async () => {
  const { env, rows } = makeEnv();
  rows.push(
    { id: "a2345678-1234-4234-8234-123456789abc", visibility: "public", status: "awaiting_payment",
      initial_payment_status: "succeeded", scheduled_start_at: "2026-12-22T14:00:00.000Z",
      draft_expires_at: "2026-12-22T16:00:00.000Z", circle_id: "circle-1" },
    { id: "c2345678-1234-4234-8234-123456789abc", visibility: "public", status: "awaiting_payment",
      initial_payment_status: "pending", scheduled_start_at: "2026-12-22T15:00:00.000Z",
      draft_expires_at: "2026-12-22T17:00:00.000Z", circle_id: "circle-1" },
    { id: "d2345678-1234-4234-8234-123456789abc", visibility: "private", status: "awaiting_payment",
      initial_payment_status: "succeeded", scheduled_start_at: "2026-12-22T15:00:00.000Z",
      draft_expires_at: "2026-12-22T17:00:00.000Z", circle_id: null }
  );
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/public", { method: "GET" }),
    env, json: jsonResponse, nowMs: Date.parse("2026-12-22T12:00:00.000Z")
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.upcoming.length, 1);
  assert.equal(payload.upcoming[0].id, "a2345678-1234-4234-8234-123456789abc");
  assert.equal(payload.upcoming[0].scheduledStartAt, "2026-12-22T14:00:00.000Z");
  assert.equal(payload.upcoming[0].circle.name, "My Circle");
});

test("account can list only its own broadcasts", async () => {
  const { env, rows } = makeEnv();
  rows.push({
    id: "11111111-1111-4111-8111-111111111111", account_id: "acct-1",
    visibility: "private", circle_id: null, recording_choice: "none", status: "draft",
    max_duration_ms: 1800000, maximum_charge_cents: 250,
    final_payment_status: "failed", final_payment_cents: 750, final_payment_requires_action: 1,
    created_at: "2026-12-21T12:00:00.000Z", draft_expires_at: "2026-12-22T12:00:00.000Z"
  });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/mine", { method: "GET" }), env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.broadcasts.length, 1);
  assert.equal(payload.broadcasts[0].id, rows[0].id);
  assert.equal(payload.broadcasts[0].finalPaymentStatus, "failed");
  assert.equal(payload.broadcasts[0].finalPaymentCents, 750);
  assert.equal(payload.broadcasts[0].finalPaymentRequiresAction, true);
  assert.equal("private_link_token_hash" in payload.broadcasts[0], false);
});

test("account can cancel only its own unstarted draft", async () => {
  const { env, rows, storageReservations } = makeEnv();
  const id = "11111111-1111-4111-8111-111111111111";
  rows.push({ id, account_id: "acct-1", status: "draft" });
  storageReservations.push({ id: "res-" + id, broadcast_id: id, account_id: "acct-1", status: "active", reserved_bytes: 1000, expires_at: "2099-01-01T00:00:00.000Z" });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/drafts/" + id + "/cancel"), env, json: jsonResponse
  });
  assert.equal(result.status, 200);
  assert.equal(rows[0].status, "cancelled");
  assert.equal(storageReservations[0].status, "released");
});

test("account cannot cancel a broadcast owned by someone else", async () => {
  const { env, rows } = makeEnv();
  const id = "22222222-2222-4222-8222-222222222222";
  rows.push({ id, account_id: "acct-other", status: "draft" });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/drafts/" + id + "/cancel"), env, json: jsonResponse
  });
  assert.equal(result.status, 404);
  assert.equal(rows[0].status, "draft");
});

test("circle picker returns only account-owned eligible circles", async () => {
  const { env, calls } = makeEnv();
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/circles", { method: "GET" }), env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.circles.length, 1);
  assert.equal(payload.circles[0].id, "circle-1");
  assert.ok(calls.find(call => call.sql.includes("FROM circles")).sql.includes("lower(trim(host_email))=?"));
});

test("circle picker requires an authenticated account", async () => {
  const { env } = makeEnv({ account: false });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/circles", { method: "GET" }), env, json: jsonResponse
  });
  assert.equal(result.status, 401);
});

test("account cannot accumulate more than five unexpired drafts", async () => {
  const { env, rows } = makeEnv();
  enableCheckout(env);
  for (let i = 0; i < 5; i++) rows.push({
    id: "33333333-3333-4333-8333-33333333333" + i,
    account_id: "acct-1", status: "draft",
    draft_expires_at: "2099-01-01T00:00:00.000Z"
  });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/drafts", { payload: setup(), idempotencyKey: "request-key-000005" }),
    env, json: jsonResponse
  });
  assert.equal(result.status, 429);
  assert.equal(rows.length, 5);
});

test("listing drafts expires stale unstarted drafts", async () => {
  const { env, rows, storageReservations } = makeEnv();
  rows.push({
    id: "44444444-4444-4444-8444-444444444444", account_id: "acct-1",
    visibility: "private", circle_id: null, recording_choice: "none", status: "draft",
    max_duration_ms: 1800000, maximum_charge_cents: 250,
    created_at: "2026-12-19T12:00:00.000Z", draft_expires_at: "2026-12-20T12:00:00.000Z"
  });
  storageReservations.push({ id: "res-expired", broadcast_id: rows[0].id, account_id: "acct-1", status: "active", reserved_bytes: 1000, expires_at: "2026-12-20T12:00:00.000Z" });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/mine", { method: "GET" }), env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(rows[0].status, "expired");
  assert.equal(storageReservations[0].status, "released");
  assert.equal(payload.broadcasts[0].status, "expired");
});

test("public livestream directory returns only live public streams", async () => {
  const { env, liveRows } = makeEnv();
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  liveRows.push(
    { id: "55555555-5555-4555-8555-555555555555", visibility: "public", status: "live", hard_deadline_at: future, mux_playback_id: "public-playback", mux_playback_policy: "public", circle_id: "circle-1", circle_name: "My Circle", circle_neighborhood: "Brooklyn", started_at: new Date().toISOString() },
    { id: "66666666-6666-4666-8666-666666666666", visibility: "private", status: "live", hard_deadline_at: future, mux_playback_id: "private-playback", mux_playback_policy: "signed" },
    { id: "77777777-7777-4777-8777-777777777777", visibility: "public", status: "ended", hard_deadline_at: future, mux_playback_id: "ended-playback", mux_playback_policy: "public" }
  );
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/public", { method: "GET" }), env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.broadcasts.length, 1);
  assert.equal(payload.broadcasts[0].playbackId, "public-playback");
  assert.equal(payload.broadcasts[0].circle.name, "My Circle");
});

test("public livestream watch endpoint exposes only a live public playback ID", async () => {
  const { env, liveRows } = makeEnv();
  const id = "55555555-5555-4555-8555-555555555555";
  liveRows.push({
    id, visibility: "public", status: "live",
    hard_deadline_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    mux_playback_id: "public-playback", mux_playback_policy: "public",
    circle_id: "circle-1", circle_name: "My Circle", circle_neighborhood: "Brooklyn",
    started_at: new Date().toISOString()
  });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/public/" + id, { method: "GET" }), env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.playbackId, "public-playback");
  assert.equal(payload.circle.name, "My Circle");
});

test("private link returns a short-lived Mux JWT without exposing the stored token hash", async () => {
  const { env, liveRows } = makeEnv();
  const privateToken = "a".repeat(64);
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" }
  });
  env.MUX_SIGNING_KEY_ID = "mux-signing-key-123";
  env.MUX_SIGNING_PRIVATE_KEY = Buffer.from(privateKey, "utf8").toString("base64");
  liveRows.push({
    id: "88888888-8888-4888-8888-888888888888",
    visibility: "private", status: "live",
    hard_deadline_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    mux_playback_id: "private-playback", mux_playback_policy: "signed",
    private_link_token_hash: await hashOpaqueToken(privateToken),
    circle_name: null, circle_neighborhood: null
  });
  const result = await handleLivestreamRoute({
    request: new Request("https://example.com/api/livestream/private", { method: "GET", headers: { authorization: "Bearer " + privateToken } }), env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.playbackId, "private-playback");
  assert.equal(typeof payload.playbackToken, "string");
  assert.equal("private_link_token_hash" in payload, false);
  const claims = JSON.parse(Buffer.from(payload.playbackToken.split(".")[1], "base64url").toString("utf8"));
  assert.equal(claims.sub, "private-playback");
  assert.equal(claims.aud, "v");
});

test("private link does not disclose playback details when signing config is missing", async () => {
  const { env, liveRows } = makeEnv();
  const privateToken = "b".repeat(64);
  liveRows.push({
    id: "99999999-9999-4999-8999-999999999999",
    visibility: "private", status: "live",
    hard_deadline_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    mux_playback_id: "private-playback", mux_playback_policy: "signed",
    private_link_token_hash: await hashOpaqueToken(privateToken)
  });
  const result = await handleLivestreamRoute({
    request: new Request("https://example.com/api/livestream/private", { method: "GET", headers: { authorization: "Bearer " + privateToken } }), env, json: jsonResponse
  });
  assert.equal(result.status, 503);
});

test("recording preflight reports the existing media quota", async () => {
  const { env } = makeEnv({ storage: { quota_bytes: 10 * 1024 ** 3, used_bytes: 1 * 1024 ** 3, upload_reserved_bytes: 256 * 1024 ** 2, livestream_reserved_bytes: 256 * 1024 ** 2 } });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/preflight", { payload: setup() }), env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.recordingStorage.reservedBytes, 512 * 1024 ** 2);
  assert.equal(payload.recordingStorage.availableBytes, 8.5 * 1024 ** 3);
});

test("recording preflight blocks when no hosted media storage remains", async () => {
  const { env } = makeEnv({ storage: { quota_bytes: 2_000_000_000, used_bytes: 2_000_000_000, upload_reserved_bytes: 0, livestream_reserved_bytes: 0 } });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/preflight", { payload: setup() }), env, json: jsonResponse
  });
  assert.equal(result.status, 409);
  assert.match((await result.json()).error, /no available hosted media storage/);
});

test("no-recording preflight does not require media storage", async () => {
  const { env, calls } = makeEnv({ storage: { quota_bytes: 2_000_000_000, used_bytes: 2_000_000_000, upload_reserved_bytes: 0, livestream_reserved_bytes: 0 } });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/preflight", { payload: setup({ recordingChoice: "none" }) }), env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.recordingStorage, null);
  assert.equal(calls.some(call => call.sql.includes("AS quota_bytes")), false);
});

test("saving a recording draft is blocked when hosted media storage is full", async () => {
  const { env, rows, storageReservations } = makeEnv({ storage: { quota_bytes: 2_000_000_000, used_bytes: 2_000_000_000, upload_reserved_bytes: 0, livestream_reserved_bytes: 0 } });
  enableCheckout(env);
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/drafts", { payload: setup(), idempotencyKey: "request-key-000006" }),
    env, json: jsonResponse
  });
  assert.equal(result.status, 409);
  assert.equal(rows.length, 0);
  assert.equal(storageReservations.length, 0);
});


test("recording preflight blocks a long session when some but insufficient space remains", async () => {
  const { env } = makeEnv({ storage: { quota_bytes: 4 * 1024 ** 3, used_bytes: 1 * 1024 ** 3, upload_reserved_bytes: 0, livestream_reserved_bytes: 0 } });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/preflight", { payload: setup() }), env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 409);
  assert.equal(payload.estimatedRecordingBytes, 6210000000);
  assert.equal(payload.shortfallBytes, 6210000000 - 3 * 1024 ** 3);
});

test("no-recording draft does not create a storage reservation", async () => {
  const { env, storageReservations } = makeEnv({ storage: { quota_bytes: 0, used_bytes: 0, upload_reserved_bytes: 0, livestream_reserved_bytes: 0 } });
  enableCheckout(env);
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/drafts", {
      payload: setup({ recordingChoice: "none" }), idempotencyKey: "request-key-000007"
    }), env, json: jsonResponse
  });
  assert.equal(result.status, 201);
  assert.equal(storageReservations.length, 0);
});

test("host token refresh requires an authenticated owner and active provider session", async () => {
  const { env, liveRows } = makeEnv();
  const nowMs = Date.parse("2026-12-22T04:00:00.000Z");
  const broadcastId = "12345678-1234-4234-8234-123456789abc";
  liveRows.push({
    id: broadcastId, account_id: "acct-1", status: "live",
    realtimekit_meeting_id: "22345678-1234-4234-8234-123456789abc",
    realtimekit_host_participant_id: "32345678-1234-4234-8234-123456789abc",
    hard_deadline_at: "2026-12-22T06:00:00.000Z", started_at: "2026-12-22T00:00:00.000Z", max_duration_ms: 21600000
  });
  Object.assign(env, {
    REALTIMEKIT_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    REALTIMEKIT_APP_ID: "42345678-1234-4234-8234-123456789abc",
    REALTIMEKIT_API_TOKEN: "test-api-token"
  });
  let captured;
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + broadcastId + "/host-token"),
    env, json: jsonResponse, nowMs,
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return jsonResponse({ success: true, data: { token: "refreshed-host-token", expires_on: "2026-12-22T06:05:00.000Z" } });
    }
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.authToken, "refreshed-host-token");
  assert.equal(payload.broadcastId, broadcastId);
  assert.equal(payload.hardDeadlineAt, "2026-12-22T06:00:00.000Z");
  assert.ok(captured.url.endsWith("/meetings/22345678-1234-4234-8234-123456789abc/participants/32345678-1234-4234-8234-123456789abc/token"));
  assert.equal(captured.options.method, "POST");
});

test("host token refresh is not returned if shutdown wins the provider-call race", async () => {
  const { env, liveRows } = makeEnv();
  const nowMs = Date.parse("2026-12-22T04:00:00.000Z");
  const broadcastId = "12345678-1234-4234-8234-123456789abc";
  const meetingId = "22345678-1234-4234-8234-123456789abc";
  const participantId = "32345678-1234-4234-8234-123456789abc";
  liveRows.push({
    id: broadcastId, account_id: "acct-1", status: "live",
    realtimekit_meeting_id: meetingId,
    realtimekit_host_participant_id: participantId,
    hard_deadline_at: "2026-12-22T06:00:00.000Z",
    started_at: "2026-12-22T00:00:00.000Z",
    max_duration_ms: 21600000
  });
  Object.assign(env, {
    REALTIMEKIT_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    REALTIMEKIT_APP_ID: "42345678-1234-4234-8234-123456789abc",
    REALTIMEKIT_API_TOKEN: "test-api-token"
  });
  const providerCalls = [];
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + broadcastId + "/host-token"),
    env, json: jsonResponse, nowMs,
    fetchImpl: async (url, options) => {
      providerCalls.push({ url: String(url), method: options.method });
      if (options.method === "POST") {
        liveRows[0].status = "ending";
        return jsonResponse({ success: true, data: { token: "must-not-be-returned", expires_on: "2026-12-22T06:05:00.000Z" } });
      }
      if (options.method === "DELETE") return jsonResponse({ success: true, data: {} });
      throw new Error("Unexpected provider request");
    }
  });
  const payload = await result.json();
  assert.equal(result.status, 409);
  assert.equal(payload.authToken, undefined);
  assert.match(payload.error, /ending or no longer accepts host connections/i);
  assert.deepEqual(providerCalls.map(call => call.method), ["POST", "DELETE"]);
  assert.ok(providerCalls[1].url.endsWith("/meetings/" + meetingId + "/participants/" + participantId));
});

test("host token refresh refuses broadcasts owned by another account", async () => {
  const { env, liveRows } = makeEnv();
  liveRows.push({
    id: "12345678-1234-4234-8234-123456789abc", account_id: "different-account",
    status: "live", realtimekit_meeting_id: "22345678-1234-4234-8234-123456789abc",
    realtimekit_host_participant_id: "32345678-1234-4234-8234-123456789abc",
    hard_deadline_at: "2026-12-22T06:00:00.000Z"
  });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/12345678-1234-4234-8234-123456789abc/host-token"),
    env, json: jsonResponse
  });
  assert.equal(result.status, 404);
});

test("host token refresh refuses ended or expired broadcasts", async () => {
  const { env, liveRows } = makeEnv();
  liveRows.push({
    id: "12345678-1234-4234-8234-123456789abc", account_id: "acct-1",
    status: "ended", realtimekit_meeting_id: "22345678-1234-4234-8234-123456789abc",
    realtimekit_host_participant_id: "32345678-1234-4234-8234-123456789abc",
    hard_deadline_at: "2026-12-22T06:00:00.000Z"
  });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/12345678-1234-4234-8234-123456789abc/host-token"),
    env, json: jsonResponse
  });
  assert.equal(result.status, 409);
});


test("public recording directory exposes only completed public recordings on approved active circles", async () => {
  let query = "";
  const env = {
    DB: {
      prepare(sql) {
        query = sql;
        return { bind() { return { async all() {
          return { results: [{
            id: "11111111-1111-4111-8111-111111111111",
            media_item_id: "22222222-2222-4222-8222-222222222222",
            started_at: "2026-12-22T02:00:00.000Z",
            ended_at: "2026-12-22T03:00:00.000Z",
            display_name: "Weekday Farbrengen livestream",
            public_view_count: 23,
            circle_id: "33333333-3333-4333-8333-333333333333",
            circle_name: "Learning Circle",
            circle_neighborhood: "Brooklyn"
          }] };
        } }; } };
      }
    }
  };
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/public-recordings", { method: "GET" }),
    env,
    json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.recordings.length, 1);
  assert.equal(payload.recordings[0].mediaItemId, "22222222-2222-4222-8222-222222222222");
  assert.equal(payload.recordings[0].circle.name, "Learning Circle");
  assert.equal(payload.recordings[0].viewCount, 23);
  assert.ok(query.includes("mi.public_view_count"));
  assert.ok(query.includes("b.recording_choice='public' AND b.status='ended'"));
  assert.ok(query.includes("b.recording_import_status='ready'"));
  assert.ok(!query.includes("b.visibility='public'"));
  assert.ok(query.includes("mi.visibility='public' AND mi.status='ready'"));
  assert.ok(query.includes("c.status='open' AND c.creator_status='active' AND c.audience='Men'"));
});

test("host token refresh requires the shared account session", async () => {
  const { env } = makeEnv({ account: false });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/12345678-1234-4234-8234-123456789abc/host-token"),
    env, json: jsonResponse
  });
  assert.equal(result.status, 401);
});


test("authenticated host can end a live broadcast and request provider shutdown", async () => {
  const { env, liveRows, calls } = makeEnv();
  const id = "55555555-5555-4555-8555-555555555555";
  liveRows.push({
    id, account_id: "acct-1", status: "live", started_at: "2026-12-22T03:00:00.000Z",
    mux_live_stream_id: "mux-live-123456",
    realtimekit_meeting_id: "12345678-1234-4234-8234-123456789abc",
    ended_at: null
  });
  Object.assign(env, {
    MUX_TOKEN_ID: "mux-id",
    MUX_TOKEN_SECRET: "mux-secret",
    REALTIMEKIT_ACCOUNT_ID: "account-id",
    REALTIMEKIT_APP_ID: "app-id",
    REALTIMEKIT_API_TOKEN: "realtimekit-token"
  });
  const providerCalls = [];
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + id + "/end", { method: "POST" }),
    env,
    json: jsonResponse,
    fetchImpl: async (url, options = {}) => {
      providerCalls.push({ url: String(url), method: options.method || "GET" });
      if (String(url).includes("api.mux.com")) return new Response("temporary failure", { status: 503 });
      return new Response(JSON.stringify({ success: true, data: { id } }), {
        status: 200, headers: { "content-type": "application/json" }
      });
    }
  });
  const payload = await result.json();
  assert.equal(result.status, 202);
  assert.equal(payload.status, "ending");
  assert.equal(payload.providerStop, "stream_stopped");
  assert.match(payload.message, /broadcast has been cut off.*other provider session in the background/i);
  assert.equal(liveRows[0].status, "ending");
  assert.equal(providerCalls.length, 3);
  assert.ok(providerCalls.some(call => call.url.includes("live-streams/mux-live-123456/disable")));
  assert.ok(providerCalls.some(call => call.method === "GET" && call.url.includes("live-streams/mux-live-123456")));
  assert.ok(providerCalls.some(call => call.url.includes("/meetings/12345678-1234-4234-8234-123456789abc")));
  assert.ok(calls.some(call => call.sql.includes("SET status=CASE")));
});

test("private livestream share-link creation returns a one-time token and stores only its hash", async () => {
  const { env, liveRows } = makeEnv();
  const broadcastId = "12345678-1234-4234-8234-123456789abc";
  liveRows.push({
    id: broadcastId, account_id: "acct-1", visibility: "private", status: "live",
    private_link_token_hash: "old-token-hash"
  });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + broadcastId + "/private-link"),
    env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.match(payload.privateUrl, /^https:\/\/example\.com\/livestream-watch\.html\?private=[a-f0-9]{64}$/);
  const token = new URL(payload.privateUrl).searchParams.get("private");
  assert.equal(token.length, 64);
  assert.equal(liveRows[0].private_link_token_hash, await hashOpaqueToken(token));
  assert.notEqual(liveRows[0].private_link_token_hash, "old-token-hash");
  assert.match(payload.message, /previously shared private link has been revoked/i);
});

test("private livestream share-link creation rejects public broadcasts", async () => {
  const { env, liveRows } = makeEnv();
  liveRows.push({
    id: "12345678-1234-4234-8234-123456789abc", account_id: "acct-1",
    visibility: "public", status: "live"
  });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/12345678-1234-4234-8234-123456789abc/private-link"),
    env, json: jsonResponse
  });
  assert.equal(result.status, 409);
  assert.match((await result.json()).error, /Only a private livestream/);
});

test("private livestream share-link creation is scoped to the account owner", async () => {
  const { env, liveRows } = makeEnv();
  liveRows.push({
    id: "12345678-1234-4234-8234-123456789abc", account_id: "different-account",
    visibility: "private", status: "live"
  });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/12345678-1234-4234-8234-123456789abc/private-link"),
    env, json: jsonResponse
  });
  assert.equal(result.status, 404);
});

test("private playback requires the bearer token header and never accepts it in the API path", async () => {
  const { env, calls } = makeEnv();
  const missing = await handleLivestreamRoute({
    request: new Request("https://example.com/api/livestream/private", { method: "GET" }),
    env, json: jsonResponse
  });
  assert.equal(missing.status, 400);
  assert.equal(calls.length, 0);
  const legacyPath = await handleLivestreamRoute({
    request: new Request("https://example.com/api/livestream/private/" + "a".repeat(64), { method: "GET" }),
    env, json: jsonResponse
  });
  assert.equal(legacyPath, null);
});

test("host broadcast status endpoint returns only the owner's operational state", async () => {
  const { env, liveRows } = makeEnv();
  const broadcastId = "12345678-1234-4234-8234-123456789abc";
  liveRows.push({
    id: broadcastId, account_id: "acct-1", status: "live", visibility: "private",
    started_at: "2026-12-22T04:00:00.000Z", hard_deadline_at: "2026-12-22T10:00:00.000Z",
    ended_at: null, recording_choice: "private", recording_import_status: "pending",
    private_link_token_hash: "must-not-be-returned"
  });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + broadcastId + "/status", { method: "GET" }),
    env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.status, "live");
  assert.equal(payload.visibility, "private");
  assert.equal(payload.recordingImportStatus, "pending");
  assert.equal(Object.hasOwn(payload, "private_link_token_hash"), false);
});

test("host broadcast status endpoint is scoped to the shared account", async () => {
  const { env, liveRows } = makeEnv();
  liveRows.push({
    id: "12345678-1234-4234-8234-123456789abc", account_id: "different-account",
    status: "live", visibility: "public", recording_choice: "none"
  });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/12345678-1234-4234-8234-123456789abc/status", { method: "GET" }),
    env, json: jsonResponse
  });
  assert.equal(result.status, 404);
});

test("preflight blocks accounts with an unpaid balance from an earlier livestream", async () => {
  const balance = {
    id: "33333333-3333-4333-8333-333333333333",
    final_payment_cents: 750,
    final_payment_status: "failed",
    final_payment_requires_action: 1
  };
  const { env } = makeEnv({ outstandingBalance: balance });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/preflight", { payload: setup() }),
    env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 402);
  assert.equal(payload.code, "outstanding_livestream_balance");
  assert.equal(payload.outstandingBalance.amountCents, 750);
  assert.equal(payload.outstandingBalance.requiresCustomerAction, true);
});

test("draft creation is blocked until an earlier livestream balance is paid", async () => {
  const balance = {
    id: "44444444-4444-4444-8444-444444444444",
    final_payment_cents: 500,
    final_payment_status: "pending",
    final_payment_requires_action: 0
  };
  const { env, rows } = makeEnv({ outstandingBalance: balance });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/drafts", {
      payload: setup(), idempotencyKey: "blocked-draft-key-0001"
    }),
    env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 402);
  assert.equal(payload.code, "outstanding_livestream_balance");
  assert.equal(payload.outstandingBalance.broadcastId, balance.id);
  assert.equal(rows.length, 0);
});

test("draft creation is blocked while a failed unstarted livestream refund remains unresolved", async () => {
  const balance = {
    id: "44444444-4444-4444-8444-444444444444",
    status: "failed", started_at: null,
    initial_payment_cents: 250, initial_payment_status: "pending",
    final_payment_status: "not_started", final_payment_requires_action: 0
  };
  const { env, rows } = makeEnv({ outstandingBalance: balance });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/drafts", {
      payload: setup(), idempotencyKey: "blocked-unstarted-refund-key-01"
    }),
    env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 402);
  assert.equal(payload.code, "outstanding_livestream_balance");
  assert.equal(payload.outstandingBalance.broadcastId, balance.id);
  assert.equal(payload.outstandingBalance.paymentStage, "initial_refund");
  assert.equal(payload.outstandingBalance.amountCents, 250);
  assert.match(payload.error, /refund is still unresolved/);
  assert.equal(rows.length, 0);
});

test("starting a prepared broadcast is blocked while an earlier balance remains unpaid", async () => {
  const id = "55555555-5555-4555-8555-555555555555";
  const balance = {
    id: "66666666-6666-4666-8666-666666666666",
    final_payment_cents: 1000,
    final_payment_status: "pending",
    final_payment_requires_action: 1
  };
  const { env, rows } = makeEnv({ outstandingBalance: balance });
  rows.push({
    id, account_id: "acct-1", status: "awaiting_payment",
    initial_payment_status: "succeeded", initial_payment_ref: "pi_initial_123456",
    payment_provider: "stripe", draft_expires_at: "2099-01-01T00:00:00.000Z",
    visibility: "private", recording_choice: "none", max_duration_ms: 1800000
  });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + id + "/start"),
    env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 402);
  assert.equal(payload.code, "outstanding_livestream_balance");
  assert.equal(payload.outstandingBalance.broadcastId, balance.id);
  assert.equal(payload.outstandingBalance.amountCents, 1000);
  assert.equal(rows[0].status, "awaiting_payment");
});

test("host token cannot be issued for a prepared broadcast while an older balance is unpaid", async () => {
  const broadcastId = "12345678-1234-4234-8234-123456789abc";
  const balance = {
    id: "77777777-7777-4777-8777-777777777777",
    final_payment_cents: 1250,
    final_payment_status: "failed",
    final_payment_requires_action: 1
  };
  const { env, liveRows } = makeEnv({ outstandingBalance: balance });
  liveRows.push({
    id: broadcastId, account_id: "acct-1", status: "ready",
    realtimekit_meeting_id: "22345678-1234-4234-8234-123456789abc",
    realtimekit_host_participant_id: "32345678-1234-4234-8234-123456789abc",
    hard_deadline_at: "2026-12-22T06:00:00.000Z"
  });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + broadcastId + "/host-token"),
    env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 402);
  assert.equal(payload.code, "outstanding_livestream_balance");
  assert.equal(payload.outstandingBalance.amountCents, 1250);
});

test("host can create a new on-session payment session for a refunded final balance", async () => {
  const { env, liveRows, calls } = makeEnv();
  env.STRIPE_SECRET_KEY = "sk_test_123456789";
  env.STRIPE_PUBLISHABLE_KEY = "pk_test_123456789";
  const id = "12345678-1234-4234-8234-123456789abc";
  liveRows.push({ id, account_id: "acct-1", status: "ended", started_at: "2026-12-22T03:00:00.000Z",
    provider_customer_ref: "cus_123456789", final_payment_ref: "pi_refunded_123456789",
    final_payment_cents: 750, maximum_charge_cents: 1000, initial_payment_cents: 250,
    final_payment_status: "refunded", final_payment_requires_action: 0 });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + id + "/final-payment-retry"),
    env, json: jsonResponse, nowMs: Date.parse("2026-12-22T04:00:00.000Z"),
    fetchImpl: async (url, options) => {
      assert.ok(String(url).endsWith("/payment_intents"));
      const params = new URLSearchParams(options.body);
      assert.equal(params.get("amount"), "750");
      assert.equal(params.get("customer"), "cus_123456789");
      assert.equal(params.get("metadata[payment_stage]"), "final_balance");
      assert.equal(options.headers["idempotency-key"], "wf-live-final-repay-" + id + "-pi_refunded_123456789");
      return new Response(JSON.stringify({ id: "pi_repay_123456789", client_secret: "pi_repay_secret",
        amount: 750, currency: "usd", customer: "cus_123456789", status: "requires_payment_method" }));
    }
  });
  const payload = await result.json();
  assert.equal(result.status, 200); assert.equal(payload.paymentIntentId, "pi_repay_123456789");
  assert.equal(payload.amountCents, 750);
  assert.equal(liveRows[0].final_payment_status, "pending");
  assert.equal(liveRows[0].final_payment_ref, "pi_repay_123456789");
  assert.equal(liveRows[0].final_payment_requires_action, 1);
  assert.ok(calls.some(call => call.sql.includes("final_payment_status='refunded' AND final_payment_ref=?")));
});

test("final-balance repayment is rejected unless the broadcast has a refunded balance", async () => {
  const { env, liveRows } = makeEnv(); env.STRIPE_SECRET_KEY = "sk_test_123456789";
  env.STRIPE_PUBLISHABLE_KEY = "pk_test_123456789";
  const id = "22345678-1234-4234-8234-123456789abc";
  liveRows.push({ id, account_id: "acct-1", status: "ended", started_at: "2026-12-22T03:00:00.000Z",
    provider_customer_ref: "cus_123456789", final_payment_ref: "pi_pending_123456789",
    final_payment_cents: 750, maximum_charge_cents: 1000, initial_payment_cents: 250,
    final_payment_status: "pending", final_payment_requires_action: 1 });
  let stripeCalled = false;
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + id + "/final-payment-retry"),
    env, json: jsonResponse, fetchImpl: async () => { stripeCalled = true; throw new Error("must not call Stripe"); }
  });
  assert.equal(result.status, 409); assert.equal(stripeCalled, false);
});


test("final-balance repayment cannot access another account's broadcast", async () => {
  const { env, liveRows } = makeEnv(); env.STRIPE_SECRET_KEY = "sk_test_123456789";
  env.STRIPE_PUBLISHABLE_KEY = "pk_test_123456789";
  const id = "32345678-1234-4234-8234-123456789abc";
  liveRows.push({ id, account_id: "acct-other", status: "ended", started_at: "2026-12-22T03:00:00.000Z",
    provider_customer_ref: "cus_123456789", final_payment_ref: "pi_refunded_123456789",
    final_payment_cents: 500, maximum_charge_cents: 1000, initial_payment_cents: 250, final_payment_status: "refunded" });
  let stripeCalled = false;
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + id + "/final-payment-retry"), env, json: jsonResponse,
    fetchImpl: async () => { stripeCalled = true; throw new Error("must not call Stripe"); }
  });
  assert.equal(result.status, 404);
  assert.equal(stripeCalled, false);
});

test("final-balance repayment refuses an amount above the original host authorization", async () => {
  const { env, liveRows } = makeEnv(); env.STRIPE_SECRET_KEY = "sk_test_123456789";
  env.STRIPE_PUBLISHABLE_KEY = "pk_test_123456789";
  const id = "42345678-1234-4234-8234-123456789abc";
  liveRows.push({ id, account_id: "acct-1", status: "ended", started_at: "2026-12-22T03:00:00.000Z",
    provider_customer_ref: "cus_123456789", final_payment_ref: "pi_refunded_123456789",
    final_payment_cents: 751, maximum_charge_cents: 1000, initial_payment_cents: 250, final_payment_status: "refunded" });
  let stripeCalled = false;
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + id + "/final-payment-retry"), env, json: jsonResponse,
    fetchImpl: async () => { stripeCalled = true; throw new Error("must not call Stripe"); }
  });
  assert.equal(result.status, 409);
  assert.equal(stripeCalled, false);
});


test("scheduled broadcast cannot be prepared before its scheduled time", async () => {
  const { env, liveRows } = makeEnv();
  const id = "b2345678-1234-4234-8234-123456789abc";
  liveRows.push({
    id, account_id: "acct-1", status: "awaiting_payment", visibility: "public",
    scheduled_start_at: "2026-12-22T13:00:00.000Z", initial_payment_status: "succeeded",
    initial_payment_ref: "pi_paid_123456789", payment_provider: "stripe",
    draft_expires_at: "2026-12-22T15:00:00.000Z"
  });
  let providerCalled = false;
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + id + "/start", { method: "POST" }),
    env, json: jsonResponse,
    nowMs: Date.parse("2026-12-22T12:30:00.000Z"),
    fetchImpl: async () => { providerCalled = true; throw new Error("provider must not be called early"); }
  });
  const payload = await result.json();
  assert.equal(result.status, 409);
  assert.equal(payload.scheduledStartAt, "2026-12-22T13:00:00.000Z");
  assert.match(payload.error, /scheduled/i);
  assert.equal(providerCalled, false);
});

test("preflight blocks a broadcast whose initial charge was refunded after it went live", async () => {
  const balance = {
    id: "88888888-8888-4888-8888-888888888888", initial_payment_cents: 250, initial_payment_status: "refunded",
    final_payment_cents: null, final_payment_status: "succeeded", final_payment_requires_action: 0
  };
  const { env, calls } = makeEnv({ outstandingBalance: balance });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/preflight", { payload: setup() }), env, json: jsonResponse
  });
  const payload = await result.json();
  assert.equal(result.status, 402);
  assert.equal(payload.code, "outstanding_livestream_balance");
  assert.equal(payload.outstandingBalance.paymentStage, "initial");
  assert.equal(payload.outstandingBalance.amountCents, 250);
  assert.equal(payload.outstandingBalance.paymentStatus, "refunded");
  assert.match(payload.error, /refunded after it started/);
  assert.ok(calls.some(call => call.sql.includes("initial_payment_status!='succeeded' OR final_payment_status!='succeeded'")));
});


test("new draft payment intent is blocked while an earlier livestream balance is due", async () => {
  const balance = { id: "99999999-9999-4999-8999-999999999999", initial_payment_cents: 250,
    initial_payment_status: "succeeded", final_payment_cents: 500, final_payment_status: "failed",
    final_payment_requires_action: 1 };
  const { env, rows } = makeEnv({ outstandingBalance: balance });
  const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  rows.push({ id, account_id: "acct-1", status: "draft", draft_expires_at: "2099-01-01T00:00:00.000Z",
    initial_payment_status: "not_started", initial_payment_cents: 250, maximum_charge_cents: 1000 });
  let stripeCalled = false;
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/drafts/" + id + "/payment-intent"), env, json: jsonResponse,
    fetchImpl: async () => { stripeCalled = true; throw new Error("must not call Stripe"); }
  });
  const payload = await result.json();
  assert.equal(result.status, 402);
  assert.equal(payload.code, "outstanding_livestream_balance");
  assert.equal(stripeCalled, false);
});


test("final-payment session cannot expose another account's Stripe client secret", async () => {
  const { env, liveRows } = makeEnv();
  env.STRIPE_PUBLISHABLE_KEY = "pk_test_123456789";
  const id = "52345678-1234-4234-8234-123456789abc";
  liveRows.push({ id, account_id: "acct-other", provider_customer_ref: "cus_other_123",
    final_payment_ref: "pi_other_123456789", final_payment_cents: 500,
    final_payment_status: "pending", final_payment_requires_action: 1 });
  let stripeCalled = false;
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + id + "/final-payment-session", { method: "GET" }),
    env, json: jsonResponse,
    fetchImpl: async () => { stripeCalled = true; throw new Error("must not retrieve another account's intent"); }
  });
  assert.equal(result.status, 404);
  assert.equal(stripeCalled, false);
});

test("final-payment session creates a new on-session PaymentIntent when no saved payment method exists", async () => {
  const { env, liveRows } = makeEnv();
  enableCheckout(env);
  const id = "82345678-1234-4234-8234-123456789abc";
  const broadcast = {
    id, account_id: "acct-1", provider_customer_ref: "cus_final_123456",
    final_payment_ref: null, final_payment_cents: 500, final_payment_status: "failed",
    final_payment_requires_action: 1, initial_payment_cents: 250, maximum_charge_cents: 3000
  };
  liveRows.push(broadcast);
  const stripeCalls = [];
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + id + "/final-payment-session", { method: "GET" }),
    env, json: jsonResponse,
    fetchImpl: async (url, options) => {
      stripeCalls.push({ url: String(url), method: options.method, key: options.headers["idempotency-key"] });
      return jsonResponse({
        id: "pi_final_new_123456", client_secret: "pi_final_new_secret",
        amount: 500, currency: "usd", customer: broadcast.provider_customer_ref,
        status: "requires_payment_method"
      });
    }
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.paymentIntentId, "pi_final_new_123456");
  assert.equal(payload.status, "requires_payment_method");
  assert.equal(payload.needsCard, true);
  assert.equal(broadcast.final_payment_ref, "pi_final_new_123456");
  assert.equal(broadcast.final_payment_status, "pending");
  assert.equal(stripeCalls.length, 1);
  assert.equal(stripeCalls[0].key, "wf-live-final-recovery-" + id + "-500");
});

test("final-payment session replaces a canceled PaymentIntent instead of returning an unusable client secret", async () => {
  const { env, liveRows } = makeEnv();
  enableCheckout(env);
  const id = "92345678-1234-4234-8234-123456789abc";
  const oldReference = "pi_final_old_123456";
  const customerId = "cus_final_123456";
  const broadcast = {
    id, account_id: "acct-1", provider_customer_ref: customerId,
    final_payment_ref: oldReference, final_payment_cents: 500, final_payment_status: "failed",
    final_payment_requires_action: 1, initial_payment_cents: 250, maximum_charge_cents: 3000
  };
  liveRows.push(broadcast);
  const stripeCalls = [];
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + id + "/final-payment-session", { method: "GET" }),
    env, json: jsonResponse,
    fetchImpl: async (url, options) => {
      stripeCalls.push({ url: String(url), method: options.method, key: options.headers["idempotency-key"] });
      if (options.method === "GET") return jsonResponse({
        id: oldReference, client_secret: "pi_final_old_secret", amount: 500, currency: "usd",
        customer: customerId, status: "canceled",
        metadata: { broadcast_id: id, account_id: "acct-1", payment_stage: "final_balance" }
      });
      return jsonResponse({
        id: "pi_final_replacement_123456", client_secret: "pi_final_replacement_secret",
        amount: 500, currency: "usd", customer: customerId, status: "requires_payment_method"
      });
    }
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.paymentIntentId, "pi_final_replacement_123456");
  assert.equal(broadcast.final_payment_ref, "pi_final_replacement_123456");
  assert.equal(stripeCalls.length, 2);
  assert.equal(stripeCalls[1].key, "wf-live-final-recovery-" + id + "-" + oldReference);
});

test("payment status cannot disclose another account's payment state", async () => {
  const { env, liveRows } = makeEnv();
  const id = "62345678-1234-4234-8234-123456789abc";
  liveRows.push({ id, account_id: "acct-other", status: "ended", initial_payment_status: "succeeded",
    final_payment_status: "pending", final_payment_requires_action: 1,
    initial_payment_cents: 250, maximum_charge_cents: 3000 });
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/broadcasts/" + id + "/payment-status", { method: "GET" }),
    env, json: jsonResponse
  });
  assert.equal(result.status, 404);
});

test("initial PaymentIntent creation cannot charge for another account's draft", async () => {
  const { env, rows } = makeEnv();
  Object.assign(env, {
    STRIPE_PUBLISHABLE_KEY: "pk_test_123456789",
    MUX_TOKEN_ID: "mux-token-id",
    MUX_TOKEN_SECRET: "mux-token-secret",
    REALTIMEKIT_ACCOUNT_ID: "rtk-account",
    REALTIMEKIT_APP_ID: "rtk-app",
    REALTIMEKIT_API_TOKEN: "rtk-api-token",
    REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED: "true"
  });
  const id = "72345678-1234-4234-8234-123456789abc";
  rows.push({ id, account_id: "acct-other", status: "draft",
    draft_expires_at: "2099-01-01T00:00:00.000Z", initial_payment_status: "not_started",
    initial_payment_cents: 250, maximum_charge_cents: 3000 });
  let stripeCalled = false;
  const result = await handleLivestreamRoute({
    request: request("/api/livestream/drafts/" + id + "/payment-intent", {
      idempotencyKey: "cross-account-key-0001"
    }),
    env, json: jsonResponse,
    fetchImpl: async () => { stripeCalled = true; throw new Error("must not create another account's payment"); }
  });
  assert.equal(result.status, 404);
  assert.equal(stripeCalled, false);
});