import test from "node:test";
import assert from "node:assert/strict";
import { processHostedStorageStripeEvent, isStaleHostedStorageSubscriptionEvent } from "../src/media/subscription-webhook.js";

const localId = "storage_local_123";
const accountId = "account_123";
const subscriptionId = "sub_12345678";
const customerId = "cus_12345678";
const sessionId = "cs_12345678";
const consentId = "consent_123456";

const subscription = {
  id: localId,
  account_id: accountId,
  stripe_subscription_id: subscriptionId,
  stripe_price_id: "price_12345678",
  status: "checkout_pending",
  last_payment_status: null,
  last_payment_event_created: null,
  last_subscription_event_created: null,
  pending_storage_blocks: null,
  pending_effective_at: null,
  grace_started_at: null,
  grace_until: null
};

function fakeDb({ row = subscription, customer = { stripe_customer_id: customerId }, changes = 1 } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      return {
        args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          calls.push({ sql, args: this.args, method: "first" });
          if (sql.includes("SELECT stripe_customer_id FROM media_storage_billing_customers")) return customer;
          if (sql.includes("FROM media_storage_subscriptions WHERE id=?")) return row;
          if (sql.includes("FROM media_storage_subscriptions WHERE stripe_subscription_id=?")) return row;
          return null;
        },
        async run() {
          calls.push({ sql, args: this.args, method: "run" });
          return { meta: { changes } };
        }
      };
    }
  };
}

test("checkout.session.completed activates only the matching account subscription and records consent linkage", async () => {
  const DB = fakeDb();
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-28T12:00:00.000Z",
    event: {
      id: "evt_checkout_completed_123",
      type: "checkout.session.completed",
      created: 1798462800,
      data: { object: {
        id: sessionId,
        object: "checkout.session",
        mode: "subscription",
        payment_status: "paid",
        subscription: subscriptionId,
        customer: customerId,
        metadata: {
          hosted_storage_record_id: localId,
          weekday_farbrengen_account_id: accountId,
          consent_id: consentId
        }
      } }
    }
  });
  assert.equal(result.processed, true);
  assert.equal(result.subscriptionId, subscriptionId);
  const activate = DB.calls.find(x => x.sql.includes("UPDATE media_storage_subscriptions SET stripe_subscription_id=?,status=?"));
  assert.ok(activate);
  assert.deepEqual(activate.args.slice(0, 6), [subscriptionId, "active", "2026-12-28T12:00:00.000Z", 1798462800, localId, accountId]);
  assert.equal(activate.args[6], sessionId);
  assert.equal(activate.args[7], 1798462800);
  assert.equal(activate.args[8], 1798462800);
  const consent = DB.calls.find(x => x.sql.includes("UPDATE media_storage_billing_consents SET checkout_session_id"));
  assert.ok(consent);
  assert.deepEqual(consent.args, [sessionId, consentId, accountId, customerId, localId, accountId, subscriptionId]);
});

test("checkout.session.completed ignores a customer mismatch without activating an account subscription", async () => {
  const DB = fakeDb({ customer: { stripe_customer_id: "cus_different123" } });
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-28T12:00:00.000Z",
    event: {
      id: "evt_checkout_mismatch_123",
      type: "checkout.session.completed",
      data: { object: {
        id: sessionId,
        mode: "subscription",
        payment_status: "paid",
        subscription: subscriptionId,
        customer: customerId,
        metadata: {
          hosted_storage_record_id: localId,
          weekday_farbrengen_account_id: accountId
        }
      } }
    }
  });
  assert.equal(result.ignored, true);
  assert.equal(DB.calls.some(x => x.sql.includes("UPDATE media_storage_subscriptions SET stripe_subscription_id=?")), false);
});

test("late checkout completion for a canceled subscription does not supersede its archive", async () => {
  const DB = fakeDb({ row: { ...subscription, status: "canceled" }, changes: 0 });
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-28T12:00:00.000Z",
    event: {
      id: "evt_checkout_late_after_cancel_123",
      type: "checkout.session.completed",
      data: { object: {
        id: sessionId,
        mode: "subscription",
        payment_status: "paid",
        subscription: subscriptionId,
        customer: customerId,
        metadata: {
          hosted_storage_record_id: localId,
          weekday_farbrengen_account_id: accountId
        }
      } }
    }
  });
  assert.equal(result.processed, true);
  assert.equal(DB.calls.some(x => x.sql.includes("UPDATE media_archive_jobs SET status='superseded'")), false);
  assert.equal(DB.calls.some(x => x.sql.includes("UPDATE media_storage_billing_consents SET checkout_session_id")), false);
});

