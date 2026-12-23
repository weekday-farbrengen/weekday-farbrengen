import test from "node:test";
import assert from "node:assert/strict";
import { handleMediaUploadRoute } from "../src/media/uploads.js";

const itemId = "12345678-1234-4234-8234-123456789abc";

function makeEnv({ visibility = "public", range = null, alreadyCounted = false } = {}) {
  const calls = [];
  calls.viewBatches = [];
  const item = {
    object_key: "accounts/acct-1/items/" + itemId,
    display_name: "Weekday Farbrengen livestream",
    content_type: "video/mp4",
    size_bytes: 100
  };
  const env = {
    MEDIA_UPLOADS_ENABLED: "true",
    DB: {
      async batch(statements) {
        calls.viewBatches.push(statements);
        const changes = alreadyCounted ? 0 : 1;
        return [{ meta: { changes } }, { meta: { changes } }];
      },
      prepare(sql) {
        return {
          bind(...args) {
            return {
              sql,
              args,
              async first() {
                calls.push({ sql, args });
                if (sql.includes("visibility='public'") && visibility === "public") return item;
                return null;
              }
            };
          }
        };
      }
    },
    MEDIA_BUCKET: {
      async get(key, options) {
        calls.push({ key, options });
        return {
          body: new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1, 2, 3])); controller.close(); } }),
          size: 100,
          range,
          httpEtag: '"public-etag"'
        };
      },
      async head() { return { size: 100 }; }
    }
  };
  return { env, calls };
}

const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { "content-type": "application/json" }
});

test("public media endpoint streams only ready public items without account authentication", async () => {
  const { env, calls } = makeEnv();
  const response = await handleMediaUploadRoute({
    request: new Request("https://farbrengen.test/api/media/public/" + itemId + "/content"),
    env,
    json
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, max-age=3600");
  assert.equal(response.headers.get("content-type"), "video/mp4");
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.equal(response.headers.get("etag"), '"public-etag"');
  assert.equal(calls[0].sql.includes("visibility='public' AND status='ready'"), true);
  assert.equal(calls.viewBatches.length, 1, "a successful public GET records a view");
  assert.match(response.headers.get("set-cookie") || "", /^wf_public_media_viewer=[a-f0-9]{64};/);
  assert.match(response.headers.get("set-cookie") || "", /HttpOnly/);
  assert.match(response.headers.get("set-cookie") || "", /SameSite=Lax/);
});

test("private media items are not exposed through the public media endpoint", async () => {
  const { env } = makeEnv({ visibility: "private" });
  const response = await handleMediaUploadRoute({
    request: new Request("https://farbrengen.test/api/media/public/" + itemId + "/content"),
    env,
    json
  });
  assert.equal(response.status, 404);
});

test("public media endpoint supports byte ranges for browser seeking", async () => {
  const { env, calls } = makeEnv({ range: { offset: 10, length: 20 } });
  const response = await handleMediaUploadRoute({
    request: new Request("https://farbrengen.test/api/media/public/" + itemId + "/content", {
      headers: { Range: "bytes=10-29" }
    }),
    env,
    json
  });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("content-range"), "bytes 10-29/100");
  assert.equal(response.headers.get("content-length"), "20");
  const getCall = calls.find(call => call.key === "accounts/acct-1/items/" + itemId);
  assert.ok(getCall);
  assert.ok(getCall.options.range instanceof Headers);
});

test("public media HEAD requests return headers without a response body", async () => {
  const { env, calls } = makeEnv();
  const response = await handleMediaUploadRoute({
    request: new Request("https://farbrengen.test/api/media/public/" + itemId + "/content", { method: "HEAD" }),
    env,
    json
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-length"), "100");
  assert.equal(await response.text(), "");
  assert.equal(calls.viewBatches.length, 0, "HEAD requests do not count as views");
});

test("repeat public recording requests with the same viewer cookie do not increase the count again", async () => {
  const { env, calls } = makeEnv({ alreadyCounted: true });
  const response = await handleMediaUploadRoute({
    request: new Request("https://farbrengen.test/api/media/public/" + itemId + "/content", {
      headers: { Cookie: "wf_public_media_viewer=" + "a".repeat(64) }
    }),
    env,
    json
  });
  assert.equal(response.status, 200);
  assert.equal(calls.viewBatches.length, 1);
  assert.equal(response.headers.has("set-cookie"), false);
  assert.equal(calls.viewBatches[0][0].sql.startsWith("INSERT OR IGNORE"), true);
  assert.equal(calls.viewBatches[0][1].sql.includes("changes()=1"), true);
});
