import test from "node:test";
import assert from "node:assert/strict";
import { handleLivestreamRoute } from "../src/livestream/routes.js";
import { SESSION_COOKIE_NAME } from "../src/media/foundation.js";

const account = { id: "acct_123456789", email_normalized: "host@example.com" };
const broadcastId = "12345678-1234-4234-8234-123456789abc";
const customerId = "cus_123456789";
const paymentIntentId = "pi_123456789";
const nowIso = "2026-12-22T03:00:00.000Z";

function setupDb({ authenticated = true, initialPaymentStatus = "not_started" } = {}) {
  const broadcast = {
    id: broadcastId, status: "draft", draft_expires_at: "2026-12-23T03:00:00.000Z",
    provider_customer_ref: null, initial_payment_ref: null, initial_payment_status: initialPaymentStatus,
    initial_payment_requires_action: 0, final_payment_status: "not_started", final_payment_cents: 0,
    final_payment_requires_action: 0, last_payment_reconciled_at: null,
    initial_payment_cents: 250, maximum_charge_cents: 3000
  };
  const customerMap = { row: null };
  const calls = [];
  const DB = {
    prepare(sql) {
      return { bind(...args) {
        return {
          async first() {
            calls.push({ sql, args, method: "first" });
            if (sql.includes("FROM media_sessions")) return authenticated ? account : null;
            if (sql.includes("FROM live_broadcasts WHERE id=? AND account_id=?")) {
              return args[0] === broadcastId && args[1] === account.id ? broadcast : null;
            }
            if (sql.includes("FROM live_billing_customers")) return customerMap.row;
            return null;
          },
          async run() {
            calls.push({ sql, args, method: "run" });
            if (sql.includes("INSERT OR IGNORE INTO live_billing_customers")) {
              if (!customerMap.row) customerMap.row = { provider_customer_ref: args[1] };
              return { meta: { changes: 1 } };
            }
            if (sql.includes("UPDATE live_broadcasts SET last_payment_reconciled_at=?")) {
              broadcast.last_payment_reconciled_at = args[0];
              return { meta: { changes: 1 } };
            }
            if (sql.includes("UPDATE live_broadcasts SET initial_payment_status=?")) {
              broadcast.initial_payment_status = args[0];
              broadcast.initial_payment_requires_action = args[1];
              return { meta: { changes: 1 } };
            }
            if (sql.includes("UPDATE live_broadcasts SET final_payment_status=?")) {
              broadcast.final_payment_status = args[0];
              broadcast.final_payment_requires_action = args[1];
              return { meta: { changes: 1 } };
            }
            if (sql.includes("UPDATE live_broadcasts SET payment_provider='stripe'")) {
              broadcast.provider_customer_ref = args[0];
              return { meta: { changes: 1 } };
            }
            if (sql.includes("UPDATE live_broadcasts SET status='awaiting_payment'")) {
              broadcast.status = "awaiting_payment";
              broadcast.provider_customer_ref = args[0];
              broadcast.initial_payment_ref = args[1];
              broadcast.initial_payment_status = args[2];
              broadcast.initial_payment_requires_action = args[3];
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 1 } };
          }
        };
      }};
    }
  };
  return { DB, broadcast, customerMap, calls };
}

function request({ authenticated = true, idempotencyKey = "payment-start-12345678" } = {}) {
  const token = "a".repeat(64);
  return new Request("https://example.com/api/livestream/drafts/" + broadcastId + "/payment-intent", {
    method: "POST",
    headers: {
      cookie: SESSION_COOKIE_NAME + "=" + token,
      "idempotency-key": idempotencyKey
    }
  });
}
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });

function stripeFetch(url, options) {
  const params = new URLSearchParams(options.body || "");
  if (String(url).endsWith("/customers")) {
    return Promise.resolve(json({ id: customerId, email: params.get("email") }));
  }
  if (String(url).endsWith("/payment_intents")) {
    return Promise.resolve(json({
      id: paymentIntentId, client_secret: "pi_secret_123456789",
      amount: 250, currency: "usd", customer: customerId, status: "requires_payment_method"
    }));
  }
  throw new Error("Unexpected Stripe API request: " + url);
}

