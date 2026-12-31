import test from "node:test";
import assert from "node:assert/strict";
import { SESSION_COOKIE_NAME } from "../src/media/foundation.js";
import { handleMediaUploadRoute } from "../src/media/uploads.js";

const account = { id: "11111111-1111-4111-8111-111111111111", email_normalized: "tester@example.com" };
const mediaId = "22222222-2222-4222-8222-222222222222";
const session = "a".repeat(64);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

function makeEnv({ enabled = true, accountSignedIn = true, item = null, items = [], rangeError = false } = {}) {
  const calls = { sql: [], r2Get: [], rangeOptions: [] };
  const DB = {
    prepare(sql) {
      return {
        bind(...values) {
          calls.sql.push({ sql, values });
          return {
            first: async () => {
              if (sql.includes("FROM media_sessions s JOIN media_accounts a")) return accountSignedIn ? account : null;
              if (sql.includes("AS quota_bytes")) return { quota_bytes: 2000000000, used_bytes: 512 };
              if (sql.includes("FROM media_items WHERE id=? AND account_id=?")) return item;
              return null;
            },
            all: async () => ({ results: items })
          };
        }
      };
    }
  };
  const MEDIA_BUCKET = {
    get: async (key, options) => {
      calls.r2Get.push(key);
      const range = options?.range instanceof Headers ? options.range.get("Range") : null;
      calls.rangeOptions.push(range);
      if (rangeError && range) throw new Error("Invalid range (10039)");
      return {
        size: 14,
        range: range ? { offset: 2, length: 4 } : undefined,
        body: new Response(range ? "test" : "test recording").body
      };
    },
    head: async key => ({ size: 14 })
  };
  return {
    calls,
    env: { DB, MEDIA_BUCKET, MEDIA_UPLOADS_ENABLED: enabled ? "true" : "false" }
  };
}

async function request(path, { authenticated = true, headers = {} } = {}, env) {
  const requestHeaders = new Headers(headers);
  if (authenticated) requestHeaders.set("cookie", SESSION_COOKIE_NAME + "=" + session);
  return handleMediaUploadRoute({
    request: new Request("https://weekday-farbrengen.example" + path, { method: "GET", headers: requestHeaders }),
    env,
    json
  });
}

test("media library and streaming routes reject anonymous callers", async () => {
  const mock = makeEnv();
  assert.equal((await request("/api/media/items", { authenticated: false }, mock.env)).status, 401);
  assert.equal((await request("/api/media/items/" + mediaId + "/content", { authenticated: false }, mock.env)).status, 401);
  assert.equal(mock.calls.r2Get.length, 0);
});

test("media library and streaming routes fail closed while hosted uploads are disabled", async () => {
  const mock = makeEnv({ enabled: false });
  assert.equal((await request("/api/media/items", {}, mock.env)).status, 503);
  assert.equal((await request("/api/media/items/" + mediaId + "/content", {}, mock.env)).status, 503);
  assert.equal(mock.calls.r2Get.length, 0);
});

test("media library lists only the signed-in account's ready items and reports its quota", async () => {
  const items = [{ id: mediaId, display_name: "Recording.mp4", content_type: "video/mp4", size_bytes: 512, status: "ready" }];
  const mock = makeEnv({ items });
  const response = await request("/api/media/items", {}, mock.env);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.items, items);
  assert.deepEqual(result.quota, { totalBytes: 2000000000, usedBytes: 512, reservedBytes: 0, availableBytes: 1999999488 });
  const listQuery = mock.calls.sql.find(call => call.sql.includes("FROM media_items WHERE account_id=?"));
  assert.ok(listQuery);
  assert.deepEqual(listQuery.values, [account.id]);
});

