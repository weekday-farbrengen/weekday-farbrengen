import {
  DEFAULT_LIVESTREAM_MAX_DURATION_MS,
  LIVESTREAM_BILLING_INTERVAL_MS,
  LIVESTREAM_INITIAL_PAYMENT_CENTS,
  LIVESTREAM_INTERVAL_PRICE_CENTS,
  validateLivestreamMaximumDuration
} from "./billing.js";

const BROADCAST_STATUSES = new Set([
  "draft", "awaiting_payment", "ready", "live", "ending", "ended", "failed", "cancelled", "expired"
]);

const TRANSITIONS = {
  draft: new Set(["awaiting_payment", "cancelled", "expired"]),
  awaiting_payment: new Set(["ready", "failed", "cancelled"]),
  ready: new Set(["live", "failed", "cancelled"]),
  live: new Set(["ending", "ended", "failed"]),
  ending: new Set(["ended", "failed"]),
  ended: new Set(),
  failed: new Set(),
  cancelled: new Set(),
  expired: new Set()
};

export function calculateMaximumLivestreamCharge(maxDurationMs) {
  const result = validateLivestreamMaximumDuration(maxDurationMs);
  if (!result.valid) throw new TypeError(result.error);
  const intervals = maxDurationMs / LIVESTREAM_BILLING_INTERVAL_MS;
  return intervals * LIVESTREAM_INTERVAL_PRICE_CENTS;
}

/**
 * Validate the complete set of choices the host must make before payment.
 * This function intentionally performs no persistence or payment operation.
 */
export function validateLivestreamSetup(input, { nowMs = Date.now() } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { valid: false, error: "Livestream setup is required." };
  }

  const visibility = input.visibility;
  if (!["public", "private"].includes(visibility)) {
    return { valid: false, error: "Choose whether the livestream is public or private." };
  }

  const circleId = typeof input.circleId === "string" && input.circleId.trim()
    ? input.circleId.trim()
    : null;
  if (visibility === "public" && !circleId) {
    return { valid: false, error: "Choose the Farbrengen circle this public livestream belongs to." };
  }

  const recordingChoice = input.recordingChoice;
  if (!["none", "private", "public"].includes(recordingChoice)) {
    return { valid: false, error: "Choose whether to save the recording publicly, privately, or not at all." };
  }

  let scheduledStartAt = null;
  if (input.scheduledStartAt !== undefined && input.scheduledStartAt !== null && input.scheduledStartAt !== "") {
    if (typeof input.scheduledStartAt !== "string") {
      return { valid: false, error: "Choose a valid scheduled start date and time." };
    }
    const scheduledMs = Date.parse(input.scheduledStartAt);
    if (!Number.isFinite(scheduledMs) || new Date(scheduledMs).toISOString() !== input.scheduledStartAt) {
      return { valid: false, error: "Choose a valid scheduled start date and time." };
    }
    if (scheduledMs < nowMs + 15 * 60 * 1000) {
      return { valid: false, error: "Schedule the broadcast at least 15 minutes in advance, or leave the schedule blank to start now." };
    }
    if (scheduledMs > nowMs + 30 * 24 * 60 * 60 * 1000) {
      return { valid: false, error: "Broadcasts can be scheduled up to 30 days in advance." };
    }
    scheduledStartAt = new Date(scheduledMs).toISOString();
  }

  const maxDurationMs = input.maxDurationMs === undefined
    ? DEFAULT_LIVESTREAM_MAX_DURATION_MS
    : input.maxDurationMs;
  const duration = validateLivestreamMaximumDuration(maxDurationMs);
  if (!duration.valid) return duration;

  if (maxDurationMs > DEFAULT_LIVESTREAM_MAX_DURATION_MS && input.acknowledgedLongerDuration !== true) {
    return { valid: false, error: "Confirm that you understand the longer maximum broadcast duration." };
  }
  if (maxDurationMs === DEFAULT_LIVESTREAM_MAX_DURATION_MS && input.acknowledgedAutomaticEnd !== true) {
    return { valid: false, error: "Confirm that the livestream will automatically end after six hours." };
  }

  if (input.authorizeFinalCharge !== true) {
    return { valid: false, error: "You must explicitly authorize the final duration-based charge before starting." };
  }

  const maximumChargeCents = calculateMaximumLivestreamCharge(maxDurationMs);
  if (input.maximumChargeCents !== maximumChargeCents) {
    return {
      valid: false,
      error: "The maximum charge must match the selected maximum broadcast duration.",
      maximumChargeCents
    };
  }

  return {
    valid: true,
    visibility,
    circleId,
    recordingChoice,
    maxDurationMs,
    scheduledStartAt,
    initialPaymentCents: LIVESTREAM_INITIAL_PAYMENT_CENTS,
    maximumChargeCents,
    billingIntervalMs: LIVESTREAM_BILLING_INTERVAL_MS,
    intervalPriceCents: LIVESTREAM_INTERVAL_PRICE_CENTS
  };
}

export function canTransitionBroadcastStatus(from, to) {
  if (!BROADCAST_STATUSES.has(from) || !BROADCAST_STATUSES.has(to)) return false;
  return TRANSITIONS[from].has(to);
}

export function assertBroadcastStatusTransition(from, to) {
  if (!canTransitionBroadcastStatus(from, to)) {
    throw new TypeError("Invalid livestream status transition.");
  }
  return { from, to };
}

export function createPrivateBroadcastToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function hashPrivateBroadcastToken(token) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) {
    throw new TypeError("Invalid private livestream token.");
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function calculatePaidExtension({ paidThroughMs, extensionMs, selectedMaxDurationMs }) {
  if (!Number.isSafeInteger(paidThroughMs) || paidThroughMs < LIVESTREAM_BILLING_INTERVAL_MS ||
      paidThroughMs % LIVESTREAM_BILLING_INTERVAL_MS !== 0) {
    throw new TypeError("Current paid-through duration is invalid.");
  }
  const extension = validateLivestreamMaximumDuration(extensionMs);
  if (!extension.valid) throw new TypeError(extension.error);
  const maximum = validateLivestreamMaximumDuration(selectedMaxDurationMs);
  if (!maximum.valid) throw new TypeError(maximum.error);
  const newPaidThroughMs = paidThroughMs + extensionMs;
  if (newPaidThroughMs > selectedMaxDurationMs) {
    throw new RangeError("This extension exceeds the maximum duration authorized before the broadcast.");
  }
  return {
    newPaidThroughMs,
    extensionPriceCents: (extensionMs / LIVESTREAM_BILLING_INTERVAL_MS) * LIVESTREAM_INTERVAL_PRICE_CENTS
  };
}
