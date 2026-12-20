/**
 * Hosted-media security primitives.
 *
 * This module is intentionally not imported by the production Worker yet.
 * It contains deterministic, independently testable primitives for the
 * account/quota implementation. No routes, database writes, or storage access.
 */

export const INCLUDED_STORAGE_BYTES = 2 * 1024 * 1024 * 1024;
export const MAX_SESSION_TOKEN_BYTES = 32;
export const DEFAULT_SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
export const SESSION_COOKIE_NAME = "__Host-wf_media_session";

const encoder = new TextEncoder();

function requireCrypto(cryptoImpl = globalThis.crypto) {
  if (!cryptoImpl?.getRandomValues || !cryptoImpl?.subtle?.digest) {
    throw new Error("A Web Crypto implementation is required.");
  }
  return cryptoImpl;
}

/** Normalize an email for account lookup; reject malformed or oversized input. */
export function normalizeAccountEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().normalize("NFC").toLowerCase();
  if (!email || encoder.encode(email).byteLength > 254) return null;
  if (/\s/.test(email) || /[\r\n\0]/.test(email)) return null;
  const parts = email.split("@");
  if (parts.length !== 2) return null;
  const [local, domain] = parts;
  if (!local || local.length > 64 || !domain || domain.length > 253) return null;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return null;
  if (!/^[a-z0-9.!#$%&'*+/=?^`{|}~_-]+$/i.test(local)) return null;
  if (!domain.includes(".") || domain.startsWith(".") || domain.endsWith(".")) return null;
  if (!domain.split(".").every(label => label.length > 0 && label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label))) return null;
  return email;
}

/** Generate a high-entropy, URL-safe bearer token. Store only its hash. */
export function createOpaqueToken(byteLength = MAX_SESSION_TOKEN_BYTES, cryptoImpl = globalThis.crypto) {
  if (!Number.isInteger(byteLength) || byteLength < 32 || byteLength > 64) {
    throw new RangeError("Token length must be between 32 and 64 bytes.");
  }
  const cryptoApi = requireCrypto(cryptoImpl);
  const bytes = new Uint8Array(byteLength);
  cryptoApi.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

/** SHA-256 hex digest for a one-time or session token. */
export async function hashOpaqueToken(token, cryptoImpl = globalThis.crypto) {
  if (typeof token !== "string" || !/^[a-f0-9]{64,128}$/i.test(token)) {
    throw new TypeError("Token must be a 32–64 byte hexadecimal value.");
  }
  const digest = await requireCrypto(cryptoImpl).subtle.digest("SHA-256", encoder.encode(token));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

/** Build a secure host-only cookie; callers must never log the token. */
export function buildSessionCookie(token, maxAgeSeconds = DEFAULT_SESSION_TTL_SECONDS) {
  if (typeof token !== "string" || !/^[a-f0-9]{64,128}$/i.test(token)) {
    throw new TypeError("Invalid session token.");
  }
  if (!Number.isSafeInteger(maxAgeSeconds) || maxAgeSeconds < 1 || maxAgeSeconds > DEFAULT_SESSION_TTL_SECONDS) {
    throw new RangeError("Invalid session lifetime.");
  }
  return `${SESSION_COOKIE_NAME}=${token}; Path=/; Max-Age=${maxAgeSeconds}; Secure; HttpOnly; SameSite=Lax`;
}

/** Clear the host-only session cookie. */
export function clearSessionCookie() {
  return `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`;
}

function safeBytes(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${label} must be a non-negative safe integer.`);
  return value;
}

/**
 * Calculate quota from permanent included capacity plus active approved grants.
 * Usage includes committed objects and active reservations to prevent races.
 */
export function calculateStorageState({
  includedBytes = INCLUDED_STORAGE_BYTES,
  grants = [],
  committedBytes = 0,
  reservedBytes = 0,
  now = Date.now()
} = {}) {
  safeBytes(includedBytes, "includedBytes");
  safeBytes(committedBytes, "committedBytes");
  safeBytes(reservedBytes, "reservedBytes");
  if (!Array.isArray(grants) || !Number.isFinite(now)) throw new TypeError("Invalid storage state.");

  let grantBytes = 0;
  for (const grant of grants) {
    if (!grant || grant.revokedAt) continue;
    if (grant.expiresAt != null) {
      const expiry = Date.parse(grant.expiresAt);
      if (!Number.isFinite(expiry) || expiry <= now) continue;
    }
    const bytes = safeBytes(grant.bytes, "grant.bytes");
    grantBytes += bytes;
    if (!Number.isSafeInteger(grantBytes)) throw new RangeError("Storage quota exceeds the safe integer range.");
  }

  const quotaBytes = includedBytes + grantBytes;
  const usedBytes = committedBytes + reservedBytes;
  if (!Number.isSafeInteger(quotaBytes) || !Number.isSafeInteger(usedBytes)) {
    throw new RangeError("Storage totals exceed the safe integer range.");
  }
  return {
    includedBytes,
    approvedGrantBytes: grantBytes,
    quotaBytes,
    committedBytes,
    reservedBytes,
    usedBytes,
    availableBytes: Math.max(0, quotaBytes - usedBytes),
    overQuota: usedBytes > quotaBytes
  };
}

/** Pure quota gate used before issuing any upload authorization. */
export function canReserveUpload(storageState, requestedBytes) {
  safeBytes(requestedBytes, "requestedBytes");
  if (!storageState || !Number.isSafeInteger(storageState.availableBytes) || storageState.availableBytes < 0) {
    throw new TypeError("A valid calculated storage state is required.");
  }
  return {
    allowed: requestedBytes > 0 && requestedBytes <= storageState.availableBytes && !storageState.overQuota,
    requestedBytes,
    availableBytes: storageState.availableBytes
  };
}
