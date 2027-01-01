import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL("../" + path, import.meta.url), "utf8");

test("unified account schema keeps general identity separate from hosted-media opt-in", async () => {
  const sql = await read("migrations/0047_unified_accounts_and_admin_sessions.sql");
  assert.match(sql, /CREATE TABLE user_accounts/);
  assert.match(sql, /CREATE TABLE user_sessions/);
  assert.match(sql, /CREATE TABLE admin_users/);
  assert.match(sql, /CREATE TABLE admin_invites/);
  assert.match(sql, /CREATE TABLE admin_sessions/);
  assert.match(sql, /CREATE TABLE admin_audit_log/);
  assert.match(sql, /ALTER TABLE media_accounts ADD COLUMN user_account_id/);
  assert.match(sql, /ALTER TABLE circles ADD COLUMN owner_account_id/);
  assert.doesNotMatch(sql, /INSERT INTO media_accounts/);
});

test("account and administrator sessions are opaque, HttpOnly, Secure and expiring", async () => {
  const auth = await read("src/account-auth.js");
  assert.match(auth, /__Host-wf_media_session/);
  assert.match(auth, /__Host-wf_admin_session/);
  assert.match(auth, /HttpOnly; SameSite=Strict/);
  assert.match(auth, /hashOpaqueToken/);
  assert.match(auth, /expires_at>\?/);
  assert.match(auth, /revoked_at IS NULL/);
  assert.match(auth, /USER_TTL=30\*24\*60\*60/);
  assert.match(auth, /ADMIN_TTL=12\*60\*60/);
});

test("general sign-in does not require hosted-media consent or create a media account", async () => {
  const auth = await read("src/account-auth.js");
  const requestRoute = auth.slice(auth.indexOf('/api/account/auth/request'), auth.indexOf('/api/account/auth/complete'));
  assert.match(requestRoute, /INSERT OR IGNORE INTO user_accounts/);
  assert.doesNotMatch(requestRoute, /INSERT INTO media_accounts/);
  assert.doesNotMatch(requestRoute, /consent/);
});

test("verified user sessions link existing media accounts and circle ownership by exact email", async () => {
  const auth = await read("src/account-auth.js");
  assert.match(auth, /UPDATE media_accounts SET user_account_id=\? WHERE email_normalized=\?/);
  assert.match(auth, /UPDATE circles SET owner_account_id=\? WHERE lower\(trim\(host_email\)\)=\?/);
  assert.match(auth, /INSERT OR IGNORE INTO media_sessions/);
});

test("existing hosted-media sign-in also establishes the linked general account session", async () => {
  const media = await read("src/media/auth.js");
  const auth = await read("src/account-auth.js");
  assert.match(auth, /const USER_COOKIE="__Host-wf_media_session"/);
  assert.match(media, /INSERT OR IGNORE INTO user_accounts/);
  assert.match(media, /INSERT INTO user_sessions/);
  assert.match(media, /UPDATE user_sessions SET revoked_at/);
});

test("administrator invitations require an owner session and revocation revokes all sessions", async () => {
  const auth = await read("src/account-auth.js");
  assert.match(auth, /actor\.role!=="owner"/);
  assert.match(auth, /INSERT INTO admin_invites/);
  assert.match(auth, /UPDATE admin_users SET status='revoked'/);
  assert.match(auth, /UPDATE admin_sessions SET revoked_at/);
});

test("Worker routes account authentication, rate limits and owner-authenticated circle management", async () => {
  const worker = await read("src/worker.js");
  assert.match(worker, /handleAccountAuthRoute/);
  assert.match(worker, /account-auth-request/);
  assert.match(worker, /admin-auth-bootstrap/);
  assert.match(worker, /owner_account_id=\?/);
  assert.match(worker, /accountForRequest\(request,env\)/);
});

test("public login and account dashboard are present and admin portal uses persistent sessions", async () => {
  const index = await read("public/index.html");
  const login = await read("public/login.js");
  const account = await read("public/account.js");
  const admin = await read("public/admin.js");
  assert.match(index, /\/login\.html/);
  assert.match(login, /\/api\/account\/auth\/request/);
  assert.match(account, /\/api\/account\/dashboard/);
  assert.match(account, /manage-circle\.html\?id=/);
  const manage = await read("public/manage-circle.js");
  assert.match(manage, /if\(!id\)\{status\.textContent=/);
  assert.match(manage, /path\.startsWith\(\x27\/api\/host\/circles\/\x27\)&&token/);
  assert.match(manage, /\/api\/host\/circles\/\x27\+encodeURIComponent\(id\)/);
  assert.match(admin, /\/api\/admin\/auth\/bootstrap/);
  assert.match(admin, /\/api\/admin\/auth\/session/);
  assert.match(admin, /\/api\/admin\/auth\/logout/);
  assert.doesNotMatch(admin, /localStorage/);
});
