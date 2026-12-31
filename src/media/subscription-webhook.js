import { verifyStripeWebhookSignature } from "../livestream/providers/stripe.js";
import { hostedStorageGraceDates } from "./subscription-billing.js";

const MAX_WEBHOOK_BYTES = 1024 * 1024;
const SAFE_ID = /^[A-Za-z0-9_-]{8,128}$/;

function unixIso(value) {
  return Number.isSafeInteger(value) && value > 0 ? new Date(value * 1000).toISOString() : null;
}

function webhookSecret(env) {
  const secret = String(env.STRIPE_HOSTED_STORAGE_WEBHOOK_SECRET || "").trim();
  if (!/^whsec_[A-Za-z0-9_-]{8,128}$/.test(secret)) throw new Error("Hosted-storage webhook signing secret is not configured.");
  return secret;
}

function stripeEventTimestamp(value) {
  if (Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === "string") {
    if (/^\d+$/.test(value)) {
      const numeric = Number(value);
      return Number.isSafeInteger(numeric) && numeric > 0 ? numeric : null;
    }
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed / 1000) : null;
  }
  return null;
}

function normalizedThinEventType(value) {
  return typeof value === "string" ? value.replace(/^v1\./, "") : "";
}

export async function retrieveThinStripeEvent({ env, notification, fetchImpl = fetch }) {
  const apiKey = String(env.STRIPE_SECRET_KEY || "").trim();
  if (!/^sk_(test|live)_[A-Za-z0-9]+$/.test(apiKey)) {
    throw new Error("Stripe API credentials are not configured for thin webhook events.");
  }
  const stripeGet = async path => {
    if (typeof path !== "string" || !/^\/v[12]\/[A-Za-z0-9_./-]+$/.test(path) || path.includes("..")) {
      throw new Error("Stripe returned an invalid thin-event resource path.");
    }
    const response = await fetchImpl("https://api.stripe.com" + path, {
      method: "GET",
      headers: { authorization: "Bearer " + apiKey, accept: "application/json" }
    });
    let payload = {};
    try { payload = await response.json(); } catch {}
    if (!response.ok) {
      const code = String(payload?.error?.code || "stripe_event_lookup_failed").slice(0, 64);
      const error = new Error("Stripe thin-event lookup failed (" + code + ").");
      error.code = code;
      error.status = response.status;
      throw error;
    }
    return payload;
  };

  const eventId = notification.id;
  const fullEvent = await stripeGet("/v2/core/events/" + encodeURIComponent(eventId));
  if (fullEvent?.id !== eventId || fullEvent?.object !== "v2.core.event") {
    throw new Error("Stripe returned a mismatched thin event.");
  }
  const type = normalizedThinEventType(fullEvent.type || notification.type);
  if (!type || type !== normalizedThinEventType(notification.type)) {
    throw new Error("Stripe returned a mismatched thin-event type.");
  }
  const related = fullEvent.related_object || notification.related_object;
  if (!related || typeof related.id !== "string" || typeof related.url !== "string" ||
      !/^([A-Za-z0-9_.]+)$/.test(related.type || "")) {
    throw new Error("Stripe thin event is missing its related resource reference.");
  }
  const object = await stripeGet(related.url);
  if (object?.id !== related.id) {
    throw new Error("Stripe returned a mismatched thin-event resource.");
  }
  const created = stripeEventTimestamp(fullEvent.created || notification.created);
  if (!created) throw new Error("Stripe thin event has an invalid creation timestamp.");
  return {
    id: eventId,
    type,
    created,
    livemode: fullEvent.livemode === true,
    data: { object }
  };
}

