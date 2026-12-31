import test from "node:test";
import assert from "node:assert/strict";
import { handleHostedStorageSubscriptionRoute } from "../src/media/subscription-routes.js";
import { SESSION_COOKIE_NAME } from "../src/media/foundation.js";
import { HOSTED_STORAGE_CONSENT_VERSION } from "../src/media/subscription-billing.js";

const price = {
  id: "price_hosted76", active: true, currency: "usd", unit_amount: 76,
  recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
  billing_scheme: "per_unit"
};

test("a concurrent storage upgrade that loses the D1 claim never changes Stripe quantity", async () => {
  const calls = [];
  const existing = {
    id: "storage_local_123", status: "active", stripe_subscription_id: "sub_12345678",
    storage_blocks: 1, allocated_bytes: 2000000000, unit_amount_cents: 76,
    current_period_end: "2027-01-24T03:00:00.000Z", grant_snapshot_at: "2026-12-23T00:00:00.000Z",
    pending_storage_blocks: null, pending_allocated_bytes: null, pending_unit_amount_cents: null
  };
  const DB = {
    prepare(sql) {
      return { bind(...args) {
        return {
          sql, args,
          async first() {
            if (sql.includes("FROM media_sessions")) return { id: "account-123", email_normalized: "host@example.com" };
            if (sql.includes("granted_at>?")) return { grant_bytes: 2000000000 };
            if (sql.includes("SUM(bytes) FROM media_storage_grants")) return { grant_bytes: 2000000000 };
            if (sql.includes("status='canceled'")) return null;
            if (sql.includes("status IN")) return existing;
            if (sql.includes("media_storage_billing_customers")) return { stripe_customer_id: "cus_12345678" };
            return null;
          },
          async run() {
            calls.push({ method: "run", sql, args });
            return { meta: { changes: 1 } };
          }
        };
      }};
    },
    async batch(statements) {
      calls.push({ method: "batch", statements });
      return [{ meta: { changes: 1 } }, { meta: { changes: 0 } }];
    }
  };
  const stripeCalls = [];
  const fetchImpl = async (url, options) => {
    stripeCalls.push({ url: String(url), method: options.method });
    if (String(url).endsWith("/prices/" + price.id)) return new Response(JSON.stringify(price));
    if (String(url).includes("/subscriptions/sub_12345678?")) {
      return new Response(JSON.stringify({
        id: "sub_12345678", customer: "cus_12345678", status: "active",
        current_period_end: 1800000000,
        items: { data: [{ id: "si_12345678", price: { id: price.id }, quantity: 1 }] }
      }));
    }
    throw new Error("Stripe subscription mutation must not run after a lost D1 claim.");
  };
  const token = "a".repeat(64);
  const request = new Request("https://example.com/api/media/billing/upgrade", {
    method: "POST",
    headers: {
      cookie: SESSION_COOKIE_NAME + "=" + token,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      consent: true,
      consentVersion: HOSTED_STORAGE_CONSENT_VERSION,
      idempotencyKey: "upgrade-request-123456",
      totalAmountCents: 152
    })
  });
  const response = await handleHostedStorageSubscriptionRoute({
    request,
    env: {
      DB,
      STRIPE_SECRET_KEY: "sk_test_hostedstorage",
      STRIPE_HOSTED_STORAGE_PRICE_ID: price.id,
      HOSTED_STORAGE_BILLING_ENABLED: "true",
      MEDIA_UPLOADS_ENABLED: "true"
    },
    json: (data, status = 200) => new Response(JSON.stringify(data), { status }),
    fetchImpl,
    nowMs: Date.parse("2026-12-24T03:00:00.000Z")
  });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /submitted at the same time/);
  assert.equal(stripeCalls.filter(call => call.method === "POST").length, 0);
  assert.ok(calls.some(call => call.method === "run" && call.sql.includes("DELETE FROM media_storage_billing_consents")));
});