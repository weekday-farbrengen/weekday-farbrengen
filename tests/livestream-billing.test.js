import test from "node:test";
import assert from "node:assert/strict";
import { LIVESTREAM_BILLING_INTERVAL_MS, LIVESTREAM_INTERVAL_PRICE_CENTS, DEFAULT_LIVESTREAM_MAX_DURATION_MS, calculateLivestreamCharge, estimateLivestreamRecordingBytes, calculateLivestreamExtension, getLivestreamCountdown, validateLivestreamMaximumDuration } from "../src/livestream/billing.js";

test("minimum broadcast charge is $2.50 for up to 30 minutes", () => {
  const result = calculateLivestreamCharge(1);
  assert.equal(result.totalCents, 250); assert.equal(result.upfrontCents, 250); assert.equal(result.remainingCents, 0);
  assert.equal(calculateLivestreamCharge(LIVESTREAM_BILLING_INTERVAL_MS).totalCents, 250);
});

test("billing rounds any started portion of the next half-hour up", () => {
  assert.equal(calculateLivestreamCharge(LIVESTREAM_BILLING_INTERVAL_MS + 1).totalCents, 500);
  const ninety = calculateLivestreamCharge(90 * 60 * 1000);
  assert.equal(ninety.totalCents, 750); assert.equal(ninety.upfrontCents, 250); assert.equal(ninety.remainingCents, 500);
  assert.equal(calculateLivestreamCharge(2 * 60 * 60 * 1000).totalCents, 1000);
});

test("invalid and unstarted durations cannot be billed", () => {
  for (const duration of [0, -1, NaN, Infinity, "30000"]) assert.throws(() => calculateLivestreamCharge(duration), TypeError);
});

test("default maximum is six hours and selected maxima use half-hour increments", () => {
  assert.equal(DEFAULT_LIVESTREAM_MAX_DURATION_MS, 6 * 60 * 60 * 1000);
  assert.equal(validateLivestreamMaximumDuration(6 * 60 * 60 * 1000).valid, true);
  assert.equal(validateLivestreamMaximumDuration(6 * 60 * 60 * 1000 + 1).valid, false);
  assert.equal(validateLivestreamMaximumDuration(15 * 60 * 1000).valid, false);
});

test("countdown reaches zero at the authorized maximum", () => {
  const start = 1_000_000, max = 6 * 60 * 60 * 1000;
  assert.equal(getLivestreamCountdown({ startedAtMs: start, nowMs: start + 1000, maxDurationMs: max }).remainingMs, max - 1000);
  const expired = getLivestreamCountdown({ startedAtMs: start, nowMs: start + max + 500, maxDurationMs: max });
  assert.equal(expired.remainingMs, 0); assert.equal(expired.expired, true);
});

test("extensions add validated half-hour blocks at $2.50 each", () => {
  const result = calculateLivestreamExtension({ currentMaxDurationMs: DEFAULT_LIVESTREAM_MAX_DURATION_MS, extensionMs: 60 * 60 * 1000 });
  assert.equal(result.newMaxDurationMs, 7 * 60 * 60 * 1000);
  assert.equal(result.extensionPriceCents, 500); assert.equal(LIVESTREAM_INTERVAL_PRICE_CENTS, 250);
  assert.throws(() => calculateLivestreamExtension({ currentMaxDurationMs: DEFAULT_LIVESTREAM_MAX_DURATION_MS, extensionMs: 10 * 60 * 1000 }), TypeError);
});


test("recording storage estimate uses the planned 720p bitrate and half-hour duration", () => {
  assert.equal(estimateLivestreamRecordingBytes(30 * 60 * 1000), 517500000);
  assert.equal(estimateLivestreamRecordingBytes(2 * 60 * 60 * 1000), 2070000000);
  assert.equal(estimateLivestreamRecordingBytes(6 * 60 * 60 * 1000), 6210000000);
  assert.throws(() => estimateLivestreamRecordingBytes(29 * 60 * 1000), /duration/i);
});

test("livestream extensions cannot exceed the 12-hour provider ceiling", () => {
  assert.throws(
    () => calculateLivestreamExtension({ currentMaxDurationMs: 12 * 60 * 60 * 1000, extensionMs: 30 * 60 * 1000 }),
    /12-hour broadcast maximum/
  );
  assert.throws(
    () => calculateLivestreamExtension({ currentMaxDurationMs: 11.5 * 60 * 60 * 1000, extensionMs: 60 * 60 * 1000 }),
    /12-hour broadcast maximum/
  );
});
