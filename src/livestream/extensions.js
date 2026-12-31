import { refundLivestreamPayment } from "./providers/stripe.js";
import { calculatePaidExtension } from "./security.js";

function validIntent(intent, row) {
  return intent && intent.paymentIntentId === row.payment_intent_id &&
    intent.customerId === row.provider_customer_ref &&
    intent.amountCents === Number(row.extension_price_cents) &&
    intent.currency === "usd" &&
    intent.metadata?.broadcast_id === row.broadcast_id &&
    intent.metadata?.account_id === row.account_id &&
    intent.metadata?.extension_id === row.id &&
    intent.metadata?.payment_stage === "extension";
}

async function refundExpiredExtension({ env, row, nowIso, fetchImpl }) {
  try {
    const refund = await refundLivestreamPayment({
      env,
      paymentIntentId: row.payment_intent_id,
      amountCents: Number(row.extension_price_cents),
      idempotencyKey: "wf-live-extension-refund-" + row.id,
      metadata: {
        broadcast_id: row.broadcast_id,
        account_id: row.account_id,
        extension_id: row.id,
        reason: "extension_not_applied_before_deadline"
      },
      fetchImpl
    });
    const refundStatus = refund.status === "succeeded" ? "succeeded" :
      ["failed","canceled"].includes(refund.status) ? "failed" : "pending";
    await env.DB.prepare(
      "INSERT INTO live_broadcast_extension_refunds(id,stripe_refund_id,extension_id,broadcast_id,account_id," +
      "payment_reference,amount_cents,currency,status,failure_reason,created_at,updated_at,provider_succeeded_at) " +
      "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(stripe_refund_id) DO UPDATE SET " +
      "status=CASE WHEN live_broadcast_extension_refunds.status='succeeded' THEN 'succeeded' ELSE excluded.status END," +
      "failure_reason=excluded.failure_reason,updated_at=excluded.updated_at," +
      "provider_succeeded_at=COALESCE(live_broadcast_extension_refunds.provider_succeeded_at,excluded.provider_succeeded_at)"
    ).bind(crypto.randomUUID(), refund.refundId, row.id, row.broadcast_id, row.account_id,
      row.payment_intent_id, refund.amountCents, refund.currency, refundStatus, refund.failureReason,
      nowIso, nowIso, refundStatus === "succeeded" ? (refund.createdAt || nowIso) : null).run();
    if (refundStatus !== "succeeded") {
      if (refundStatus === "failed") {
        await env.DB.prepare(
          "UPDATE live_broadcast_extensions SET status='failed',updated_at=? WHERE id=? AND status='pending'"
        ).bind(nowIso, row.id).run();
      }
      return { retry: true, reason: refundStatus === "failed" ? "extension_refund_failed" : "extension_refund_pending", refundStatus };
    }
    await env.DB.prepare(
      "UPDATE live_broadcast_extensions SET status='refunded',updated_at=? WHERE id=? AND status='pending' AND payment_intent_id=?"
    ).bind(nowIso, row.id, row.payment_intent_id).run();
    return { refunded: true, reason: "broadcast_deadline_passed" };
  } catch (error) {
    return { retry: true, reason: "extension_refund_pending", errorCode: error?.code || "stripe_refund_failed" };
  }
}

