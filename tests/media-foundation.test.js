import test from "node:test";
import assert from "node:assert/strict";
import {
  INCLUDED_STORAGE_BYTES,
  DEFAULT_SESSION_TTL_SECONDS,
  SESSION_COOKIE_NAME,
  normalizeAccountEmail,
  createOpaqueToken,
  hashOpaqueToken,
  buildSessionCookie,
  clearSessionCookie,
  calculateStorageState,
  canReserveUpload
} from "../src/media/foundation.js";

test("account email normalization is stable and rejects malformed input", () => {
  assert.equal(normalizeAccountEmail("  USER+Media@Example.COM "), "user+media@example.com");
  for (const value of [null, "", "no-at-sign", "a@@example.com", "a b@example.com", ".a@example.com", "a@example", "a@example..com"]) {
    assert.equal(normalizeAccountEmail(value), null);
  }
  assert.equal(normalizeAccountEmail("x".repeat(250) + "@example.com"), null);
});

test("opaque tokens have at least 256 bits of entropy and are stored as SHA-256 hashes", async () => {
  const token = createOpaqueToken();
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.notEqual(token, createOpaqueToken());
  const hash = await hashOpaqueToken(token);
  assert.match(hash, /^[a-f0-9]{64}$/);
  assert.equal(hash, await hashOpaqueToken(token));
  await assert.rejects(() => hashOpaqueToken("short"), /Token/);
  assert.throws(() => createOpaqueToken(16), /length/);
});

test("session cookies are host-only, Secure, HttpOnly, SameSite=Lax, and bounded", () => {
  const token = "a".repeat(64);
  const cookie = buildSessionCookie(token);
  assert.ok(cookie.startsWith(SESSION_COOKIE_NAME + "="));
  assert.match(cookie, /; Path=\//);
  assert.match(cookie, /; Secure/);
  assert.match(cookie, /; HttpOnly/);
  assert.match(cookie, /; SameSite=Lax/);
  assert.match(cookie, new RegExp("Max-Age=" + DEFAULT_SESSION_TTL_SECONDS));
  assert.match(clearSessionCookie(), /Max-Age=0/);
  assert.throws(() => buildSessionCookie("bad"), /token/i);
  assert.throws(() => buildSessionCookie(token, DEFAULT_SESSION_TTL_SECONDS + 1), /lifetime/);
});

test("every eligible account receives the permanent 2 GiB included allowance", () => {
  const state = calculateStorageState();
  assert.equal(INCLUDED_STORAGE_BYTES, 2147483648);
  assert.equal(state.includedBytes, 2147483648);
  assert.equal(state.quotaBytes, 2147483648);
  assert.equal(state.availableBytes, 2147483648);
});

test("only active, non-revoked, unexpired admin grants add capacity", () => {
  const now = Date.parse("2026-12-20T12:00:00.000Z");
  const state = calculateStorageState({
    now,
    grants: [
      { bytes: 2147483648, expiresAt: null },
      { bytes: 2147483648, expiresAt: "2026-12-21T00:00:00.000Z" },
      { bytes: 2147483648, expiresAt: "2026-12-19T00:00:00.000Z" },
      { bytes: 2147483648, revokedAt: "2026-12-19T00:00:00.000Z" }
    ]
  });
  assert.equal(state.approvedGrantBytes, 4294967296);
  assert.equal(state.quotaBytes, 6442450944);
});

test("committed bytes and reservations both consume quota", () => {
  const state = calculateStorageState({ committedBytes: 1500, reservedBytes: 500 });
  assert.equal(state.usedBytes, 2000);
  assert.equal(state.availableBytes, INCLUDED_STORAGE_BYTES - 2000);
  assert.equal(canReserveUpload(state, 1000).allowed, true);
  assert.equal(canReserveUpload(state, state.availableBytes + 1).allowed, false);
  assert.equal(canReserveUpload(state, 0).allowed, false);
});

test("over-quota states fail closed and invalid byte counts are rejected", () => {
  const state = calculateStorageState({ committedBytes: INCLUDED_STORAGE_BYTES + 1 });
  assert.equal(state.overQuota, true);
  assert.equal(canReserveUpload(state, 1).allowed, false);
  assert.throws(() => calculateStorageState({ reservedBytes: -1 }), /non-negative/);
  assert.throws(() => calculateStorageState({ grants: [{ bytes: Number.MAX_SAFE_INTEGER }] }), /safe integer/);
});
