import { getStripeWebhookSecret, verifyStripeWebhookSignature, retrieveStripePaymentIntent } from "./providers/stripe.js";
import { retrieveThinStripeEvent } from "../media/subscription-webhook.js";
import { enqueueLivestreamEmail } from "./notifications.js";
import { processLivestreamExtensionStripeEvent, processLivestreamExtensionRefundEvent } from "./extensions.js";

const MAX_WEBHOOK_BYTES = 1024 * 1024;

function safeId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(value);
}

function stripeEventTimestamp(event, fallback) {
  const created = Number(event?.created);
  return Number.isSafeInteger(created) && created > 0
    ? new Date(created * 1000).toISOString()
    : fallback;
}

async function processPaymentIntentEvent({ env, event, nowIso, notifyCustomer, fetchImpl = fetch }) {
  const intent = event?.data?.object;
  const broadcastId = intent?.metadata?.broadcast_id;
  const accountId = intent?.metadata?.account_id;
  const stage = intent?.metadata?.payment_stage;
  if (!safeId(intent?.id) || !safeId(broadcastId) || !safeId(accountId) ||
      !["initial", "final_balance", "extension"].includes(stage)) return { ignored: true };
  if (intent.currency !== "usd" || !Number.isSafeInteger(intent.amount) || intent.amount < 1) {
    return { ignored: true };
  }
  if (stage === "extension") {
    return processLivestreamExtensionStripeEvent({ env, event, nowIso, fetchImpl });
  }

  const broadcast = await env.DB.prepare(
    "SELECT b.id,b.account_id,b.provider_customer_ref,b.initial_payment_ref,b.final_payment_ref," +
    "b.initial_payment_cents,b.maximum_charge_cents,b.final_payment_cents,b.initial_payment_status,b.final_payment_status,a.email_normalized " +
    "FROM live_broadcasts b JOIN media_accounts a ON a.id=b.account_id WHERE b.id=? AND b.account_id=?"
  ).bind(broadcastId, accountId).first();
  if (!broadcast || !broadcast.provider_customer_ref || intent.customer !== broadcast.provider_customer_ref) {
    return { ignored: true };
  }

  let column, expectedAmount, expectedReference, nextStatus;
  if (stage === "initial") {
    column = "initial_payment_status";
    expectedAmount = Number(broadcast.initial_payment_cents);
    expectedReference = broadcast.initial_payment_ref;
  } else {
    column = "final_payment_status";
    expectedAmount = Number(broadcast.final_payment_cents || 0);
    expectedReference = broadcast.final_payment_ref;
  }
  if (!expectedReference) return { retry: true, reason: "payment_reference_not_persisted" };
  if (intent.amount !== expectedAmount || intent.id !== expectedReference) {
    return { ignored: true };
  }

  if (event.type === "payment_intent.succeeded" && intent.status === "succeeded") nextStatus = "succeeded";
  else if (event.type === "payment_intent.requires_action") nextStatus = "pending";
  else if (event.type === "payment_intent.processing" && intent.status === "processing") nextStatus = "pending";
  else if (event.type === "payment_intent.payment_failed" || event.type === "payment_intent.canceled") nextStatus = "failed";
  else return { ignored: true };

  const paymentMethod = typeof intent.payment_method === "string" ? intent.payment_method : null;
  const statements = [
    env.DB.prepare(
      "INSERT OR IGNORE INTO live_broadcast_payment_events " +
      "(id,broadcast_id,provider,provider_event_id,event_type,payment_reference,amount_cents,status,created_at,processed_at,provider_occurred_at) " +
      "VALUES (?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(
      crypto.randomUUID(), broadcastId, "stripe", event.id, event.type,
      intent.id, intent.amount, nextStatus, nowIso, nowIso, stripeEventTimestamp(event, nowIso)
    ),
    stage === "initial"
      ? env.DB.prepare(
          "UPDATE live_broadcasts SET initial_payment_status=" +
          "CASE WHEN initial_payment_status='refunded' THEN 'refunded' WHEN ?='succeeded' OR initial_payment_status<>'succeeded' THEN ? ELSE initial_payment_status END," +
          "initial_payment_requires_action=CASE WHEN ?=1 THEN 1 WHEN ?=1 THEN 0 ELSE initial_payment_requires_action END," +
          "initial_payment_method_ref=COALESCE(?,initial_payment_method_ref),updated_at=? " +
          "WHERE id=? AND account_id=? AND initial_payment_ref=? AND provider_customer_ref=? AND initial_payment_status<>'refunded' " +
          "AND NOT EXISTS (SELECT 1 FROM live_broadcast_payment_events newer WHERE newer.broadcast_id=? " +
          "AND newer.provider='stripe' AND newer.payment_reference=? AND newer.provider_occurred_at>?)"
        ).bind(nextStatus, nextStatus,
          event.type === "payment_intent.requires_action" ? 1 : 0,
          ["payment_intent.succeeded", "payment_intent.processing", "payment_intent.payment_failed", "payment_intent.canceled"].includes(event.type) ? 1 : 0,
          paymentMethod, nowIso, broadcastId, accountId, intent.id, intent.customer,
          broadcastId, intent.id, stripeEventTimestamp(event, nowIso))
      : env.DB.prepare(
          "UPDATE live_broadcasts SET final_payment_status=" +
          "CASE WHEN final_payment_status='refunded' THEN 'refunded' WHEN ?='succeeded' OR final_payment_status<>'succeeded' THEN ? ELSE final_payment_status END," +
          "final_payment_requires_action=CASE WHEN final_payment_status IN ('refunded','succeeded') OR ? IN ('succeeded','processing') THEN 0 ELSE 1 END," +
          "updated_at=? WHERE id=? AND account_id=? AND final_payment_ref=? AND provider_customer_ref=? AND final_payment_status<>'refunded' " +
          "AND NOT EXISTS (SELECT 1 FROM live_broadcast_payment_events newer WHERE newer.broadcast_id=? " +
          "AND newer.provider='stripe' AND newer.payment_reference=? AND newer.provider_occurred_at>?)"
        ).bind(nextStatus, nextStatus, nextStatus, nowIso, broadcastId, accountId, intent.id, intent.customer,
          broadcastId, intent.id, stripeEventTimestamp(event, nowIso))
  ];
  const saved = await env.DB.batch(statements);
  const paymentStateApplied = Number(saved?.[1]?.meta?.changes || 0) === 1;
  // A different webhook can settle or refund the payment between our initial
  // read and this batch. The provider timestamp guard also prevents an older
  // processing/failure event from overwriting a newer state. Read committed
  // state before sending email, and only notify when this event applied.
  const current = await env.DB.prepare(
    "SELECT initial_payment_status,final_payment_status FROM live_broadcasts WHERE id=? AND account_id=?"
  ).bind(broadcastId, accountId).first();
  const persistedStatus = stage === "initial"
    ? current?.initial_payment_status
    : current?.final_payment_status;
  const shouldNotify = ["payment_intent.succeeded", "payment_intent.processing", "payment_intent.requires_action"].includes(event.type);
  if (paymentStateApplied && shouldNotify && persistedStatus === nextStatus && broadcast.email_normalized) {
    const amount = (expectedAmount / 100).toFixed(2);
    const processing = event.type === "payment_intent.processing";
    const requiresAction = event.type === "payment_intent.requires_action";
    const subject = processing
      ? "Your Weekday Farbrengen livestream payment is processing"
      : requiresAction
        ? "Action needed to complete your Weekday Farbrengen livestream payment"
        : stage === "initial"
          ? "Your Weekday Farbrengen livestream payment was successful"
          : "Your Weekday Farbrengen final livestream payment was successful";
    const message = processing
      ? "Stripe is still processing your livestream payment of $" + amount + ". Do not submit another payment. Your account will update automatically when Stripe confirms the result; if it does not update, return to your livestream host page and refresh the payment status."
      : requiresAction
        ? (stage === "initial"
          ? "Your initial $2.50 livestream payment needs a bank verification step. Please sign in to your Weekday Farbrengen account and open the livestream host page to complete the payment. Do not submit another payment; Stripe has already created the payment request."
          : "Your final livestream balance of $" + amount + " needs a bank verification step. Please sign in to your Weekday Farbrengen account and open the livestream host page to complete the payment. Do not submit another payment; Stripe has already created the payment request. Your stream has ended and will not restart.")
        : stage === "initial"
          ? "Your initial payment of $" + amount + " was successful and is credited toward your livestream total. You can return to your livestream host page to continue."
          : "Your final duration payment of $" + amount + " was successful. Your livestream balance is now settled. Thank you.";

    await enqueueLivestreamEmail(env, {
      broadcastId, dedupeKey: "stripe-payment:" + intent.id + ":" + event.type,
      recipient: broadcast.email_normalized, subject,
      body: message + "\n\nWeekday Farbrengen", nowIso
    });
  }
  return { processed: true, stage, status: nextStatus, broadcastId };
}


