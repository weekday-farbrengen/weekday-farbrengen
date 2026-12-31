import test from "node:test";
import assert from "node:assert/strict";
import { processHostedStorageStripeEvent } from "../src/media/subscription-webhook.js";

function fakeDb({ subscription, receipt } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          if (sql.includes("FROM media_storage_subscriptions WHERE id=?")) return subscription || null;
          if (sql.includes("FROM media_storage_subscriptions WHERE stripe_subscription_id=?")) return subscription || null;
          if (sql.includes("FROM media_storage_receipts WHERE payment_intent_id=?")) return receipt || null;
          return null;
        },
        async run() { calls.push({ sql, args: this.args }); return { meta: { changes: 1 } }; }
      };
    },
    async batch(statements) { return Promise.all(statements.map(x => x.run())); }
  };
}

const subscription = {
  id: "storage_local_123",
  account_id: "account_123",
  stripe_subscription_id: "sub_12345678",
  stripe_price_id: "price_123",
  status: "active",
  last_payment_status: "paid",
  last_payment_event_created: 1000,
  pending_storage_blocks: null,
  pending_grant_bytes_included: null,
  pending_effective_at: null
};

test("invoice.paid records the actual hosted-storage invoice receipt", async () => {
  const DB = fakeDb({ subscription });
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-24T02:10:00.000Z",
    event: {
      id: "evt_invoice_paid_123",
      type: "invoice.paid",
      created: 2000,
      data: { object: {
        id: "in_12345678",
        subscription: "sub_12345678",
        payment_intent: "pi_12345678",
        amount_paid: 76,
        currency: "usd",
        status_transitions: { paid_at: 1999 },
        lines: { data: [] }
      } }
    }
  });
  assert.equal(result.processed, true);
  const receipt = DB.calls.find(x => x.sql.includes("INSERT INTO media_storage_receipts"));
  assert.ok(receipt);
  assert.equal(receipt.args[0], "in_12345678");
  assert.equal(receipt.args[1], "account_123");
  assert.equal(receipt.args[2], "pi_12345678");
  assert.equal(receipt.args[3], 76);
  assert.equal(receipt.args[4], "usd");
  assert.equal(receipt.args[5], new Date(1999 * 1000).toISOString());
});

test("paid storage upgrades apply the approved grant snapshot only when the invoice is paid", async () => {
  const pendingSubscription = {
    ...subscription,
    grant_bytes_included: 0,
    pending_storage_blocks: 2,
    pending_allocated_bytes: 4000000000,
    pending_unit_amount_cents: 76,
    pending_grant_bytes_included: 2000000000,
    pending_effective_at: "2027-01-24T03:00:00.000Z"
  };
  const DB = fakeDb({ subscription: pendingSubscription });
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2027-01-26T03:10:00.000Z",
    event: {
      id: "evt_invoice_paid_upgrade_123",
      type: "invoice.paid",
      created: 1801001000,
      data: { object: {
        id: "in_upgrade_12345678",
        subscription: "sub_12345678",
        amount_paid: 152,
        currency: "usd",
        lines: { data: [{
          type: "subscription",
          price: { id: "price_123" },
          quantity: 2,
          period: { start: 1801000000, end: 1803678400 }
        }] }
      } }
    }
  });
  assert.equal(result.processed, true);
  const update = DB.calls.find(call => call.sql.includes("UPDATE media_storage_subscriptions SET stripe_subscription_id=COALESCE"));
  assert.ok(update);
  assert.match(update.sql, /grant_bytes_included=CASE WHEN \?=1 AND pending_grant_bytes_included IS NOT NULL/);
  assert.match(update.sql, /pending_grant_bytes_included=CASE WHEN \?=1 THEN NULL/);
  assert.equal(update.args[11], 1);
  assert.equal(update.args[12], 1);
});

