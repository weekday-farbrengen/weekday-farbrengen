import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { handleHostedStorageStripeWebhookRoute, retrieveThinStripeEvent } from "../src/media/subscription-webhook.js";

const webhookSecret = "whsec_thin_test_secret_123";
const stripeSecret = "sk_test_thintestsecret123";
const nowMs = Date.parse("2026-12-24T12:00:00.000Z");
const eventId = "evt_test_65Uayv8cg97C3LFQYdF16TfJjvRiSQ3NDL3s0hpoTYO836";
const subscriptionId = "sub_123456789";
const relatedObject = {
  id: subscriptionId,
  type: "subscription",
  url: "/v1/subscriptions/" + subscriptionId
};
const thinNotification = {
  id: eventId,
  object: "v2.core.event",
  type: "v1.customer.subscription.updated",
  created: "2026-12-24T11:59:00.000Z",
  livemode: false,
  data: {},
  related_object: relatedObject
};
const fullEvent = { ...thinNotification };

function signedHeader(body) {
  const timestamp = Math.floor(nowMs / 1000);
  const signature = createHmac("sha256", webhookSecret)
    .update(timestamp + "." + body).digest("hex");
  return "t=" + timestamp + ",v1=" + signature;
}

function stripeFetch(responses, calls = []) {
  return async (url, options) => {
    calls.push({ url, options });
    const next = responses.shift();
    if (!next) throw new Error("Unexpected Stripe API request.");
    return new Response(JSON.stringify(next), { status: 200, headers: { "content-type": "application/json" } });
  };
}

function fakeDb() {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        args: [],
        bind(...args) { this.args = args; return this; },
        async first() { return null; },
        async run() { calls.push({ sql, args: this.args }); return { meta: { changes: 1 } }; }
      };
    }
  };
}

test("hosted-storage Stripe destination ping is acknowledged after signature verification without billing writes", async () => {
  const ping = {
    id: "evt_ping_123456789",
    object: "v2.core.event",
    type: "v2.core.event_destination.ping",
    created: "2026-12-24T11:59:00.000Z",
    livemode: false,
    data: {}
  };
  const body = JSON.stringify(ping);
  const DB = fakeDb();
  const response = await handleHostedStorageStripeWebhookRoute({
    request: new Request("https://example.com/api/webhooks/stripe/hosted-storage", {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": signedHeader(body) },
      body
    }),
    env: { DB, STRIPE_HOSTED_STORAGE_WEBHOOK_SECRET: webhookSecret },
    json: (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers }),
    fetchImpl: async () => { throw new Error("A ping must not retrieve a Stripe resource."); },
    nowMs
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    eventType: "v2.core.event_destination.ping",
    ping: true
  });
  assert.equal(DB.calls.length, 0);
});

test("thin Stripe event retrieves the full event and related subscription, normalizes type and timestamp", async () => {
  const calls = [];
  const result = await retrieveThinStripeEvent({
    env: { STRIPE_SECRET_KEY: stripeSecret },
    notification: thinNotification,
    fetchImpl: stripeFetch([fullEvent, { id: subscriptionId, object: "subscription", status: "active" }], calls)
  });
  assert.equal(result.id, eventId);
  assert.equal(result.type, "customer.subscription.updated");
  assert.equal(result.created, Math.floor(Date.parse(thinNotification.created) / 1000));
  assert.equal(result.data.object.id, subscriptionId);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://api.stripe.com/v2/core/events/" + eventId);
  assert.equal(calls[1].url, "https://api.stripe.com" + relatedObject.url);
  assert.equal(calls[0].options.headers.authorization, "Bearer " + stripeSecret);
});

test("thin Stripe webhook verifies signature, fetches its object, and enters normal idempotent processing", async () => {
  const body = JSON.stringify(thinNotification);
  const DB = fakeDb();
  const calls = [];
  const response = await handleHostedStorageStripeWebhookRoute({
    request: new Request("https://example.com/api/webhooks/stripe/hosted-storage", {
      method: "POST",
      headers: { "content-type": "application/json", "stripe-signature": signedHeader(body) },
      body
    }),
    env: { DB, STRIPE_SECRET_KEY: stripeSecret, STRIPE_HOSTED_STORAGE_WEBHOOK_SECRET: webhookSecret },
    json: (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers }),
    fetchImpl: stripeFetch([fullEvent, { id: subscriptionId, object: "subscription", status: "active" }], calls),
    nowMs
  });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.eventType, "customer.subscription.updated");
  assert.equal(result.ignored, true);
  assert.equal(calls.length, 2);
  assert.equal(DB.calls[0].args[0], eventId);
  assert.equal(DB.calls[0].args[1], "customer.subscription.updated");
  assert.ok(DB.calls.some(call => call.sql.includes("SET processing_status=?,processing_started_at=NULL,processed_at=?")));
});

test("thin Stripe event rejects an API-returned resource path outside Stripe API routes", async () => {
  const maliciousEvent = {
    ...fullEvent,
    related_object: { id: subscriptionId, type: "subscription", url: "//attacker.example/collect" }
  };
  await assert.rejects(
    retrieveThinStripeEvent({
      env: { STRIPE_SECRET_KEY: stripeSecret },
      notification: thinNotification,
      fetchImpl: stripeFetch([maliciousEvent])
    }),
    /invalid thin-event resource path/i
  );
});

test("thin Stripe event rejects a mismatched event ID from Stripe", async () => {
  await assert.rejects(
    retrieveThinStripeEvent({
      env: { STRIPE_SECRET_KEY: stripeSecret },
      notification: thinNotification,
      fetchImpl: stripeFetch([{ ...fullEvent, id: "evt_other_123" }])
    }),
    /mismatched thin event/i
  );
});
