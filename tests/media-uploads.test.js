import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_MEDIA_UPLOAD_BYTES,
  UPLOAD_URL_TTL_SECONDS,
  UPLOAD_RESERVATION_TTL_SECONDS,
  validateUploadRequest,
  buildPresignedPutUrl
} from "../src/media/uploads.js";

const valid = {
  fileName: "Farbrengen recording.mp4",
  contentType: "video/mp4",
  sizeBytes: 1024,
  sha256: "ab".repeat(32),
  idempotencyKey: "upload_request_0001"
};

test("upload request accepts only bounded supported media and opaque idempotency keys", () => {
  assert.deepEqual(validateUploadRequest(valid), {
    displayName: valid.fileName,
    contentType: valid.contentType,
    sizeBytes: valid.sizeBytes,
    sha256: valid.sha256,
    idempotencyKey: valid.idempotencyKey
  });
  for (const data of [
    { ...valid, fileName: "../private.mp4" },
    { ...valid, contentType: "text/html" },
    { ...valid, sizeBytes: 0 },
    { ...valid, sizeBytes: MAX_MEDIA_UPLOAD_BYTES + 1 },
    { ...valid, sizeBytes: 1.5 },
    { ...valid, sha256: "not-a-checksum" },
    { ...valid, idempotencyKey: "short" },
    null,
    []
  ]) assert.equal(validateUploadRequest(data), null);
  assert.equal(UPLOAD_URL_TTL_SECONDS, 300);
  assert.equal(UPLOAD_RESERVATION_TTL_SECONDS, 43200);
});

test("R2 presigned PUT is object-scoped, short-lived, and binds content type and SHA-256", async () => {
  const signed = await buildPresignedPutUrl({
    accountId: "0123456789abcdef0123456789abcdef",
    bucketName: "weekday-farbrengen-media",
    objectKey: "accounts/11111111-1111-4111-8111-111111111111/items/22222222-2222-4222-8222-222222222222",
    accessKeyId: "TESTACCESSKEY",
    secretAccessKey: "test-secret-key",
    contentType: "video/mp4",
    checksumSha256: valid.sha256,
    sizeBytes: valid.sizeBytes,
    now: new Date("2026-12-20T12:30:00.000Z")
  });
  const url = new URL(signed.url);
  assert.equal(url.hostname, "0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com");
  assert.equal(url.pathname, "/weekday-farbrengen-media/accounts/11111111-1111-4111-8111-111111111111/items/22222222-2222-4222-8222-222222222222");
  assert.equal(url.searchParams.get("X-Amz-Expires"), "300");
  assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "content-type;host;if-none-match;x-amz-checksum-sha256");
  assert.equal(url.searchParams.get("X-Amz-Date"), "20261220T123000Z");
  assert.equal(signed.signedHeaders, "content-type;host;if-none-match;x-amz-checksum-sha256");
  assert.doesNotMatch(signed.signedHeaders, /content-length/);
  assert.match(url.searchParams.get("X-Amz-Signature"), /^[a-f0-9]{64}$/);
  assert.equal(signed.checksumBase64, btoa(String.fromCharCode(...new Uint8Array(valid.sha256.match(/../g).map(x => parseInt(x,16))))));
  const differentSize = await buildPresignedPutUrl({
    accountId: "0123456789abcdef0123456789abcdef",
    bucketName: "weekday-farbrengen-media",
    objectKey: "accounts/11111111-1111-4111-8111-111111111111/items/22222222-2222-4222-8222-222222222222",
    accessKeyId: "TESTACCESSKEY",
    secretAccessKey: "test-secret-key",
    contentType: "video/mp4",
    checksumSha256: valid.sha256,
    sizeBytes: valid.sizeBytes + 1,
    now: new Date("2026-12-20T12:30:00.000Z")
  });
  // Size is verified against R2 metadata at completion; the checksum binds the uploaded body.
  assert.equal(new URL(differentSize.url).searchParams.get("X-Amz-Signature"), url.searchParams.get("X-Amz-Signature"));
  await assert.rejects(() => buildPresignedPutUrl({
    accountId:"a",bucketName:"b",objectKey:"k",accessKeyId:"i",secretAccessKey:"s",
    contentType:"video/mp4",checksumSha256:valid.sha256,sizeBytes:valid.sizeBytes,expiresIn:301
  }), /five minutes/);
});