async function processChargeRefundedEvent({ env, event, nowIso, notifyCustomer, fetchImpl = fetch }) {
  const charge = event?.data?.object;
  const paymentIntentId = typeof charge?.payment_intent === "string"
    ? charge.payment_intent : charge?.payment_intent?.id;
  const customerId = typeof charge?.customer === "string" ? charge.customer : charge?.customer?.id;
  if (!safeId(paymentIntentId) || !safeId(customerId) ||
      charge.currency !== "usd" || !Number.isSafeInteger(charge.amount_refunded) ||
      charge.amount_refunded < 1) return { ignored: true };

  let broadcast = await env.DB.prepare(
    "SELECT b.id,b.account_id,b.provider_customer_ref,b.initial_payment_ref,b.final_payment_ref," +
    "b.initial_payment_cents,b.final_payment_cents,b.initial_payment_status,b.final_payment_status," +
    "a.email_normalized FROM live_broadcasts b " +
    "JOIN media_accounts a ON a.id=b.account_id WHERE b.initial_payment_ref=? OR b.final_payment_ref=?"
  ).bind(paymentIntentId, paymentIntentId).first();
  if (!broadcast) {
    // Stripe does not guarantee event ordering. A charge.refunded event can
    // arrive before the Worker has persisted the PaymentIntent reference.
    // Retrieve the signed event's PaymentIntent and use its app metadata to
    // distinguish that race from an unrelated Stripe charge.
    let intent;
    try {
      intent = await retrieveStripePaymentIntent({ env, paymentIntentId, fetchImpl });
    } catch (error) {
      if (error?.status === 404) return { ignored: true };
      return { retry: true, reason: "payment_intent_lookup_failed" };
    }
    const metadata = intent.metadata || {};
    const metadataStage = metadata.payment_stage;
    if (intent.currency !== "usd" || intent.amountCents !== charge.amount ||
        !safeId(metadata.broadcast_id) || !safeId(metadata.account_id) ||
        !["initial", "final_balance"].includes(metadataStage) || intent.customerId !== customerId) {
      return { ignored: true };
    }
    broadcast = await env.DB.prepare(
      "SELECT b.id,b.account_id,b.provider_customer_ref,b.initial_payment_ref,b.final_payment_ref," +
      "b.initial_payment_cents,b.final_payment_cents,b.initial_payment_status,b.final_payment_status," +
      "a.email_normalized FROM live_broadcasts b JOIN media_accounts a ON a.id=b.account_id " +
      "WHERE b.id=? AND b.account_id=?"
    ).bind(metadata.broadcast_id, metadata.account_id).first();
    if (!broadcast || broadcast.provider_customer_ref !== customerId) return { ignored: true };
    const persistedReference = metadataStage === "initial"
      ? broadcast.initial_payment_ref : broadcast.final_payment_ref;
    if (!persistedReference) return { retry: true, reason: "payment_reference_not_persisted" };
    if (persistedReference !== paymentIntentId) return { ignored: true };
  }
  if (broadcast.provider_customer_ref !== customerId) return { ignored: true };

  const stage = broadcast.initial_payment_ref === paymentIntentId ? "initial" : "final_balance";
  const expectedAmount = stage === "initial"
    ? Number(broadcast.initial_payment_cents)
    : Number(broadcast.final_payment_cents || 0);
  if (!Number.isSafeInteger(expectedAmount) || expectedAmount < 1 ||
      charge.amount !== expectedAmount || charge.amount_refunded < expectedAmount) return { ignored: true };

  const statusColumn = stage === "initial" ? "initial_payment_status" : "final_payment_status";
  const statements = [
    env.DB.prepare(
      "INSERT OR IGNORE INTO live_broadcast_payment_events " +
      "(id,broadcast_id,provider,provider_event_id,event_type,payment_reference,amount_cents,status,created_at,processed_at,provider_occurred_at) " +
      "VALUES (?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(
      crypto.randomUUID(), broadcast.id, "stripe", event.id, event.type,
      paymentIntentId, expectedAmount, "refunded", nowIso, nowIso, stripeEventTimestamp(event, nowIso)
    ),
    stage === "initial"
      ? env.DB.prepare(
          "UPDATE live_broadcasts SET initial_payment_status='refunded',updated_at=? " +
          "WHERE id=? AND account_id=? AND initial_payment_ref=? AND provider_customer_ref=? AND initial_payment_status<>'refunded'"
        ).bind(nowIso, broadcast.id, broadcast.account_id, paymentIntentId, customerId)
      : env.DB.prepare(
          "UPDATE live_broadcasts SET final_payment_status='refunded',final_payment_requires_action=0,updated_at=? " +
          "WHERE id=? AND account_id=? AND final_payment_ref=? AND provider_customer_ref=? AND final_payment_status<>'refunded'"
        ).bind(nowIso, broadcast.id, broadcast.account_id, paymentIntentId, customerId)
  ];
  // Capture the pre-update state before the batch for duplicate-email
  // suppression, even when a D1 adapter exposes mutable row objects.
  await env.DB.batch(statements);
  const committed = await env.DB.prepare(
    "SELECT initial_payment_status,final_payment_status FROM live_broadcasts WHERE id=? AND account_id=?"
  ).bind(broadcast.id, broadcast.account_id).first();
  const committedStatus = stage === "initial"
    ? committed?.initial_payment_status : committed?.final_payment_status;
  if (committedStatus === "refunded" && broadcast.email_normalized) {
    const amount = (expectedAmount / 100).toFixed(2);
    const label = stage === "initial" ? "initial livestream payment" : "final duration payment";
    await enqueueLivestreamEmail(env, {
      broadcastId: broadcast.id, dedupeKey: "stripe-refund:" + paymentIntentId + ":" + stage + ":succeeded",
      recipient: broadcast.email_normalized,
      subject: "Your Weekday Farbrengen livestream refund was confirmed",
      body: "Stripe confirmed a refund of $" + amount + " for your " + label + ". The refund is being returned to your original payment method; your bank may take additional time to display it.\n\nWeekday Farbrengen",
      nowIso
    });
  }
  return { processed: true, stage, status: "refunded", broadcastId: broadcast.id };
}

