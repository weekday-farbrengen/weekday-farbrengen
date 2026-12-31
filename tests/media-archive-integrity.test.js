import test from "node:test";
import assert from "node:assert/strict";
import { activeUploadsRemain, cleanSupersededArchive, matchesVerifiedArchiveObject, processHostedStorageArchiveJobs } from "../src/media/subscription-archive.js";

const row = { size_bytes: 8_000_000, archive_etag: "verified-etag-123" };

test("active-copy deletion requires the archive object to retain its verified size and ETag", () => {
  assert.equal(matchesVerifiedArchiveObject(row, { size: 8_000_000, etag: "verified-etag-123" }), true);
  assert.equal(matchesVerifiedArchiveObject(row, { size: 8_000_001, etag: "verified-etag-123" }), false);
  assert.equal(matchesVerifiedArchiveObject(row, { size: 8_000_000, etag: "changed-etag-456" }), false);
  assert.equal(matchesVerifiedArchiveObject(row, null), false);
});

test("active-copy deletion fails closed when the verified archive has no stored ETag", () => {
  assert.equal(matchesVerifiedArchiveObject({ size_bytes: 8_000_000, archive_etag: null }, { size: 8_000_000, etag: "etag" }), false);
  assert.equal(matchesVerifiedArchiveObject({ size_bytes: 8_000_000 }, { size: 8_000_000 }), false);
});


test("resubscription restores the source pointer when its superseded archive object is missing", async () => {
  const sourceKey = "accounts/account-a/items/item-a";
  const archiveKey = "archives/hosted-media/account-a/job-a/item-a";
  const mediaItemId = "item-a";
  const calls = [];
  const archiveRow = {
    id: "archive-object-a",
    job_id: "job-a",
    media_item_id: mediaItemId,
    source_object_key: sourceKey,
    archive_object_key: archiveKey,
    archive_upload_id: null,
    size_bytes: 8000000,
    source_etag: "source-etag",
    status: "verified",
    current_object_key: archiveKey
  };
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async all() {
                if (sql.includes("SELECT o.*,i.object_key AS current_object_key")) {
                  return { results: [archiveRow] };
                }
                return { results: [] };
              },
              async run() {
                calls.push({ sql, args });
                return { meta: { changes: 1 } };
              }
            };
          }
        };
      }
    },
    MEDIA_BUCKET: {
      async head(key) {
        return key === sourceKey ? { size: 8000000, etag: "source-etag" } : null;
      },
      async delete() {
        throw new Error("The existing source must not be deleted.");
      }
    }
  };

  const result = await cleanSupersededArchive(
    env,
    { id: "job-a", account_id: "account-a" },
    "2026-12-24T03:00:00.000Z"
  );

  assert.equal(result, true);
  const pointerRestore = calls.find(call => call.sql.includes("UPDATE media_items SET object_key=?"));
  assert.ok(pointerRestore);
  assert.deepEqual(pointerRestore.args.slice(0, 4), [
    sourceKey, "2026-12-24T03:00:00.000Z", mediaItemId, "account-a"
  ]);
  assert.ok(calls.some(call => call.sql.includes("UPDATE media_archive_objects SET archive_upload_id=NULL")));
  const completedJob = calls.find(call => call.sql.includes("UPDATE media_archive_jobs SET status='superseded'"));
  assert.ok(completedJob);
  assert.match(completedJob.sql, /completed_at=COALESCE\(completed_at,\?\)/);
});


test("archive work waits for active livestream reservations and unfinished media items", async () => {
  const queries = [];
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async first() {
                queries.push({ sql, args });
                return { count: 1 };
              }
            };
          }
        };
      }
    }
  };
  const active = await activeUploadsRemain(env, "account-a", "2026-12-24T03:00:00.000Z");
  assert.equal(active, true);
  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /FROM live_broadcast_storage_reservations WHERE account_id=\? AND status='active'/);
  assert.match(queries[0].sql, /FROM media_items WHERE account_id=\? AND status='uploading'/);
  assert.deepEqual(queries[0].args, [
    "account-a", "2026-12-24T03:00:00.000Z", "account-a", "account-a"
  ]);
});

test("archive work proceeds when no upload or livestream import remains active", async () => {
  const env = {
    DB: {
      prepare() {
        return {
          bind() {
            return { async first() { return { count: 0 }; } };
          }
        };
      }
    }
  };
  assert.equal(await activeUploadsRemain(env, "account-a", "2026-12-24T03:00:00.000Z"), false);
});