test("media library returns a stable cursor when more than 100 recordings exist", async () => {
  const items = Array.from({ length: 101 }, (_, index) => ({
    id: String(index).padStart(8, "0") + "-1111-4111-8111-111111111111",
    display_name: "Recording " + index,
    content_type: "video/mp4",
    size_bytes: 1,
    visibility: "private",
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString()
  }));
  const mock = makeEnv({ items });
  const response = await request("/api/media/items", {}, mock.env);
  const result = await response.json();
  assert.equal(result.items.length, 100);
  assert.ok(result.nextCursor);
  const cursor = result.nextCursor;
  const next = await request("/api/media/items?cursor=" + encodeURIComponent(cursor), {}, mock.env);
  assert.equal(next.status, 200);
  const query = mock.calls.sql.find(call => call.sql.includes("created_at<?"));
  assert.ok(query);
  assert.equal(query.values[0], account.id);
});

test("private media stream verifies account ownership before reading R2", async () => {
  const mock = makeEnv({ item: null });
  const response = await request("/api/media/items/" + mediaId + "/content", {}, mock.env);
  assert.equal(response.status, 404);
  assert.equal(mock.calls.r2Get.length, 0);
  const itemQuery = mock.calls.sql.find(call => call.sql.includes("FROM media_items WHERE id=? AND account_id=?"));
  assert.deepEqual(itemQuery.values, [mediaId, account.id]);
});

test("private media stream serves inline content with private no-store headers", async () => {
  const item = {
    object_key: "accounts/" + account.id + "/items/" + mediaId,
    display_name: "Recording.mp4",
    content_type: "video/mp4",
    size_bytes: 14
  };
  const mock = makeEnv({ item });
  const response = await request("/api/media/items/" + mediaId + "/content", {}, mock.env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "video/mp4");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.equal(response.headers.get("content-disposition"), "inline; filename*=UTF-8''Recording.mp4");
  assert.equal(await response.text(), "test recording");
  assert.deepEqual(mock.calls.r2Get, [item.object_key]);
});

test("private media download uses attachment disposition and ignores malformed item IDs", async () => {
  const item = {
    object_key: "accounts/" + account.id + "/items/" + mediaId,
    display_name: "A recording.mp4",
    content_type: "video/mp4",
    size_bytes: 14
  };
  const mock = makeEnv({ item });
  const response = await request("/api/media/items/" + mediaId + "/content?download=1", {}, mock.env);
  assert.match(response.headers.get("content-disposition"), /^attachment;/);
  assert.equal(await request("/api/media/items/not-an-id/content", {}, mock.env), null);
});

test("private media playback serves byte ranges for seeking", async () => {
  const item = {
    object_key: "accounts/" + account.id + "/items/" + mediaId,
    display_name: "Recording.mp4",
    content_type: "video/mp4",
    size_bytes: 14
  };
  const mock = makeEnv({ item });
  const response = await request("/api/media/items/" + mediaId + "/content", { headers: { Range: "bytes=2-5" } }, mock.env);
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.equal(response.headers.get("content-range"), "bytes 2-5/14");
  assert.equal(response.headers.get("content-length"), "4");
  assert.equal(await response.text(), "test");
  assert.equal(mock.calls.rangeOptions[0], "bytes=2-5");
});

test("private media playback returns 416 for an unsatisfiable byte range", async () => {
  const item = {
    object_key: "accounts/" + account.id + "/items/" + mediaId,
    display_name: "Recording.mp4",
    content_type: "video/mp4",
    size_bytes: 14
  };
  const mock = makeEnv({ item, rangeError: true });
  const response = await request("/api/media/items/" + mediaId + "/content", { headers: { Range: "bytes=99-100" } }, mock.env);
  assert.equal(response.status, 416);
  assert.equal(response.headers.get("content-range"), "bytes */14");
});


// This integration-style route test uses two distinct authenticated sessions and
// an account-scoped D1/R2 test double. It exercises the same route handlers used
// by the Worker without creating a test-only authentication bypass.
import { createHash } from "node:crypto";

