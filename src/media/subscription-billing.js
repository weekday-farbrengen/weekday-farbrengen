export const HOSTED_STORAGE_BLOCK_BYTES = 2_000_000_000;
export const HOSTED_STORAGE_CONSENT_VERSION = "2026-12-23-v2";
export const HOSTED_STORAGE_UNIT_PRICE_CENTS = 76;
export const HOSTED_STORAGE_GRACE_DAYS = 90;
export const HOSTED_STORAGE_MARGIN_BPS = 1000;

export function storageBlocksForAllocation(allocatedBytes) {
  if (!Number.isSafeInteger(allocatedBytes) || allocatedBytes < HOSTED_STORAGE_BLOCK_BYTES ||
      allocatedBytes % HOSTED_STORAGE_BLOCK_BYTES !== 0) {
    throw new RangeError("Hosted storage must be allocated in whole 2 GB blocks.");
  }
  return allocatedBytes / HOSTED_STORAGE_BLOCK_BYTES;
}

export function calculateHostedStorageAmount({ unitAmountCents, storageBlocks }) {
  if (!Number.isSafeInteger(unitAmountCents) || unitAmountCents < 1 ||
      !Number.isSafeInteger(storageBlocks) || storageBlocks < 1) {
    throw new TypeError("A valid monthly 2 GB price and storage quantity are required.");
  }
  const totalAmountCents = unitAmountCents * storageBlocks;
  if (!Number.isSafeInteger(totalAmountCents)) throw new RangeError("Hosted storage price is too large.");
  return { unitAmountCents, storageBlocks, totalAmountCents, currency: "usd", interval: "month" };
}

/**
 * Price required for a target gross margin after percentage fees and fixed fees.
 * fixedCostsCents includes attributable infrastructure costs; percentFeesBps
 * includes payment processing and Stripe Billing fees.
 */
export function minimumPriceForGrossMargin({
  fixedCostsCents,
  percentFeesBps = 360,
  marginBps = HOSTED_STORAGE_MARGIN_BPS
}) {
  if (!Number.isSafeInteger(fixedCostsCents) || fixedCostsCents < 0 ||
      !Number.isSafeInteger(percentFeesBps) || percentFeesBps < 0 ||
      !Number.isSafeInteger(marginBps) || marginBps < 0 ||
      percentFeesBps + marginBps >= 10_000) {
    throw new RangeError("Invalid hosted-storage cost or margin inputs.");
  }
  // Stripe's domestic-card fixed fee is added to fixedCostsCents by the caller.
  const denominator = 10_000 - percentFeesBps - marginBps;
  return Math.ceil((fixedCostsCents * 10_000) / denominator);
}

export function hostedStoragePaymentAllowsUploads(subscriptionStatus) {
  return subscriptionStatus === "active" || subscriptionStatus === "trialing";
}

export function hostedStorageGraceDates(canceledAt) {
  const start = new Date(canceledAt);
  if (!Number.isFinite(start.getTime())) throw new TypeError("A valid cancellation timestamp is required.");
  const end = new Date(start.getTime() + HOSTED_STORAGE_GRACE_DAYS * 24 * 60 * 60 * 1000);
  return { graceStartedAt: start.toISOString(), graceUntil: end.toISOString() };
}

export function hostedStorageArchivePhase({ graceStartedAt, now = Date.now() }) {
  const start = Date.parse(graceStartedAt);
  if (!Number.isFinite(start) || !Number.isFinite(now)) throw new TypeError("Valid archive lifecycle timestamps are required.");
  const elapsedDays = Math.floor((now - start) / (24 * 60 * 60 * 1000));
  if (elapsedDays >= HOSTED_STORAGE_GRACE_DAYS) return "day_90";
  if (elapsedDays >= 89) return "day_89";
  if (elapsedDays >= 88) return "day_88";
  return "grace";
}

export function mayDeleteActiveMedia({ archiveObjectCount, verifiedArchiveObjectCount, archiveJobStatus, now, graceUntil }) {
  const deadline = Date.parse(graceUntil);
  return Number.isSafeInteger(archiveObjectCount) && archiveObjectCount >= 0 &&
    Number.isSafeInteger(verifiedArchiveObjectCount) && verifiedArchiveObjectCount === archiveObjectCount &&
    archiveJobStatus === "verified" && Number.isFinite(deadline) && Number.isFinite(now) && now >= deadline;
}
