import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  MAX_MEDIA_UPLOAD_BYTES, MULTIPART_PART_BYTES, UPLOAD_RESERVATION_TTL_SECONDS,
  validateUploadRequest, handleMediaUploadRoute, purgeExpiredUploadReservations
} from "../src/media/uploads.js";
import { SESSION_COOKIE_NAME } from "../src/media/foundation.js";

const valid = { fileName: "Farbrengen recording.mp4", contentType: "video/mp4", sizeBytes: 1024, idempotencyKey: "upload_request_0001" };
const token = "a".repeat(64);
const account = { id: "11111111-1111-4111-8111-111111111111", email_normalized: "tester@example.com" };
const itemId = "22222222-2222-4222-8222-222222222222";
const reservationId = "33333333-3333-4333-8333-333333333333";
const objectKey = "accounts/" + account.id + "/items/" + itemId;
const etag = "e".repeat(32);
const digest = "a".repeat(64);
function json(data, status = 200, headers = {}) { return new Response(JSON.stringify(data), { status, headers }); }
function row(overrides = {}) {
  return { id: itemId, media_item_id: itemId, account_id: account.id, object_key: objectKey, content_type: "video/mp4", sha256: null, size_bytes: 0,
    item_status: "uploading", reservation_id: reservationId,
    reserved_bytes: valid.sizeBytes, expires_at: new Date(Date.now() + 60000).toISOString(),
    reservation_status: "active", cancel_requested_at: null, multipart_upload_id: "mock-upload-id", ...overrides };
}
function part(overrides = {}) {
  return { part_number: 1, size_bytes: valid.sizeBytes, sha256: digest, etag, ...overrides };
}
function mockEnv({ enabled = true, mediaRow = row(), object = { size: 1024, httpMetadata: { contentType: "video/mp4" } },
  headSequence = null, batchChanges = 1, uploadedParts = [], billingState = null, accountPartRateCount = 1,
  multipartPersistFailures = 0, abortFails = false } = {}) {
  const calls = { batches: 0, batchStatements: [], prepared: [], events: [], deletes: [], heads: [],
    partNumbers: [], completed: 0, aborted: 0, created: 0, parts: uploadedParts, partInsertValues: null,
    accountRateLimit: null, multipartCheckpointAttempts: 0, multipartUploadIdPersisted: false };
  const DB = {
    prepare(sql) {
      return { bind(...values) { const statement = { sql, values }; calls.prepared.push(statement); return {
        sql, values,
        first: async () => {
          if (sql.includes("FROM media_sessions s JOIN media_accounts a")) return account;
          if (sql.includes("INSERT INTO api_rate_limits")) {
            calls.accountRateLimit = { key: values[0], window: values[1] };
            return { count: accountPartRateCount };
          }
          if (sql.startsWith("SELECT status FROM media_storage_subscriptions")) return billingState;
          if (sql.startsWith("SELECT status,cancel_requested_at FROM media_upload_reservations")) return { status: "active", cancel_requested_at: null };
          if (sql.includes("FROM media_items i JOIN media_upload_reservations")) return mediaRow;
          if (sql.startsWith("SELECT id FROM media_upload_reservations")) return null;
          return null;
        },
        all: async () => ({ results: calls.parts.slice().sort((a,b) => a.part_number-b.part_number) }),
        run: async () => {
          if (sql.startsWith("UPDATE media_upload_reservations SET multipart_upload_id")) {
            calls.multipartCheckpointAttempts++;
            if (multipartPersistFailures > 0) {
              multipartPersistFailures--;
              throw new Error("D1 temporarily unavailable");
            }
            calls.multipartUploadIdPersisted = true;
          }
          if (sql.includes("INSERT INTO media_upload_parts")) {
            calls.partInsertValues = values;
            const record = { part_number: values[4], size_bytes: values[5], sha256: values[6], etag: values[7] };
            const existing = calls.parts.findIndex(p => p.part_number === record.part_number);
            if (existing >= 0) calls.parts[existing] = record;
            else calls.parts.push(record);
          }
          return { meta: { changes: 1 } };
        }
      }; } };
    },
    batch: async statements => { calls.batches++; calls.events.push("quota-reservation-batch"); calls.batchStatements = statements; return statements.map(() => ({ meta: { changes: batchChanges } })); }
  };
  const MEDIA_BUCKET = {
    createMultipartUpload: async key => { calls.created++; calls.events.push("r2-multipart-create"); return { key, uploadId: "mock-upload-id", abort: async () => {
      calls.aborted++;
      if (abortFails) throw new Error("R2 temporarily unavailable");
    } }; },
    resumeMultipartUpload: (key, uploadId) => ({
      uploadPart: async (number, body) => {
        calls.partNumbers.push(number);
        const bytes = body instanceof ArrayBuffer ? body.byteLength : body.byteLength;
        return { partNumber: number, etag, size: bytes };
      },
      complete: async parts => { calls.completed++; calls.completedParts = parts; },
      abort: async () => { calls.aborted++; }
    }),
    head: async key => { calls.heads.push(key); return headSequence ? headSequence.shift() : object; },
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
  assert.equal(validateUploadRequest({ ...valid, sha256: digest }), null, "client-supplied whole-file hashes are not accepted for the part-manifest format");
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

test("new uploads are blocked as soon as subscription cancellation is pending", async () => {
  const mock = mockEnv({ billingState: { status: "cancel_pending" } });
  const response = await context("/api/media/uploads/intents", mock.env, { body: valid });
  assert.equal(response.status, 402);
  assert.match((await response.json()).error, /billing is not active/i);
  assert.equal(mock.calls.batches, 0, "no upload reservation or media item may be created");
  assert.equal(mock.calls.created, 0, "no R2 multipart upload may be started");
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

test("an in-flight upload part is aborted when subscription cancellation becomes pending", async () => {
  const mock = mockEnv({ billingState: { status: "cancel_pending" } });
  const headers = new Headers({
    cookie: SESSION_COOKIE_NAME + "=" + token,
    "content-length": String(valid.sizeBytes)
  });
  const request = new Request("https://example.test/api/media/uploads/" + itemId + "/parts/1", {
    method: "PUT", headers, body: new Uint8Array(valid.sizeBytes)
  });
  const response = await handleMediaUploadRoute({ request, env: mock.env, json });
  assert.equal(response.status, 402);
  assert.equal(mock.calls.partNumbers.length, 0, "no additional multipart part may be uploaded");
  assert.equal(mock.calls.aborted, 1, "the existing multipart session is aborted");
  assert.deepEqual(mock.calls.deletes, [objectKey], "any uncommitted assembled object is removed");
});

test("an in-flight upload cannot be completed after subscription cancellation becomes pending", async () => {
  const mock = mockEnv({ billingState: { status: "cancel_pending" }, uploadedParts: [part()] });
  const response = await context("/api/media/uploads/complete", mock.env, { body: { mediaItemId: itemId } });
  assert.equal(response.status, 402);
  assert.equal(mock.calls.completed, 0, "R2 multipart completion must not run");
  assert.equal(mock.calls.aborted, 1, "the existing multipart session is aborted");
  assert.deepEqual(mock.calls.deletes, [objectKey], "any uncommitted assembled object is removed");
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
  assert.ok(itemInsert.sql.includes("2000000000"));
  assert.ok(itemInsert.sql.includes("SUM(reserved_bytes)"));
  assert.equal(itemInsert.values[8],valid.sizeBytes);
  assert.equal(reservationInsert.values[4],valid.sizeBytes);
  assert.ok(reservationInsert.sql.includes("reserved_bytes"));
  assert.deepEqual(mock.calls.events,["quota-reservation-batch","r2-multipart-create"]);
  assert.equal(mock.calls.created,1,"R2 multipart creation occurs only after the full-size quota reservation batch");
});

test("completion is idempotent after the item and reservation are ready", async () => {
  const mock=mockEnv({mediaRow:row({item_status:"ready",reservation_status:"completed",size_bytes:1024})});
  const response=await context("/api/media/uploads/complete",mock.env,{body:{mediaItemId:itemId}});
  assert.equal(response.status,200);
  assert.equal((await response.json()).alreadyCompleted,true);
  assert.equal(mock.calls.heads.length,0);
});

test("upload initialization retries its durable multipart checkpoint when the first D1 write and R2 abort fail", async () => {
  const mock = mockEnv({ mediaRow: null, multipartPersistFailures: 1, abortFails: true });
  const response = await context("/api/media/uploads/intents", mock.env, { body: valid });
  assert.equal(response.status, 503);
  assert.equal(mock.calls.created, 1);
  assert.equal(mock.calls.aborted, 1);
  assert.equal(mock.calls.multipartCheckpointAttempts, 2,
    "the retry after the initial failed checkpoint must persist the upload ID");
  assert.equal(mock.calls.multipartUploadIdPersisted, true,
    "scheduled cleanup can now resume the failed abort using the durable upload ID");
});

test("part upload is authenticated, account-scoped, size-checked, hashed, and persisted server-side", async () => {
  const mock = mockEnv();
  const headers = new Headers({ cookie: SESSION_COOKIE_NAME + "=" + token, "content-length": "1024" });
  const request = new Request("https://example.test/api/media/uploads/" + itemId + "/parts/1", { method: "PUT", headers, body: new Uint8Array(1024) });
  const response = await handleMediaUploadRoute({ request, env: mock.env, json });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(mock.calls.partNumbers, [1]);
  assert.equal(result.part.partNumber, 1);
  assert.match(result.part.sha256, /^[a-f0-9]{64}$/);
  assert.equal(result.part.sha256, createHash("sha256").update(Buffer.alloc(1024)).digest("hex"));
  assert.equal(mock.calls.parts.length, 1);
  assert.equal(mock.calls.parts[0].sha256, result.part.sha256);
  assert.equal(mock.calls.parts[0].etag, etag);
  assert.equal(mock.calls.partInsertValues[1], reservationId);
  const badHeaders = new Headers({ cookie: SESSION_COOKIE_NAME + "=" + token, "content-length": "1023" });
  const bad = new Request("https://example.test/api/media/uploads/" + itemId + "/parts/1", { method: "PUT", headers: badHeaders, body: new Uint8Array(1023) });
  const rejected = await handleMediaUploadRoute({ request: bad, env: mock.env, json });
  assert.equal(rejected.status, 411);
});

test("multipart part requests have an authenticated account-level rate limit across IPs", async () => {
  const mock = mockEnv({ accountPartRateCount: 401 });
  const headers = new Headers({ cookie: SESSION_COOKIE_NAME + "=" + token, "content-length": "1024" });
  const request = new Request("https://example.test/api/media/uploads/" + itemId + "/parts/1", {
    method: "PUT", headers, body: new Uint8Array(1024)
  });
  const response = await handleMediaUploadRoute({ request, env: mock.env, json });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "60");
  assert.equal(mock.calls.partNumbers.length, 0, "R2 must not receive a part after the account limit is reached");
  assert.equal(mock.calls.accountRateLimit.key.length, 64, "the D1 rate-limit key is a hash, not a raw account ID");
});

test("completion rejects missing or incorrect-sized server-recorded parts before storage access", async () => {
  const missing = mockEnv();
  const noParts = await context("/api/media/uploads/complete", missing.env, { body: { mediaItemId: itemId } });
  assert.equal(noParts.status, 400);
  const wrongSize = mockEnv({ uploadedParts: [part({ size_bytes: 1023 })] });
  const response = await context("/api/media/uploads/complete", wrongSize.env, { body: { mediaItemId: itemId } });
  assert.equal(response.status, 400);
  assert.equal(wrongSize.calls.heads.length, 0);
});

test("completion uses the server-recorded manifest and does not re-read the full object", async () => {
  const mock = mockEnv({ uploadedParts: [part()], headSequence: [null, { size: 1024, httpMetadata: { contentType: "video/mp4" } }] });
  const response = await context("/api/media/uploads/complete", mock.env, { body: { mediaItemId: itemId, parts: [{ partNumber: 1, etag: "forged-client-etag" }] } });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "ready");
  assert.equal(mock.calls.heads.length, 2);
  assert.equal(mock.calls.completed, 1);
  assert.deepEqual(mock.calls.completedParts, [{ partNumber: 1, etag }]);
  const finalization=mock.calls.prepared.find(statement=>statement.sql.includes("UPDATE media_items SET size_bytes"));
  assert.ok(finalization.sql.includes("checksum_type='sha256-part-manifest-v1'"));
  assert.ok(finalization.sql.includes("EXISTS(SELECT 1 FROM media_upload_reservations"));
  assert.match(finalization.values[1], /^[a-f0-9]{64}$/);
  assert.deepEqual(mock.calls.deletes, []);
});

test("completed object with the wrong size or content type is quarantined", async () => {
  const mock = mockEnv({ uploadedParts: [part()], headSequence: [null, { size: 1023, httpMetadata: { contentType: "video/mp4" } }] });
  const response = await context("/api/media/uploads/complete", mock.env, { body: { mediaItemId: itemId } });
  assert.equal(response.status, 422);
  assert.deepEqual(mock.calls.deletes, [objectKey]);
});


test("expiry cleanup removes an assembled but uncommitted object when multipart abort reports it is already complete", async () => {
  const calls = { deleted: [], batches: [], heads: 0 };
  const expired = { reservation_id: reservationId, account_id: account.id, media_item_id: itemId,
    multipart_upload_id: "already-completed-upload", object_key: objectKey, reservation_status: "active", expires_at: new Date(Date.now()-1000).toISOString() };
  const env = {
    DB: {
      prepare(sql) {
        return { sql, bind(...values) { return {
          sql, values,
          all: async () => ({ results: [expired] }),
          run: async () => ({ meta: { changes: 1 } })
        }; } };
      },
      batch: async statements => { calls.batches.push(statements); return statements.map(() => ({ meta: { changes: 1 } })); }
    },
    MEDIA_BUCKET: {
      resumeMultipartUpload: () => ({ abort: async () => { throw new Error("NoSuchUpload: multipart upload is already complete"); } }),
      head: async key => { calls.heads++; assert.equal(key, objectKey); return { size: 1024 }; },
      delete: async key => { calls.deleted.push(key); }
    }
  };
  const cleaned = await purgeExpiredUploadReservations(env);
  assert.equal(cleaned, 1);
  assert.equal(calls.heads, 1);
  assert.deepEqual(calls.deleted, [objectKey]);
  assert.equal(calls.batches.length, 1);
  assert.ok(calls.batches[0].some(statement => statement.sql.includes("SET status=?") && statement.values[0] === "expired"));
  assert.ok(calls.batches[0].some(statement => statement.sql.includes("DELETE FROM media_upload_parts")));
});

test("expiry cleanup keeps the reservation canceling when abort fails and no assembled object exists", async () => {
  const calls = { batches: 0, deleted: [] };
  const expired = { reservation_id: reservationId, account_id: account.id, media_item_id: itemId,
    multipart_upload_id: "still-open-upload", object_key: objectKey, reservation_status: "active", expires_at: new Date(Date.now()-1000).toISOString() };
  const env = {
    DB: {
      prepare() { return { bind() { return { all: async () => ({ results: [expired] }), run: async () => ({ meta: { changes: 1 } }) }; } }; },
      batch: async statements => { calls.batches++; return statements.map(() => ({ meta: { changes: 1 } })); }
    },
    MEDIA_BUCKET: {
      resumeMultipartUpload: () => ({ abort: async () => { throw new Error("temporary storage failure"); } }),
      head: async () => null,
      delete: async key => { calls.deleted.push(key); }
    }
  };
  const cleaned = await purgeExpiredUploadReservations(env);
  assert.equal(cleaned, 1);
  assert.equal(calls.batches, 0);
  assert.deepEqual(calls.deleted, []);
});

test("active multipart recovery is account-scoped and returns only verified part hashes", async () => {
  const upload = {
    media_item_id: itemId, display_name: valid.fileName, content_type: valid.contentType,
    reservation_id: reservationId, reserved_bytes: valid.sizeBytes,
    expires_at: new Date(Date.now() + 60000).toISOString(), created_at: new Date().toISOString()
  };
  const env = {
    MEDIA_UPLOADS_ENABLED: "true",
    MEDIA_BUCKET: {},
    DB: {
      prepare(sql) {
        return { bind() { return {
          first: async () => sql.includes("FROM media_sessions s JOIN media_accounts a") ? account : null,
          all: async () => sql.includes("FROM media_items i JOIN media_upload_reservations")
            ? { results: [upload] }
            : { results: [{ part_number: 1, size_bytes: valid.sizeBytes, sha256: digest, etag }] }
        }; } };
      }
    }
  };
  const headers = new Headers({ cookie: SESSION_COOKIE_NAME + "=" + token });
  const request = new Request("https://example.test/api/media/uploads/active", { method: "GET", headers });
  const response = await handleMediaUploadRoute({ request, env, json });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.uploads.length, 1);
  assert.equal(result.uploads[0].mediaItemId, itemId);
  assert.equal(result.uploads[0].completedParts.length, 1);
  assert.equal(result.uploads[0].completedParts[0].sha256, digest);
  assert.equal("etag" in result.uploads[0].completedParts[0], false);
});

test("active multipart recovery requires an authenticated account", async () => {
  const mock = mockEnv();
  const request = new Request("https://example.test/api/media/uploads/active", { method: "GET" });
  const response = await handleMediaUploadRoute({ request, env: mock.env, json });
  assert.equal(response.status, 401);
});

test("upload cancellation aborts storage, quarantines the item, releases quota, and clears part records", async () => {
  const mock=mockEnv({headSequence:[null],uploadedParts:[part()]});
  const response=await context("/api/media/uploads/"+itemId+"/cancel",mock.env,{body:{}});
  assert.equal(response.status,200);
  assert.equal((await response.json()).status,"cancelled");
  assert.equal(mock.calls.aborted,1);
  assert.deepEqual(mock.calls.deletes,[]);
  const reservationUpdate=mock.calls.prepared.find(statement=>statement.sql.includes("SET cancel_requested_at=?"));
  assert.ok(reservationUpdate);
  const [itemUpdate,reservationFinish,audit,partsDelete]=mock.calls.batchStatements;
  assert.ok(itemUpdate.sql.includes("status='quarantined'"));
  assert.equal(reservationFinish.values[0],"cancelled");
  assert.equal(audit.values[3],"upload.canceled");
  assert.ok(partsDelete.sql.includes("DELETE FROM media_upload_parts"));
});

test("upload cancellation removes an assembled but uncommitted object after an abort race", async () => {
  const mock=mockEnv({headSequence:[{size:1024,httpMetadata:{contentType:"video/mp4"}}]});
  const response=await context("/api/media/uploads/"+itemId+"/cancel",mock.env,{body:{}});
  assert.equal(response.status,200);
  assert.deepEqual(mock.calls.deletes,[objectKey]);
});

test("upload cancellation remains pending and keeps its reservation when abort fails and no object exists", async () => {
  const mock=mockEnv({headSequence:[null]});
  mock.env.MEDIA_BUCKET.resumeMultipartUpload=()=>({abort:async()=>{throw new Error("temporary storage error")}});
  const response=await context("/api/media/uploads/"+itemId+"/cancel",mock.env,{body:{}});
  assert.equal(response.status,202);
  assert.equal((await response.json()).status,"canceling");
  assert.equal(mock.calls.batches,0);
  assert.ok(mock.calls.prepared.some(statement=>statement.sql.includes("SET cancel_requested_at=?")));
});

test("upload cancellation cannot delete a recording that has already completed", async () => {
  const mock=mockEnv({mediaRow:row({item_status:"ready",reservation_status:"completed",size_bytes:1024})});
  const response=await context("/api/media/uploads/"+itemId+"/cancel",mock.env,{body:{}});
  assert.equal(response.status,409);
  assert.equal(mock.calls.aborted,0);
  assert.deepEqual(mock.calls.deletes,[]);
  assert.equal(mock.calls.batches,0);
});

test("upload cancellation is authenticated and account-scoped", async () => {
  const anonymous=mockEnv();
  const unauthenticated=await context("/api/media/uploads/"+itemId+"/cancel",anonymous.env,{body:{},authenticated:false});
  assert.equal(unauthenticated.status,401);
  const otherAccount=mockEnv({mediaRow:null});
  const missing=await context("/api/media/uploads/"+itemId+"/cancel",otherAccount.env,{body:{}});
  assert.equal(missing.status,404);
  assert.equal(otherAccount.calls.aborted,0);
});

test("quota reservation SQL continues counting canceling uploads", async () => {
  const mock=mockEnv({mediaRow:null});
  await context("/api/media/uploads/intents",mock.env,{body:valid});
  const insert=mock.calls.batchStatements[0];
  assert.ok(insert.sql.includes("cancel_requested_at IS NOT NULL"));
});

test("canceling cleanup does not release quota when multipart initialization has not persisted its R2 upload ID", async () => {
  const calls={batches:0,heads:0};
  const pending={reservation_id:reservationId,account_id:account.id,media_item_id:itemId,
    multipart_upload_id:null,object_key:objectKey,reservation_status:"active",cancel_requested_at:new Date().toISOString(),
    expires_at:new Date(Date.now()+60000).toISOString()};
  const env={
    DB:{
      prepare(){return{bind(){return{
        all:async()=>({results:[pending]}),
        run:async()=>({meta:{changes:1}})
      }}}},
      batch:async statements=>{calls.batches++;return statements.map(()=>({meta:{changes:1}}))}
    },
    MEDIA_BUCKET:{head:async()=>{calls.heads++;return null},delete:async()=>{}}
  };
  const processed=await purgeExpiredUploadReservations(env);
  assert.equal(processed,1);
  assert.equal(calls.batches,0);
  assert.equal(calls.heads,0);
});

test("canceling cleanup can finish after R2 confirms the multipart upload is already gone", async () => {
  const calls={batches:0,deleted:[]};
  const pending={reservation_id:reservationId,account_id:account.id,media_item_id:itemId,
    multipart_upload_id:"already-aborted-upload",object_key:objectKey,reservation_status:"active",cancel_requested_at:new Date().toISOString(),
    expires_at:new Date(Date.now()+60000).toISOString()};
  const env={
    DB:{
      prepare(){return{bind(){return{all:async()=>({results:[pending]})}}}},
      batch:async statements=>{calls.batches++;return statements.map(()=>({meta:{changes:1}}))}
    },
    MEDIA_BUCKET:{
      resumeMultipartUpload:()=>({abort:async()=>{throw new Error("NoSuchUpload: upload not found")}}),
      head:async()=>null,
      delete:async key=>{calls.deleted.push(key)}
    }
  };
  const processed=await purgeExpiredUploadReservations(env);
  assert.equal(processed,1);
  assert.equal(calls.batches,1);
  assert.deepEqual(calls.deleted,[]);
});