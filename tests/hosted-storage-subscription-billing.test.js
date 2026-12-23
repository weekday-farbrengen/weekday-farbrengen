import test from "node:test";
import assert from "node:assert/strict";
import {
  HOSTED_STORAGE_BLOCK_BYTES,
  HOSTED_STORAGE_CONSENT_VERSION,
  HOSTED_STORAGE_UNIT_PRICE_CENTS,
  HOSTED_STORAGE_GRACE_DAYS,
  storageBlocksForAllocation,
  calculateHostedStorageAmount,
  minimumPriceForGrossMargin,
  hostedStoragePaymentAllowsUploads,
  hostedStorageGraceDates,
  hostedStorageArchivePhase,
  mayDeleteActiveMedia
} from "../src/media/subscription-billing.js";

test("hosted storage is sold in exact decimal 2 GB blocks", () => {
  assert.equal(HOSTED_STORAGE_BLOCK_BYTES, 2_000_000_000);
  assert.equal(storageBlocksForAllocation(2_000_000_000), 1);
  assert.equal(storageBlocksForAllocation(6_000_000_000), 3);
  assert.throws(() => storageBlocksForAllocation(2 * 1024 ** 3), /whole 2 GB blocks/);
  assert.throws(() => storageBlocksForAllocation(3_000_000_000), /whole 2 GB blocks/);
});

test("paid subscription charges for the first block and every approved increment", () => {
  assert.equal(HOSTED_STORAGE_UNIT_PRICE_CENTS, 76);
  assert.deepEqual(calculateHostedStorageAmount({ unitAmountCents: HOSTED_STORAGE_UNIT_PRICE_CENTS, storageBlocks: 1 }), {
    unitAmountCents: 76, storageBlocks: 1, totalAmountCents: 76, currency: "usd", interval: "month"
  });
  assert.equal(calculateHostedStorageAmount({ unitAmountCents: HOSTED_STORAGE_UNIT_PRICE_CENTS, storageBlocks: 2 }).totalAmountCents, 152);
  assert.equal(calculateHostedStorageAmount({ unitAmountCents: HOSTED_STORAGE_UNIT_PRICE_CENTS, storageBlocks: 3 }).totalAmountCents, 228);
  assert.equal(calculateHostedStorageAmount({ unitAmountCents: HOSTED_STORAGE_UNIT_PRICE_CENTS, storageBlocks: 4 }).totalAmountCents, 304);
});

test("minimum price calculation preserves 10 percent gross margin after percent and fixed fees", () => {
  // 3.6% combined Stripe Payments + Billing fees; $0.10 Cloudflare
  // allocation plus Stripe's $0.30 fixed card fee = 40 cents fixed cost.
  assert.equal(minimumPriceForGrossMargin({ fixedCostsCents: 40, percentFeesBps: 360, marginBps: 1000 }), 47);
  assert.throws(() => minimumPriceForGrossMargin({ fixedCostsCents: 10, percentFeesBps: 9000, marginBps: 1000 }));
});

test("only active/trialing subscriptions allow new hosted uploads", () => {
  assert.equal(hostedStoragePaymentAllowsUploads("active"), true);
  assert.equal(hostedStoragePaymentAllowsUploads("trialing"), true);
  for (const status of ["checkout_pending", "incomplete", "past_due", "unpaid", "paused", "canceled"]) {
    assert.equal(hostedStoragePaymentAllowsUploads(status), false);
  }
});

test("cancellation starts a full 90-day grace period", () => {
  const dates = hostedStorageGraceDates("2026-12-23T12:00:00.000Z");
  assert.equal(HOSTED_STORAGE_GRACE_DAYS, 90);
  assert.equal(dates.graceStartedAt, "2026-12-23T12:00:00.000Z");
  assert.equal(dates.graceUntil, "2027-03-23T12:00:00.000Z");
});

test("archive lifecycle phases use days 88, 89, and 90", () => {
  const start = Date.parse("2026-12-23T12:00:00.000Z");
  assert.equal(hostedStorageArchivePhase({ graceStartedAt: new Date(start).toISOString(), now: start + 87 * 86400000 }), "grace");
  assert.equal(hostedStorageArchivePhase({ graceStartedAt: new Date(start).toISOString(), now: start + 88 * 86400000 }), "day_88");
  assert.equal(hostedStorageArchivePhase({ graceStartedAt: new Date(start).toISOString(), now: start + 89 * 86400000 }), "day_89");
  assert.equal(hostedStorageArchivePhase({ graceStartedAt: new Date(start).toISOString(), now: start + 90 * 86400000 }), "day_90");
});

test("active media cannot be deleted until every archive object is verified and grace expires", () => {
  const base = { archiveObjectCount: 3, verifiedArchiveObjectCount: 3, archiveJobStatus: "verified", now: Date.parse("2027-03-23T12:00:00.000Z"), graceUntil: "2027-03-23T12:00:00.000Z" };
  assert.equal(mayDeleteActiveMedia(base), true);
  assert.equal(mayDeleteActiveMedia({ ...base, verifiedArchiveObjectCount: 2 }), false);
  assert.equal(mayDeleteActiveMedia({ ...base, archiveJobStatus: "copying" }), false);
  assert.equal(mayDeleteActiveMedia({ ...base, now: base.now - 1 }), false);
});

test("consent version is explicit and stable", () => {
  assert.equal(HOSTED_STORAGE_CONSENT_VERSION, "2026-12-23-v2");
});
