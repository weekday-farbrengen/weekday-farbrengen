import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateMaximumLivestreamCharge,
  calculatePaidExtension,
  canTransitionBroadcastStatus,
  createPrivateBroadcastToken,
  hashPrivateBroadcastToken,
  validateLivestreamSetup
} from "../src/livestream/security.js";
import { DEFAULT_LIVESTREAM_MAX_DURATION_MS, LIVESTREAM_BILLING_INTERVAL_MS } from "../src/livestream/billing.js";

const halfHour = LIVESTREAM_BILLING_INTERVAL_MS;

function validSetup(overrides = {}) {
  const maxDurationMs = DEFAULT_LIVESTREAM_MAX_DURATION_MS;
  return {
    visibility: "public",
    circleId: "circle-123",
    recordingChoice: "private",
    maxDurationMs,
    acknowledgedAutomaticEnd: true,
    authorizeFinalCharge: true,
    maximumChargeCents: calculateMaximumLivestreamCharge(maxDurationMs),
    ...overrides
  };
}

test("host setup requires all choices and explicit billing consent before payment", () => {
  assert.equal(validateLivestreamSetup(validSetup()).valid, true);
  assert.match(validateLivestreamSetup(validSetup({ authorizeFinalCharge: false })).error, /authorize/i);
  assert.match(validateLivestreamSetup(validSetup({ recordingChoice: "" })).error, /recording/i);
});

test("public streams must be attached to a circle; private streams may be link-only", () => {
  assert.match(validateLivestreamSetup(validSetup({ circleId: null })).error, /circle/i);
  const privateSetup = validateLivestreamSetup(validSetup({ visibility: "private", circleId: null }));
  assert.equal(privateSetup.valid, true);
  assert.equal(privateSetup.circleId, null);
});

test("six-hour default requires explicit automatic-end acknowledgment", () => {
  assert.match(validateLivestreamSetup(validSetup({ acknowledgedAutomaticEnd: false })).error, /selected maximum duration/i);
});

test("shorter maximum also requires acknowledgment that the selected limit ends the stream", () => {
  const maxDurationMs = 60 * 60 * 1000;
  const setup = validSetup({ maxDurationMs, maximumChargeCents: calculateMaximumLivestreamCharge(maxDurationMs) });
  assert.equal(validateLivestreamSetup(setup).valid, true);
  assert.match(validateLivestreamSetup({ ...setup, acknowledgedAutomaticEnd: false }).error, /selected maximum duration/i);
});

test("longer maximum requires its own acknowledgment and exact maximum charge consent", () => {
  const maxDurationMs = 7 * 60 * 60 * 1000;
  const setup = validSetup({
    maxDurationMs,
    acknowledgedAutomaticEnd: false,
    acknowledgedLongerDuration: true,
    maximumChargeCents: calculateMaximumLivestreamCharge(maxDurationMs)
  });
  assert.equal(validateLivestreamSetup(setup).valid, true);
  assert.match(validateLivestreamSetup({ ...setup, maximumChargeCents: 250 }).error, /maximum charge/i);
});

test("scheduled livestreams must be 15 minutes to 30 days in the future", () => {
  const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
  const validAt = new Date(nowMs + 60 * 60 * 1000).toISOString();
  const scheduled = validateLivestreamSetup(validSetup({ scheduledStartAt: validAt }), { nowMs });
  assert.equal(scheduled.valid, true);
  assert.equal(scheduled.scheduledStartAt, validAt);
  assert.match(validateLivestreamSetup(validSetup({ scheduledStartAt: new Date(nowMs + 5 * 60 * 1000).toISOString() }), { nowMs }).error, /15 minutes/i);
  assert.match(validateLivestreamSetup(validSetup({ scheduledStartAt: new Date(nowMs + 31 * 24 * 60 * 60 * 1000).toISOString() }), { nowMs }).error, /30 days/i);
  assert.match(validateLivestreamSetup(validSetup({ scheduledStartAt: "not-a-date" }), { nowMs }).error, /valid scheduled/i);
  assert.equal(validateLivestreamSetup(validSetup({ scheduledStartAt: null }), { nowMs }).valid, true);
});

test("maximum charge is $2.50 per authorized half-hour", () => {
  assert.equal(calculateMaximumLivestreamCharge(halfHour), 250);
  assert.equal(calculateMaximumLivestreamCharge(6 * 60 * 60 * 1000), 3000);
});

test("private broadcast links are random bearer tokens and only hashes should be stored", async () => {
  const first = createPrivateBroadcastToken();
  const second = createPrivateBroadcastToken();
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.notEqual(first, second);
  const digest = await hashPrivateBroadcastToken(first);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.notEqual(digest, first);
  await assert.rejects(() => hashPrivateBroadcastToken("not-a-token"), /Invalid/);
});

test("broadcast lifecycle rejects skipped or reversed transitions", () => {
  assert.equal(canTransitionBroadcastStatus("draft", "awaiting_payment"), true);
  assert.equal(canTransitionBroadcastStatus("ready", "live"), true);
  assert.equal(canTransitionBroadcastStatus("draft", "live"), false);
  assert.equal(canTransitionBroadcastStatus("ended", "live"), false);
  assert.equal(canTransitionBroadcastStatus("expired", "draft"), false);
});

test("extensions buy paid time but cannot exceed the preselected maximum", () => {
  const result = calculatePaidExtension({
    paidThroughMs: 6 * halfHour,
    extensionMs: halfHour,
    selectedMaxDurationMs: 8 * halfHour
  });
  assert.equal(result.newPaidThroughMs, 7 * halfHour);
  assert.equal(result.extensionPriceCents, 250);
  assert.throws(() => calculatePaidExtension({
    paidThroughMs: 8 * halfHour,
    extensionMs: halfHour,
    selectedMaxDurationMs: 8 * halfHour
  }), RangeError);
});
