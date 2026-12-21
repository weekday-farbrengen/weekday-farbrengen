import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { SESSION_COOKIE_NAME } from "../src/media/foundation.js";
import { handleMediaStorageRequestRoute } from "../src/media/storage-requests.js";

const account = { id: "11111111-1111-4111-8111-111111111111", email_normalized: "tester@example.com" };
const token = "a".repeat(64);
const tokenHash = createHash("sha256").update(token).digest("hex");

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

function makeEnv({ authenticated = true, enabled = true, pending = null, insertChanges = 1 } = {}) {
  const calls = { sql: [], notifications: [] };
  const DB = {
    prepare(sql) {
      return {
        bind(...values) {
          calls.sql.push({ sql, values });
          return {
            first: async () => {
              if (sql.includes("FROM media_sessions s JOIN media_accounts a")) return authenticated ? account : null;
              if (sql.includes("FROM media_storage_requests")) return pending;
              return null;
            },
            run: async () => ({ meta: { changes: insertChanges } })
          };
        }
      };
    }
  };
  return { calls, env: { DB, MEDIA_UPLOADS_ENABLED: enabled ? "true" : "false" } };
}

function makeRequest(method, body, authenticated = true) {
  const headers = { "content-type": "application/json" };
  if (authenticated) headers.cookie = SESSION_COOKIE_NAME + "=" + token;
  return new Request("https://weekday-farbrengen.example/api/media/storage-requests", {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
}

test("storage requests require an authenticated account", async () => {
  const mock = makeEnv();
  const response = await handleMediaStorageRequestRoute({
    request: makeRequest("GET", undefined, false), env: mock.env, json
  });
  assert.equal(response.status, 401);
});

test("storage requests fail closed when hosted media is disabled", async () => {
  const mock = makeEnv({ enabled: false });
  const response = await handleMediaStorageRequestRoute({
    request: makeRequest("POST", { reason: "Our recordings need more space." }), env: mock.env, json
  });
  assert.equal(response.status, 503);
  assert.equal(mock.calls.sql.some(x => x.sql.includes("INSERT INTO media_storage_requests")), false);
});

test("a user can request exactly one admin-reviewed 2 GiB increment", async () => {
  const mock = makeEnv();
  const notifications = [];
  const response = await handleMediaStorageRequestRoute({
    request: makeRequest("POST", { reason: "We have several long recordings to preserve." }),
    env: mock.env, json,
    notifyAdmin: async (...args) => notifications.push(args)
  });
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.request.requested_bytes, 2147483648);
  assert.equal(result.request.status, "pending");
  const insert = mock.calls.sql.find(x => x.sql.includes("INSERT OR IGNORE INTO media_storage_requests"));
  assert.deepEqual(insert.values.slice(0, 3), [result.request.id, account.id, 2147483648]);
  assert.equal(notifications.length, 1);
});

test("a second pending storage request is rejected without creating another row", async () => {
  const mock = makeEnv({ insertChanges: 0 });
  const response = await handleMediaStorageRequestRoute({
    request: makeRequest("POST", { reason: "We have several long recordings to preserve." }),
    env: mock.env, json
  });
  assert.equal(response.status, 409);
});

test("storage request reasons must be between 10 and 500 characters", async () => {
  const mock = makeEnv();
  const response = await handleMediaStorageRequestRoute({
    request: makeRequest("POST", { reason: "Need space" }),
    env: mock.env, json
  });
  assert.equal(response.status, 400);
});