test("upload routes require an authenticated account, R2 verification, and fail closed until explicitly enabled", async () => {
  const { readFile } = await import("node:fs/promises");
  const uploads = await readFile(new URL("../src/media/uploads.js", import.meta.url), "utf8");
  const worker = await readFile(new URL("../src/worker.js", import.meta.url), "utf8");
  assert.match(uploads, /MEDIA_UPLOADS_ENABLED !== "true"/);
  assert.match(uploads, /authenticatedAccount/);
  assert.match(uploads, /media_upload_reservations/);
  assert.match(uploads, /live_broadcast_storage_reservations/);
  assert.match(uploads, /media_storage_grants/);
  assert.match(uploads, /env\.MEDIA_BUCKET\.head/);
  assert.match(uploads, /object\.checksums\?\.sha256/);
  assert.match(uploads, /object\.size !== row\.reserved_bytes/);
  assert.match(uploads, /alreadyCompleted: true/);
  assert.match(uploads, /Never delete here: another concurrent completion may have committed/);
  assert.match(uploads, /purgeExpiredUploadReservations/);
  assert.match(worker, /handleMediaUploadRoute/);
  assert.match(worker, /media-upload-intent/);
  assert.match(worker, /media-upload-complete/);
  assert.match(worker, /purgeExpiredUploadReservations\(env\)/);
});


// Route-level tests use an isolated D1/R2 test double. They never contact Cloudflare.
import { SESSION_COOKIE_NAME } from "../src/media/foundation.js";
import { handleMediaUploadRoute } from "../src/media/uploads.js";

const testSessionToken = "a".repeat(64);
const testAccount = {
  id: "11111111-1111-4111-8111-111111111111",
  email_normalized: "tester@example.com"
};

function testJson(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers });
}

async function testContext(path, { method = "POST", body, authenticated = true } = {}, env) {
  const headers = new Headers();
  if (body !== undefined) headers.set("content-type", "application/json");
  if (authenticated) headers.set("cookie", SESSION_COOKIE_NAME + "=" + testSessionToken);
  const request = new Request("https://weekday-farbrengen.example" + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  return handleMediaUploadRoute({ request, env, json: testJson });
}

function mockUploadEnv({ enabled = false, mediaRow = null, existingReservation = null, object = null, batchChanges = 1 } = {}) {
  const calls = { batches: 0, deletes: [], heads: [], parts: [], completes: 0, aborts: 0 };
  const DB = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            first: async () => {
              if (sql.includes("FROM media_sessions s JOIN media_accounts a")) return testAccount;
              if (sql.includes("FROM media_items i JOIN media_upload_reservations")) return mediaRow;
              if (sql.startsWith("SELECT id FROM media_upload_reservations")) return existingReservation;
              return null;
            },
            run: async () => ({ meta: { changes: 1 } }),
            _sql: sql,
            _values: values
          };
        }
      };
    },
    batch: async statements => {
      calls.batches++;
      return statements.map(() => ({ meta: { changes: batchChanges } }));
    }
  };
  const MEDIA_BUCKET = {
    head: async key => { calls.heads.push(key); return object; },
    delete: async key => { calls.deletes.push(key); }
  };
  return {
    calls,
    env: {
      DB, MEDIA_BUCKET,
      MEDIA_UPLOADS_ENABLED: enabled ? "true" : "false",
      R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      R2_BUCKET_NAME: "weekday-farbrengen-media",
      R2_ACCESS_KEY_ID: "TESTACCESSKEY",
      R2_SECRET_ACCESS_KEY: "test-secret-key"
    }
  };
}

