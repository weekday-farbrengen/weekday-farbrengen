import test from "node:test";
import assert from "node:assert/strict";
import {
  createInitialLivestreamPayment,
  createLivestreamExtensionPayment,
  createFinalLivestreamPayment,
  refundLivestreamPayment,
  verifyStripeWebhookSignature,
  getStripeWebhookSecret,
  retrieveStripePaymentIntent
} from "../src/livestream/providers/stripe.js";

const env = { STRIPE_SECRET_KEY: "sk_test_1234567890" };
const refs = { customerId: "cus_123", broadcastId: "123e4567-e89b-12d3-a456-426614174000", accountId: "acct_123" };

function mockFetch(payload, status = 200) {
  return async (url, options) => {
    mockFetch.last = { url, options };
    return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
  };
}

test("initial payment is fixed at $2.50 and saves the card for off-session use", async () => {
  const fetchImpl = mockFetch({
    id: "pi_initial", client_secret: "pi_initial_secret", amount: 250,
    currency: "usd", customer: "cus_123", status: "requires_payment_method"
  });
  const result = await createInitialLivestreamPayment({
    env, ...refs, idempotencyKey: "live-initial-123456789", fetchImpl
  });
  assert.equal(result.amountCents, 250);
  assert.equal(result.paymentIntentId, "pi_initial");
  const params = new URLSearchParams(mockFetch.last.options.body);
  assert.equal(params.get("setup_future_usage"), "off_session");
  assert.equal(params.get("amount"), "250");
  assert.equal(mockFetch.last.options.headers["idempotency-key"], "live-initial-123456789");
});

test("initial payment rejects any amount or customer mismatch from Stripe", async () => {
  await assert.rejects(() => createInitialLivestreamPayment({
    env, ...refs, idempotencyKey: "live-initial-123456789",
    fetchImpl: mockFetch({ id: "pi_bad", client_secret: "secret", amount: 500, currency: "usd", customer: "cus_123" })
  }), /valid initial payment intent/);
});

test("paid extension PaymentIntent preserves exact account and payment metadata for confirmation", async () => {
  const metadata = {
    broadcast_id: refs.broadcastId,
    account_id: refs.accountId,
    extension_id: "223e4567-e89b-12d3-a456-426614174000",
    payment_stage: "extension"
  };
  const fetchImpl = mockFetch({
    id: "pi_extension", client_secret: "pi_extension_secret", amount: 250,
    currency: "usd", customer: refs.customerId, status: "requires_payment_method", metadata
  });
  const result = await createLivestreamExtensionPayment({
    env, ...refs, extensionId: metadata.extension_id, amountCents: 250,
    idempotencyKey: "live-extension-123456789", fetchImpl
  });
  assert.equal(result.paymentIntentId, "pi_extension");
  assert.equal(result.customerId, refs.customerId);
  assert.equal(result.currency, "usd");
  assert.deepEqual(result.metadata, metadata);
  const params = new URLSearchParams(mockFetch.last.options.body);
  assert.equal(params.get("amount"), "250");
  assert.equal(params.get("metadata[payment_stage]"), "extension");
  assert.equal(mockFetch.last.options.headers["idempotency-key"], "live-extension-123456789");
});

test("final balance is off-session and uses a stable idempotency key", async () => {
  const fetchImpl = mockFetch({
    id: "pi_final", amount: 500, currency: "usd", customer: "cus_123", status: "succeeded"
  });
  const result = await createFinalLivestreamPayment({
    env, ...refs, paymentMethodId: "pm_123", amountCents: 500, maximumAuthorizedCents: 6000,
    idempotencyKey: "live-final-123456789", fetchImpl
  });
  assert.equal(result.status, "succeeded");
  const params = new URLSearchParams(mockFetch.last.options.body);
  assert.equal(params.get("off_session"), "true");
  assert.equal(params.get("confirm"), "true");
  assert.equal(params.get("amount"), "500");
});

test("final balance rejects zero, negative, fractional, and excessive amounts", async () => {
  for (const amountCents of [0, -1, 1.5, 100_000_000]) {
    await assert.rejects(() => createFinalLivestreamPayment({
      env, ...refs, paymentMethodId: "pm_123", amountCents, maximumAuthorizedCents: 6000,
      idempotencyKey: "live-final-123456789", fetchImpl: mockFetch({})
    }), /amount is invalid/);
  }
});

test("refund targets the original PaymentIntent and is idempotent", async () => {
  const fetchImpl = mockFetch({ id: "re_123", payment_intent: "pi_initial", amount: 250, currency: "usd", status: "succeeded", created: 1_800_000_000 });
  const result = await refundLivestreamPayment({
    env, paymentIntentId: "pi_initial", idempotencyKey: "live-refund-123456789", fetchImpl
  });
  assert.equal(result.refundId, "re_123");
  assert.equal(result.amountCents, 250);
  assert.equal(result.createdAt, new Date(1_800_000_000 * 1000).toISOString());
  assert.equal(new URLSearchParams(mockFetch.last.options.body).get("payment_intent"), "pi_initial");
});

