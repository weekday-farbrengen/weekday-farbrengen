import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { handleStripeWebhookRoute } from "../src/livestream/stripe-webhook.js";

const secret = "whsec_test_secret_123";
const nowMs = Date.parse("2026-12-22T03:00:00.000Z");
const broadcastId = "12345678-1234-4234-8234-123456789abc";
const accountId = "acct_123456789";
const intentId = "pi_123456789";
const customerId = "cus_123456789";

function signedHeader(body) {
  const timestamp = Math.floor(nowMs / 1000);
  const signature = createHmac("sha256", secret).update(timestamp + "." + body).digest("hex");
  return "t=" + timestamp + ",v1=" + signature;
}
function event(overrides = {}) {
  return {
    id: "evt_123456789",
    created: Math.floor(nowMs / 1000) - 60,
    type: "payment_intent.succeeded",
    data: { object: {
      id: intentId, object: "payment_intent", status: "succeeded", amount: 250, currency: "usd",
      customer: customerId, payment_method: "pm_123456789",
      metadata: { broadcast_id: broadcastId, account_id: accountId, payment_stage: "initial" },
      ...overrides
    } }
  };
}
function setupDb(rowOverrides = {}, batchHook = null) {
  const row = {
    id: broadcastId, account_id: accountId, provider_customer_ref: customerId,
    initial_payment_ref: intentId, final_payment_ref: null, initial_payment_cents: 250,
    maximum_charge_cents: 3000, final_payment_cents: null,
    initial_payment_status: "pending", final_payment_status: "not_started", email_normalized: "host@example.com",
    ...rowOverrides
  };
  const batches = [];
  const runs = [];
  const refundRows = new Map();
  const db = {
    prepare(sql) {
      return { bind(...args) {
        return {
          async first() {
            if (sql.includes("SELECT status FROM live_broadcast_refunds WHERE stripe_refund_id=?")) {
              const refund = refundRows.get(args[0]);
              return refund ? { status: refund.status } : null;
            }
            if (sql.includes("SELECT COALESCE(SUM(amount_cents),0) AS refunded_cents FROM live_broadcast_refunds")) {
              const [paymentReference,paymentStage] = args;
              const refunded = [...refundRows.values()].filter(refund =>
                refund.paymentReference===paymentReference && refund.paymentStage===paymentStage && refund.status==="succeeded"
              ).reduce((sum,refund)=>sum+refund.amount,0);
              return { refunded_cents: refunded };
            }
            if (sql.includes("WHERE b.initial_payment_ref=? OR b.final_payment_ref=?")) {
              return row.initial_payment_ref === args[0] || row.final_payment_ref === args[1] ? row : null;
            }
            if (sql.includes("FROM live_broadcasts b JOIN media_accounts") ||
                sql.includes("SELECT initial_payment_status,final_payment_status FROM live_broadcasts")) return row;
            return null;
          },
          async run() {
            runs.push({ sql, args });
            if (sql.includes("SET initial_payment_status='refunded'")) row.initial_payment_status="refunded";
            if (sql.includes("SET final_payment_status='refunded'")) row.final_payment_status="refunded";
            return { meta: { changes: 1 } };
          },
          sql, args
        };
      }};
    },
    async batch(statements) {
      batches.push(statements);
      if (statements[0]?.sql?.includes("INSERT INTO live_broadcast_refunds")) {
        const [refundId,,paymentReference,paymentStage,amount,incomingStatus] = statements[0].args;
        const prior = refundRows.get(refundId);
        const nextStatus = prior?.status === "succeeded" ? "succeeded" :
          incomingStatus === "succeeded" || incomingStatus === "failed" ? incomingStatus :
          prior?.status || incomingStatus;
        refundRows.set(refundId,{status:nextStatus,amount,paymentReference,paymentStage});
      }
      const update = statements[1];
      if (update?.sql?.includes("SET initial_payment_status='refunded'")) {
        row.initial_payment_status = "refunded";
      } else if (update?.sql?.includes("SET initial_payment_status=")) {
        const next = update.args[1];
        row.initial_payment_status = row.initial_payment_status === "refunded"
          ? "refunded"
          : (next === "succeeded" || row.initial_payment_status !== "succeeded" ? next : row.initial_payment_status);
      } else if (update?.sql?.includes("SET final_payment_status=")) {
        const next = update.args[1];
        row.final_payment_status = row.final_payment_status === "refunded"
          ? "refunded"
          : (next === "succeeded" || row.final_payment_status !== "succeeded" ? next : row.final_payment_status);
      }
      if (batchHook) batchHook({ row, statements });
      return statements.map(() => ({ meta: { changes: 1 } }));
    }
  };
  return { DB: db, row, batches, runs, refundRows };
}
function request(payload, { valid = true } = {}) {
  const body = JSON.stringify(payload);
  return new Request("https://example.com/api/webhooks/stripe", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "stripe-signature": valid ? signedHeader(body) : "t=1800000000,v1=" + "0".repeat(64)
    },
    body
  });
}
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });

