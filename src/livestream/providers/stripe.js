const STRIPE_API = "https://api.stripe.com/v1";
const INITIAL_PAYMENT_CENTS = 250;
const MAX_STRIPE_AMOUNT_CENTS = 99_999_999;

function stripeSecret(env) {
  const secret = String(env.STRIPE_SECRET_KEY || "").trim();
  if (!/^sk_(test|live)_[A-Za-z0-9]+$/.test(secret)) {
    throw new Error("Stripe secret key is not configured.");
  }
  return secret;
}

function validateIdempotencyKey(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9:_-]{16,255}$/.test(value)) {
    throw new TypeError("A stable Stripe idempotency key is required.");
  }
  return value;
}

function validateReference(value, label) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new TypeError(label + " is invalid.");
  }
  return value;
}

function validateAmount(amountCents, { allowZero = false } = {}) {
  const minimum = allowZero ? 0 : 1;
  if (!Number.isSafeInteger(amountCents) || amountCents < minimum || amountCents > MAX_STRIPE_AMOUNT_CENTS) {
    throw new TypeError("Stripe payment amount is invalid.");
  }
  return amountCents;
}

async function stripeRequest({ env, path, method = "POST", params, idempotencyKey, fetchImpl = fetch }) {
  const headers = {
    authorization: "Bearer " + stripeSecret(env),
    accept: "application/json"
  };
  if (params) headers["content-type"] = "application/x-www-form-urlencoded";
  if (idempotencyKey) headers["idempotency-key"] = validateIdempotencyKey(idempotencyKey);
  const response = await fetchImpl(STRIPE_API + path, {
    method,
    headers,
    ...(params ? { body: new URLSearchParams(params).toString() } : {})
  });
  let payload = {};
  try { payload = await response.json(); } catch {}
  if (!response.ok) {
    const code = String(payload?.error?.code || "stripe_request_failed").slice(0, 64);
    const error = new Error("Stripe payment request failed (" + code + ").");
    error.status = response.status;
    error.code = code;
    error.paymentIntent = payload?.error?.payment_intent || null;
    throw error;
  }
  return payload;
}

/**
 * Create the on-session $2.50 payment. setup_future_usage=off_session asks
 * Stripe to attach the card to the Customer for the separately consented
 * final balance charge. Card details are collected by Stripe.js, never here.
 */
export async function createInitialLivestreamPayment({
  env, customerId, broadcastId, accountId, idempotencyKey, fetchImpl = fetch
}) {
  const customer = validateReference(customerId, "Stripe customer reference");
  const broadcast = validateReference(broadcastId, "Broadcast reference");
  const account = validateReference(accountId, "Account reference");
  const payload = await stripeRequest({
    env,
    path: "/payment_intents",
    idempotencyKey,
    fetchImpl,
    params: {
      amount: String(INITIAL_PAYMENT_CENTS),
      currency: "usd",
      customer,
      capture_method: "automatic",
      setup_future_usage: "off_session",
      "payment_method_types[]": "card",
      description: "Weekday Farbrengen livestream — first 30 minutes",
      "metadata[broadcast_id]": broadcast,
      "metadata[account_id]": account,
      "metadata[payment_stage]": "initial"
    }
  });
  if (!payload.id || !payload.client_secret || payload.amount !== INITIAL_PAYMENT_CENTS ||
      payload.currency !== "usd" || payload.customer !== customer) {
    throw new Error("Stripe did not return a valid initial payment intent.");
  }
  return {
    paymentIntentId: payload.id,
    customerId: customer,
    currency: payload.currency,
    metadata: payload.metadata && typeof payload.metadata === "object" ? payload.metadata : {},
    clientSecret: payload.client_secret,
    amountCents: payload.amount,
    status: payload.status
  };
}

/**
 * Charge only the unpaid balance after the server has calculated actual
 * elapsed time. Stripe may require the customer to return and authenticate.
 */
/** Create an on-session card PaymentIntent for one already-consented live extension. */
export async function createLivestreamExtensionPayment({
  env, customerId, broadcastId, accountId, extensionId, amountCents, idempotencyKey, fetchImpl = fetch
}) {
  const amount = validateAmount(amountCents);
  const customer = validateReference(customerId, "Stripe customer reference");
  const broadcast = validateReference(broadcastId, "Broadcast reference");
  const account = validateReference(accountId, "Account reference");
  const extension = validateReference(extensionId, "Livestream extension reference");
  const payload = await stripeRequest({
    env, path: "/payment_intents", idempotencyKey, fetchImpl,
    params: {
      amount: String(amount),
      currency: "usd",
      customer,
      capture_method: "automatic",
      "payment_method_types[]": "card",
      description: "Weekday Farbrengen livestream — paid time extension",
      "metadata[broadcast_id]": broadcast,
      "metadata[account_id]": account,
      "metadata[extension_id]": extension,
      "metadata[payment_stage]": "extension"
    }
  });
  if (!payload.id || !payload.client_secret || payload.amount !== amount ||
      payload.currency !== "usd" || payload.customer !== customer) {
    throw new Error("Stripe did not return a valid livestream extension payment intent.");
  }
  return {
    paymentIntentId: payload.id,
    customerId: customer,
    currency: payload.currency,
    metadata: payload.metadata && typeof payload.metadata === "object" ? payload.metadata : {},
    clientSecret: payload.client_secret,
    amountCents: payload.amount,
    status: payload.status
  };
}

