import test from "node:test";
import assert from "node:assert/strict";
import { applyConfirmedLivestreamExtension, processLivestreamExtensionStripeEvent, processLivestreamExtensionRefundEvent } from "../src/livestream/extensions.js";

const broadcastId = "11111111-1111-4111-8111-111111111111";
const accountId = "22222222-2222-4222-8222-222222222222";
const extensionId = "33333333-3333-4333-8333-333333333333";
const paymentIntentId = "pi_extension123456";

function makeEnv({ status = "pending", broadcastStatus = "live" } = {}) {
  const row = {
    id: extensionId, broadcast_id: broadcastId, account_id: accountId,
    extension_ms: 1800000, extension_price_cents: 250, payment_intent_id: paymentIntentId,
    status, broadcast_status: broadcastStatus,
    started_at: "2026-12-31T08:00:00.000Z",
    hard_deadline_at: "2026-12-31T08:30:00.000Z",
    paid_through_ms: 1800000,
    max_duration_ms: 21600000, maximum_charge_cents: 3000,
    provider_customer_ref: "cus_extension123"
  };
  const calls = [];
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              sql, args,
              first: async () => {
                calls.push({ method: "first", sql, args });
                if (sql.includes("FROM live_broadcast_extensions e JOIN live_broadcasts")) return row;
                if (sql.includes("SELECT status,max_duration_ms,hard_deadline_at FROM live_broadcasts")) {
                  return { status: row.broadcast_status, max_duration_ms: row.max_duration_ms, hard_deadline_at: row.hard_deadline_at };
                }
                if (sql.includes("FROM live_broadcast_extensions WHERE id=?") ||
                    sql.includes("FROM live_broadcast_extensions WHERE payment_intent_id=?")) return row;
                return null;
              },
              run: async () => {
                calls.push({ method: "run", sql, args });
                if (sql.includes("SET status='succeeded'")) row.status = "succeeded";
                if (sql.includes("SET status='failed'")) row.status = "failed";
                if (sql.includes("SET status='refunded'")) row.status = "refunded";
                return { meta: { changes: 1 } };
              }
            };
          }
        };
      },
      async batch(statements) {
        calls.push({ method: "batch", statements });
        const update = statements[0];
        const extension = statements[1];
        row.paid_through_ms += update.args[0];
        row.hard_deadline_at = update.args[1];
        row.status = "live";
        if (extension) row.status = "succeeded";
        return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }];
      }
    }
  };
  return { env, row, calls };
}

function paymentIntent(overrides = {}) {
  return {
    paymentIntentId, customerId: "cus_extension123", amountCents: 250, currency: "usd", status: "succeeded",
    metadata: { broadcast_id: broadcastId, account_id: accountId, extension_id: extensionId, payment_stage: "extension" },
    ...overrides
  };
}

test("a confirmed extension records payment separately and advances only the paid-through deadline", async () => {
  const { env, row, calls } = makeEnv();
  const result = await applyConfirmedLivestreamExtension({
    env, extensionId, broadcastId, accountId, paymentIntent: paymentIntent(),
    nowIso: "2026-12-31T08:15:00.000Z"
  });
  assert.equal(result.processed, true);
  assert.equal(result.hardDeadlineAt, "2026-12-31T09:00:00.000Z");
  assert.equal(row.paid_through_ms, 3600000);
  assert.equal(row.max_duration_ms, 21600000);
  assert.equal(row.maximum_charge_cents, 3000);
  assert.equal(row.status, "succeeded");
  assert.ok(calls.some(call => call.method === "run" && call.sql.includes("payment_succeeded_at=COALESCE(payment_succeeded_at,?)")));
  assert.ok(calls.some(call => call.method === "batch"));
});

test("extension payment identity must match the exact account, broadcast, amount and extension", async () => {
  const { env, calls } = makeEnv();
  const result = await applyConfirmedLivestreamExtension({
    env, extensionId, broadcastId, accountId,
    paymentIntent: paymentIntent({ amountCents: 500 }),
    nowIso: "2026-12-31T08:15:00.000Z"
  });
  assert.equal(result.ignored, true);
  assert.equal(result.reason, "extension_payment_identity_mismatch");
  assert.equal(calls.some(call => call.method === "batch"), false);
});

test("replayed successful extension events are idempotent", async () => {
  const { env, calls } = makeEnv({ status: "succeeded" });
  const result = await applyConfirmedLivestreamExtension({
    env, extensionId, broadcastId, accountId, paymentIntent: paymentIntent(),
    nowIso: "2026-12-31T08:15:00.000Z"
  });
  assert.equal(result.alreadyApplied, true);
  assert.equal(calls.some(call => call.method === "batch"), false);
});

test("signed Stripe success events apply the matching extension", async () => {
  const { env, row } = makeEnv();
  const result = await processLivestreamExtensionStripeEvent({
    env,
    event: { id: "evt_extension_123456", type: "payment_intent.succeeded", data: { object: {
      id: paymentIntentId, status: "succeeded", amount: 250, currency: "usd",
      customer: "cus_extension123",
      metadata: { broadcast_id: broadcastId, account_id: accountId, extension_id: extensionId, payment_stage: "extension" }
    } } },
    nowIso: "2026-12-31T08:15:00.000Z"
  });
  assert.equal(result.processed, true);
  assert.equal(row.status, "succeeded");
});

test("Stripe refund updates are recorded against the extension payment and its account", async () => {
  const { env, row, calls } = makeEnv();
  const result = await processLivestreamExtensionRefundEvent({
    env,
    event: { type: "refund.updated", created: 1798720000, data: { object: {
      id: "re_extension123456", payment_intent: paymentIntentId,
      amount: 250, currency: "usd", status: "succeeded"
    } } },
    nowIso: "2026-12-31T08:15:00.000Z"
  });
  assert.equal(result.processed, true);
  assert.equal(result.refundStatus, "succeeded");
  assert.equal(row.status, "refunded");
  assert.ok(calls.some(call => call.method === "run" && call.sql.includes("INSERT INTO live_broadcast_extension_refunds")));
});
