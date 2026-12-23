export const LIVESTREAM_BILLING_INTERVAL_MS = 30 * 60 * 1000;
export const LIVESTREAM_INTERVAL_PRICE_CENTS = 250;
// Approximate combined 720p video/audio bitrate with a 15% safety allowance.
export const LIVESTREAM_RECORDING_ESTIMATE_BPS = 2_300_000;
export const LIVESTREAM_INITIAL_PAYMENT_CENTS = 250;
export const DEFAULT_LIVESTREAM_MAX_DURATION_MS = 6 * 60 * 60 * 1000;
export const MAX_LIVESTREAM_MAX_DURATION_MS = 12 * 60 * 60 * 1000;

export function validateLivestreamMaximumDuration(maxDurationMs) {
  if (!Number.isSafeInteger(maxDurationMs) || maxDurationMs < LIVESTREAM_BILLING_INTERVAL_MS) return { valid: false, error: "Choose a maximum duration of at least 30 minutes." };
  if (maxDurationMs > MAX_LIVESTREAM_MAX_DURATION_MS) return { valid: false, error: "The current livestream provider supports a maximum of 12 hours per broadcast." };
  if (maxDurationMs % LIVESTREAM_BILLING_INTERVAL_MS !== 0) return { valid: false, error: "Maximum duration must be selected in 30-minute increments." };
  return { valid: true, maxDurationMs };
}

export function calculateLivestreamCharge(durationMs) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) throw new TypeError("A started livestream must have a positive, finite duration.");
  const billedIntervals = Math.ceil(durationMs / LIVESTREAM_BILLING_INTERVAL_MS);
  const totalCents = billedIntervals * LIVESTREAM_INTERVAL_PRICE_CENTS;
  const upfrontCents = LIVESTREAM_INITIAL_PAYMENT_CENTS;
  return { billedIntervals, totalCents, upfrontCents, remainingCents: Math.max(0, totalCents - upfrontCents), durationMs, roundedDurationMs: billedIntervals * LIVESTREAM_BILLING_INTERVAL_MS };
}

export function getLivestreamCountdown({ startedAtMs, nowMs, maxDurationMs }) {
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(nowMs)) throw new TypeError("Livestream start and current times must be finite timestamps.");
  const maximum = validateLivestreamMaximumDuration(maxDurationMs);
  if (!maximum.valid) throw new TypeError(maximum.error);
  const elapsedMs = Math.max(0, nowMs - startedAtMs);
  const remainingMs = Math.max(0, maxDurationMs - elapsedMs);
  return { elapsedMs, remainingMs, expired: remainingMs === 0, deadlineMs: startedAtMs + maxDurationMs };
}

export function calculateLivestreamExtension({ currentMaxDurationMs, extensionMs }) {
  const current = validateLivestreamMaximumDuration(currentMaxDurationMs);
  if (!current.valid) throw new TypeError(current.error);
  const extension = validateLivestreamMaximumDuration(extensionMs);
  if (!extension.valid) throw new TypeError(extension.error);
  const newMaxDurationMs = currentMaxDurationMs + extensionMs;
  const next = validateLivestreamMaximumDuration(newMaxDurationMs);
  if (!next.valid) throw new RangeError("The extension would exceed the current 12-hour broadcast maximum.");
  return {
    newMaxDurationMs,
    extensionPriceCents: Math.ceil(extensionMs / LIVESTREAM_BILLING_INTERVAL_MS) * LIVESTREAM_INTERVAL_PRICE_CENTS
  };
}


/**
 * Estimate the R2 reservation needed for a planned recording.
 * This is a conservative planning estimate, not a promise of exact file size;
 * the completed Mux master is checked against quota again before R2 import.
 */
export function estimateLivestreamRecordingBytes(maxDurationMs) {
  const validation = validateLivestreamMaximumDuration(maxDurationMs);
  if (!validation.valid) throw new TypeError(validation.error);
  return Math.ceil((maxDurationMs / 1000) * LIVESTREAM_RECORDING_ESTIMATE_BPS / 8);
}