test("Stripe webhook signatures are verified against raw body and timestamp", async () => {
  const rawBody = JSON.stringify({ id: "evt_123", type: "payment_intent.succeeded" });
  const timestamp = 1_800_000_000;
  const secret = "whsec_test_secret";
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const signature = Array.from(new Uint8Array(await crypto.subtle.sign(
    "HMAC", key, new TextEncoder().encode(timestamp + "." + rawBody)
  )), byte => byte.toString(16).padStart(2, "0")).join("");
  const header = "t=" + timestamp + ",v1=" + signature;
  assert.equal(await verifyStripeWebhookSignature({ rawBody, signatureHeader: header, secret, nowSeconds: timestamp }), true);
  assert.equal(await verifyStripeWebhookSignature({ rawBody: rawBody + " ", signatureHeader: header, secret, nowSeconds: timestamp }), false);
  assert.equal(await verifyStripeWebhookSignature({ rawBody, signatureHeader: header, secret, nowSeconds: timestamp + 301 }), false);
});

test("Stripe webhook secret must be configured as a signing secret", () => {
  assert.equal(getStripeWebhookSecret({ STRIPE_WEBHOOK_SECRET: "whsec_test_123" }), "whsec_test_123");
  assert.throws(() => getStripeWebhookSecret({}), /not configured/);
});


test("final balance cannot exceed the maximum amount the host authorized", async () => {
  await assert.rejects(() => createFinalLivestreamPayment({
    env, ...refs, paymentMethodId: "pm_123", amountCents: 5750, maximumAuthorizedCents: 5000,
    idempotencyKey: "live-final-123456789", fetchImpl: mockFetch({})
  }), /host-approved maximum/);
});

test("final balance returns a client secret when off-session authentication is required", async () => {
  const fetchImpl = mockFetch({
    id: "pi_action", client_secret: "pi_action_secret", amount: 500,
    currency: "usd", customer: "cus_123", status: "requires_action"
  });
  const result = await createFinalLivestreamPayment({
    env, ...refs, paymentMethodId: "pm_123", amountCents: 500, maximumAuthorizedCents: 6000,
    idempotencyKey: "live-final-123456789", fetchImpl
  });
  assert.equal(result.requiresCustomerAction, true);
  assert.equal(result.clientSecret, "pi_action_secret");
});

test("partial refund sends the exact overpayment amount to the original PaymentIntent", async () => {
  const fetchImpl = mockFetch({ id: "re_partial", payment_intent: "pi_final", amount: 125, currency: "usd", status: "succeeded" });
  const result = await refundLivestreamPayment({
    env, paymentIntentId: "pi_final", amountCents: 125,
    idempotencyKey: "live-refund-partial-123456", fetchImpl
  });
  const params = new URLSearchParams(mockFetch.last.options.body);
  assert.equal(params.get("payment_intent"), "pi_final");
  assert.equal(params.get("amount"), "125");
  assert.equal(result.amountCents, 125);
});

test("final balance preserves an authentication-required PaymentIntent returned with a Stripe decline response", async () => {
  const intent = {
    id: "pi_auth", client_secret: "pi_auth_secret", amount: 500, currency: "usd",
    customer: "cus_123", status: "requires_action", payment_method: "pm_123"
  };
  const result = await createFinalLivestreamPayment({
    env, ...refs, paymentMethodId: "pm_123", amountCents: 500, maximumAuthorizedCents: 6000,
    idempotencyKey: "live-final-auth-123456", fetchImpl: mockFetch({ error: { code: "authentication_required", payment_intent: intent } }, 402)
  });
  assert.equal(result.paymentIntentId, "pi_auth");
  assert.equal(result.requiresCustomerAction, true);
  assert.equal(result.clientSecret, "pi_auth_secret");
});

test("final PaymentIntent retrieval verifies the requested reference", async () => {
  const result = await retrieveStripePaymentIntent({
    env, paymentIntentId: "pi_lookup",
    fetchImpl: async (url, options) => {
      assert.equal(options.method, "GET");
      return new Response(JSON.stringify({
        id: "pi_lookup", customer: "cus_123", amount: 500,
        status: "requires_action", client_secret: "pi_lookup_secret", payment_method: "pm_123"
      }));
    }
  });
  assert.equal(result.paymentIntentId, "pi_lookup");
  assert.equal(result.clientSecret, "pi_lookup_secret");
});