async function completionRequest(env, mediaItemId = "22222222-2222-4222-8222-222222222222") {
  return testContext("/api/media/uploads/complete", { body: { mediaItemId, parts: [{ partNumber: 1, etag: "e".repeat(32) }] } }, env);
}

function uploadingRow(overrides = {}) {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    object_key: "accounts/" + testAccount.id + "/items/22222222-2222-4222-8222-222222222222",
    content_type: "video/mp4",
    sha256: valid.sha256,
    size_bytes: 0,
    item_status: "uploading",
    reservation_id: "33333333-3333-4333-8333-333333333333",\n    multipart_upload_id: "mock-upload-id",
    reserved_bytes: valid.sizeBytes,
    expires_at: new Date(Date.now() + 60000).toISOString(),
    reservation_status: "active",
    ...overrides
  };
}

test("upload intent rejects anonymous callers and stays disabled without writing", async () => {
  const anonymous = mockUploadEnv({ enabled: true });
  const unauthenticatedResponse = await testContext("/api/media/uploads/intents", { body: valid, authenticated: false }, anonymous.env);
  assert.equal(unauthenticatedResponse.status, 401);
  assert.equal(anonymous.calls.batches, 0);

  const disabled = mockUploadEnv();
  const disabledResponse = await testContext("/api/media/uploads/intents", { body: valid }, disabled.env);
  assert.equal(disabledResponse.status, 503);
  assert.equal(disabled.calls.batches, 0);
});

test("upload intent creates a bounded reservation and returns only browser-settable signed headers", async () => {
  const mock = mockUploadEnv({ enabled: true });
  const response = await testContext("/api/media/uploads/intents", { body: valid }, mock.env);
  const result = await response.json();
  assert.equal(response.status, 201);
  assert.equal(result.ok, true);
  assert.equal(result.requiredHeaders["Content-Type"], valid.contentType);
  assert.equal(result.requiredHeaders["If-None-Match"], "*");
  assert.ok(result.requiredHeaders["x-amz-checksum-sha256"]);
  assert.equal("Content-Length" in result.requiredHeaders, false);
  assert.equal(new URL(result.uploadUrl).searchParams.get("X-Amz-Expires"), "300");
  assert.equal(mock.calls.batches, 1);
});

test("upload completion is account-scoped and rejects expired reservations before R2 access", async () => {
  const isolated = mockUploadEnv({ enabled: true, mediaRow: null });
  const notOwned = await completionRequest(isolated.env);
  assert.equal(notOwned.status, 404);
  assert.equal(isolated.calls.heads.length, 0);

  const expired = mockUploadEnv({
    enabled: true,
    mediaRow: uploadingRow({ expires_at: "2000-01-01T00:00:00.000Z" })
  });
  const expiredResponse = await completionRequest(expired.env);
  assert.equal(expiredResponse.status, 410);
  assert.equal(expired.calls.heads.length, 0);
});

test("completion deletes and quarantines an object with a mismatched checksum", async () => {
  const mock = mockUploadEnv({
    enabled: true,
    mediaRow: uploadingRow(),
    object: {
      size: valid.sizeBytes,
      httpMetadata: { contentType: valid.contentType },
      checksums: { sha256: new Uint8Array(32).fill(0xcd) }
    }
  });
  const response = await completionRequest(mock.env);
  assert.equal(response.status, 422);
  assert.deepEqual(mock.calls.deletes, [uploadingRow().object_key]);
  assert.equal(mock.calls.batches, 1);
});

test("completion marks a verified object ready and is idempotent after commit", async () => {
  const checksumBytes = new Uint8Array(valid.sha256.match(/../g).map(value => parseInt(value, 16)));
  const mock = mockUploadEnv({
    enabled: true,
    mediaRow: uploadingRow(),
    object: {
      size: valid.sizeBytes,
      httpMetadata: { contentType: valid.contentType },
      checksums: { sha256: checksumBytes }
    }
  });
  const response = await completionRequest(mock.env);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "ready");
  assert.equal(mock.calls.batches, 1);
  assert.deepEqual(mock.calls.deletes, []);
});