test("authenticated host can create a fixed $2.50 Stripe PaymentIntent for their own draft", async () => {
  const { DB, broadcast, customerMap } = setupDb();
  const response = await handleLivestreamRoute({
    request: request(), env: {
      DB, STRIPE_SECRET_KEY: "sk_test_123456789",
      STRIPE_PUBLISHABLE_KEY: "pk_test_123456789",
      MUX_TOKEN_ID: "mux-test-id", MUX_TOKEN_SECRET: "mux-test-secret",
      REALTIMEKIT_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      REALTIMEKIT_APP_ID: "12345678-1234-4234-8234-123456789abc",
      REALTIMEKIT_API_TOKEN: "realtimekit-test-token",
      REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED: "true"
    }, json, fetchImpl: stripeFetch, nowMs: Date.parse(nowIso)
  });
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.amountCents, 250);
  assert.equal(payload.paymentIntentId, paymentIntentId);
  assert.equal(payload.clientSecret, "pi_secret_123456789");
  assert.equal(broadcast.status, "awaiting_payment");
  assert.equal(broadcast.initial_payment_status, "pending");
  assert.equal(broadcast.initial_payment_ref, paymentIntentId);
  assert.equal(customerMap.row.provider_customer_ref, customerId);
});

test("a canceled initial PaymentIntent is replaced with a new idempotent payment session", async () => {
  const { DB, broadcast, customerMap } = setupDb({ initialPaymentStatus: "failed" });
  const oldReference = "pi_old_123456789";
  broadcast.provider_customer_ref = customerId;
  broadcast.initial_payment_ref = oldReference;
  customerMap.row = { provider_customer_ref: customerId };
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), method: options.method, idempotencyKey: options.headers["idempotency-key"] });
    if (options.method === "GET" && String(url).endsWith("/payment_intents/" + oldReference)) {
      return json({
        id: oldReference, client_secret: "pi_old_secret", amount: 250, currency: "usd",
        customer: customerId, status: "canceled",
        metadata: { broadcast_id: broadcastId, account_id: account.id, payment_stage: "initial" }
      });
    }
    if (options.method === "POST" && String(url).endsWith("/payment_intents")) {
      return json({
        id: "pi_new_123456789", client_secret: "pi_new_secret", amount: 250, currency: "usd",
        customer: customerId, status: "requires_payment_method"
      });
    }
    throw new Error("Unexpected Stripe request: " + url);
  };
  const response = await handleLivestreamRoute({
    request: request(), env: {
      DB, STRIPE_SECRET_KEY: "sk_test_123456789", STRIPE_PUBLISHABLE_KEY: "pk_test_123456789",
      MUX_TOKEN_ID: "mux-test-id", MUX_TOKEN_SECRET: "mux-test-secret",
      REALTIMEKIT_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      REALTIMEKIT_APP_ID: "12345678-1234-4234-8234-123456789abc",
      REALTIMEKIT_API_TOKEN: "realtimekit-test-token", REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED: "true"
    }, json, fetchImpl, nowMs: Date.parse(nowIso)
  });
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.paymentIntentId, "pi_new_123456789");
  assert.equal(broadcast.initial_payment_ref, "pi_new_123456789");
  assert.equal(broadcast.initial_payment_status, "pending");
  assert.ok(calls.some(call => call.idempotencyKey === "wf-live-initial-retry-" + broadcastId + "-" + oldReference));
});

test("payment status polling reconciles a lost initial PaymentIntent success webhook", async () => {
  const { DB, broadcast } = setupDb({ initialPaymentStatus: "pending" });
  broadcast.provider_customer_ref = customerId;
  broadcast.initial_payment_ref = paymentIntentId;
  const token = "a".repeat(64);
  const request = new Request("https://example.com/api/livestream/broadcasts/" + broadcastId + "/payment-status", {
    method: "GET", headers: { cookie: SESSION_COOKIE_NAME + "=" + token }
  });
  const response = await handleLivestreamRoute({
    request, env: { DB, STRIPE_SECRET_KEY: "sk_test_123456789", STRIPE_PUBLISHABLE_KEY: "pk_test_123456789" },
    json,
    fetchImpl: async (url, options) => {
      assert.equal(options.method, "GET");
      assert.ok(String(url).endsWith("/payment_intents/" + paymentIntentId));
      return json({
        id: paymentIntentId, customer: customerId, amount: 250, currency: "usd", status: "succeeded",
        metadata: { broadcast_id: broadcastId, account_id: account.id, payment_stage: "initial" }
      });
    },
    nowMs: Date.parse(nowIso)
  });
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.initialPaymentStatus, "succeeded");
  assert.equal(payload.initialPaymentRequiresAction, false);
  assert.ok(broadcast.last_payment_reconciled_at);
});

