import test from "node:test";
import assert from "node:assert/strict";
import { quote } from "../src/media/subscription-routes.js";

const nowIso = "2026-12-24T03:00:00.000Z";
const price = {
  id: "price_hosted76",
  active: true,
  currency: "usd",
  unit_amount: 76,
  recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
  billing_scheme: "per_unit"
};

function setup({ activeSubscription = null, graceSubscription = null, grantBytes = 0, newGrantBytes = 0 } = {}) {
  const queries = [];
  const env = {
    STRIPE_SECRET_KEY: "sk_test_hostedstorage",
    STRIPE_HOSTED_STORAGE_PRICE_ID: price.id,
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async first() {
                queries.push({ sql, args });
                if (sql.includes("granted_at>?")) return { grant_bytes: newGrantBytes };
                if (sql.includes("SUM(bytes) FROM media_storage_grants")) return { grant_bytes: grantBytes };
                if (sql.includes("status='canceled'")) return graceSubscription;
                if (sql.includes("status IN")) return activeSubscription;
                return null;
              }
            };
          }
        };
      }
    }
  };
  const fetchImpl = async (url, options) => {
    assert.equal(url, "https://api.stripe.com/v1/prices/" + price.id);
    assert.equal(options.method, "GET");
    assert.equal(options.headers.authorization, "Bearer " + env.STRIPE_SECRET_KEY);
    return new Response(JSON.stringify(price), { status: 200 });
  };
  return { env, fetchImpl, queries };
}

test("resubscription quote preserves the previous paid allocation during the 90-day grace period", async () => {
  const mock = setup({
    graceSubscription: {
      storage_blocks: 3,
      allocated_bytes: 6000000000,
      grace_until: "2027-03-24T03:00:00.000Z"
    }
  });
  const result = await quote(mock.env, "account-a", nowIso, mock.fetchImpl);
  assert.equal(result.storageBlocks, 3);
  assert.equal(result.allocatedBytes, 6000000000);
  assert.equal(result.totalAmountCents, 228);
  assert.equal(result.existingSubscription, null);
  assert.ok(mock.queries.some(query => query.sql.includes("status='canceled'") && query.args[1] === nowIso));
});

test("newly approved grants increase an existing paid subscriber's next consent quote", async () => {
  const mock = setup({
    activeSubscription: {
      id: "active-sub",
      status: "active",
      storage_blocks: 1,
      allocated_bytes: 2000000000,
      grant_snapshot_at: nowIso
    },
    grantBytes: 2000000000,
    newGrantBytes: 2000000000
  });
  const result = await quote(mock.env, "account-a", nowIso, mock.fetchImpl);
  assert.equal(result.storageBlocks, 2);
  assert.equal(result.allocatedBytes, 4000000000);
  assert.equal(result.grantSnapshotAt, nowIso);
  assert.equal(result.totalAmountCents, 152);
});

test("grants already included in a paid allocation are not charged a second time", async () => {
  const mock = setup({
    activeSubscription: {
      id: "active-sub",
      status: "active",
      storage_blocks: 2,
      allocated_bytes: 4000000000,
      grant_snapshot_at: "2026-12-23T00:00:00.000Z"
    },
    grantBytes: 2000000000,
    newGrantBytes: 0
  });
  const result = await quote(mock.env, "account-a", nowIso, mock.fetchImpl);
  assert.equal(result.storageBlocks, 2);
  assert.equal(result.allocatedBytes, 4000000000);
});

test("a later grant is added to a paid allocation without recharging earlier grants", async () => {
  const mock = setup({
    activeSubscription: {
      id: "active-sub",
      status: "active",
      storage_blocks: 5,
      allocated_bytes: 10000000000,
      grant_snapshot_at: "2026-12-23T00:00:00.000Z"
    },
    grantBytes: 4000000000,
    newGrantBytes: 2000000000
  });
  const result = await quote(mock.env, "account-a", nowIso, mock.fetchImpl);
  assert.equal(result.storageBlocks, 6);
  assert.equal(result.allocatedBytes, 12000000000);
});

test("expired canceled subscriptions do not preserve their former paid allocation", async () => {
  const mock = setup({ graceSubscription: null });
  const result = await quote(mock.env, "account-a", nowIso, mock.fetchImpl);
  assert.equal(result.storageBlocks, 1);
  assert.equal(result.allocatedBytes, 2000000000);
  assert.equal(result.totalAmountCents, 76);
});

test("new grants approved during cancellation grace are included in a replacement subscription quote", async () => {
  const mock = setup({
    grantBytes: 4000000000,
    newGrantBytes: 2000000000,
    graceSubscription: {
      storage_blocks: 2,
      allocated_bytes: 4000000000,
      grant_snapshot_at: "2026-12-23T00:00:00.000Z",
      grace_until: "2027-03-24T03:00:00.000Z"
    }
  });
  const result = await quote(mock.env, "account-a", nowIso, mock.fetchImpl);
  assert.equal(result.storageBlocks, 3);
  assert.equal(result.allocatedBytes, 6000000000);
});

test("an active subscription remains authoritative over an older canceled allocation", async () => {
  const mock = setup({
    activeSubscription: {
      id: "active-sub",
      status: "active",
      storage_blocks: 2,
      allocated_bytes: 4000000000
    },
    graceSubscription: {
      storage_blocks: 4,
      allocated_bytes: 8000000000,
      grace_until: "2027-03-24T03:00:00.000Z"
    }
  });
  const result = await quote(mock.env, "account-a", nowIso, mock.fetchImpl);
  assert.equal(result.storageBlocks, 2);
  assert.equal(result.allocatedBytes, 4000000000);
  assert.equal(result.existingSubscription.id, "active-sub");
});