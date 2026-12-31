import test from "node:test";
import assert from "node:assert/strict";
import { buildMediaSignInUrl, MEDIA_AUTH_TOKEN_TTL_SECONDS } from "../src/media/auth.js";
import {
  buildSessionCookie, clearSessionCookie, createOpaqueToken, hashOpaqueToken,
  normalizeAccountEmail, SESSION_COOKIE_NAME
} from "../src/media/foundation.js";

test("hosted media email normalization rejects malformed and oversized values", () => {
  assert.equal(normalizeAccountEmail(" Person@Example.com "), "person@example.com");
  assert.equal(normalizeAccountEmail("not-an-email"), null);
  assert.equal(normalizeAccountEmail("a..b@example.com"), null);
  assert.equal(normalizeAccountEmail("a@example"), null);
  assert.equal(normalizeAccountEmail("a@exa mple.com"), null);
  assert.equal(normalizeAccountEmail("x".repeat(250) + "@example.com"), null);
});

test("sign-in tokens are opaque high-entropy values and only their digest is persisted", async () => {
  const token = createOpaqueToken();
  assert.match(token, /^[a-f0-9]{64}$/);
  const digest = await hashOpaqueToken(token);
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.notEqual(digest, token);
  await assert.rejects(() => hashOpaqueToken("short"), /Token/);
});

test("sign-in URL carries the bearer token in a fragment, not path or query", () => {
  const token = "a".repeat(64);
  const url = new URL(buildMediaSignInUrl("https://example.com", token));
  assert.equal(url.pathname, "/media-account.html");
  assert.equal(url.search, "");
  assert.equal(url.hash, "#token=" + token);
});

test("session cookie is host-only, Secure, HttpOnly, SameSite=Lax and clearable", () => {
  const cookie = buildSessionCookie("b".repeat(64));
  assert.ok(cookie.startsWith(SESSION_COOKIE_NAME + "="));
  assert.match(cookie, /Path=\//);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(clearSessionCookie(), /Max-Age=0/);
});

test("one-time sign-in links expire after ten minutes", () => {
  assert.equal(MEDIA_AUTH_TOKEN_TTL_SECONDS, 600);
});


test("worker wires all media auth routes and applies route-specific limits", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/worker.js", import.meta.url), "utf8");
  assert.match(worker, /handleMediaAuthRoute/);
  assert.match(worker, /media-auth-request/);
  assert.match(worker, /media-auth-complete/);
  assert.match(worker, /media-session-read/);
  assert.match(worker, /handleMediaUploadRoute/);
});

test("one-time token consumption gates session creation atomically", async () => {
  const { readFile } = await import("node:fs/promises");
  const auth = await readFile(new URL("../src/media/auth.js", import.meta.url), "utf8");
  assert.match(auth, /changes\(\)=1/);
  assert.match(auth, /consumed_at IS NULL AND expires_at>\?/);
  assert.match(auth, /DELETE FROM media_auth_tokens WHERE token_hash=\?/);
});


test("hosted media page exposes username/password login, reset, and the existing email-link fallback", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../public/media-account.html", import.meta.url), "utf8");
  const script = await readFile(new URL("../public/media-account.js", import.meta.url), "utf8");
  assert.match(html, /id="media-password-form"/);
  assert.match(html, /id="media-identity"/);
  assert.match(html, /id="media-password"/);
  assert.match(html, /id="media-password-reset-form"/);
  assert.match(html, /id="media-auth-form"/);
  assert.match(html, /Manage My Account/);
  assert.match(script, /\/api\/account\/auth\/password/);
  assert.match(script, /\/api\/media\/session/);
  assert.match(script, /\/api\/account\/auth\/password-reset\/request/);
  assert.match(script, /\/api\/account\/auth\/logout/);
  assert.match(script, /one-time email link below once to link your hosted-media account/);
});