test("checkout.session.expired marks the pending subscription expired and revokes its consent", async () => {
  const DB = fakeDb();
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-28T12:00:00.000Z",
    event: {
      id: "evt_checkout_expired_123",
      type: "checkout.session.expired",
      data: { object: {
        id: sessionId,
        metadata: {
          hosted_storage_record_id: localId,
          weekday_farbrengen_account_id: accountId,
          consent_id: consentId
        }
      } }
    }
  });
  assert.equal(result.processed, true);
  assert.equal(result.status, "incomplete_expired");
  const expire = DB.calls.find(x => x.sql.includes("SET status='incomplete_expired'"));
  assert.ok(expire);
  assert.deepEqual(expire.args, ["2026-12-28T12:00:00.000Z", localId, sessionId]);
  const revoke = DB.calls.find(x => x.sql.includes("UPDATE media_storage_billing_consents SET revoked_at"));
  assert.ok(revoke);
  assert.deepEqual(revoke.args, ["2026-12-28T12:00:00.000Z", consentId, accountId]);
});

test("late invoice.paid for a canceled subscription records the receipt but preserves its archive", async () => {
  const DB = fakeDb({ row: { ...subscription, status: "canceled" }, changes: 0 });
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-28T12:00:00.000Z",
    event: {
      id: "evt_invoice_paid_after_cancel_123",
      type: "invoice.paid",
      created: 1798462800,
      data: { object: {
        id: "in_12345678",
        subscription: subscriptionId,
        currency: "usd",
        amount_paid: 500,
        payment_intent: "pi_12345678",
        status_transitions: { paid_at: 1798462800 },
        lines: { data: [{ type: "subscription", price: "price_12345678", period: { start: 1798462800, end: 1801054800 } }] }
      } }
    }
  });
  assert.equal(result.processed, true);
  assert.equal(result.status, "canceled");
  assert.ok(DB.calls.some(x => x.sql.includes("INSERT INTO media_storage_receipts")));
  assert.equal(DB.calls.some(x => x.sql.includes("UPDATE media_archive_jobs SET status='superseded'")), false);
});

test("invoice.paid does not supersede an archive when cancellation wins the database race", async () => {
  const DB = fakeDb({ row: { ...subscription, status: "active" }, changes: 0 });
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-28T12:00:00.000Z",
    event: {
      id: "evt_invoice_paid_cancel_race_123",
      type: "invoice.paid",
      created: 1798462800,
      data: { object: {
        id: "in_12345679",
        subscription: subscriptionId,
        currency: "usd",
        amount_paid: 500,
        payment_intent: "pi_12345679",
        lines: { data: [{ type: "subscription", price: "price_12345678", period: { start: 1798462800, end: 1801054800 } }] }
      } }
    }
  });
  assert.equal(result.processed, true);
  assert.equal(DB.calls.some(x => x.sql.includes("UPDATE media_archive_jobs SET status='superseded'")), false);
});

test("late cancellation does not schedule an archive after a replacement subscription wins the row race", async () => {
  const DB = fakeDb({ row: { ...subscription, status: "active" }, changes: 0 });
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-28T12:00:00.000Z",
    event: {
      id: "evt_old_subscription_deleted_123",
      type: "customer.subscription.deleted",
      created: 1798460000,
      data: { object: {
        id: subscriptionId,
        object: "subscription",
        status: "canceled",
        canceled_at: 1798460000,
        ended_at: 1798460000,
        metadata: { hosted_storage_record_id: localId }
      } }
    }
  });
  assert.equal(result.ignored, true);
  assert.equal(result.reason, "subscription_replaced_before_cancellation");
  assert.equal(DB.calls.some(x => x.sql.includes("INSERT OR IGNORE INTO media_archive_jobs")), false);
});

test("customer.subscription.deleted starts the 90-day archive grace period", async () => {
  const DB = fakeDb({ row: { ...subscription, status: "active", grace_started_at: null, grace_until: null } });
  const canceledAt = 1798460000;
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-28T12:00:00.000Z",
    event: {
      id: "evt_subscription_deleted_123",
      type: "customer.subscription.deleted",
      created: canceledAt,
      data: { object: {
        id: subscriptionId,
        object: "subscription",
        status: "canceled",
        canceled_at: canceledAt,
        ended_at: canceledAt,
        metadata: { hosted_storage_record_id: localId }
      } }
    }
  });
  assert.equal(result.processed, true);
  assert.equal(result.status, "canceled");
  const cancel = DB.calls.find(x => x.sql.includes("SET stripe_subscription_id=COALESCE(stripe_subscription_id,?),status='canceled'"));
  assert.ok(cancel);
  const archive = DB.calls.find(x => x.sql.includes("INSERT OR IGNORE INTO media_archive_jobs"));
  assert.ok(archive);
  const expectedStart = new Date(canceledAt * 1000).toISOString();
  const expectedEnd = new Date(canceledAt * 1000 + 90 * 24 * 60 * 60 * 1000).toISOString();
  assert.equal(archive.args[3], expectedStart);
  assert.equal(archive.args[4], expectedEnd);
});

