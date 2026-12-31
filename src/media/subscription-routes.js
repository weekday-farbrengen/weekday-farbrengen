import { SESSION_COOKIE_NAME, hashOpaqueToken } from "./foundation.js";
import {
  HOSTED_STORAGE_BLOCK_BYTES,
  HOSTED_STORAGE_CONSENT_VERSION,
  HOSTED_STORAGE_UNIT_PRICE_CENTS,
  calculateHostedStorageAmount,
  minimumPriceForGrossMargin,
  storageBlocksForAllocation
} from "./subscription-billing.js";

const MAX_BODY_BYTES = 8192;
const STRIPE_API = "https://api.stripe.com/v1";

function cookieValue(request, name) {
  for (const part of String(request.headers.get("cookie") || "").split(";")) {
    const index = part.indexOf("=");
    if (index >= 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return "";
}

async function accountForRequest(request, env, nowIso) {
  const token = cookieValue(request, SESSION_COOKIE_NAME);
  if (!/^[a-f0-9]{64}$/i.test(token)) return null;
  const tokenHash = await hashOpaqueToken(token);
  return env.DB.prepare(
    "SELECT a.id,a.email_normalized FROM media_sessions s JOIN media_accounts a ON a.id=s.account_id " +
    "WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND a.status='active'"
  ).bind(tokenHash, nowIso).first();
}

async function readJson(request) {
  const type = String(request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return { error: "Send this request as JSON.", status: 415 };
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > MAX_BODY_BYTES) return { error: "Request body is too large.", status: 413 };
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return { error: "Request body is too large.", status: 413 };
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? { value } : { error: "Invalid JSON.", status: 400 };
  } catch {
    return { error: "Invalid JSON.", status: 400 };
  }
}

function stripeSecret(env) {
  const value = String(env.STRIPE_SECRET_KEY || "").trim();
  if (!/^sk_(test|live)_[A-Za-z0-9]+$/.test(value)) throw new Error("Stripe is not configured.");
  return value;
}

async function stripeRequest({ env, path, method = "POST", params, idempotencyKey, fetchImpl }) {
  const headers = { authorization: "Bearer " + stripeSecret(env), accept: "application/json" };
  if (params) headers["content-type"] = "application/x-www-form-urlencoded";
  if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
  const response = await fetchImpl(STRIPE_API + path, {
    method, headers, ...(params ? { body: new URLSearchParams(params).toString() } : {})
  });
  let payload = {};
  try { payload = await response.json(); } catch {}
  if (!response.ok) {
    const error = new Error("Stripe hosted-storage request failed.");
    error.status = response.status;
    error.code = String(payload?.error?.code || "stripe_request_failed").slice(0, 64);
    throw error;
  }
  return payload;
}

async function currentAllocation(env, accountId, nowIso) {
  const row = await env.DB.prepare(
    "SELECT COALESCE(SUM(bytes),0) AS grant_bytes FROM media_storage_grants WHERE account_id=? AND revoked_at IS NULL " +
    "AND (expires_at IS NULL OR expires_at>?)"
  ).bind(accountId, nowIso).first();
  const grantBytes = Number(row?.grant_bytes || 0);
  const allocatedBytes = HOSTED_STORAGE_BLOCK_BYTES + grantBytes;
  return { storageBlocks: storageBlocksForAllocation(allocatedBytes), allocatedBytes, grantBytes };
}

async function newlyApprovedGrantBytes(env, accountId, snapshotAt, nowIso) {
  const row = await env.DB.prepare(
    "SELECT COALESCE(SUM(bytes),0) AS grant_bytes FROM media_storage_grants WHERE account_id=? " +
    "AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?) AND granted_at>?"
  ).bind(accountId, nowIso, snapshotAt || "1970-01-01T00:00:00.000Z").first();
  return Number(row?.grant_bytes || 0);
}

async function loadMonthlyPrice(env, fetchImpl) {
  const priceId = String(env.STRIPE_HOSTED_STORAGE_PRICE_ID || "").trim();
  if (!/^price_[A-Za-z0-9]+$/.test(priceId)) throw new Error("Hosted-storage monthly Price is not configured.");
  const price = await stripeRequest({ env, path: "/prices/" + encodeURIComponent(priceId), method: "GET", fetchImpl });
  if (price.id !== priceId || price.active !== true || price.currency !== "usd" ||
      !Number.isSafeInteger(price.unit_amount) || price.unit_amount < 1 ||
      price.recurring?.interval !== "month" || (price.recurring?.interval_count !== undefined && price.recurring.interval_count !== 1) || price.recurring?.usage_type === "metered" || price.billing_scheme === "tiered" || price.transform_quantity) {
    throw new Error("Hosted-storage Price must be an active fixed monthly USD Stripe Price.");
  }
  // Internal planning allocation: $0.10 Cloudflare per 2 GB block plus Stripe's
  // $0.30 fixed domestic-card fee. The 3.6% variable Stripe fees are handled
  // by minimumPriceForGrossMargin. This remains an estimate, not a live bill.
  const minimumDirectPriceCents = minimumPriceForGrossMargin({ fixedCostsCents: 40 });
  if (price.unit_amount < minimumDirectPriceCents) {
    throw new Error("The configured hosted-storage Price is below the $0.47 minimum based on the current Cloudflare allocation and Stripe fixed fee, with a 10% gross margin.");
  }
  if (price.unit_amount !== HOSTED_STORAGE_UNIT_PRICE_CENTS) {
    throw new Error("The hosted-storage monthly Price must be exactly $0.76 per 2 GB block.");
  }
  return { priceId, unitAmountCents: price.unit_amount };
}

export async function quote(env, accountId, nowIso, fetchImpl) {
  const [current, price, existing, graceSubscription] = await Promise.all([
    currentAllocation(env, accountId, nowIso),
    loadMonthlyPrice(env, fetchImpl),
    env.DB.prepare(
      "SELECT id,status,stripe_subscription_id,storage_blocks,allocated_bytes,unit_amount_cents,current_period_end,grace_until," +
      "created_at,grant_snapshot_at,pending_storage_blocks,pending_allocated_bytes,pending_unit_amount_cents " +
      "FROM media_storage_subscriptions WHERE account_id=? AND status IN " +
      "('checkout_pending','incomplete','trialing','active','past_due','unpaid','paused','cancel_pending') " +
      "ORDER BY created_at DESC LIMIT 1"
    ).bind(accountId).first(),
    env.DB.prepare(
      "SELECT storage_blocks,allocated_bytes,grace_until,created_at,grant_snapshot_at FROM media_storage_subscriptions " +
      "WHERE account_id=? AND status='canceled' AND grace_until>? ORDER BY created_at DESC LIMIT 1"
    ).bind(accountId, nowIso).first()
  ]);
  let activeAllocation = current;
  if (existing && ["active","trialing","past_due","unpaid","paused","cancel_pending"].includes(existing.status)) {
    const additionalGrantBytes = await newlyApprovedGrantBytes(
      env, accountId, existing.grant_snapshot_at || existing.created_at, nowIso
    );
    const allocatedBytes = Math.max(Number(existing.allocated_bytes),
      Number(existing.allocated_bytes) + additionalGrantBytes, current.allocatedBytes);
    activeAllocation = { storageBlocks: storageBlocksForAllocation(allocatedBytes), allocatedBytes };
  }
  // A canceled paid plan remains within its 90-day grace period. Preserve its
  // paid allocation and add only grants approved after its saved snapshot time.
  let allocation = activeAllocation;
  if (!existing && graceSubscription) {
    const additionalGrantBytes = await newlyApprovedGrantBytes(
      env, accountId, graceSubscription.grant_snapshot_at || graceSubscription.created_at, nowIso
    );
    const allocatedBytes = Math.max(Number(graceSubscription.allocated_bytes) + additionalGrantBytes,
      current.allocatedBytes);
    allocation = { storageBlocks: storageBlocksForAllocation(allocatedBytes), allocatedBytes };
  }
  const amount = calculateHostedStorageAmount({ unitAmountCents: price.unitAmountCents, storageBlocks: allocation.storageBlocks });
  return { ...allocation, grantSnapshotAt: nowIso, ...amount, priceId: price.priceId, consentVersion: HOSTED_STORAGE_CONSENT_VERSION, existingSubscription: existing || null };
}

/** Separate recurring hosted-storage subscription endpoints. No livestream billing records are used. */
export async function handleHostedStorageSubscriptionRoute({
  request, env, json, sendEmail, fetchImpl = fetch, nowMs = Date.now()
}) {
  const url = new URL(request.url);
  const isQuote = url.pathname === "/api/media/billing/quote" && request.method === "GET";
  const isStatus = url.pathname === "/api/media/billing/status" && request.method === "GET";
  const isCheckout = url.pathname === "/api/media/billing/checkout" && request.method === "POST";
  const isUpgrade = url.pathname === "/api/media/billing/upgrade" && request.method === "POST";
  const isCancel = url.pathname === "/api/media/billing/cancel" && request.method === "POST";
  const isPortal = url.pathname === "/api/media/billing/portal" && request.method === "POST";
  if (!isQuote && !isStatus && !isCheckout && !isUpgrade && !isCancel && !isPortal) return null;

  const nowIso = new Date(nowMs).toISOString();
  const account = await accountForRequest(request, env, nowIso);
  if (!account) return json({ error: "Sign in to manage hosted storage." }, 401);

  // Upload availability and paid subscription availability are separate release decisions.
  // Keep checkout and upgrades closed unless the dedicated billing switch is explicitly true.
  if ((isCheckout || isUpgrade) && env.HOSTED_STORAGE_BILLING_ENABLED !== "true") {
    return json({ error: "Hosted-storage subscriptions are not open yet. Your included storage and existing recordings remain available; no new payment will be taken." }, 503);
  }
  if ((isCheckout || isUpgrade) && env.MEDIA_UPLOADS_ENABLED !== "true") {
    return json({ error: "Hosted storage subscriptions are not available until hosted uploads are enabled for this environment." }, 503);
  }
  if (isStatus) {
    const subscription = await env.DB.prepare(
      "SELECT status,storage_blocks,allocated_bytes,unit_amount_cents,currency,interval,current_period_start," +
      "current_period_end,cancel_at_period_end,canceled_at,grace_started_at,grace_until,last_payment_status " +
      "FROM media_storage_subscriptions WHERE account_id=? ORDER BY created_at DESC LIMIT 1"
    ).bind(account.id).first();
    return json({
      subscription: subscription || null,
      billingEnabled: env.HOSTED_STORAGE_BILLING_ENABLED === "true"
    });
  }

  if (isQuote) {
    try { return json(await quote(env, account.id, nowIso, fetchImpl)); }
    catch (error) { return json({ error: error.message || "Hosted-storage pricing is unavailable." }, 503); }
  }

  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const data = parsed.value;

  if (isCheckout) {
    if (data.consent !== true || data.consentVersion !== HOSTED_STORAGE_CONSENT_VERSION) {
      return json({ error: "Explicit consent to the current monthly price and hosted-storage terms is required." }, 400);
    }
    if (typeof data.idempotencyKey !== "string" || !/^[A-Za-z0-9:_-]{16,200}$/.test(data.idempotencyKey)) {
      return json({ error: "A valid checkout request ID is required." }, 400);
    }
    await env.DB.prepare(
      "UPDATE media_storage_subscriptions SET status='incomplete_expired',updated_at=? WHERE account_id=? " +
      "AND status IN ('checkout_pending','incomplete') AND checkout_session_id IS NULL AND stripe_subscription_id IS NULL AND created_at<?"
    ).bind(nowIso, account.id, new Date(nowMs - 24 * 60 * 60 * 1000).toISOString()).run();
    let pricing;
    try { pricing = await quote(env, account.id, nowIso, fetchImpl); }
    catch (error) { return json({ error: error.message || "Hosted-storage pricing is unavailable." }, 503); }
    if (data.totalAmountCents !== pricing.totalAmountCents) {
      return json({ error: "The monthly price changed. Review the updated amount and consent again.", quote: pricing }, 409);
    }
    if (pricing.existingSubscription) return json({ error: "An active or pending hosted-storage subscription already exists. Manage or update that subscription instead." }, 409);

    const customerRow = await env.DB.prepare(
      "SELECT stripe_customer_id FROM media_storage_billing_customers WHERE account_id=?"
    ).bind(account.id).first();
    let customerId = customerRow?.stripe_customer_id;
    if (!customerId) {
      const customer = await stripeRequest({
        env, path: "/customers", fetchImpl,
        idempotencyKey: "hosted-storage-customer:" + account.id,
        params: {
          email: account.email_normalized,
          "metadata[weekday_farbrengen_account_id]": account.id,
          "metadata[service]": "hosted_storage"
        }
      });
      if (!/^cus_[A-Za-z0-9]+$/.test(customer.id || "") || customer.email?.toLowerCase() !== account.email_normalized) {
        return json({ error: "Stripe did not return a valid hosted-storage customer." }, 502);
      }
      customerId = customer.id;
      await env.DB.prepare(
        "INSERT INTO media_storage_billing_customers(account_id,stripe_customer_id,created_at,updated_at) VALUES(?,?,?,?) " +
        "ON CONFLICT(account_id) DO UPDATE SET stripe_customer_id=excluded.stripe_customer_id,updated_at=excluded.updated_at"
      ).bind(account.id, customerId, nowIso, nowIso).run();
    }

    const localId = crypto.randomUUID();
    const consentId = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO media_storage_subscriptions(id,account_id,stripe_price_id,storage_blocks,allocated_bytes," +
        "unit_amount_cents,grant_snapshot_at,currency,interval,status,created_at,updated_at) " +
        "VALUES(?,?,?,?,?,?,?,'usd','month','checkout_pending',?,?)"
      ).bind(localId, account.id, pricing.priceId, pricing.storageBlocks, pricing.allocatedBytes,
        pricing.unitAmountCents, pricing.grantSnapshotAt, nowIso, nowIso),
      env.DB.prepare(
        "INSERT INTO media_storage_billing_consents(id,account_id,stripe_customer_id,stripe_price_id,storage_blocks," +
        "allocated_bytes,unit_amount_cents,total_amount_cents,currency,billing_interval,consent_version,accepted_at,created_at) " +
        "VALUES(?,?,?,?,?,?,?,?,'usd','month',?,?,?)"
      ).bind(consentId, account.id, customerId, pricing.priceId, pricing.storageBlocks, pricing.allocatedBytes,
        pricing.unitAmountCents, pricing.totalAmountCents, HOSTED_STORAGE_CONSENT_VERSION, nowIso, nowIso)
    ]);

    try {
      const session = await stripeRequest({
        env, path: "/checkout/sessions", fetchImpl,
        idempotencyKey: "hosted-storage-checkout:" + account.id + ":" + data.idempotencyKey,
        params: {
          mode: "subscription",
          customer: customerId,
          "payment_method_types[0]": "card",
          client_reference_id: account.id,
          success_url: url.origin + "/media-account.html?storage=success",
          cancel_url: url.origin + "/media-account.html?storage=cancelled",
          "line_items[0][price]": pricing.priceId,
          "line_items[0][quantity]": String(pricing.storageBlocks),
          "subscription_data[metadata][weekday_farbrengen_account_id]": account.id,
          "subscription_data[metadata][hosted_storage_record_id]": localId,
          "metadata[weekday_farbrengen_account_id]": account.id,
          "metadata[hosted_storage_record_id]": localId,
          "metadata[consent_id]": consentId
        }
      });
      if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(session.id || "") ||
          typeof session.url !== "string" || !session.url.startsWith("https://")) {
        throw new Error("Stripe did not return a valid hosted checkout session.");
      }
      await env.DB.batch([
        env.DB.prepare("UPDATE media_storage_subscriptions SET checkout_session_id=?,updated_at=? WHERE id=? AND account_id=?")
          .bind(session.id, nowIso, localId, account.id),
        env.DB.prepare("UPDATE media_storage_billing_consents SET checkout_session_id=? WHERE id=? AND account_id=?")
          .bind(session.id, consentId, account.id)
      ]);
      return json({ checkoutUrl: session.url, monthlyAmountCents: pricing.totalAmountCents, storageBlocks: pricing.storageBlocks });
    } catch (error) {
      await env.DB.prepare(
        "UPDATE media_storage_subscriptions SET status='incomplete_expired',updated_at=? WHERE id=? AND account_id=? AND status='checkout_pending'"
      ).bind(nowIso, localId, account.id).run();
      return json({ error: "Could not start Stripe Checkout. No subscription was activated." }, 502);
    }
  }

  if (isUpgrade) {
    if (data.consent !== true || data.consentVersion !== HOSTED_STORAGE_CONSENT_VERSION) {
      return json({ error: "Explicit consent to the new monthly price and hosted-storage terms is required." }, 400);
    }
    if (typeof data.idempotencyKey !== "string" || !/^[A-Za-z0-9:_-]{16,200}$/.test(data.idempotencyKey)) {
      return json({ error: "A valid upgrade request ID is required." }, 400);
    }
    let pricing;
    try { pricing = await quote(env, account.id, nowIso, fetchImpl); }
    catch (error) { return json({ error: error.message || "Hosted-storage pricing is unavailable." }, 503); }
    const existing = pricing.existingSubscription;
    if (!existing || !existing.stripe_subscription_id || !["active","trialing"].includes(existing.status)) {
      return json({ error: "An active hosted-storage subscription is required before increasing paid capacity." }, 409);
    }
    if (!existing.current_period_end || !Number.isFinite(Date.parse(existing.current_period_end))) {
      return json({ error: "The current Stripe billing period could not be verified. No storage increase was made." }, 409);
    }
    if (!existing.pending_storage_blocks && pricing.storageBlocks <= Number(existing.storage_blocks)) {
      return json({ error: "There is no newly approved storage increment to add." }, 409);
    }
    if (!existing.pending_storage_blocks && data.totalAmountCents !== pricing.totalAmountCents) {
      return json({ error: "The monthly price changed. Review the updated amount and consent again.", quote: pricing }, 409);
    }

    const customer = await env.DB.prepare(
      "SELECT stripe_customer_id FROM media_storage_billing_customers WHERE account_id=?"
    ).bind(account.id).first();
    if (!customer?.stripe_customer_id) return json({ error: "The hosted-storage billing customer is not configured." }, 409);
    let stripeSubscription;
    try {
      stripeSubscription = await stripeRequest({
        env, path: "/subscriptions/" + encodeURIComponent(existing.stripe_subscription_id) + "?expand%5B%5D=items.data",
        method: "GET", fetchImpl
      });
    } catch {
      return json({ error: "The current Stripe subscription could not be verified." }, 502);
    }
    if (stripeSubscription.id !== existing.stripe_subscription_id ||
        (typeof stripeSubscription.customer === "string" ? stripeSubscription.customer : stripeSubscription.customer?.id) !== customer.stripe_customer_id) {
      return json({ error: "The Stripe subscription does not match this account." }, 409);
    }
    if (!["active","trialing"].includes(stripeSubscription.status)) {
      return json({ error: "Stripe does not report this subscription as active. Resolve billing before increasing storage." }, 409);
    }
    const stripePeriodEnd = Number.isSafeInteger(stripeSubscription.current_period_end) && stripeSubscription.current_period_end > 0
      ? new Date(stripeSubscription.current_period_end * 1000).toISOString()
      : existing.current_period_end;
    const items = stripeSubscription.items?.data || [];
    const item = items.find(value => value.price?.id === pricing.priceId);
    if (!item) {
      return json({ error: "The current Stripe price could not be matched to the saved subscription. Contact support before changing capacity." }, 409);
    }
    const stripeQuantity = Number(item.quantity);
    if (existing.pending_storage_blocks) {
      const pendingBlocks = Number(existing.pending_storage_blocks);
      if (stripeQuantity === pendingBlocks) {
        return json({
          ok: true, status: "awaiting_payment_confirmation",
          storageBlocks: pendingBlocks, monthlyAmountCents: pricing.totalAmountCents,
          message: "Stripe already has the requested storage quantity. The allocation remains pending until the next invoice is paid."
        });
      }
      if (stripeQuantity === Number(existing.storage_blocks)) {
        const pendingConsent = existing.pending_consent_id
          ? await env.DB.prepare(
              "SELECT created_at FROM media_storage_billing_consents WHERE id=? AND account_id=?"
            ).bind(existing.pending_consent_id, account.id).first()
          : null;
        const pendingCreatedAt = Date.parse(pendingConsent?.created_at || "");
        if (!Number.isFinite(pendingCreatedAt) || nowMs - pendingCreatedAt < 5 * 60 * 1000) {
          return json({ error: "The previous storage increase is still being reconciled. Wait a few minutes and retry; do not submit another payment." }, 409);
        }
        await env.DB.batch([
          env.DB.prepare(
            "UPDATE media_storage_subscriptions SET pending_storage_blocks=NULL,pending_allocated_bytes=NULL," +
            "pending_unit_amount_cents=NULL,pending_consent_id=NULL,pending_effective_at=NULL,pending_grant_snapshot_at=NULL,updated_at=? " +
            "WHERE id=? AND account_id=? AND pending_storage_blocks=?"
          ).bind(nowIso, existing.id, account.id, pendingBlocks),
          env.DB.prepare(
            "UPDATE media_storage_billing_consents SET revoked_at=? WHERE id=? AND account_id=? AND revoked_at IS NULL"
          ).bind(nowIso, existing.pending_consent_id, account.id)
        ]);
        return json({
          error: "The previous storage increase was not applied in Stripe. Its pending claim has been cleared safely; refresh the quote and submit the increase again."
        }, 409);
      }
      return json({ error: "Stripe's storage quantity matches neither the current nor pending allocation. No further change was made; contact support for reconciliation." }, 409);
    }
    if (stripeQuantity !== Number(existing.storage_blocks)) {
      return json({ error: "The current Stripe price or storage quantity does not match the saved subscription. Contact support before changing capacity." }, 409);
    }

    const consentId = crypto.randomUUID();
    const claimResults = await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO media_storage_billing_consents(id,account_id,stripe_customer_id,stripe_price_id,storage_blocks," +
        "allocated_bytes,unit_amount_cents,total_amount_cents,currency,billing_interval,consent_version,accepted_at,created_at) " +
        "VALUES(?,?,?,?,?,?,?,?,'usd','month',?,?,?)"
      ).bind(consentId, account.id, customer.stripe_customer_id, pricing.priceId, pricing.storageBlocks,
        pricing.allocatedBytes, pricing.unitAmountCents, pricing.totalAmountCents, HOSTED_STORAGE_CONSENT_VERSION, nowIso, nowIso),
      env.DB.prepare(
        "UPDATE media_storage_subscriptions SET pending_storage_blocks=?,pending_allocated_bytes=?," +
        "pending_unit_amount_cents=?,pending_consent_id=?,pending_effective_at=?,pending_grant_snapshot_at=?,updated_at=? WHERE id=? AND account_id=? " +
        "AND status IN ('active','trialing') AND pending_storage_blocks IS NULL"
      ).bind(pricing.storageBlocks, pricing.allocatedBytes, pricing.unitAmountCents, consentId, stripePeriodEnd,
        pricing.grantSnapshotAt, nowIso, existing.id, account.id)
    ]);
    if (Number(claimResults?.[1]?.meta?.changes || 0) !== 1) {
      await env.DB.prepare(
        "DELETE FROM media_storage_billing_consents WHERE id=? AND account_id=? AND revoked_at IS NULL"
      ).bind(consentId, account.id).run();
      return json({ error: "Another storage increase was submitted at the same time. Refresh the quote before trying again." }, 409);
    }
    try {
      const updated = await stripeRequest({
        env, path: "/subscriptions/" + encodeURIComponent(existing.stripe_subscription_id), fetchImpl,
        idempotencyKey: "hosted-storage-upgrade:" + existing.id + ":" + data.idempotencyKey,
        params: {
          "items[0][id]": item.id,
          "items[0][price]": pricing.priceId,
          "items[0][quantity]": String(pricing.storageBlocks),
          proration_behavior: "none"
        }
      });
      if (updated.id !== existing.stripe_subscription_id) throw new Error("Stripe returned a different subscription.");
      return json({
        ok: true,
        status: "awaiting_payment_confirmation",
        storageBlocks: pricing.storageBlocks,
        monthlyAmountCents: pricing.totalAmountCents,
        message: "The new allocation will take effect after the next monthly invoice is paid; no immediate prorated charge is requested."
      });
    } catch {
      return json({
        error: "Stripe's response to the storage increase could not be confirmed. We left the request pending and did not increase your usable quota. Please contact the administrator before retrying so the Stripe subscription can be reconciled safely."
      }, 503);
    }
  }

  if (isPortal) {
    const portalConfigurationId = env.STRIPE_HOSTED_STORAGE_PORTAL_CONFIGURATION_ID;
    if (!/^bpc_[A-Za-z0-9]+$/.test(portalConfigurationId || "")) {
      return json({ error: "A dedicated hosted-storage Stripe Billing Portal configuration is not set up yet." }, 503);
    }
    const customer = await env.DB.prepare(
      "SELECT stripe_customer_id FROM media_storage_billing_customers WHERE account_id=?"
    ).bind(account.id).first();
    if (!customer?.stripe_customer_id) return json({ error: "No hosted-storage billing customer exists yet." }, 404);
    try {
      const session = await stripeRequest({
        env, path: "/billing_portal/sessions", fetchImpl,
        idempotencyKey: "hosted-storage-portal:" + account.id + ":" + Math.floor(nowMs / 60000),
        params: { customer: customer.stripe_customer_id, configuration: portalConfigurationId, return_url: url.origin + "/media-account.html" }
      });
      if (typeof session.url !== "string" || !session.url.startsWith("https://")) {
        throw new Error("Stripe did not return a valid billing portal URL.");
      }
      return json({ portalUrl: session.url });
    } catch {
      return json({ error: "Stripe's billing portal is not available yet. Contact the administrator to update your payment method." }, 503);
    }
  }

  if (isCancel) {
    if (data.confirm !== true) return json({ error: "Confirm cancellation to stop recurring hosted-storage billing." }, 400);
    const row = await env.DB.prepare(
      "SELECT id,stripe_subscription_id,status FROM media_storage_subscriptions WHERE account_id=? " +
      "AND status IN ('active','trialing','past_due','unpaid','paused','cancel_pending') ORDER BY created_at DESC LIMIT 1"
    ).bind(account.id).first();
    if (!row?.stripe_subscription_id) return json({ error: "No cancellable hosted-storage subscription was found." }, 404);
    const claimed = await env.DB.prepare(
      "UPDATE media_storage_subscriptions SET status='cancel_pending',cancel_requested_at=?,updated_at=? " +
      "WHERE id=? AND account_id=? AND status IN ('active','trialing','past_due','unpaid','paused','cancel_pending')"
    ).bind(nowIso, nowIso, row.id, account.id).run();
    if (Number(claimed.meta?.changes || 0) !== 1) {
      return json({ error: "The subscription is already being reconciled. New uploads are paused until its status is confirmed." }, 409);
    }
    try {
      const stripePath = "/subscriptions/" + encodeURIComponent(row.stripe_subscription_id);
      const currentStripeSubscription = await stripeRequest({ env, path: stripePath, method: "GET", fetchImpl });
      if (currentStripeSubscription.id !== row.stripe_subscription_id) {
        return json({ error: "Stripe returned a different subscription. Cancellation remains pending for administrator review." }, 503);
      }
      const canceled = currentStripeSubscription.status === "canceled"
        ? currentStripeSubscription
        : await stripeRequest({
            env, path: stripePath, method: "DELETE", fetchImpl,
            idempotencyKey: "hosted-storage-cancel:" + row.id,
            params: {}
          });
      if (canceled.id !== row.stripe_subscription_id || canceled.status !== "canceled") {
        return json({ error: "Stripe has not confirmed cancellation. New uploads remain paused while the cancellation is reconciled; existing downloads remain available." }, 503);
      }
      const graceUntil = new Date(nowMs + 90 * 24 * 60 * 60 * 1000).toISOString();
      await env.DB.prepare(
        "UPDATE media_storage_subscriptions SET status='canceled',cancel_at_period_end=0,canceled_at=COALESCE(canceled_at,?)," +
        "grace_started_at=COALESCE(grace_started_at,?),grace_until=COALESCE(grace_until,?),updated_at=? WHERE id=? AND account_id=?"
      ).bind(nowIso, nowIso, graceUntil, nowIso, row.id, account.id).run();
      const persistedGrace = await env.DB.prepare(
        "SELECT grace_started_at,grace_until FROM media_storage_subscriptions WHERE id=? AND account_id=?"
      ).bind(row.id, account.id).first();
      const actualGraceStart = persistedGrace?.grace_started_at || nowIso;
      const actualGraceUntil = persistedGrace?.grace_until || graceUntil;
      await env.DB.prepare(
        "INSERT OR IGNORE INTO media_archive_jobs(id,account_id,subscription_id,grace_started_at,grace_until,status,created_at,updated_at) " +
        "VALUES(?,?,?, ?,?,'scheduled',?,?)"
      ).bind(crypto.randomUUID(), account.id, row.id, actualGraceStart, actualGraceUntil, nowIso, nowIso).run();
      await env.DB.prepare(
        "UPDATE media_archive_jobs SET status='superseded',updated_at=? WHERE account_id=? AND subscription_id<>? " +
        "AND status IN ('scheduled','copying','verifying','verified','blocked')"
      ).bind(nowIso, account.id, row.id).run();
      let notificationSent = false;
      if (sendEmail) {
        notificationSent = await sendEmail(env, account.email_normalized, "Your Weekday Farbrengen hosted-storage subscription was canceled",
          "Your recurring hosted-storage billing has stopped. Your recordings remain available during the 90-day grace period. The current archive deadline is " +
          actualGraceUntil + ". On day 88 we will create an archive copy, on day 89 verify it, and on day 90 remove active copies only if every archive object passes verification. " +
          "If any verification or deletion step fails, your active recordings will be retained and an administrator alerted.\n\nWeekday Farbrengen");
      }
      if (notificationSent) {
        await env.DB.prepare(
          "UPDATE media_archive_jobs SET cancellation_notice_at=?,updated_at=? " +
          "WHERE account_id=? AND subscription_id=? AND grace_started_at=? AND cancellation_notice_at IS NULL"
        ).bind(nowIso, nowIso, account.id, row.id, actualGraceStart).run();
      }
      return json({ canceled: true, graceUntil: actualGraceUntil, notificationSent });
    } catch {
      return json({ error: "Cancellation or local confirmation could not be completed. New uploads remain paused while Stripe is reconciled; existing downloads remain available. No active recording is deleted by this request." }, 503);
    }
  }
  return null;
}