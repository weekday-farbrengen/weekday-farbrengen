import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_MEDIA_UPLOAD_BYTES, MULTIPART_PART_BYTES, UPLOAD_RESERVATION_TTL_SECONDS,
  validateUploadRequest, handleMediaUploadRoute
} from "../src/media/uploads.js";
import { SESSION_COOKIE_NAME } from "../src/media/foundation.js";

const valid = { fileName: "Farbrengen recording.mp4", contentType: "video/mp4", sizeBytes: 1024, idempotencyKey: "upload_request_0001" };
const token = "a".repeat(64);
const account = { id: "11111111-1111-4111-8111-111111111111", email_normalized: "tester@example.com" };
const itemId = "22222222-2222-4222-8222-222222222222";
const objectKey = "accounts/" + account.id + "/items/" + itemId;
function json(data, status = 200) { return new Response(JSON.stringify(data), { status }); }
function row(overrides = {}) {
  return { id: itemId, object_key: objectKey, content_type: "video/mp4", sha256: null, size_bytes: 0,
    item_status: "uploading", reservation_id: "33333333-3333-4333-8333-333333333333",
    reserved_bytes: valid.sizeBytes, expires_at: new Date(Date.now() + 60000).toISOString(),
    reservation_status: "active", multipart_upload_id: "mock-upload-id", ...overrides };
}
function mockEnv({ enabled = true, mediaRow = row(), object = { size: 1024, httpMetadata: { contentType: "video/mp4" } }, headSequence = null, batchChanges = 1 } = {}) {
  const calls = { batches: 0, batchStatements: [], prepared: [], events: [], deletes: [], heads: [], partNumbers: [], completed: 0, aborted: 0, created: 0 };
  const DB = {
    prepare(sql) {
      return { bind(...values) { const statement = { sql, values }; calls.prepared.push(statement); return {
        sql, values,
        first: async () => {
          if (sql.includes("FROM media_sessions s JOIN media_accounts a")) return account;
          if (sql.includes("FROM media_items i JOIN media_upload_reservations")) return mediaRow;
          if (sql.startsWith("SELECT id FROM media_upload_reservations")) return null;
          return null;
        },
        run: async () => ({ meta: { changes: 1 } })
      }; } };
    },
    batch: async statements => { calls.batches++; calls.events.push("quota-reservation-batch"); calls.batchStatements = statements; return statements.map(() => ({ meta: { changes: batchChanges } })); }
  };
  const MEDIA_BUCKET = {
    createMultipartUpload: async key => { calls.created++; calls.events.push("r2-multipart-create"); return { key, uploadId: "mock-upload-id", abort: async () => { calls.aborted++; } }; },
    resumeMultipartUpload: (key, uploadId) => ({
      uploadPart: async (number, body) => {
        calls.partNumbers.push(number);
        const reader = body.getReader(); let bytes = 0;
        while (true) { const { done, value } = await reader.read(); if (done) break; bytes += value.byteLength; }
        return { partNumber: number, etag: "e".repeat(32), size: bytes };
      },
      complete: async parts => { calls.completed++; },
      abort: async () => { calls.aborted++; }
    }),
    head: async key => { calls.heads.push(key); return headSequence ? headSequence.shift() : object; },
    get: async key => ({ body: new Blob([new Uint8Array(1024)]).stream() }),
    delete: async key => { calls.deletes.push(key); }
  };
  return { calls, env: { DB, MEDIA_BUCKET, MEDIA_UPLOADS_ENABLED: enabled ? "true" : "false" } };
}
async function context(path, env, { method = "POST", body = {}, authenticated = true } = {}) {
  const headers = new Headers({ "content-type": "application/json" });
  if (authenticated) headers.set("cookie", SESSION_COOKIE_NAME + "=" + token);
  const request = new Request("https://example.test" + path, { method, headers, body: method === "GET" ? undefined : JSON.stringify(body) });
  return handleMediaUploadRoute({ request, env, json });
}

test("10 GB cap, multipart chunk sizing, and upload validation are bounded", () => {
  assert.equal(MAX_MEDIA_UPLOAD_BYTES, 10_000_000_000);
  assert.equal(MULTIPART_PART_BYTES, 32 * 1024 * 1024);
  assert.equal(UPLOAD_RESERVATION_TTL_SECONDS, 12 * 60 * 60);
  assert.ok(validateUploadRequest(valid));
  assert.ok(validateUploadRequest({ ...valid, sizeBytes: MAX_MEDIA_UPLOAD_BYTES }));
  assert.equal(validateUploadRequest({ ...valid, sizeBytes: MAX_MEDIA_UPLOAD_BYTES + 1 }), null);
  assert.equal(validateUploadRequest({ ...valid, contentType: "text/html" }), null);
});

test("upload intent requires authentication and remains disabled until explicitly enabled", async () => {
  const anonymous=mockEnv();
  const unauthenticated=await context("/api/media/uploads/intents",anonymous.env,{body:valid,authenticated:false});
  assert.equal(unauthenticated.status,401);
  assert.equal(anonymous.calls.batches,0);
  const disabled=mockEnv({enabled:false});
  const unavailable=await context("/api/media/uploads/intents",disabled.env,{body:valid});
  assert.equal(unavailable.status,503);
  assert.equal(disabled.calls.batches,0);
});