test("successful hosted-storage refunds are linked to their actual invoice", async () => {
  const DB = fakeDb({ receipt: { stripe_invoice_id: "in_12345678" } });
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-24T02:10:00.000Z",
    event: {
      id: "evt_refund_updated_123",
      type: "refund.updated",
      created: 3000,
      data: { object: {
        id: "re_12345678",
        payment_intent: "pi_12345678",
        amount: 20,
        currency: "usd",
        status: "succeeded",
        created: 2500
      } }
    }
  });
  assert.equal(result.processed, true);
  assert.equal(result.status, "succeeded");
  const refund = DB.calls.find(x => x.sql.includes("INSERT INTO media_storage_refunds"));
  assert.ok(refund);
  assert.deepEqual(refund.args.slice(0, 5), ["re_12345678", "in_12345678", 20, "usd", "succeeded"]);
  assert.match(refund.sql, /last_event_created<excluded\.last_event_created/);
  assert.match(refund.sql, /excluded\.status='succeeded'/);
});

test("refund.canceled is accepted and reconciles the admin audit record", async () => {
  const DB = fakeDb({ receipt: { stripe_invoice_id: "in_12345678" } });
  const recordId = "123e4567-e89b-42d3-a456-426614174000";
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-24T02:10:00.000Z",
    event: {
      id: "evt_refund_canceled_123",
      type: "refund.canceled",
      created: 3000,
      data: { object: {
        id: "re_12345678", payment_intent: "pi_12345678", amount: 20,
        currency: "usd", status: "canceled", created: 2500,
        metadata: { admin_refund_record_id: recordId }
      } }
    }
  });
  assert.equal(result.processed, true);
  assert.equal(result.status, "canceled");
  const audit = DB.calls.find(x => x.sql.includes("UPDATE admin_refund_records SET stripe_refund_id"));
  assert.ok(audit);
  assert.equal(audit.args[0], "re_12345678");
  assert.equal(audit.args[1], "failed");
  assert.equal(audit.args[4], "Stripe canceled the refund.");
  assert.equal(audit.args[8], recordId);
  const refund = DB.calls.find(x => x.sql.includes("INSERT INTO media_storage_refunds"));
  assert.ok(refund);
  assert.equal(refund.args[4], "canceled");
});

test("refund processing retries rather than silently dropping a refund before its receipt is known", async () => {
  const DB = fakeDb({ receipt: null });
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-24T02:10:00.000Z",
    event: {
      id: "evt_refund_created_123",
      type: "refund.created",
      created: 3000,
      data: { object: {
        id: "re_12345678",
        payment_intent: "pi_12345678",
        amount: 20,
        currency: "usd",
        status: "pending",
        created: 2500
      } }
    }
  });
  assert.equal(result.retry, true);
  assert.equal(result.reason, "storage_receipt_not_found_for_refund");
});


for (const [eventType, expectedPaymentStatus] of [
  ["invoice.payment_failed", "failed"],
  ["invoice.payment_action_required", "requires_action"]
]) {
  test(eventType + " pauses hosted-storage uploads without recording a paid receipt", async () => {
    const DB = fakeDb({ subscription: { ...subscription, status: "active" } });
    const result = await processHostedStorageStripeEvent({
      env: { DB },
      nowIso: "2026-12-24T02:10:00.000Z",
      event: {
        id: "evt_" + expectedPaymentStatus + "_123",
        type: eventType,
        created: 2000,
        data: { object: {
          id: "in_12345678",
          subscription: "sub_12345678",
          amount_due: 76,
          currency: "usd",
          lines: { data: [] }
        } }
      }
    });
    assert.equal(result.processed, true);
    assert.equal(result.status, "past_due");
    const update = DB.calls.find(x => x.sql.includes("UPDATE media_storage_subscriptions SET stripe_subscription_id=COALESCE"));
    assert.ok(update);
    assert.equal(update.args[1], "past_due");
    assert.equal(update.args[4], expectedPaymentStatus);
    assert.equal(DB.calls.some(x => x.sql.includes("INSERT INTO media_storage_receipts")), false);
  });
}