test("Stripe destination ping is acknowledged after signature verification without payment processing", async () => {
  const { DB, batches } = setupDb();
  const payload = {
    id: "evt_ping_123456789",
    object: "v2.core.event",
    type: "v2.core.event_destination.ping",
    related_object: {
      id: "ed_test_123456789",
      type: "v2.core.event_destination",
      url: "/v2/core/event_destinations/ed_test_123456789"
    },
    data: {}
  };
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.ping, true);
  assert.equal(body.eventType, "v2.core.event_destination.ping");
  assert.equal(batches.length, 0);
});

test("Stripe webhook verifies signature and records a matching initial payment", async () => {
  const { DB, batches } = setupDb();
  const response = await handleStripeWebhookRoute({
    request: request(event()), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.processed, true);
  assert.equal(body.stage, "initial");
  assert.equal(batches.length, 1);
  assert.match(batches[0][0].sql, /INSERT OR IGNORE INTO live_broadcast_payment_events/);
  assert.match(batches[0][0].sql, /provider_occurred_at/);
  assert.equal(batches[0][0].args[10], new Date((Math.floor(nowMs / 1000) - 60) * 1000).toISOString());
  assert.match(batches[0][1].sql, /initial_payment_status/);
  assert.deepEqual(batches[0][1].args.slice(0, 5), ["succeeded", "succeeded", 0, 1, "pm_123456789"]);
});

test("an older PaymentIntent processing event cannot overwrite a newer failed payment state", async () => {
  const { DB, batches, row, runs } = setupDb(
    { initial_payment_status: "failed" },
    ({ row }) => { row.initial_payment_status = "failed"; }
  );
  const payload = event({ status: "processing" });
  payload.type = "payment_intent.processing";
  payload.created = Math.floor(nowMs / 1000) - 120;
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).processed, true);
  assert.match(batches[0][1].sql, /NOT EXISTS \(SELECT 1 FROM live_broadcast_payment_events newer/);
  assert.match(batches[0][1].sql, /newer\.provider_occurred_at>\?/);
  assert.equal(batches[0][1].args.at(-1),
    new Date(payload.created * 1000).toISOString());
  assert.equal(row.initial_payment_status, "failed");
  assert.equal(runs.some(run => run.sql.includes("live_broadcast_email_outbox")), false);
});

test("initial PaymentIntent requires_action is persisted and not treated as an ignored webhook", async () => {
  const { DB, batches, row, runs } = setupDb();
  const payload = event({ status: "requires_action" });
  payload.type = "payment_intent.requires_action";
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).processed, true);
  assert.equal(row.initial_payment_status, "pending");
  const update = batches[0][1];
  assert.match(update.sql, /initial_payment_requires_action=CASE WHEN \?=1 THEN 1/);
  assert.equal(update.args[2], 1);
  assert.equal(update.args[3], 0);
  assert.ok(runs.some(run => run.sql.includes("live_broadcast_email_outbox")));
});