export async function applyConfirmedLivestreamExtension({
  env, extensionId, broadcastId, accountId, paymentIntent, nowIso = new Date().toISOString(), fetchImpl = fetch
}) {
  const row = await env.DB.prepare(
    "SELECT e.id,e.broadcast_id,e.account_id,e.extension_ms,e.extension_price_cents,e.payment_intent_id,e.status," +
    "b.status AS broadcast_status,b.started_at,b.hard_deadline_at,b.paid_through_ms,b.max_duration_ms,b.maximum_charge_cents,b.provider_customer_ref " +
    "FROM live_broadcast_extensions e JOIN live_broadcasts b ON b.id=e.broadcast_id AND b.account_id=e.account_id " +
    "WHERE e.id=? AND e.broadcast_id=? AND e.account_id=?"
  ).bind(extensionId, broadcastId, accountId).first();
  if (!row) return { ignored: true, reason: "extension_not_found" };
  if (!validIntent(paymentIntent, row)) return { ignored: true, reason: "extension_payment_identity_mismatch" };
  if (row.status === "succeeded") return { processed: true, alreadyApplied: true };
  if (row.status !== "pending") return { ignored: true, reason: "extension_not_pending" };
  if (paymentIntent.status !== "succeeded") return { pending: true, paymentStatus: paymentIntent.status };

  await env.DB.prepare(
    "UPDATE live_broadcast_extensions SET payment_succeeded_at=COALESCE(payment_succeeded_at,?),updated_at=? " +
    "WHERE id=? AND payment_intent_id=?"
  ).bind(nowIso, nowIso, extensionId, row.payment_intent_id).run();

  const nowMs = Date.parse(nowIso);
  const deadlineMs = Date.parse(row.hard_deadline_at || "");
  const paidThroughMs = Number(row.paid_through_ms);
  const selectedMaxDurationMs = Number(row.max_duration_ms);
  const extensionMs = Number(row.extension_ms);
  const startedAtMs = Date.parse(row.started_at || "");
  let pricing;
  try {
    pricing = calculatePaidExtension({ paidThroughMs, extensionMs, selectedMaxDurationMs });
  } catch {
    return refundExpiredExtension({ env, row, nowIso, fetchImpl });
  }
  if (row.broadcast_status !== "live" || !Number.isFinite(deadlineMs) || deadlineMs <= nowMs ||
      !Number.isFinite(startedAtMs)) {
    return refundExpiredExtension({ env, row, nowIso, fetchImpl });
  }
  const newDeadline = new Date(startedAtMs + pricing.newPaidThroughMs).toISOString();
  const results = await env.DB.batch([
    env.DB.prepare(
      "UPDATE live_broadcasts SET paid_through_ms=paid_through_ms+?,hard_deadline_at=?,updated_at=? " +
      "WHERE id=? AND account_id=? AND status='live' AND hard_deadline_at>? " +
      "AND paid_through_ms=? AND max_duration_ms=? AND EXISTS " +
      "(SELECT 1 FROM live_broadcast_extensions WHERE id=? AND status='pending' AND payment_intent_id=?)"
    ).bind(extensionMs, newDeadline, nowIso, broadcastId, accountId,
      nowIso, paidThroughMs, selectedMaxDurationMs, extensionId, row.payment_intent_id),
    env.DB.prepare(
      "UPDATE live_broadcast_extensions SET status='succeeded',updated_at=? WHERE id=? AND status='pending' AND payment_intent_id=? " +
      "AND EXISTS (SELECT 1 FROM live_broadcasts WHERE id=? AND account_id=? AND paid_through_ms=? AND hard_deadline_at=?)"
    ).bind(nowIso, extensionId, row.payment_intent_id, broadcastId, accountId, pricing.newPaidThroughMs, newDeadline)
  ]);
  if (Number(results?.[0]?.meta?.changes || 0) !== 1 || Number(results?.[1]?.meta?.changes || 0) !== 1) {
    const current = await env.DB.prepare(
      "SELECT status,paid_through_ms,max_duration_ms,hard_deadline_at FROM live_broadcasts WHERE id=? AND account_id=?"
    ).bind(broadcastId, accountId).first();
    if (Number(current?.paid_through_ms) === pricing.newPaidThroughMs && current?.hard_deadline_at === newDeadline) {
      await env.DB.prepare(
        "UPDATE live_broadcast_extensions SET status='succeeded',updated_at=? WHERE id=? AND status='pending' AND payment_intent_id=?"
      ).bind(nowIso, extensionId, row.payment_intent_id).run();
      return { processed: true, recovered: true, hardDeadlineAt: newDeadline };
    }
    return refundExpiredExtension({ env, row, nowIso, fetchImpl });
  }
  return { processed: true, hardDeadlineAt: newDeadline, paidThroughMs: pricing.newPaidThroughMs, extensionMs, extensionPriceCents: Number(row.extension_price_cents) };
}

export async function processLivestreamExtensionRefundEvent({ env, event, nowIso }) {
  const refund = event?.data?.object || {};
  const paymentIntentRef = refund.payment_intent;
  const paymentIntentId = typeof paymentIntentRef === "string" ? paymentIntentRef : paymentIntentRef?.id;
  if (!/^re_[A-Za-z0-9]+$/.test(refund.id || "") || !/^pi_[A-Za-z0-9]+$/.test(paymentIntentId || "") ||
      refund.currency !== "usd" || !Number.isSafeInteger(refund.amount) || refund.amount < 1) {
    return { ignored: true };
  }
  const extension = await env.DB.prepare(
    "SELECT id,broadcast_id,account_id,extension_price_cents FROM live_broadcast_extensions WHERE payment_intent_id=?"
  ).bind(paymentIntentId).first();
  if (!extension) return { ignored: true };
  if (!Number.isSafeInteger(refund.amount) || refund.amount < 1 ||
      refund.amount > Number(extension.extension_price_cents)) {
    return { ignored: true, reason: "extension_refund_amount_mismatch" };
  }
  const status = event.type === "refund.failed" || event.type === "refund.canceled" ||
    refund.status === "failed" || refund.status === "canceled" ? "failed" :
    refund.status === "succeeded" ? "succeeded" : "pending";
  const occurredAt = Number.isSafeInteger(event.created) && event.created > 0
    ? new Date(event.created * 1000).toISOString() : nowIso;
  await env.DB.prepare(
    "INSERT INTO live_broadcast_extension_refunds(id,stripe_refund_id,extension_id,broadcast_id,account_id," +
    "payment_reference,amount_cents,currency,status,failure_reason,created_at,updated_at,provider_succeeded_at) " +
    "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(stripe_refund_id) DO UPDATE SET " +
    "status=CASE WHEN live_broadcast_extension_refunds.status='succeeded' THEN 'succeeded' ELSE excluded.status END," +
    "failure_reason=excluded.failure_reason,updated_at=excluded.updated_at," +
    "provider_succeeded_at=COALESCE(live_broadcast_extension_refunds.provider_succeeded_at,excluded.provider_succeeded_at)"
  ).bind(crypto.randomUUID(), refund.id, extension.id, extension.broadcast_id, extension.account_id,
    paymentIntentId, refund.amount, "usd", status,
    String(refund.failure_reason || refund.failure_code || "").slice(0, 240) || null,
    nowIso, nowIso, status === "succeeded" ? occurredAt : null).run();
  if (status === "succeeded") {
    await env.DB.prepare(
      "UPDATE live_broadcast_extensions SET status='refunded',updated_at=? WHERE id=? AND status IN ('pending','failed')"
    ).bind(nowIso, extension.id).run();
  } else if (status === "failed") {
    await env.DB.prepare(
      "UPDATE live_broadcast_extensions SET status='failed',updated_at=? WHERE id=? AND status='pending'"
    ).bind(nowIso, extension.id).run();
  }
  return { processed: true, stage: "extension", refundStatus: status };
}