test("completed superseded archive jobs are not selected for repeated cleanup", async () => {
  const queries = [];
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async run() {
                queries.push({ sql, args, method: "run" });
                return { meta: { changes: 1 } };
              },
              async all() {
                queries.push({ sql, args, method: "all" });
                return { results: [] };
              }
            };
          }
        };
      }
    },
    MEDIA_BUCKET: {}
  };
  const processed = await processHostedStorageArchiveJobs(env, { nowMs: Date.parse("2026-12-24T03:00:00.000Z") });
  assert.equal(processed, 0);
  const selection = queries.find(query => query.method === "all" && query.sql.includes("FROM media_archive_jobs"));
  assert.ok(selection);
  assert.match(selection.sql, /status='superseded' AND completed_at IS NULL/);
  assert.match(selection.sql, /status<>'superseded'/);
});

test("resubscription cleanup never points to an archive that no longer matches its verified ETag", async () => {
  const sourceKey = "accounts/account-a/items/item-a";
  const archiveKey = "archives/hosted-media/account-a/job-a/item-a";
  const calls = [];
  const archiveRow = {
    id: "archive-object-a",
    job_id: "job-a",
    media_item_id: "item-a",
    source_object_key: sourceKey,
    archive_object_key: archiveKey,
    archive_upload_id: null,
    archive_etag: "verified-etag",
    size_bytes: 8000000,
    status: "verified",
    current_object_key: sourceKey
  };
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async all() {
                return sql.includes("SELECT o.*,i.object_key AS current_object_key")
                  ? { results: [archiveRow] }
                  : { results: [] };
              },
              async first() {
                return sql.includes("SELECT object_key FROM media_items")
                  ? { object_key: sourceKey }
                  : null;
              },
              async run() {
                calls.push({ sql, args });
                return { meta: { changes: 1 } };
              }
            };
          }
        };
      }
    },
    MEDIA_BUCKET: {
      async head(key) {
        return key === archiveKey ? { size: 8000000, etag: "changed-etag" } : null;
      },
      async delete() {
        throw new Error("An unverified archive must not be deleted as the only copy.");
      }
    }
  };

  const result = await cleanSupersededArchive(
    env,
    { id: "job-a", account_id: "account-a" },
    "2026-12-24T03:00:00.000Z"
  );

  assert.equal(result, false);
  assert.equal(calls.some(call => call.sql.includes("UPDATE media_items SET object_key=?")), false);
  assert.ok(calls.some(call => call.sql.includes("UPDATE media_archive_objects SET status='failed'")));
  assert.ok(calls.some(call => call.sql.includes("UPDATE media_archive_jobs SET status='blocked'")));
});


test("resubscription cleanup retains the multipart ID and retries when R2 abort fails", async () => {
  const sourceKey = "accounts/account-a/items/item-a";
  const archiveKey = "archives/hosted-media/account-a/job-a/item-a";
  const uploadId = "archive-upload-pending";
  const calls = [];
  const archiveRow = {
    id: "archive-object-pending",
    job_id: "job-pending",
    media_item_id: "item-a",
    source_object_key: sourceKey,
    archive_object_key: archiveKey,
    archive_upload_id: uploadId,
    size_bytes: 8000000,
    status: "copying",
    current_object_key: sourceKey
  };
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async all() {
                return sql.includes("SELECT o.*,i.object_key AS current_object_key")
                  ? { results: [archiveRow] }
                  : { results: [] };
              },
              async run() {
                calls.push({ sql, args });
                return { meta: { changes: 1 } };
              }
            };
          }
        };
      }
    },
    MEDIA_BUCKET: {
      async head(key) {
        return key === sourceKey ? { size: 8000000, etag: "source-etag" } : null;
      },
      resumeMultipartUpload(key, id) {
        assert.equal(key, archiveKey);
        assert.equal(id, uploadId);
        return { async abort() { throw new Error("R2 temporarily unavailable"); } };
      }
    }
  };

  const result = await cleanSupersededArchive(
    env,
    { id: "job-pending", account_id: "account-a" },
    "2026-12-31T03:00:00.000Z"
  );

  assert.equal(result, false);
  assert.equal(calls.some(call => call.sql.includes("SET archive_upload_id=NULL")), false,
    "the upload ID must remain available for the next scheduled retry");
  assert.equal(calls.some(call => call.sql.includes("UPDATE media_archive_jobs SET status='superseded'")), false,
    "the job must not be marked complete while R2 abort is unconfirmed");
  assert.deepEqual(calls, [], "no D1 cleanup state is committed when R2 abort fails");
});