test("Stripe webhook rejects forged signatures and stale events", async () => {
  const { DB, batches } = setupDb();
  const forged = await handleStripeWebhookRoute({
    request: request(event(), { valid: false }), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  assert.equal(forged.status, 401);
  const staleBody = JSON.stringify(event());
  const staleSignature = createHmac("sha256", secret)
    .update((Math.floor(nowMs / 1000) - 600) + "." + staleBody).digest("hex");
  const stale = await handleStripeWebhookRoute({
    request: new Request("https://example.com/api/webhooks/stripe", {
      method: "POST", headers: { "stripe-signature": "t=" + (Math.floor(nowMs / 1000) - 600) + ",v1=" + staleSignature },
      body: staleBody
    }), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  assert.equal(stale.status, 401);
  assert.equal(batches.length, 0);
});

test("Stripe webhook ignores payment intents that do not match the broadcast amount or customer", async () => {
  for (const overrides of [{ amount: 500 }, { customer: "cus_other_123" }, { id: "pi_other_123" }]) {
    const { DB, batches } = setupDb();
    const response = await handleStripeWebhookRoute({
      request: request(event(overrides)), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
    });
    assert.equal((await response.json()).ignored, true);
    assert.equal(batches.length, 0);
  }
});

test("Stripe webhook does not downgrade a previously succeeded payment on a late failure event", async () => {
  const { DB, batches } = setupDb({ initial_payment_status: "succeeded" });
  const payload = event();
  payload.type = "payment_intent.payment_failed";
  payload.data.object.status = "requires_payment_method";
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  assert.equal((await response.json()).processed, true);
  assert.match(batches[0][1].sql, /initial_payment_status<>'succeeded'/);
});

test("Stripe retries an event that arrives before the PaymentIntent reference is persisted", async () => {
  const { DB, batches } = setupDb({ initial_payment_ref: null });
  const response = await handleStripeWebhookRoute({
    request: request(event()), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  assert.equal(response.status, 503);
  assert.equal(batches.length, 0);
});

test("Stripe final-balance webhook marks success and clears the authentication flag", async () => {
  const { DB, batches } = setupDb({
    final_payment_ref: "pi_final_123456789", final_payment_cents: 500,
    final_payment_status: "pending"
  });
  const payload = event({
    id: "pi_final_123456789", amount: 500, status: "succeeded",
    metadata: { broadcast_id: broadcastId, account_id: accountId, payment_stage: "final_balance" }
  });
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  assert.equal((await response.json()).processed, true);
  assert.match(batches[0][1].sql, /final_payment_requires_action/);
  assert.equal(batches[0][1].args[2], "succeeded");
});

test("Stripe final-balance requires_action webhook flags customer follow-up", async () => {
  const { DB, batches, runs } = setupDb({
    final_payment_ref: "pi_final_123456789", final_payment_cents: 500,
    final_payment_status: "pending"
  });
  const payload = event({
    id: "pi_final_123456789", amount: 500, status: "requires_action",
    metadata: { broadcast_id: broadcastId, account_id: accountId, payment_stage: "final_balance" }
  });
  payload.type = "payment_intent.requires_action";
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  assert.equal((await response.json()).processed, true);
  assert.equal(batches[0][1].args[2], "pending");
  const queued = runs.find(item => item.sql.includes("live_broadcast_email_outbox"));
  assert.ok(queued, "authentication-required payment should queue an action notice");
  assert.match(queued.args[4], /Action needed/);
  assert.match(queued.args[5], /bank verification step/);
});

test("Stripe refund lifecycle events queue progress, confirmation, and failure notices", async () => {
  const cases = [
    { eventType: "refund.created", status: "pending", subject: /refund is in progress/ },
    { eventType: "refund.updated", status: "succeeded", subject: /refund was confirmed/ },
    { eventType: "refund.failed", status: "failed", subject: /refund needs attention/ }
  ];
  for (const item of cases) {
    const { DB, runs } = setupDb({ initial_payment_status: "succeeded" });
    const payload = {
      id: "evt_" + item.status + "_refund_123456",
      type: item.eventType,
      data: { object: {
        id: "re_" + item.status + "_123456789",
        payment_intent: intentId, amount: 250, currency: "usd", status: item.status
      } }
    };
    const response = await handleStripeWebhookRoute({
      request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    assert.equal(result.processed, true, JSON.stringify(result));
    assert.equal(result.status, item.status);
    const queued = runs.find(run => run.sql.includes("live_broadcast_email_outbox"));
    assert.ok(queued, item.status + " refund notice should be queued");
    assert.equal(queued.args[3], "host@example.com");
    assert.match(queued.args[4], item.subject);
  }
});


test("late pending and failed refund events cannot downgrade a confirmed refund", async () => {
  const { DB, refundRows, runs } = setupDb({ initial_payment_status: "succeeded" });
  const refundId = "re_monotonic_12345678";
  const send = async (eventId, type, status) => {
    const payload = {
      id: eventId, type,
      data: { object: {
        id: refundId, payment_intent: intentId, amount: 250, currency: "usd", status
      } }
    };
    return handleStripeWebhookRoute({
      request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
    });
  };
  const succeeded = await send("evt_refund_success_123456", "refund.updated", "succeeded");
  assert.equal((await succeeded.json()).status, "succeeded");
  assert.equal(refundRows.get(refundId).status, "succeeded");
  const queuedBeforeLateEvents = runs.filter(run => run.sql.includes("live_broadcast_email_outbox")).length;

  const pending = await send("evt_refund_pending_late_123456", "refund.created", "pending");
  assert.equal((await pending.json()).status, "succeeded");
  const failed = await send("evt_refund_failed_late_123456", "refund.failed", "failed");
  assert.equal((await failed.json()).status, "succeeded");
  assert.equal(refundRows.get(refundId).status, "succeeded");

  const laterNotices = runs.filter(run => run.sql.includes("live_broadcast_email_outbox")).slice(queuedBeforeLateEvents);
  assert.ok(laterNotices.every(run => !/refund is in progress|refund needs attention/i.test(run.args[4])));
});

test("Stripe-canceled admin refunds retain an explicit cancellation explanation", async () => {
  const { DB, runs } = setupDb({ initial_payment_status: "succeeded" });
  const payload={id:"evt_admin_refund_canceled_123",type:"refund.canceled",data:{object:{
    id:"re_admin_canceled_123456",payment_intent:intentId,amount:100,currency:"usd",status:"canceled",
    metadata:{admin_refund_record_id:"123e4567-e89b-42d3-a456-426614174000"}
  }}};
  const response=await handleStripeWebhookRoute({request:request(payload),env:{DB,STRIPE_WEBHOOK_SECRET:secret},json,nowMs});
  assert.equal((await response.json()).status,"failed");
  const audit=runs.find(run=>run.sql.includes("UPDATE admin_refund_records SET stripe_refund_id"));
  assert.ok(audit);
  assert.equal(audit.args[4],"Stripe canceled the refund.");
});

test("Stripe refund lifecycle records partial refunds without marking the original payment fully refunded", async () => {
  const { DB, batches, runs, row, refundRows } = setupDb({ initial_payment_status: "succeeded" });
  const payload = {
    id: "evt_partial_refund_123456",
    type: "refund.created",
    data: { object: {
      id: "re_partial_123456789", payment_intent: intentId,
      amount: 100, currency: "usd", status: "pending"
    } }
  };
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  const result = await response.json();
  assert.equal(result.processed, true);
  assert.equal(result.amountCents, 100);
  assert.equal(result.fullyRefunded, false);
  assert.equal(batches.length, 1);
  assert.match(batches[0][0].sql, /INSERT INTO live_broadcast_refunds/);
  assert.equal(batches[0][0].args[4], 100);
  assert.equal(refundRows.get("re_partial_123456789").status, "pending");
  assert.equal(row.initial_payment_status, "succeeded");
  assert.ok(runs.some(run=>run.sql.includes("live_broadcast_email_outbox")&&run.args[5].includes("$1.00")));
});

test("Stripe refund lifecycle ignores a refund larger than the original payment", async () => {
  const { DB, batches } = setupDb({ initial_payment_status: "succeeded" });
  const payload={id:"evt_over_refund_123456",type:"refund.created",data:{object:{
    id:"re_over_refund_123456",payment_intent:intentId,amount:300,currency:"usd",status:"succeeded"
  }}};
  const response=await handleStripeWebhookRoute({request:request(payload),env:{DB,STRIPE_WEBHOOK_SECRET:secret},json,nowMs});
  assert.equal((await response.json()).ignored,true);
  assert.equal(batches.length,0);
});

test("multiple partial Stripe refunds mark the payment refunded only when their successful total reaches the original amount", async () => {
  const { DB, row, refundRows } = setupDb({ initial_payment_status: "succeeded" });
  const send = async (id,amount) => {
    const payload={id:"evt_"+id,type:"refund.updated",data:{object:{
      id,payment_intent:intentId,amount,currency:"usd",status:"succeeded"
    }}};
    return handleStripeWebhookRoute({request:request(payload),env:{DB,STRIPE_WEBHOOK_SECRET:secret},json,nowMs});
  };
  const first=await send("re_partial_first_123",100);
  assert.equal((await first.json()).fullyRefunded,false);
  assert.equal(row.initial_payment_status,"succeeded");
  const second=await send("re_partial_second_123",150);
  const result=await second.json();
  assert.equal(result.fullyRefunded,true);
  assert.equal(row.initial_payment_status,"refunded");
  assert.equal(refundRows.get("re_partial_first_123").status,"succeeded");
  assert.equal(refundRows.get("re_partial_second_123").status,"succeeded");
});

test("Stripe charge.refunded webhook marks the original initial payment refunded", async () => {
  const { DB, batches } = setupDb({ initial_payment_status: "succeeded" });
  const payload = {
    id: "evt_refund_123456",
    type: "charge.refunded",
    data: { object: {
      id: "ch_123456789", payment_intent: intentId, customer: customerId,
      currency: "usd", amount: 250, amount_refunded: 250, refunded: true
    } }
  };
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  const body = await response.json();
  assert.equal(body.processed, true);
  assert.equal(body.status, "refunded");
  assert.match(batches[0][1].sql, /initial_payment_status='refunded'/);
  assert.match(batches[0][1].sql, /AND initial_payment_status<>'refunded'/);
});

test("Stripe charge.refunded webhook ignores a partial refund that does not cover the initial charge", async () => {
  const { DB, batches } = setupDb({ initial_payment_status: "succeeded" });
  const payload = {
    id: "evt_refund_partial_123",
    type: "charge.refunded",
    data: { object: {
      id: "ch_123456789", payment_intent: intentId, customer: customerId,
      currency: "usd", amount: 250, amount_refunded: 100, refunded: false
    } }
  };
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  assert.equal((await response.json()).ignored, true);
  assert.equal(batches.length, 0);
});


test("a later distinct full-refund event does not resend a refund email", async () => {
  const { DB, batches } = setupDb({ initial_payment_status: "refunded" });
  const payload = {
    id: "evt_refund_distinct_retry_123",
    type: "charge.refunded",
    data: { object: {
      id: "ch_123456789", payment_intent: intentId, customer: customerId,
      currency: "usd", amount: 250, amount_refunded: 250, refunded: true
    } }
  };
  const messages = [];
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs,
    notifyCustomer: async (...args) => messages.push(args)
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "refunded");
  assert.match(batches[0][1].sql, /initial_payment_status/);
  assert.equal(messages.length, 0);
});

test("Stripe successful initial payment queues one durable host email with the confirmed amount", async () => {
  const { DB, runs } = setupDb();
  const response = await handleStripeWebhookRoute({
    request: request(event()), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).processed, true);
  const queued = runs.find(item => item.sql.includes("live_broadcast_email_outbox"));
  assert.ok(queued, "payment email should be durably queued");
  assert.equal(queued.args[1], broadcastId);
  assert.equal(queued.args[3], "host@example.com");
  assert.match(queued.args[4], /payment was successful/);
  assert.match(queued.args[5], /\$2\.50/);
});

test("early charge.refunded webhook retries until the PaymentIntent reference is persisted", async () => {
  const { DB, batches, row } = setupDb({ initial_payment_ref: null });
  const payload = {
    id: "evt_refund_before_reference_123",
    type: "charge.refunded",
    data: { object: {
      id: "ch_123456789", payment_intent: intentId, customer: customerId,
      currency: "usd", amount: 250, amount_refunded: 250, refunded: true
    } }
  };
  let lookupUrl = "";
  const response = await handleStripeWebhookRoute({
    request: request(payload),
    env: { DB, STRIPE_WEBHOOK_SECRET: secret, STRIPE_SECRET_KEY: "sk_test_123456789" },
    json, nowMs,
    fetchImpl: async url => {
      lookupUrl = String(url);
      return new Response(JSON.stringify({
        id: intentId, customer: customerId, amount: 250, currency: "usd", status: "succeeded",
        metadata: { broadcast_id: broadcastId, account_id: accountId, payment_stage: "initial" }
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
  });
  const result = await response.json();
  assert.equal(response.status, 503, JSON.stringify(result));
  assert.match(result.error, /Payment reference is still being saved/);
  assert.equal(lookupUrl, "https://api.stripe.com/v1/payment_intents/" + intentId);
  assert.equal(row.initial_payment_ref, null);
  assert.equal(batches.length, 0);
});

test("Stripe confirmed refund queues a durable host email with the refund amount", async () => {
  const { DB, runs } = setupDb({ initial_payment_status: "succeeded" });
  const payload = {
    id: "evt_refund_email_123", type: "charge.refunded",
    data: { object: {
      id: "ch_123456789", payment_intent: intentId, customer: customerId,
      currency: "usd", amount: 250, amount_refunded: 250, refunded: true
    } }
  };
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).processed, true);
  const queued = runs.find(item => item.sql.includes("live_broadcast_email_outbox"));
  assert.ok(queued, "refund email should be durably queued");
  assert.equal(queued.args[3], "host@example.com");
  assert.match(queued.args[4], /refund was confirmed/);
  assert.match(queued.args[5], /\$2\.50/);
});

test("late final-balance failure cannot re-enable customer action after settlement", async () => {
  const { DB, batches } = setupDb({
    final_payment_ref: "pi_final_123456789", final_payment_cents: 500,
    final_payment_status: "succeeded", final_payment_requires_action: 0
  });
  const payload = event({
    id: "pi_final_123456789", amount: 500, status: "requires_payment_method",
    metadata: { broadcast_id: broadcastId, account_id: accountId, payment_stage: "final_balance" }
  });
  payload.type = "payment_intent.payment_failed";
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  assert.equal((await response.json()).processed, true);
  assert.ok(batches[0][1].sql.includes("final_payment_status IN ('refunded','succeeded')"));
  assert.match(batches[0][1].sql, /final_payment_requires_action=CASE/);
  assert.equal(batches[0][1].args[2], "failed");
});


test("Stripe refund webhook ignores a charge whose original amount differs from the stored payment", async () => {
  const { DB, batches } = setupDb({ initial_payment_status: "succeeded" });
  const payload = {
    id: "evt_refund_wrong_amount_123", type: "charge.refunded",
    data: { object: {
      id: "ch_123456789", payment_intent: intentId, customer: customerId,
      currency: "usd", amount: 1000, amount_refunded: 750, refunded: false
    } }
  };
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  assert.equal((await response.json()).ignored, true);
  assert.equal(batches.length, 0);
});


test("Stripe processing webhook queues a durable host email and keeps initial payment pending", async () => {
  const { DB, batches, runs } = setupDb();
  const payload = event({ status: "processing" }); payload.type = "payment_intent.processing";
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "pending");
  assert.equal(batches.length, 1);
  const queued = runs.find(item => item.sql.includes("live_broadcast_email_outbox"));
  assert.ok(queued, "processing email should be durably queued");
  assert.equal(queued.args[3], "host@example.com");
  assert.match(queued.args[4], /payment is processing/);
  assert.match(queued.args[5], /Do not submit another payment/);
});

test("Stripe processing webhook keeps final balance pending without requesting customer action", async () => {
  const { DB, batches } = setupDb({
    final_payment_ref: "pi_final_123456789", final_payment_cents: 500, final_payment_status: "pending"
  });
  const payload = event({ id: "pi_final_123456789", amount: 500, status: "processing",
    metadata: { broadcast_id: broadcastId, account_id: accountId, payment_stage: "final_balance" } });
  payload.type = "payment_intent.processing";
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs
  });
  assert.equal((await response.json()).status, "pending");
  assert.ok(batches[0][1].sql.includes("? IN ('succeeded','processing')"));
  assert.equal(batches[0][1].args[2], "pending");
});


test("Stripe processing event is ignored unless the PaymentIntent status is processing", async () => {
  const { DB, batches } = setupDb();
  const payload = event({ status: "requires_payment_method" }); payload.type = "payment_intent.processing";
  const messages = [];
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs,
    notifyCustomer: async (...args) => messages.push(args)
  });
  assert.equal((await response.json()).ignored, true);
  assert.equal(batches.length, 0);
  assert.equal(messages.length, 0);
});


test("late Stripe processing event does not email after payment is already settled", async () => {
  const { DB } = setupDb({ initial_payment_status: "succeeded" });
  const payload = event({ status: "processing" }); payload.type = "payment_intent.processing";
  const messages = [];
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs,
    notifyCustomer: async (...args) => messages.push(args)
  });
  assert.equal((await response.json()).processed, true);
  assert.equal(messages.length, 0);
});

test("late successful payment event does not email after a concurrent refund wins", async () => {
  const { DB } = setupDb({}, ({ row }) => { row.initial_payment_status = "refunded"; });
  const messages = [];
  const response = await handleStripeWebhookRoute({
    request: request(event()), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs,
    notifyCustomer: async (...args) => messages.push(args)
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).processed, true);
  assert.equal(messages.length, 0);
});

test("duplicate full-refund event cannot send a second refund email after refund is recorded", async () => {
  const { DB } = setupDb({ initial_payment_status: "refunded" });
  const payload = { id: "evt_refund_already_recorded_123", type: "charge.refunded", data: { object: {
    id: "ch_123456789", payment_intent: intentId, customer: customerId,
    currency: "usd", amount: 250, amount_refunded: 250, refunded: true
  } } };
  const messages = [];
  const response = await handleStripeWebhookRoute({
    request: request(payload), env: { DB, STRIPE_WEBHOOK_SECRET: secret }, json, nowMs,
    notifyCustomer: async (...args) => messages.push(args)
  });
  assert.equal((await response.json()).processed, true);
  assert.equal(messages.length, 0);
});


test("Stripe Thin webhook retrieves the signed v1 event and related PaymentIntent before processing", async () => {
  const { DB, batches } = setupDb();
  const thinNotification = {
    id: "evt_thin_123456789",
    object: "v2.core.event",
    type: "v1.payment_intent.succeeded",
    created: Math.floor(nowMs / 1000) - 30,
    related_object: { type: "payment_intent", id: intentId, url: "/v1/payment_intents/" + intentId },
    data: {}
  };
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), authorization: options?.headers?.authorization });
    if (String(url).endsWith("/v2/core/events/" + thinNotification.id)) {
      return Response.json({
        id: thinNotification.id,
        object: "v2.core.event",
        type: thinNotification.type,
        created: thinNotification.created,
        livemode: false,
        related_object: thinNotification.related_object
      });
    }
    if (String(url).endsWith("/v1/payment_intents/" + intentId)) {
      return Response.json(event().data.object);
    }
    throw new Error("Unexpected Stripe API request: " + url);
  };
  const response = await handleStripeWebhookRoute({
    request: request(thinNotification),
    env: { DB, STRIPE_WEBHOOK_SECRET: secret, STRIPE_SECRET_KEY: "sk_test_123456789" },
    json, nowMs, fetchImpl
  });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.processed, true);
  assert.equal(body.eventType, "payment_intent.succeeded");
  assert.equal(batches.length, 1);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.authorization === "Bearer sk_test_123456789"));
});