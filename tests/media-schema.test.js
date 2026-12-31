import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationUrl = new URL("../migrations/0013_hosted_media_accounts.sql", import.meta.url);

test("hosted media schema stores token hashes, not bearer tokens", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /CREATE TABLE media_auth_tokens/);
  assert.match(sql, /CREATE TABLE media_sessions/);
  assert.match(sql, /token_hash TEXT PRIMARY KEY/);
  assert.match(sql, /length\(token_hash\) = 64/);
  assert.doesNotMatch(sql, /\b(bearer_token|raw_token|session_token)\b/i);
});

test("hosted media schema enforces account, session, and grant boundaries", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /email_normalized TEXT NOT NULL UNIQUE/);
  assert.match(sql, /status IN \('active', 'suspended', 'closed'\)/);
  assert.match(sql, /REFERENCES media_accounts\(id\) ON DELETE CASCADE/);
  assert.match(sql, /bytes > 0/);
  assert.match(sql, /revoked_at IS NULL AND revoked_by IS NULL/);
  assert.match(sql, /expires_at > created_at/);
});

test("hosted archive grace-deadline delays are recorded separately from final deletion notice", async () => {
  const sql = await readFile(new URL("../migrations/0052_hosted_storage_archive_delay_notice.sql", import.meta.url), "utf8");
  assert.match(sql, /ALTER TABLE media_archive_jobs/);
  assert.match(sql, /ADD COLUMN day90_delay_notice_at TEXT/);
});