export async function createFinalLivestreamPayment({
  env, customerId, paymentMethodId, broadcastId, accountId, amountCents,
  maximumAuthorizedCents, idempotencyKey, fetchImpl = fetch
}) {
  const amount = validateAmount(amountCents);
  const maximumAuthorized = validateAmount(maximumAuthorizedCents);
  if (amount > maximumAuthorized) {
    throw new RangeError("The final livestream charge exceeds the host-approved maximum.");
  }
  const customer = validateReference(customerId, "Stripe customer reference");
  const paymentMethod = validateReference(paymentMethodId, "Stripe payment method reference");
  const broadcast = validateReference(broadcastId, "Broadcast reference");
  const account = validateReference(accountId, "Account reference");
  let payload;
  try {
    payload = await stripeRequest({
      env,
      path: "/payment_intents",
      idempotencyKey,
      fetchImpl,
      params: {
        amount: String(amount),
        currency: "usd",
        customer,
        payment_method: paymentMethod,
        confirm: "true",
        off_session: "true",
        capture_method: "automatic",
        description: "Weekday Farbrengen livestream — final duration balance",
        "metadata[broadcast_id]": broadcast,
        "metadata[account_id]": account,
        "metadata[payment_stage]": "final_balance"
      }
    });
  } catch (error) {
    const failedIntent = error?.paymentIntent;
    if (!failedIntent?.id || failedIntent.amount !== amount || failedIntent.currency !== "usd" ||
        failedIntent.customer !== customer) throw error;
    payload = failedIntent;
  }
  if (!payload.id || payload.amount !== amount || payload.currency !== "usd" ||
      payload.customer !== customer) {
    throw new Error("Stripe did not return a valid final payment intent.");
  }
  return {
    paymentIntentId: payload.id,
    amountCents: payload.amount,
    status: payload.status,
    clientSecret: payload.client_secret || null,
    requiresCustomerAction: payload.status === "requires_action" ||
      payload.status === "requires_payment_method"
  };
}

export async function refundLivestreamPayment({ env, paymentIntentId, amountCents, idempotencyKey, metadata = {}, fetchImpl = fetch }) {
  const paymentIntent = validateReference(paymentIntentId, "Stripe payment intent reference");
  const params = { payment_intent: paymentIntent };
  for (const [key,value] of Object.entries(metadata || {})) {
    if (typeof key !== "string" || key.length < 1 || key.length > 40 || typeof value !== "string" || value.length > 500) {
      throw new TypeError("Stripe refund metadata is invalid.");
    }
    params["metadata[" + key + "]"] = value;
  }
  if (amountCents !== undefined && amountCents !== null) {
    params.amount = String(validateAmount(amountCents));
  }
  const payload = await stripeRequest({
    env,
    path: "/refunds",
    idempotencyKey,
    fetchImpl,
    params
  });
  if (!payload.id || payload.payment_intent !== paymentIntent ||
      !Number.isSafeInteger(payload.amount) || payload.amount < 1 || payload.currency !== "usd") {
    throw new Error("Stripe did not return a valid USD refund.");
  }
  return {
    refundId: payload.id,
    status: payload.status,
    amountCents: payload.amount,
    currency: payload.currency,
    createdAt: Number.isSafeInteger(payload.created) && payload.created > 0
      ? new Date(payload.created * 1000).toISOString() : null,
    failureReason: String(payload.failure_reason || payload.failure_code || "").slice(0, 240) || null
  };
}

function bytesToHex(bytes) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let i = 0; i < left.length; i++) mismatch |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return mismatch === 0;
}