async function processRefundLifecycleEvent({ env, event, nowIso }) {
  const refund = event?.data?.object;
  const paymentIntentId = typeof refund?.payment_intent === "string"
    ? refund.payment_intent : refund?.payment_intent?.id;
  if (!safeId(refund?.id) || !safeId(paymentIntentId) ||
      refund.currency !== "usd" || !Number.isSafeInteger(refund.amount) || refund.amount < 1) {
    return { ignored: true };
  }
  if (typeof refund.metadata?.admin_refund_record_id === "string" && /^[0-9a-f-]{36}$/i.test(refund.metadata.admin_refund_record_id)) {
    const adminRefundStatus = event.type === "refund.failed" || event.type === "refund.canceled" ||
      refund.status === "failed" || refund.status === "canceled" ? "failed" :
      refund.status === "succeeded" ? "succeeded" : "pending";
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
      adminRefundStatus,adminRefundStatus==="succeeded"?stripeEventTimestamp(event,nowIso):null,
      nowIso,refund.metadata.admin_refund_record_id,refund.id).run();
  }
  let status;
  if (event.type === "refund.failed" || event.type === "refund.canceled" || refund.status === "failed" ||
      refund.status === "canceled") status = "failed";
  else if (refund.status === "succeeded") status = "succeeded";
  else if (refund.status === "pending" || refund.status === "requires_action") status = "pending";
  else return { ignored: true };

  const broadcast = await env.DB.prepare(
    "SELECT b.id,b.account_id,b.provider_customer_ref,b.initial_payment_ref,b.final_payment_ref," +
    "b.initial_payment_cents,b.final_payment_cents,b.initial_payment_status,b.final_payment_status," +
    "a.email_normalized FROM live_broadcasts b JOIN media_accounts a ON a.id=b.account_id " +
    "WHERE b.initial_payment_ref=? OR b.final_payment_ref=?"
  ).bind(paymentIntentId, paymentIntentId).first();
  if (!broadcast || !broadcast.provider_customer_ref) return { ignored: true };
  const stage = broadcast.initial_payment_ref === paymentIntentId ? "initial" :
    broadcast.final_payment_ref === paymentIntentId ? "final_balance" : null;
  if (!stage) return { ignored: true };
  const expectedAmount = stage === "initial"
    ? Number(broadcast.initial_payment_cents)
    : Number(broadcast.final_payment_cents || 0);
  if (!Number.isSafeInteger(expectedAmount) || expectedAmount < 1 || refund.amount > expectedAmount) {
    return { ignored: true };
  }

  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO live_broadcast_refunds " +
      "(stripe_refund_id,broadcast_id,payment_reference,payment_stage,amount_cents,currency,status,failure_reason,created_at,updated_at,provider_succeeded_at) " +
      "VALUES (?,?,?,?,?,'usd',?,?,?,?,?) ON CONFLICT(stripe_refund_id) DO UPDATE SET " +
      "status=CASE WHEN live_broadcast_refunds.status='succeeded' THEN 'succeeded' " +
      "WHEN excluded.status='succeeded' THEN 'succeeded' WHEN excluded.status='failed' THEN 'failed' " +
      "ELSE live_broadcast_refunds.status END," +
      "failure_reason=CASE WHEN excluded.status='failed' AND live_broadcast_refunds.status<>'succeeded' " +
      "THEN excluded.failure_reason ELSE live_broadcast_refunds.failure_reason END," +
      "provider_succeeded_at=CASE WHEN excluded.status='succeeded' THEN COALESCE(live_broadcast_refunds.provider_succeeded_at,excluded.provider_succeeded_at) " +
      "ELSE live_broadcast_refunds.provider_succeeded_at END,updated_at=excluded.updated_at"
    ).bind(refund.id, broadcast.id, paymentIntentId, stage, refund.amount, status,
      String(refund.failure_reason || refund.failure_code || "").slice(0, 240) || null, nowIso, nowIso,
      status === "succeeded" ? stripeEventTimestamp(event, nowIso) : null)
  ]);
  let fullyRefunded = false;
  if (status === "succeeded") {
    const total = await env.DB.prepare(
      "SELECT COALESCE(SUM(amount_cents),0) AS refunded_cents FROM live_broadcast_refunds " +
      "WHERE payment_reference=? AND payment_stage=? AND status='succeeded'"
    ).bind(paymentIntentId, stage).first();
    fullyRefunded = Number(total?.refunded_cents || 0) >= expectedAmount;
    if (fullyRefunded) {
      await (stage === "initial"
        ? env.DB.prepare(
            "UPDATE live_broadcasts SET initial_payment_status='refunded',updated_at=? " +
            "WHERE id=? AND account_id=? AND initial_payment_ref=? AND initial_payment_status<>'refunded'"
          ).bind(nowIso, broadcast.id, broadcast.account_id, paymentIntentId)
        : env.DB.prepare(
            "UPDATE live_broadcasts SET final_payment_status='refunded',final_payment_requires_action=0,updated_at=? " +
            "WHERE id=? AND account_id=? AND final_payment_ref=? AND final_payment_status<>'refunded'"
          ).bind(nowIso, broadcast.id, broadcast.account_id, paymentIntentId)).run();
    }
  }
  const current = await env.DB.prepare(
    "SELECT status FROM live_broadcast_refunds WHERE stripe_refund_id=?"
  ).bind(refund.id).first();
  const persistedStatus = current?.status || status;
  if (broadcast.email_normalized && ["pending", "succeeded", "failed"].includes(persistedStatus)) {
    const amount = (refund.amount / 100).toFixed(2);
    const label = stage === "initial" ? "initial livestream payment" : "final duration payment";
    const details = {
      pending: {
        dedupeKey: "stripe-refund:" + refund.id + ":pending",
        subject: "Your Weekday Farbrengen livestream refund is in progress",
        body: "Stripe has received the refund request for $" + amount + " for your " + label +
          " and is still processing it. You do not need to submit another payment or refund request. We will update you when Stripe confirms the result."
      },
      succeeded: {
        dedupeKey: fullyRefunded ? "stripe-refund:" + paymentIntentId + ":" + stage + ":succeeded" : "stripe-refund:" + refund.id + ":succeeded",
        subject: "Your Weekday Farbrengen livestream refund was confirmed",
        body: "Stripe confirmed a refund of $" + amount + " for your " + label +
          ". The refund is being returned to your original payment method; your bank may take additional time to display it."
      },
      failed: {
        dedupeKey: "stripe-refund:" + refund.id + ":failed",
        subject: "Your Weekday Farbrengen livestream refund needs attention",
        body: "Stripe reported that the refund of $" + amount + " for your " + label +
          " did not complete. Do not submit another payment or refund request. Weekday Farbrengen will review the refund and follow up."
      }
    }[persistedStatus];
    if (details) await enqueueLivestreamEmail(env, {
      broadcastId: broadcast.id, dedupeKey: details.dedupeKey,
      recipient: broadcast.email_normalized, subject: details.subject,
      body: details.body + "\n\nWeekday Farbrengen", nowIso
    });
  }
  return { processed: true, stage, status: persistedStatus, refundId: refund.id, amountCents: refund.amount, fullyRefunded, broadcastId: broadcast.id };
}

