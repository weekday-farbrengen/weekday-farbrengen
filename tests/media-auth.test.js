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


test("hosted media access is managed from the unified Account security page", async () => {
  const { readFile } = await import("node:fs/promises");
  const accountHtml = await readFile(new URL("../public/account.html", import.meta.url), "utf8");
  const accessScript = await readFile(new URL("../public/account-media-access.js", import.meta.url), "utf8");
  const mediaHtml = await readFile(new URL("../public/media-account.html", import.meta.url), "utf8");
  const mediaScript = await readFile(new URL("../public/media-account.js", import.meta.url), "utf8");
  assert.match(accountHtml, /id="account-media-access-form"/);
  assert.match(accountHtml, /id="account-media-consent"/);
  assert.match(accessScript, /\/api\/media\/auth\/request/);
  assert.match(accountHtml, /Enable hosted media for this account/);
  assert.doesNotMatch(accountHtml, /account-media-email/);
  assert.match(accessScript, /JSON\.stringify\(\{consent:consent\.checked\}\)/);
  assert.match(accessScript, /\/api\/media\/session/);
  assert.match(mediaHtml, /media-account-pages\.js/);
  assert.doesNotMatch(mediaHtml, /id="media-password-form"/);
  assert.doesNotMatch(mediaHtml, /id="media-password-reset-form"/);
  assert.doesNotMatch(mediaHtml, /id="media-auth-form"/);
  assert.match(mediaScript, /\/api\/media\/auth\/complete/);
  assert.match(mediaScript, /\/api\/media\/session/);
  assert.match(mediaScript, /account\.html\?section=credentials&return=media/);
  assert.match(mediaScript, /\/api\/account\/auth\/logout/);
});

test("media session checks do not clear a valid email-free user account session", async () => {
  const { handleMediaAuthRoute } = await import("../src/media/auth.js");
  const token = "c".repeat(64);
  const tokenHash = await hashOpaqueToken(token);
  const queries = [];
  const DB = {
    prepare(sql) {
      return {
        args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          queries.push(sql);
          if (sql.includes("FROM media_sessions")) return null;
          if (sql.includes("FROM user_sessions")) return { id: "password-only-user" };
          return null;
        }
      };
    }
  };
  const request = new Request("https://example.test/api/media/session", {
    headers: { cookie: SESSION_COOKIE_NAME + "=" + token }
  });
  const response = await handleMediaAuthRoute({
    request, env: { DB },
    json: (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers }),
    sendEmail: async () => false
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { authenticated: false });
  assert.equal(response.headers.get("set-cookie"), null, "a media check must not clear the shared user session cookie");
  assert.ok(queries.some(sql => sql.includes("FROM user_sessions")), "the handler must check whether a valid user session owns the cookie");
});

test("media session checks clear the shared cookie only when neither media nor user session is valid", async () => {
  const { handleMediaAuthRoute } = await import("../src/media/auth.js");
  const token = "d".repeat(64);
  const DB = {
    prepare(sql) {
      return {
        bind() { return this; },
        async first() { return null; }
      };
    }
  };
  const request = new Request("https://example.test/api/media/session", {
    headers: { cookie: SESSION_COOKIE_NAME + "=" + token }
  });
  const response = await handleMediaAuthRoute({
    request, env: { DB },
    json: (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers }),
    sendEmail: async () => false
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { authenticated: false });
  assert.match(response.headers.get("set-cookie") || "", /Max-Age=0/);
});

test("signed-in email-free accounts can activate hosted media without an email link", async () => {
  const { readFile } = await import("node:fs/promises");
  const auth = await readFile(new URL("../src/media/auth.js", import.meta.url), "utf8");
  assert.match(auth, /FROM user_sessions s JOIN user_accounts a/);
  assert.match(auth, /INSERT OR IGNORE INTO media_accounts\(id,email_normalized,user_account_id,status,created_at,updated_at\)/);
  assert.match(auth, /INSERT OR IGNORE INTO media_sessions\(token_hash,account_id,created_at,expires_at,last_seen_at\)/);
  assert.match(auth, /Hosted media is now connected to your account/);
});