async function findSubscription(env, stripeSubscriptionId, metadata = {}) {
  const localId = metadata?.hosted_storage_record_id;
  if (typeof localId === "string" && SAFE_ID.test(localId)) {
    const row = await env.DB.prepare(
      "SELECT id,account_id,stripe_subscription_id,stripe_price_id,status,last_payment_status,last_payment_event_created,last_subscription_event_created,pending_storage_blocks,pending_grant_snapshot_at,pending_effective_at,grace_started_at,grace_until " +
      "FROM media_storage_subscriptions WHERE id=?"
    ).bind(localId).first();
    if (row && (!stripeSubscriptionId || !row.stripe_subscription_id || row.stripe_subscription_id === stripeSubscriptionId)) return row;
  }
  if (typeof stripeSubscriptionId === "string" && /^sub_[A-Za-z0-9]+$/.test(stripeSubscriptionId)) {
    return env.DB.prepare(
      "SELECT id,account_id,stripe_subscription_id,stripe_price_id,status,last_payment_status,last_payment_event_created,last_subscription_event_created,pending_storage_blocks,pending_grant_snapshot_at,pending_effective_at,grace_started_at,grace_until " +
      "FROM media_storage_subscriptions WHERE stripe_subscription_id=?"
    ).bind(stripeSubscriptionId).first();
  }
  return null;
}

export function isStaleHostedStorageSubscriptionEvent(lastEventCreated, incomingEventCreated) {
  const previous = Number(lastEventCreated || 0);
  const incoming = Number(incomingEventCreated || 0);
  return Number.isSafeInteger(previous) && Number.isSafeInteger(incoming) && previous > incoming;
}

async function applySubscriptionObject({ env, subscription, nowIso, eventCreated }) {
  const id = subscription?.id;
  if (typeof id !== "string" || !/^sub_[A-Za-z0-9]+$/.test(id)) return { ignored: true };
  const row = await findSubscription(env, id, subscription.metadata || {});
  if (!row) return { ignored: true };
  const incomingEventCreated = Number.isSafeInteger(eventCreated) && eventCreated > 0 ? eventCreated : null;
  if (isStaleHostedStorageSubscriptionEvent(row.last_subscription_event_created, incomingEventCreated)) {
    return { ignored: true, stale: true, reason: "older_subscription_lifecycle_event" };
  }
  const allowed = new Set(["incomplete","trialing","active","past_due","unpaid","paused","canceled","incomplete_expired"]);
  const status = allowed.has(subscription.status) ? subscription.status : "incomplete";
  const cancelAtPeriodEnd = subscription.cancel_at_period_end === true ? 1 : 0;
  const periodStart = unixIso(subscription.current_period_start);
  const periodEnd = unixIso(subscription.current_period_end);
  if (status === "canceled") {
    const grace = row.grace_started_at
      ? { graceStartedAt: row.grace_started_at, graceUntil: row.grace_until }
      : hostedStorageGraceDates(unixIso(subscription.ended_at) || unixIso(subscription.canceled_at) || nowIso);
    const cancellationUpdate = await env.DB.prepare(
      "UPDATE media_storage_subscriptions SET stripe_subscription_id=COALESCE(stripe_subscription_id,?),status='canceled'," +
      "cancel_at_period_end=0,canceled_at=COALESCE(canceled_at,?),current_period_start=COALESCE(?,current_period_start)," +
      "current_period_end=COALESCE(?,current_period_end),grace_started_at=COALESCE(grace_started_at,?), " +
      "grace_until=COALESCE(grace_until,?),updated_at=?,last_subscription_event_created=COALESCE(?,last_subscription_event_created) " +
      "WHERE id=? AND (stripe_subscription_id IS NULL OR stripe_subscription_id=?) " +
      "AND (? IS NULL OR last_subscription_event_created IS NULL OR last_subscription_event_created<=?)"
    ).bind(id, unixIso(subscription.ended_at) || unixIso(subscription.canceled_at) || nowIso, periodStart, periodEnd,
      grace.graceStartedAt, grace.graceUntil, nowIso, incomingEventCreated, row.id, id,
      incomingEventCreated, incomingEventCreated).run();
    // A different subscription may have replaced this one after the row was read.
    // Do not create an archive job unless this cancellation actually claimed the row.
    if (Number(cancellationUpdate.meta?.changes || 0) !== 1) {
      return { ignored: true, stale: true, reason: "subscription_replaced_before_cancellation" };
    }
    await env.DB.prepare(
      "INSERT OR IGNORE INTO media_archive_jobs(id,account_id,subscription_id,grace_started_at,grace_until,status,created_at,updated_at) " +
      "VALUES(?,?,?,?,?,'scheduled',?,?)"
    ).bind(crypto.randomUUID(), row.account_id, row.id, grace.graceStartedAt, grace.graceUntil, nowIso, nowIso).run();
    await env.DB.prepare(
      "UPDATE media_archive_jobs SET status='superseded',updated_at=? WHERE account_id=? AND subscription_id<>? " +
      "AND status IN ('scheduled','copying','verifying','verified','blocked')"
    ).bind(nowIso, row.account_id, row.id).run();
  } else {
    const nextStatus = row.status === "cancel_pending" && !cancelAtPeriodEnd
      ? "cancel_pending"
      : ["active","trialing"].includes(status) && ["failed","requires_action"].includes(row.last_payment_status)
        ? "past_due" : status;
    const subscriptionUpdate = await env.DB.prepare(
      "UPDATE media_storage_subscriptions SET stripe_subscription_id=COALESCE(stripe_subscription_id,?),status=?," +
      "cancel_at_period_end=?,current_period_start=COALESCE(?,current_period_start),current_period_end=COALESCE(?,current_period_end)," +
      "updated_at=?,last_subscription_event_created=COALESCE(?,last_subscription_event_created) " +
      "WHERE id=? AND (stripe_subscription_id IS NULL OR stripe_subscription_id=?) AND status<>'canceled' " +
      "AND (? IS NULL OR last_subscription_event_created IS NULL OR last_subscription_event_created<=?)"
    ).bind(id, nextStatus, cancelAtPeriodEnd, periodStart, periodEnd, nowIso, incomingEventCreated, row.id, id,
      incomingEventCreated, incomingEventCreated).run();
    if (Number(subscriptionUpdate.meta?.changes || 0) !== 1) {
      return { ignored: true, stale: true, reason: "subscription_changed_before_lifecycle_update" };
    }
    if (row.status !== "canceled" && Number(subscriptionUpdate.meta?.changes || 0) === 1 &&
        ["active","trialing"].includes(nextStatus)) {
      await env.DB.prepare(
        "UPDATE media_archive_jobs SET status='superseded',updated_at=? WHERE account_id=? " +
        "AND status IN ('scheduled','copying','verifying','verified','blocked') " +
        "AND EXISTS (SELECT 1 FROM media_storage_subscriptions WHERE account_id=? AND id=? AND stripe_subscription_id=? AND status<>'canceled')"
      ).bind(nowIso, row.account_id, row.account_id, row.id, id).run();
    }
  }
  return { processed: true, subscriptionId: id, status };
}