test("insufficient full-file quota rejects the intent before R2 multipart creation", async () => {
  const mock=mockEnv({mediaRow:null,batchChanges:0});
  const oversizedForQuota={...valid,sizeBytes:2147483649};
  const response=await context("/api/media/uploads/intents",mock.env,{body:oversizedForQuota});
  assert.equal(response.status,409);
  assert.equal(mock.calls.created,0);
  assert.equal(mock.calls.batches,1);
});

test("an authenticated account cannot upload parts for another account's item", async () => {
  const mock=mockEnv({mediaRow:null});
  const headers=new Headers({cookie:SESSION_COOKIE_NAME+"="+token,"content-length":"1024"});
  const request=new Request("https://example.test/api/media/uploads/"+itemId+"/parts/1",{method:"PUT",headers,body:new Uint8Array(1024)});
  const response=await handleMediaUploadRoute({request,env:mock.env,json});
  assert.equal(response.status,404);
  assert.deepEqual(mock.calls.partNumbers,[]);
});

test("upload intent creates a quota-reserved R2 multipart upload", async () => {
  const mock = mockEnv({ mediaRow: null });
  const response = await context("/api/media/uploads/intents", mock.env, { body: valid });
  const result = await response.json();
  assert.equal(response.status, 201);
  assert.equal(result.partSizeBytes, MULTIPART_PART_BYTES);
  assert.equal(result.partCount, 1);
  assert.equal(mock.calls.created, 1);
  assert.equal(mock.calls.batches, 1);
  const itemInsert=mock.calls.batchStatements[0];
  const reservationInsert=mock.calls.batchStatements[1];
  assert.ok(itemInsert.sql.includes("2147483648"));
  assert.ok(itemInsert.sql.includes("SUM(reserved_bytes)"));
  assert.equal(itemInsert.values[8],valid.sizeBytes);
  assert.equal(reservationInsert.values[4],valid.sizeBytes);
  assert.ok(reservationInsert.sql.includes("reserved_bytes"));
  assert.deepEqual(mock.calls.events,["quota-reservation-batch","r2-multipart-create"]);
  assert.equal(mock.calls.created,1,"R2 multipart creation occurs only after the full-size quota reservation batch");
});

test("completion is idempotent after the item and reservation are ready", async () => {
  const mock=mockEnv({mediaRow:row({item_status:"ready",reservation_status:"completed",size_bytes:1024})});
  const response=await context("/api/media/uploads/complete",mock.env,{body:{mediaItemId:itemId,parts:[{partNumber:1,etag:"e".repeat(32)}]}});
  assert.equal(response.status,200);
  assert.equal((await response.json()).alreadyCompleted,true);
  assert.equal(mock.calls.heads.length,0);
});

test("part upload is authenticated, account-scoped, and enforces exact bytes", async () => {
  const mock = mockEnv();
  const headers = new Headers({ cookie: SESSION_COOKIE_NAME + "=" + token, "content-length": "1024" });
  const request = new Request("https://example.test/api/media/uploads/" + itemId + "/parts/1", { method: "PUT", headers, body: new Uint8Array(1024) });
  const response = await handleMediaUploadRoute({ request, env: mock.env, json });
  assert.equal(response.status, 200);
  assert.deepEqual(mock.calls.partNumbers, [1]);
  const badHeaders = new Headers({ cookie: SESSION_COOKIE_NAME + "=" + token, "content-length": "1023" });
  const bad = new Request("https://example.test/api/media/uploads/" + itemId + "/parts/1", { method: "PUT", headers: badHeaders, body: new Uint8Array(1023) });
  const rejected = await handleMediaUploadRoute({ request: bad, env: mock.env, json });
  assert.equal(rejected.status, 411);
});

test("completion rejects missing parts and expired reservations before storage access", async () => {
  const missing = mockEnv();
  const noParts = await context("/api/media/uploads/complete", missing.env, { body: { mediaItemId: itemId, parts: [] } });
  assert.equal(noParts.status, 400);
  const expired = mockEnv({ mediaRow: row({ expires_at: "2000-01-01T00:00:00.000Z" }) });
  const response = await context("/api/media/uploads/complete", expired.env, { body: { mediaItemId: itemId, parts: [{ partNumber: 1, etag: "e".repeat(32) }] } });
  assert.equal(response.status, 410);
  assert.equal(expired.calls.heads.length, 0);
});

test("completion computes a server-side SHA-256 and finalizes only verified objects", async () => {
  const mock = mockEnv({ headSequence: [null, { size: 1024, httpMetadata: { contentType: "video/mp4" } }] });
  const response = await context("/api/media/uploads/complete", mock.env, { body: { mediaItemId: itemId, parts: [{ partNumber: 1, etag: "e".repeat(32) }] } });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "ready");
  assert.equal(mock.calls.heads.length, 2);
  assert.equal(mock.calls.completed, 1);
  const finalization=mock.calls.prepared.find(statement=>statement.sql.includes("UPDATE media_items SET size_bytes"));
  assert.ok(finalization.sql.includes("EXISTS(SELECT 1 FROM media_upload_reservations"));
  assert.deepEqual(mock.calls.deletes, []);
});

test("checksum mismatch quarantines and deletes the completed object", async () => {
  const mock = mockEnv({ mediaRow: row({ sha256: "ab".repeat(32) }), headSequence: [null, { size: 1024, httpMetadata: { contentType: "video/mp4" } }] });
  const response = await context("/api/media/uploads/complete", mock.env, { body: { mediaItemId: itemId, parts: [{ partNumber: 1, etag: "e".repeat(32) }] } });
  assert.equal(response.status, 422);
  assert.deepEqual(mock.calls.deletes, [objectKey]);
});