export async function handleStripeWebhookRoute({ request, env, json, notifyCustomer, fetchImpl = fetch, nowMs = Date.now() }) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/webhooks/stripe" || request.method !== "POST") return null;
  let secret;
  try { secret = getStripeWebhookSecret(env); }
  catch { return json({ error: "Stripe webhook verification is not configured." }, 503); }

  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > MAX_WEBHOOK_BYTES) return json({ error: "Webhook payload is too large." }, 413);
  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_WEBHOOK_BYTES) {
    return json({ error: "Webhook payload is too large." }, 413);
  }
  const valid = await verifyStripeWebhookSignature({
    rawBody,
    signatureHeader: request.headers.get("stripe-signature"),
    secret,
    nowSeconds: Math.floor(nowMs / 1000)
  });
  if (!valid) return json({ error: "Invalid webhook signature." }, 401);

  let event;
  try { event = JSON.parse(rawBody); }
  catch { return json({ error: "Invalid webhook JSON." }, 400); }
  if (!safeId(event?.id) || typeof event?.type !== "string") {
    return json({ error: "Invalid Stripe webhook event." }, 400);
  }
  // Stripe sends destination pings as signed Thin events without a related resource payload.
  // Acknowledge them after signature verification; they are health checks, not payment events.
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
      console.error("Livestream thin event lookup failed", String(error?.code || "stripe_lookup_failed").slice(0, 80));
      return json({ error: "Livestream Stripe event could not yet be retrieved. Stripe should retry." }, 503, { "retry-after": "30" });
    }
  } else if (!event?.data?.object) {
    return json({ error: "Invalid Stripe webhook event." }, 400);
  }

  const nowIso = new Date(nowMs).toISOString();
  let result = { ignored: true };
  if (event.type === "refund.created" || event.type === "refund.updated" ||
      event.type === "refund.failed" || event.type === "refund.canceled") {
    const extensionRefund = await processLivestreamExtensionRefundEvent({ env, event, nowIso });
    result = extensionRefund.ignored
      ? await processRefundLifecycleEvent({ env, event, nowIso })
      : extensionRefund;
  } else if (event.type === "charge.refunded") {
    const refunds = event.data?.object?.refunds?.data || [];
    const extensionRefunds = [];
    for (const refund of refunds) {
      const extensionResult = await processLivestreamExtensionRefundEvent({
        env, event: { id: event.id, created: event.created, type: "refund.updated", data: { object: refund } }, nowIso
      });
      if (!extensionResult.ignored) extensionRefunds.push(extensionResult);
    }
    result = extensionRefunds.length
      ? { processed: true, extensionRefunds }
      : await processChargeRefundedEvent({ env, event, nowIso, notifyCustomer, fetchImpl });
  } else if (event.type === "payment_intent.succeeded" ||
      event.type === "payment_intent.requires_action" ||
      event.type === "payment_intent.processing" ||
      event.type === "payment_intent.payment_failed" ||
      event.type === "payment_intent.canceled") {
    result = await processPaymentIntentEvent({ env, event, nowIso, notifyCustomer, fetchImpl });
  }
  if (result.retry) return json({ error: "Payment reference is still being saved. Stripe should retry this webhook." }, 503, { "retry-after": "30" });
  return json({ ok: true, eventType: event.type, ...result });
}