const accountA = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", email_normalized: "account-a@example.test" };
const accountB = { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", email_normalized: "account-b@example.test" };
const sessionA = "c".repeat(64);
const sessionB = "d".repeat(64);
const privateMediaId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

function tokenHash(token) {
  return createHash("sha256").update(token).digest("hex");
}

function makeTwoAccountEnv() {
  const calls = { sql: [], r2Get: [] };
  const sessions = new Map([[tokenHash(sessionA), accountA], [tokenHash(sessionB), accountB]]);
  const ownedItem = {
    id: privateMediaId,
    account_id: accountA.id,
    object_key: "accounts/" + accountA.id + "/items/" + privateMediaId,
    display_name: "Account A private recording.mp4",
    content_type: "video/mp4",
    size_bytes: 14,
    visibility: "private",
    status: "ready"
  };
  const DB = {
    prepare(sql) {
      return {
        bind(...values) {
          calls.sql.push({ sql, values });
          return {
            first: async () => {
              if (sql.includes("FROM media_sessions s JOIN media_accounts a")) {
                return sessions.get(values[0]) || null;
              }
              if (sql.includes("SELECT 2000000000")) {
                const ownerId = values[2];
                return { quota_bytes: 2000000000, used_bytes: ownerId === accountA.id ? 14 : 0 };
              }
              if (sql.includes("FROM media_items WHERE id=? AND account_id=?")) {
                return values[0] === ownedItem.id && values[1] === ownedItem.account_id ? ownedItem : null;
              }
              return null;
            },
            all: async () => {
              if (sql.includes("FROM media_items WHERE account_id=?")) {
                return { results: values[0] === accountA.id ? [ownedItem] : [] };
              }
              return { results: [] };
            }
          };
        }
      };
    }
  };
  const MEDIA_BUCKET = {
    get: async key => {
      calls.r2Get.push(key);
      return { size: 14, body: new Response("private bytes").body };
    }
  };
  return {
    calls,
    env: { DB, MEDIA_BUCKET, MEDIA_UPLOADS_ENABLED: "true" }
  };
}

async function requestAsAccount(path, token, env) {
  return handleMediaUploadRoute({
    request: new Request("https://weekday-farbrengen.example" + path, {
      method: "GET",
      headers: { cookie: SESSION_COOKIE_NAME + "=" + token }
    }),
    env,
    json
  });
}

test("two-account privacy isolation: Account B cannot list, play, or download Account A media", async () => {
  const mock = makeTwoAccountEnv();

  // Account A sees its own recording.
  const ownerLibrary = await requestAsAccount("/api/media/items", sessionA, mock.env);
  assert.equal(ownerLibrary.status, 200);
  assert.deepEqual((await ownerLibrary.json()).items.map(item => item.id), [privateMediaId]);

  // Account B has a valid, separate session but receives an empty library.
  const otherLibrary = await requestAsAccount("/api/media/items", sessionB, mock.env);
  assert.equal(otherLibrary.status, 200);
  assert.deepEqual((await otherLibrary.json()).items, []);

  // Knowing or guessing the media ID does not grant access to playback or download.
  const otherPlayback = await requestAsAccount("/api/media/items/" + privateMediaId + "/content", sessionB, mock.env);
  assert.equal(otherPlayback.status, 404);
  const otherDownload = await requestAsAccount("/api/media/items/" + privateMediaId + "/content?download=1", sessionB, mock.env);
  assert.equal(otherDownload.status, 404);

  // The denied requests must not cause a read from the private R2 object.
  assert.deepEqual(mock.calls.r2Get, []);

  // Account A retains access after Account B's denied attempts.
  const ownerPlayback = await requestAsAccount("/api/media/items/" + privateMediaId + "/content", sessionA, mock.env);
  assert.equal(ownerPlayback.status, 200);
  assert.equal(await ownerPlayback.text(), "private bytes");
  assert.deepEqual(mock.calls.r2Get, [ownedObjectKey(accountA.id, privateMediaId)]);
});

function ownedObjectKey(ownerId, itemId) {
  return "accounts/" + ownerId + "/items/" + itemId;
}

function makeMediaManagementEnv({ accountSignedIn = true, archive = null, deleteFails = false } = {}) {
  const calls = { updates: [], deletes: [], sql: [] };
  const item = {
    id: mediaId,
    object_key: "accounts/" + account.id + "/items/" + mediaId,
    display_name: "Recording.mp4",
    visibility: "public"
  };
  const DB = {
    prepare(sql) {
      return {
        bind(...values) {
          calls.sql.push({ sql, values });
          return {
            first: async () => {
              if (sql.includes("FROM media_sessions s JOIN media_accounts a")) return accountSignedIn ? account : null;
              if (sql.includes("FROM media_items WHERE id=? AND account_id=?")) return accountSignedIn ? item : null;
              if (sql.includes("JOIN media_archive_jobs")) return archive;
              return null;
            },
            all: async () => {
              if (sql.includes("FROM media_items WHERE id=? AND status='deleting'")) {
                return { results: [{ id: mediaId, object_key: "accounts/" + account.id + "/items/" + mediaId }] };
              }
              return { results: [] };
            },
            run: async () => {
              calls.updates.push({ sql, values });
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  const MEDIA_BUCKET = {
    delete: async key => {
      calls.deletes.push(key);
      if (deleteFails) throw new Error("temporary R2 failure");
    }
  };
  return { calls, env: { DB, MEDIA_BUCKET, MEDIA_UPLOADS_ENABLED: "true" } };
}

async function managementRequest(path, { token = session, method = "POST", body } = {}, env) {
  const headers = { cookie: SESSION_COOKIE_NAME + "=" + token };
  if (body !== undefined) headers["content-type"] = "application/json";
  return handleMediaUploadRoute({
    request: new Request("https://weekday-farbrengen.example" + path, {
      method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    }),
    env, json
  });
}

test("recording rename is account-authenticated and updates only the owner's ready item", async () => {
  const mock = makeMediaManagementEnv();
  const response = await managementRequest("/api/media/items/" + mediaId + "/name", {
    body: { displayName: "New title.mp4" }
  }, mock.env);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).displayName, "New title.mp4");
  assert.ok(mock.calls.updates.some(x => x.sql.includes("UPDATE media_items SET display_name=?")));
  const deniedMock = makeMediaManagementEnv({ accountSignedIn: false });
  const denied = await managementRequest("/api/media/items/" + mediaId + "/name", {
    token: "f".repeat(64), body: { displayName: "Not yours.mp4" }
  }, deniedMock.env);
  assert.equal(denied.status, 401);
});

test("making a recording private revokes public access and cancels unstarted YouTube publication", async () => {
  const mock = makeMediaManagementEnv();
  const response = await managementRequest("/api/media/items/" + mediaId + "/visibility", {
    body: { visibility: "private" }
  }, mock.env);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).visibility, "private");
  assert.ok(mock.calls.updates.some(x => x.sql.includes("UPDATE media_items SET visibility=?")));
  assert.ok(mock.calls.updates.some(x => x.sql.includes("UPDATE youtube_publications SET status='cancelled'")));
});

test("owner deletion removes the R2 object and leaves a deleted tombstone", async () => {
  const mock = makeMediaManagementEnv();
  const response = await managementRequest("/api/media/items/" + mediaId + "/delete", {
    body: { confirm: true }
  }, mock.env);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "deleted");
  assert.deepEqual(mock.calls.deletes, ["accounts/" + account.id + "/items/" + mediaId]);
  assert.ok(mock.calls.updates.some(x => x.sql.includes("SET status='deleting'")));
  assert.ok(mock.calls.updates.some(x => x.sql.includes("SET status='deleted'")));
});

test("owner deletion stays queued when R2 temporarily fails and can be retried by the scheduler", async () => {
  const mock = makeMediaManagementEnv({ deleteFails: true });
  const response = await managementRequest("/api/media/items/" + mediaId + "/delete", {
    body: { confirm: true }
  }, mock.env);
  assert.equal(response.status, 202);
  assert.equal((await response.json()).status, "deleting");
  assert.ok(mock.calls.updates.some(x => x.sql.includes("SET status='deleting'")));
  assert.equal(mock.calls.updates.some(x => x.sql.includes("SET status='deleted'")), false);
});

test("owner deletion refuses to race an active cancellation archive", async () => {
  const mock = makeMediaManagementEnv({ archive: { id: "archive-a", status: "copying" } });
  const response = await managementRequest("/api/media/items/" + mediaId + "/delete", {
    body: { confirm: true }
  }, mock.env);
  assert.equal(response.status, 409);
  assert.deepEqual(mock.calls.deletes, []);
});