test("customer.subscription.updated reactivates a subscription and supersedes pending archive work", async () => {
  const DB = fakeDb({ row: { ...subscription, status: "past_due" } });
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-28T12:00:00.000Z",
    event: {
      id: "evt_subscription_updated_123",
      type: "customer.subscription.updated",
      data: { object: {
        id: subscriptionId,
        object: "subscription",
        status: "active",
        cancel_at_period_end: false,
        metadata: { hosted_storage_record_id: localId }
      } }
    }
  });
  assert.equal(result.processed, true);
  assert.equal(result.status, "active");
  const update = DB.calls.find(x => x.sql.includes("SET stripe_subscription_id=COALESCE(stripe_subscription_id,?),status=?"));
  assert.ok(update);
  assert.equal(update.args[1], "active");
  assert.ok(DB.calls.some(x => x.sql.includes("UPDATE media_archive_jobs SET status='superseded'")));
});


test("subscription update cannot supersede archive work when cancellation wins the database race", async () => {
  const DB = fakeDb({ row: { ...subscription, status: "active" }, changes: 0 });
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-28T12:00:00.000Z",
    event: {
      id: "evt_subscription_update_cancel_race_123",
      type: "customer.subscription.updated",
      data: { object: {
        id: subscriptionId,
        object: "subscription",
        status: "active",
        cancel_at_period_end: false,
        metadata: { hosted_storage_record_id: localId }
      } }
    }
  });
  assert.equal(result.ignored, true);
  assert.equal(result.stale, true);
  assert.equal(DB.calls.some(x => x.sql.includes("UPDATE media_archive_jobs SET status='superseded'")), false);
});

test("customer.subscription.paused pauses hosted storage without starting archive work", async () => {
  const DB = fakeDb({ row: { ...subscription, status: "active" } });
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-28T12:00:00.000Z",
    event: {
      id: "evt_subscription_paused_123",
      type: "customer.subscription.paused",
      data: { object: {
        id: subscriptionId,
        object: "subscription",
        status: "paused",
        cancel_at_period_end: false,
        metadata: { hosted_storage_record_id: localId }
      } }
    }
  });
  assert.equal(result.processed, true);
  assert.equal(result.status, "paused");
  const update = DB.calls.find(x => x.sql.includes("SET stripe_subscription_id=COALESCE(stripe_subscription_id,?),status=?"));
  assert.ok(update);
  assert.equal(update.args[1], "paused");
  assert.equal(DB.calls.some(x => x.sql.includes("INSERT OR IGNORE INTO media_archive_jobs")), false);
});

test("customer.subscription.resumed restores active status and supersedes pending archive work", async () => {
  const DB = fakeDb({ row: { ...subscription, status: "paused" } });
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-28T12:00:00.000Z",
    event: {
      id: "evt_subscription_resumed_123",
      type: "customer.subscription.resumed",
      data: { object: {
        id: subscriptionId,
        object: "subscription",
        status: "active",
        cancel_at_period_end: false,
        metadata: { hosted_storage_record_id: localId }
      } }
    }
  });
  assert.equal(result.processed, true);
  assert.equal(result.status, "active");
  const update = DB.calls.find(x => x.sql.includes("SET stripe_subscription_id=COALESCE(stripe_subscription_id,?),status=?"));
  assert.ok(update);
  assert.equal(update.args[1], "active");
  assert.ok(DB.calls.some(x => x.sql.includes("UPDATE media_archive_jobs SET status='superseded'")));
});

test("older Stripe subscription lifecycle events cannot overwrite newer subscription state", async () => {
  const newerEventCreated = 1798464000;
  const DB = fakeDb({ row: { ...subscription, status: "active", last_subscription_event_created: newerEventCreated } });
  const result = await processHostedStorageStripeEvent({
    env: { DB },
    nowIso: "2026-12-28T12:00:00.000Z",
    event: {
      id: "evt_subscriptiondeletedold123",
      type: "customer.subscription.deleted",
      created: newerEventCreated - 60,
      data: { object: {
        id: subscriptionId,
        object: "subscription",
        status: "canceled",
        canceled_at: newerEventCreated - 60,
        ended_at: newerEventCreated - 60,
        metadata: { hosted_storage_record_id: localId }
      } }
    }
  });
  assert.equal(result.ignored, true);
  assert.equal(result.stale, true);
  assert.equal(result.reason, "older_subscription_lifecycle_event");
  assert.equal(DB.calls.some(call => call.sql.includes("UPDATE media_storage_subscriptions SET stripe_subscription_id=COALESCE(stripe_subscription_id,?),status='canceled'")), false);
  assert.equal(DB.calls.some(call => call.sql.includes("INSERT OR IGNORE INTO media_archive_jobs")), false);
});

test("subscription lifecycle event timestamp guard ignores strictly older timestamps", () => {
  assert.equal(isStaleHostedStorageSubscriptionEvent(100, 99), true);
  assert.equal(isStaleHostedStorageSubscriptionEvent(100, 100), false);
  assert.equal(isStaleHostedStorageSubscriptionEvent(100, 101), false);
  assert.equal(isStaleHostedStorageSubscriptionEvent(null, 99), false);
});