export async function processLivestreamExtensionStripeEvent({ env, event, nowIso, fetchImpl = fetch }) {
  const intent = event?.data?.object || {};
  const extensionId = intent.metadata?.extension_id;
  const broadcastId = intent.metadata?.broadcast_id;
  const accountId = intent.metadata?.account_id;
  if (intent.metadata?.payment_stage !== "extension" ||
      !/^[0-9a-f-]{36}$/i.test(extensionId || "") ||
      !/^[0-9a-f-]{36}$/i.test(broadcastId || "") ||
      !/^[0-9a-f-]{36}$/i.test(accountId || "") ||
      !/^pi_[A-Za-z0-9]+$/.test(intent.id || "")) return { ignored: true };
  const row = await env.DB.prepare(
    "SELECT e.id,e.broadcast_id,e.account_id,e.extension_ms,e.extension_price_cents,e.payment_intent_id,e.status,b.provider_customer_ref " +
    "FROM live_broadcast_extensions e JOIN live_broadcasts b ON b.id=e.broadcast_id AND b.account_id=e.account_id " +
    "WHERE e.id=? AND e.broadcast_id=? AND e.account_id=?"
  ).bind(extensionId, broadcastId, accountId).first();
  if (!row || row.payment_intent_id !== intent.id) return { ignored: true };
  const normalizedIntent = {
    paymentIntentId: intent.id,
    customerId: typeof intent.customer === "string" ? intent.customer : intent.customer?.id || null,
    amountCents: intent.amount, currency: intent.currency, metadata: intent.metadata || {}
  };
  if (!validIntent(normalizedIntent, row)) return { ignored: true, reason: "extension_payment_identity_mismatch" };
  const occurredAt = Number.isSafeInteger(event.created) && event.created > 0
    ? new Date(event.created * 1000).toISOString() : nowIso;
  const paymentStatus = event.type === "payment_intent.succeeded" && intent.status === "succeeded" ? "succeeded" :
    ["payment_intent.payment_failed","payment_intent.canceled"].includes(event.type) ? "failed" : "pending";
  await env.DB.prepare(
    "INSERT OR IGNORE INTO live_broadcast_payment_events" +
    "(id,broadcast_id,provider,provider_event_id,event_type,payment_reference,amount_cents,status,created_at,processed_at,provider_occurred_at) " +
    "VALUES(?,?,'stripe',?,?,?,?,?,?,?,?)"
  ).bind(crypto.randomUUID(), broadcastId, event.id, event.type, intent.id, intent.amount, paymentStatus,
    nowIso, nowIso, occurredAt).run();
  if (event.type === "payment_intent.canceled") {
    const saved = await env.DB.prepare(
      "UPDATE live_broadcast_extensions SET status='failed',updated_at=? WHERE id=? AND status='pending' AND payment_intent_id=?"
    ).bind(nowIso, extensionId, intent.id).run();
    return { processed: Number(saved?.meta?.changes || 0) === 1, failed: true };
  }
  if (event.type !== "payment_intent.succeeded" || intent.status !== "succeeded") {
    return { pending: true };
  }
  return applyConfirmedLivestreamExtension({
    env, extensionId, broadcastId, accountId,
    paymentIntent: {
      paymentIntentId: intent.id,
      customerId: typeof intent.customer === "string" ? intent.customer : intent.customer?.id || null,
      amountCents: intent.amount,
      currency: intent.currency,
      status: intent.status,
      metadata: intent.metadata || {}
    },
    nowIso,
    fetchImpl
  });
}