export function isStaleHostedStorageInvoiceEvent(lastEventCreated, incomingEventCreated, lastPaymentStatus, incomingEventType) {
  const previous = Number(lastEventCreated || 0), incoming = Number(incomingEventCreated || 0);
  return previous > incoming || (previous === incoming && lastPaymentStatus === "paid" && incomingEventType !== "invoice.paid");
}

export async function processHostedStorageStripeEvent({ env, event, nowIso, sendEmail }) {
  const object = event.data?.object || {};
  if (event.type === "checkout.session.completed") {
    const localId = object.metadata?.hosted_storage_record_id;
    const accountId = object.metadata?.weekday_farbrengen_account_id;
    const subscriptionId = typeof object.subscription === "string" ? object.subscription : object.subscription?.id;
    const customerId = typeof object.customer === "string" ? object.customer : object.customer?.id;
    if (object.mode !== "subscription" || !SAFE_ID.test(localId || "") || !SAFE_ID.test(accountId || "") ||
        !/^sub_[A-Za-z0-9]+$/.test(subscriptionId || "") || !/^cus_[A-Za-z0-9]+$/.test(customerId || "")) {
      return { ignored: true };
    }
    const customer = await env.DB.prepare(
      "SELECT stripe_customer_id FROM media_storage_billing_customers WHERE account_id=?"
    ).bind(accountId).first();
    if (!customer || customer.stripe_customer_id !== customerId) return { ignored: true };
    const checkoutEventCreated = Number.isSafeInteger(Number(event.created)) && Number(event.created) > 0
      ? Number(event.created) : null;
    const result = await env.DB.prepare(
      "UPDATE media_storage_subscriptions SET stripe_subscription_id=?,status=?,updated_at=?," +
      "last_subscription_event_created=COALESCE(?,last_subscription_event_created) " +
      "WHERE id=? AND account_id=? AND status IN ('checkout_pending','incomplete') AND (checkout_session_id IS NULL OR checkout_session_id=?) " +
      "AND (? IS NULL OR last_subscription_event_created IS NULL OR last_subscription_event_created<=?)"
    ).bind(subscriptionId, ["paid","no_payment_required"].includes(object.payment_status) ? "active" : "incomplete",
      nowIso, checkoutEventCreated, localId, accountId, object.id, checkoutEventCreated, checkoutEventCreated).run();
    let maySupersedeArchive = Number(result.meta?.changes || 0) === 1;
    if (!maySupersedeArchive) {
      const existing = await env.DB.prepare("SELECT id,stripe_subscription_id,status FROM media_storage_subscriptions WHERE id=? AND account_id=?")
        .bind(localId, accountId).first();
      if (!existing || existing.stripe_subscription_id !== subscriptionId) return { retry: true, reason: "checkout_record_not_found" };
      maySupersedeArchive = existing.status !== "canceled";
    }
    if (maySupersedeArchive && typeof object.metadata?.consent_id === "string" && SAFE_ID.test(object.metadata.consent_id)) {
      await env.DB.prepare(
        "UPDATE media_storage_billing_consents SET checkout_session_id=?,revoked_at=NULL " +
        "WHERE id=? AND account_id=? AND stripe_customer_id=? AND EXISTS (" +
        "SELECT 1 FROM media_storage_subscriptions WHERE id=? AND account_id=? AND stripe_subscription_id=? AND status<>'canceled')"
      ).bind(object.id, object.metadata.consent_id, accountId, customerId, localId, accountId, subscriptionId).run();
    }
    if (maySupersedeArchive && ["paid","no_payment_required"].includes(object.payment_status)) {
      await env.DB.prepare(
        "UPDATE media_archive_jobs SET status='superseded',updated_at=? WHERE account_id=? " +
        "AND status IN ('scheduled','copying','verifying','verified','blocked') " +
        "AND EXISTS (SELECT 1 FROM media_storage_subscriptions WHERE id=? AND account_id=? AND stripe_subscription_id=? AND status<>'canceled')"
      ).bind(nowIso, accountId, localId, accountId, subscriptionId).run();
    }
    return { processed: true, subscriptionId };
  }

  if (event.type === "customer.subscription.created" ||
      event.type === "customer.subscription.updated" ||
      event.type === "customer.subscription.deleted" ||
      event.type === "customer.subscription.paused" ||
      event.type === "customer.subscription.resumed") {
    return applySubscriptionObject({ env, subscription: object, nowIso, eventCreated: Number(event.created) });
  }

  if (["refund.created","refund.updated","refund.failed","refund.canceled"].includes(event.type)) {
    const refund = object;
    const paymentIntentRef = refund.payment_intent;
    const paymentIntentId = typeof paymentIntentRef === "string" ? paymentIntentRef : paymentIntentRef?.id;
    const eventCreated = Number(event.created);
    if (!/^re_[A-Za-z0-9]+$/.test(refund.id || "") || !/^pi_[A-Za-z0-9]+$/.test(paymentIntentId || "") ||
        refund.currency !== "usd" || !Number.isSafeInteger(refund.amount) || refund.amount < 1 ||
        !Number.isSafeInteger(eventCreated) || eventCreated <= 0) return { ignored: true };
    const receipt = await env.DB.prepare(
      "SELECT stripe_invoice_id FROM media_storage_receipts WHERE payment_intent_id=?"
    ).bind(paymentIntentId).first();
    if (!receipt) return { retry: true, reason: "storage_receipt_not_found_for_refund" };
      if (typeof refund.metadata?.admin_refund_record_id === "string" && /^[0-9a-f-]{36}$/i.test(refund.metadata.admin_refund_record_id)) {
      const adminRefundStatus = event.type === "refund.failed" || event.type === "refund.canceled" || refund.status === "failed" || refund.status === "canceled"
          ? "failed" : refund.status === "succeeded" ? "succeeded" : "pending";
      const adminRefundFailureReason = event.type === "refund.canceled" || refund.status === "canceled"
        ? "Stripe canceled the refund."
        : String(refund.failure_reason || refund.failure_code || "").slice(0,240) || null;
        await env.DB.prepare(
          "UPDATE admin_refund_records SET stripe_refund_id=COALESCE(stripe_refund_id,?), " +
          "status=CASE WHEN status='succeeded' THEN 'succeeded' WHEN ?='succeeded' THEN 'succeeded' " +
          "WHEN ?='failed' THEN 'failed' ELSE status END," +
          "failure_reason=CASE WHEN ?='failed' AND status<>'succeeded' THEN ? ELSE failure_reason END," +
          "provider_succeeded_at=CASE WHEN ?='succeeded' THEN COALESCE(provider_succeeded_at,?) ELSE provider_succeeded_at END," +
          "updated_at=? WHERE id=? AND (stripe_refund_id IS NULL OR stripe_refund_id=?)"
        ).bind(refund.id,adminRefundStatus,adminRefundStatus,adminRefundStatus,
          adminRefundFailureReason,
          adminRefundStatus,adminRefundStatus==="succeeded"?unixIso(eventCreated):null,nowIso,refund.metadata.admin_refund_record_id,refund.id).run();
    }
    const status = event.type === "refund.failed" || refund.status === "failed"
      ? "failed"
      : event.type === "refund.canceled" || refund.status === "canceled" ? "canceled"
      : refund.status === "requires_action" ? "requires_action"
      : refund.status === "succeeded" ? "succeeded" : "pending";
    const changed = await env.DB.prepare(
      "INSERT INTO media_storage_refunds(stripe_refund_id,stripe_invoice_id,amount_cents,currency,status,refund_created_at,status_updated_at,last_event_created) " +
      "VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(stripe_refund_id) DO UPDATE SET " +
      "amount_cents=excluded.amount_cents,status=excluded.status,status_updated_at=excluded.status_updated_at,last_event_created=excluded.last_event_created " +
      "WHERE media_storage_refunds.last_event_created<excluded.last_event_created OR (media_storage_refunds.last_event_created=excluded.last_event_created AND (media_storage_refunds.status<>'succeeded' AND excluded.status='succeeded' OR media_storage_refunds.status IN ('pending','requires_action') AND excluded.status IN ('failed','canceled')))"
    ).bind(refund.id, receipt.stripe_invoice_id, refund.amount, "usd", status,
      unixIso(refund.created) || unixIso(eventCreated), unixIso(eventCreated), eventCreated).run();
    return { processed: true, refundId: refund.id, status, changed: Number(changed.meta?.changes || 0) === 1 };
  }

  if (event.type === "invoice.paid" || event.type === "invoice.payment_failed" || event.type === "invoice.payment_action_required") {
    const subscriptionRef = object.subscription || object.parent?.subscription_details?.subscription;
    const subscriptionId = typeof subscriptionRef === "string" ? subscriptionRef : subscriptionRef?.id;
    if (!/^sub_[A-Za-z0-9]+$/.test(subscriptionId || "")) return { ignored: true };
    const invoiceMetadata = object.subscription_details?.metadata || object.parent?.subscription_details?.metadata || {};
    const row = await findSubscription(env, subscriptionId, invoiceMetadata);
    if (!row) return { ignored: true };
    const eventCreated = Number(event.created);
    if (!Number.isSafeInteger(eventCreated) || eventCreated <= 0) {
      return { retry: true, reason: "invoice_event_timestamp_missing" };
    }
    if (isStaleHostedStorageInvoiceEvent(row.last_payment_event_created, eventCreated, row.last_payment_status, event.type)) {
      return { ignored: true, stale: true, reason: "older_invoice_event" };
    }
    const paid = event.type === "invoice.paid";
    const requiresAction = event.type === "invoice.payment_action_required";
    const invoiceLines = object.lines?.data || [];
    const priceIdForLine = line => {
      const price = line.price || line.pricing?.price_details?.price;
      return typeof price === "string" ? price : price?.id;
    };
    const invoiceLine = invoiceLines.find(line => line.type === "subscription" && priceIdForLine(line) === row.stripe_price_id) ||
      invoiceLines.find(line => line.type === "subscription") || invoiceLines[0];
    const period = invoiceLine?.period || { start: object.period_start, end: object.period_end };
    const periodStartIso = unixIso(period.start);
    const pendingLine = invoiceLines.find(line => priceIdForLine(line) === row.stripe_price_id &&
      Number(line.quantity) === Number(row.pending_storage_blocks));
    const applyPendingUpgrade = paid && Number(row.pending_storage_blocks) > 0 && row.pending_effective_at &&
      periodStartIso && Date.parse(periodStartIso) >= Date.parse(row.pending_effective_at) && !!pendingLine;
    const subscriptionUpdate = await env.DB.prepare(
      "UPDATE media_storage_subscriptions SET stripe_subscription_id=COALESCE(stripe_subscription_id,?),status=?,last_invoice_id=?,last_payment_event_created=?,last_payment_status=?," +
      "storage_blocks=CASE WHEN ?=1 AND pending_storage_blocks IS NOT NULL THEN pending_storage_blocks ELSE storage_blocks END," +
      "allocated_bytes=CASE WHEN ?=1 AND pending_allocated_bytes IS NOT NULL THEN pending_allocated_bytes ELSE allocated_bytes END," +
      "unit_amount_cents=CASE WHEN ?=1 AND pending_unit_amount_cents IS NOT NULL THEN pending_unit_amount_cents ELSE unit_amount_cents END," +
      "pending_storage_blocks=CASE WHEN ?=1 THEN NULL ELSE pending_storage_blocks END," +
      "pending_allocated_bytes=CASE WHEN ?=1 THEN NULL ELSE pending_allocated_bytes END," +
      "pending_unit_amount_cents=CASE WHEN ?=1 THEN NULL ELSE pending_unit_amount_cents END," +
      "grant_snapshot_at=CASE WHEN ?=1 AND pending_grant_snapshot_at IS NOT NULL THEN pending_grant_snapshot_at ELSE grant_snapshot_at END," +
      "pending_grant_snapshot_at=CASE WHEN ?=1 THEN NULL ELSE pending_grant_snapshot_at END," +
      "pending_consent_id=CASE WHEN ?=1 THEN NULL ELSE pending_consent_id END," +
      "pending_effective_at=CASE WHEN ?=1 THEN NULL ELSE pending_effective_at END," +
      "current_period_start=COALESCE(?,current_period_start),current_period_end=COALESCE(?,current_period_end),updated_at=? " +
      "WHERE id=? AND (stripe_subscription_id IS NULL OR stripe_subscription_id=?) AND status<>'canceled' AND (last_payment_event_created IS NULL OR last_payment_event_created<? OR (last_payment_event_created=? AND (last_payment_status<>'paid' OR ?='invoice.paid')))"
    ).bind(subscriptionId, row.status === "cancel_pending" ? "cancel_pending" : paid ? "active" : "past_due",
      object.id || null, eventCreated, paid ? "paid" : requiresAction ? "requires_action" : "failed",
      applyPendingUpgrade ? 1 : 0, applyPendingUpgrade ? 1 : 0, applyPendingUpgrade ? 1 : 0,
      applyPendingUpgrade ? 1 : 0, applyPendingUpgrade ? 1 : 0, applyPendingUpgrade ? 1 : 0,
      applyPendingUpgrade ? 1 : 0, applyPendingUpgrade ? 1 : 0, applyPendingUpgrade ? 1 : 0, applyPendingUpgrade ? 1 : 0,
      periodStartIso, unixIso(period.end), nowIso, row.id, subscriptionId, eventCreated, eventCreated, event.type).run();
    if (paid && /^in_[A-Za-z0-9]+$/.test(object.id || "") &&
        object.currency === "usd" && Number.isSafeInteger(object.amount_paid) && object.amount_paid > 0) {
      const paymentIntentRef = object.payment_intent || object.payments?.data?.[0]?.payment?.payment_intent;
      const paymentIntentId = typeof paymentIntentRef === "string" ? paymentIntentRef : paymentIntentRef?.id;
      await env.DB.prepare(
        "INSERT INTO media_storage_receipts(stripe_invoice_id,account_id,payment_intent_id,amount_paid_cents,currency,paid_at,created_at,updated_at) " +
        "VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(stripe_invoice_id) DO UPDATE SET " +
        "account_id=excluded.account_id,payment_intent_id=COALESCE(excluded.payment_intent_id,media_storage_receipts.payment_intent_id)," +
        "amount_paid_cents=excluded.amount_paid_cents,currency=excluded.currency,paid_at=excluded.paid_at,updated_at=excluded.updated_at"
      ).bind(object.id, row.account_id, /^pi_[A-Za-z0-9]+$/.test(paymentIntentId || "") ? paymentIntentId : null,
        object.amount_paid, "usd", unixIso(object.status_transitions?.paid_at) || unixIso(eventCreated) || nowIso, nowIso, nowIso).run();
    }
    if (paid && row.status !== "canceled" && Number(subscriptionUpdate.meta?.changes || 0) === 1) {
      await env.DB.prepare(
        "UPDATE media_archive_jobs SET status='superseded',updated_at=? WHERE account_id=? " +
        "AND status IN ('scheduled','copying','verifying','verified','blocked') " +
        "AND EXISTS (SELECT 1 FROM media_storage_subscriptions WHERE id=? AND account_id=? AND stripe_subscription_id=? AND status<>'canceled')"
      ).bind(nowIso, row.account_id, row.id, row.account_id, subscriptionId).run();
    }
    if (sendEmail && row.status !== "canceled" && (!paid || row.status !== "active" || row.last_payment_status !== "paid")) {
      const owner = await env.DB.prepare("SELECT email_normalized FROM media_accounts WHERE id=?").bind(row.account_id).first();
      if (owner?.email_normalized) {
        const subject = paid
          ? "Your Weekday Farbrengen hosted-storage payment was successful"
          : "Action needed: your Weekday Farbrengen hosted-storage payment";
        const body = paid
          ? "Stripe confirmed your hosted-storage subscription payment. Your paid storage allocation is active and new uploads are available again."
          : "Stripe could not complete your hosted-storage subscription payment" +
            (requiresAction ? " because additional bank authentication is required." : ".") +
            " New uploads are paused, but existing recordings remain available to download. Sign in to your Weekday Farbrengen media account and choose Update payment method in the Hosted Storage Subscription section. Your recordings will not be deleted because of a delayed or failed webhook.";
        try { await sendEmail(env, owner.email_normalized, subject, body + "\n\nWeekday Farbrengen"); }
        catch (error) { console.error("Hosted-storage payment notice failed", String(error?.message || "email failure").slice(0, 120)); }
      }
    }
    return { processed: true, subscriptionId, status: row.status === "canceled" ? "canceled" : paid ? "active" : "past_due" };
  }

  if (event.type === "checkout.session.expired") {
    const localId = object.metadata?.hosted_storage_record_id;
    const accountId = object.metadata?.weekday_farbrengen_account_id;
    if (!SAFE_ID.test(localId || "") || !SAFE_ID.test(accountId || "")) return { ignored: true };
    await env.DB.prepare(
      "UPDATE media_storage_subscriptions SET status='incomplete_expired',updated_at=? " +
      "WHERE id=? AND status IN ('checkout_pending','incomplete') AND (checkout_session_id IS NULL OR checkout_session_id=?)"
    ).bind(nowIso, localId, object.id).run();
    if (typeof object.metadata?.consent_id === "string" && SAFE_ID.test(object.metadata.consent_id)) {
      await env.DB.prepare(
        "UPDATE media_storage_billing_consents SET revoked_at=? WHERE id=? AND account_id=? AND revoked_at IS NULL"
      ).bind(nowIso, object.metadata.consent_id, accountId).run();
    }
    return { processed: true, status: "incomplete_expired" };
  }
  return { ignored: true };
}