/** Verify Stripe-Signature against the unmodified raw request body. */
export async function verifyStripeWebhookSignature({
  rawBody, signatureHeader, secret, nowSeconds = Math.floor(Date.now() / 1000), toleranceSeconds = 300
}) {
  if (typeof rawBody !== "string" || typeof signatureHeader !== "string" ||
      typeof secret !== "string" || !secret.trim()) return false;
  const fields = signatureHeader.split(",").map(part => part.trim().split("="));
  const timestamp = Number(fields.find(([key]) => key === "t")?.[1]);
  const signatures = fields.filter(([key]) => key === "v1").map(([, value]) => value);
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowSeconds - timestamp) > toleranceSeconds ||
      signatures.length === 0 || signatures.some(value => !/^[a-f0-9]{64}$/i.test(value))) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const signedPayload = timestamp + "." + rawBody;
  const expected = bytesToHex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signedPayload)));
  return signatures.some(value => constantTimeEqual(expected, value.toLowerCase()));
}

export function getStripeWebhookSecret(env) {
  const secret = String(env.STRIPE_WEBHOOK_SECRET || "").trim();
  if (!/^whsec_[A-Za-z0-9_-]{8,128}$/.test(secret)) {
    throw new Error("Stripe webhook signing secret is not configured.");
  }
  return secret;
}

/** Create or recover a Stripe Customer with a stable per-account idempotency key. */
export async function createStripeCustomer({ env, accountId, email, idempotencyKey, fetchImpl = fetch }) {
  const account = validateReference(accountId, "Account reference");
  if (typeof email !== "string" || email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new TypeError("A valid account email is required for the Stripe customer.");
  }
  const payload = await stripeRequest({
    env, path: "/customers", idempotencyKey, fetchImpl,
    params: {
      email: email.trim().toLowerCase(),
      "metadata[weekday_farbrengen_account_id]": account
    }
  });
  if (!payload.id || payload.email?.toLowerCase() !== email.trim().toLowerCase()) {
    throw new Error("Stripe did not return a valid customer.");
  }
  return { customerId: payload.id };
}


export async function retrieveStripePaymentIntent({ env, paymentIntentId, fetchImpl = fetch }) {
  const id = validateReference(paymentIntentId, "Stripe payment intent reference");
  const payload = await stripeRequest({
    env, path: "/payment_intents/" + encodeURIComponent(id), method: "GET", fetchImpl
  });
  if (payload?.id !== id) throw new Error("Stripe returned a different payment intent.");
  return {
    paymentIntentId: payload.id,
    customerId: typeof payload.customer === "string" ? payload.customer : payload.customer?.id || null,
    amountCents: payload.amount,
    currency: payload.currency,
    status: payload.status,
    metadata: payload.metadata && typeof payload.metadata === "object" ? payload.metadata : {},
    clientSecret: payload.client_secret || null,
    paymentMethodId: typeof payload.payment_method === "string" ? payload.payment_method : payload.payment_method?.id || null
  };
}

/** Cancel an unconfirmed initial payment when its draft expires. */
export async function cancelLivestreamPaymentIntent({
  env, paymentIntentId, idempotencyKey, fetchImpl = fetch
}) {
  const id = validateReference(paymentIntentId, "Stripe payment intent reference");
  const payload = await stripeRequest({
    env,
    path: "/payment_intents/" + encodeURIComponent(id) + "/cancel",
    idempotencyKey,
    fetchImpl
  });
  if (payload?.id !== id || typeof payload.status !== "string") {
    throw new Error("Stripe did not confirm the payment intent cancellation.");
  }
  return { paymentIntentId: payload.id, status: payload.status };
}

/** Create a fresh on-session PaymentIntent to repay a previously refunded final balance. */
export async function createFinalLivestreamRecoveryPayment({
  env, customerId, broadcastId, accountId, amountCents, maximumAuthorizedCents, idempotencyKey, fetchImpl = fetch
}) {
  const amount = validateAmount(amountCents);
  const maximumAuthorized = validateAmount(maximumAuthorizedCents);
  if (amount > maximumAuthorized) throw new RangeError("The recovery payment exceeds the host-approved maximum.");
  const customer = validateReference(customerId, "Stripe customer reference");
  const broadcast = validateReference(broadcastId, "Broadcast reference");
  const account = validateReference(accountId, "Account reference");
  const payload = await stripeRequest({
    env, path: "/payment_intents", idempotencyKey, fetchImpl,
    params: {
      amount: String(amount), currency: "usd", customer,
      capture_method: "automatic",
      "payment_method_types[]": "card",
      description: "Weekday Farbrengen livestream — repayment of refunded final duration balance",
      "metadata[broadcast_id]": broadcast,
      "metadata[account_id]": account,
      "metadata[payment_stage]": "final_balance"
    }
  });
  if (!payload.id || !payload.client_secret || payload.amount !== amount ||
      payload.currency !== "usd" || payload.customer !== customer) {
    throw new Error("Stripe did not return a valid final-balance recovery payment intent.");
  }
  return { paymentIntentId: payload.id, clientSecret: payload.client_secret, amountCents: payload.amount, status: payload.status };
}