test("payment status polling reconciles a lost final PaymentIntent success webhook", async () => {
  const { DB, broadcast } = setupDb({ initialPaymentStatus: "succeeded" });
  broadcast.provider_customer_ref = customerId;
  broadcast.final_payment_ref = "pi_final_123456789";
  broadcast.final_payment_cents = 500;
  broadcast.final_payment_status = "failed";
  broadcast.final_payment_requires_action = 1;
  const token = "a".repeat(64);
  const request = new Request("https://example.com/api/livestream/broadcasts/" + broadcastId + "/payment-status", {
    method: "GET", headers: { cookie: SESSION_COOKIE_NAME + "=" + token }
  });
  const response = await handleLivestreamRoute({
    request, env: { DB, STRIPE_SECRET_KEY: "sk_test_123456789", STRIPE_PUBLISHABLE_KEY: "pk_test_123456789" },
    json,
    fetchImpl: async (url, options) => {
      assert.equal(options.method, "GET");
      assert.ok(String(url).endsWith("/payment_intents/" + broadcast.final_payment_ref));
      return json({
        id: broadcast.final_payment_ref, customer: customerId, amount: 500, currency: "usd", status: "succeeded",
        metadata: { broadcast_id: broadcastId, account_id: account.id, payment_stage: "final_balance" }
      });
    },
    nowMs: Date.parse(nowIso)
  });
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.finalPaymentStatus, "succeeded");
  assert.equal(payload.finalPaymentRequiresAction, false);
});

test("Stripe payment intent route refuses unauthenticated callers", async () => {
  const { DB } = setupDb({ authenticated: false });
  const response = await handleLivestreamRoute({
    request: request(), env: {
      DB, STRIPE_SECRET_KEY: "sk_test_123456789",
      STRIPE_PUBLISHABLE_KEY: "pk_test_123456789",
      MUX_TOKEN_ID: "mux-test-id", MUX_TOKEN_SECRET: "mux-test-secret",
      REALTIMEKIT_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      REALTIMEKIT_APP_ID: "12345678-1234-4234-8234-123456789abc",
      REALTIMEKIT_API_TOKEN: "realtimekit-test-token",
      REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED: "true"
    }, json, fetchImpl: stripeFetch, nowMs: Date.parse(nowIso)
  });
  assert.equal(response.status, 401);
});

test("Stripe payment intent route refuses an already-paid draft", async () => {
  const { DB } = setupDb({ initialPaymentStatus: "succeeded" });
  const response = await handleLivestreamRoute({
    request: request(), env: {
      DB, STRIPE_SECRET_KEY: "sk_test_123456789",
      STRIPE_PUBLISHABLE_KEY: "pk_test_123456789",
      MUX_TOKEN_ID: "mux-test-id", MUX_TOKEN_SECRET: "mux-test-secret",
      REALTIMEKIT_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      REALTIMEKIT_APP_ID: "12345678-1234-4234-8234-123456789abc",
      REALTIMEKIT_API_TOKEN: "realtimekit-test-token",
      REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED: "true"
    }, json, fetchImpl: stripeFetch, nowMs: Date.parse(nowIso)
  });
  assert.equal(response.status, 409);
});

test("Stripe checkout refuses to take payment before RealtimeKit external RTMP is verified", async () => {
  const { DB } = setupDb();
  const response = await handleLivestreamRoute({
    request: request(), env: {
      DB, STRIPE_SECRET_KEY: "sk_test_123456789", STRIPE_PUBLISHABLE_KEY: "pk_test_123456789",
      MUX_TOKEN_ID: "mux-test-id", MUX_TOKEN_SECRET: "mux-test-secret",
      REALTIMEKIT_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      REALTIMEKIT_APP_ID: "12345678-1234-4234-8234-123456789abc",
      REALTIMEKIT_API_TOKEN: "realtimekit-test-token",
      REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED: "false"
    }, json, fetchImpl: stripeFetch, nowMs: Date.parse(nowIso)
  });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /No payment will be taken/);
});