export async function handleHostedStorageStripeWebhookRoute({ request, env, json, sendEmail, fetchImpl = fetch, nowMs = Date.now() }) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/webhooks/stripe/hosted-storage" || request.method !== "POST") return null;
  let secret;
  try { secret = webhookSecret(env); }
  catch { return json({ error: "Hosted-storage Stripe webhook verification is not configured." }, 503); }

  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > MAX_WEBHOOK_BYTES) return json({ error: "Webhook payload is too large." }, 413);
  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_WEBHOOK_BYTES) return json({ error: "Webhook payload is too large." }, 413);
  const valid = await verifyStripeWebhookSignature({
    rawBody, signatureHeader: request.headers.get("stripe-signature"),
    secret, nowSeconds: Math.floor(nowMs / 1000)
  });
  if (!valid) return json({ error: "Invalid hosted-storage webhook signature." }, 401);
  let event;
  try { event = JSON.parse(rawBody); } catch { return json({ error: "Invalid webhook JSON." }, 400); }
  if (typeof event?.id !== "string" || !/^evt_[A-Za-z0-9_]+$/.test(event.id) ||
      typeof event?.type !== "string") {
    return json({ error: "Invalid hosted-storage Stripe event." }, 400);
  }
  // Stripe destination pings are signed Thin events without a related resource.
  // Acknowledge them after signature verification; they are health checks, not billing events.
  if (event.type === "v2.core.event_destination.ping") {
    return json({ ok: true, eventType: event.type, ping: true });
  }
  if (event.object === "v2.core.event") {
    if (!event.related_object || !event.data || typeof event.data !== "object") {
      return json({ error: "Invalid Stripe thin event notification." }, 400);
    }
    try {
      event = await retrieveThinStripeEvent({ env, notification: event, fetchImpl });
    } catch (error) {
      console.error("Hosted-storage thin event lookup failed", String(error?.code || "stripe_lookup_failed").slice(0, 80));
      return json({ error: "Hosted-storage Stripe event could not yet be retrieved. Stripe should retry." }, 503, { "retry-after": "30" });
    }
  } else if (!event?.data?.object) {
    return json({ error: "Invalid hosted-storage Stripe event." }, 400);
  }

  const nowIso = new Date(nowMs).toISOString();
  await env.DB.prepare(
    "INSERT OR IGNORE INTO media_storage_billing_events(stripe_event_id,event_type,object_id,processing_status,received_at) " +
    "VALUES(?,?,?,'received',?)"
  ).bind(event.id, event.type, typeof event.data.object.id === "string" ? event.data.object.id : null, nowIso).run();
  const staleBefore = new Date(nowMs - 2 * 60 * 1000).toISOString();
  const claim = await env.DB.prepare(
    "UPDATE media_storage_billing_events SET processing_status='processing',attempt_count=attempt_count+1,processing_started_at=? " +
    "WHERE stripe_event_id=? AND (processing_status IN ('received','retry') OR " +
    "(processing_status='processing' AND processing_started_at<?))"
  ).bind(nowIso, event.id, staleBefore).run();
  if (Number(claim.meta?.changes || 0) !== 1) {
    const previous = await env.DB.prepare(
      "SELECT processing_status FROM media_storage_billing_events WHERE stripe_event_id=?"
    ).bind(event.id).first();
    if (previous?.processing_status === "processing") {
      return json({ error: "This hosted-storage event is already being processed. Stripe should retry shortly." }, 503, { "retry-after": "30" });
    }
    return json({ ok: true, duplicate: true, status: previous?.processing_status || "unknown" });
  }

  try {
    const result = await processHostedStorageStripeEvent({ env, event, nowIso, sendEmail });
    if (result.retry) {
      await env.DB.prepare(
        "UPDATE media_storage_billing_events SET processing_status='retry',processing_started_at=NULL,last_error_code=?,processed_at=NULL WHERE stripe_event_id=?"
      ).bind(String(result.reason || "retry").slice(0, 80), event.id).run();
      return json({ error: "Hosted-storage event could not yet be reconciled. Stripe should retry." }, 503, { "retry-after": "30" });
    }
    await env.DB.prepare(
      "UPDATE media_storage_billing_events SET processing_status=?,processing_started_at=NULL,processed_at=?,last_error_code=NULL WHERE stripe_event_id=?"
    ).bind(result.ignored ? "ignored" : "processed", nowIso, event.id).run();
    return json({ ok: true, eventType: event.type, ...result });
  } catch (error) {
    await env.DB.prepare(
      "UPDATE media_storage_billing_events SET processing_status='retry',processing_started_at=NULL,last_error_code=?,processed_at=NULL WHERE stripe_event_id=?"
    ).bind(String(error?.code || "processing_failed").slice(0, 80), event.id).run();
    return json({ error: "Hosted-storage event processing failed. Stripe should retry." }, 503, { "retry-after": "30" });
  }
}