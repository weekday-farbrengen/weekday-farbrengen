import test from "node:test";
import assert from "node:assert/strict";
import { activeUploadsRemain, claimHostedStorageArchiveProcessingLease, cleanSupersededArchive, matchesVerifiedArchiveObject, processHostedStorageArchiveJobs, persistArchiveMultipartRetryCheckpoint, abortResumedArchiveMultipartOrKeepPending, recordFailure, releaseHostedStorageArchiveProcessingLease } from "../src/media/subscription-archive.js";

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
  const completedJob = calls.find(call => call.sql.includes("completed_at=COALESCE"));
  assert.ok(completedJob);
  assert.ok(completedJob.sql.includes("cleanup_claimed_until=NULL"));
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
  assert.ok(selection.sql.includes("status NOT IN ('superseded','blocked')"));
  assert.ok(selection.sql.includes("'blocked'"));
  assert.match(selection.sql, /status='blocked' AND \(last_error_code IN/);
  assert.match(selection.sql, /archive_copy_not_complete_by_day_90/);
  assert.match(selection.sql, /archive_verification_not_complete_by_day_90/);
  assert.match(selection.sql, /OR EXISTS \(SELECT 1 FROM media_storage_subscriptions newer/);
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
  assert.equal(calls.some(call => call.sql.includes("completed_at=COALESCE")), false,
    "the job must not be marked complete while R2 abort is unconfirmed");
  assert.equal(calls.length, 2, "the cleanup claim must be released after the graceful R2 abort failure");
  assert.match(calls[0].sql, /SET status='superseded'/);
  assert.ok(calls[1].sql.includes("SET cleanup_claimed_until=NULL"));
});


test("resubscription cleanup cannot claim an archive already in active-copy deletion", async () => {
  const calls = [];
  let bucketTouched = false;
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async run() {
                calls.push({ sql, args });
                return { meta: { changes: 0 } };
              },
              async all() {
                throw new Error("Cleanup must stop before reading archive objects when its claim loses.");
              }
            };
          }
        };
      }
    },
    MEDIA_BUCKET: {
      async head() { bucketTouched = true; return null; },
      async delete() { bucketTouched = true; }
    }
  };

  const result = await cleanSupersededArchive(
    env,
    { id: "job-deleting", account_id: "account-a", status: "deleting_active" },
    "2026-12-31T03:00:00.000Z"
  );

  assert.equal(result, false);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].sql.includes("status IN ('scheduled','copying','verifying','verified','blocked')"));
  assert.equal(bucketTouched, false);
});

test("an already-claimed active-copy deletion is resumed instead of superseded after resubscription", async () => {
  const calls = [];
  const job = {
    id: "job-deleting",
    account_id: "account-a",
    subscription_id: "subscription-old",
    grace_until: "2026-12-20T00:00:00.000Z",
    status: "deleting_active",
    cancellation_notice_at: "sent",
    day88_notice_at: "sent",
    day89_notice_at: "sent",
    day90_notice_at: "sent"
  };
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async run() {
                calls.push({ sql, args, method: "run" });
                return { meta: { changes: 1 } };
              },
              async first() {
                calls.push({ sql, args, method: "first" });
                if (sql.includes("SELECT COUNT(*) AS total")) return { total: 1, verified: 1 };
                if (sql.includes("SELECT status,cancellation_notice_at")) return {
                  status: "deleting_active",
                  cancellation_notice_at: "sent",
                  day88_notice_at: "sent",
                  day89_notice_at: "sent",
                  day90_notice_at: "sent"
                };
                if (sql.includes("SELECT COUNT(*) AS count FROM media_archive_objects")) return { count: 0 };
                throw new Error("Unexpected first query: " + sql);
              },
              async all() {
                calls.push({ sql, args, method: "all" });
                if (sql.includes("FROM media_archive_jobs")) return { results: [job] };
                if (sql.includes("FROM media_archive_objects") && sql.includes("status='verified'")) return { results: [] };
                throw new Error("Unexpected all query: " + sql);
              }
            };
          }
        };
      }
    },
    MEDIA_BUCKET: {}
  };

  const processed = await processHostedStorageArchiveJobs(env, {
    nowMs: Date.parse("2026-12-31T03:00:00.000Z")
  });

  assert.equal(processed, 1);
  assert.equal(calls.some(call =>
    call.sql.startsWith("SELECT status FROM media_storage_subscriptions") ||
    call.sql.startsWith("SELECT id,status FROM media_storage_subscriptions")), false,
    "the deleting_active claim must be resumed without switching into superseded cleanup");
  assert.ok(calls.some(call => call.sql.includes("SET status='completed'")));
});

test("a second active-copy deletion worker cannot enter while the deletion lease is held", async () => {
  const calls = [];
  let bucketTouched = false;
  const job = {
    id: "job-deleting-lease",
    account_id: "account-a",
    subscription_id: "subscription-old",
    grace_until: "2026-12-20T00:00:00.000Z",
    status: "deleting_active",
    cancellation_notice_at: "sent",
    day88_notice_at: "sent",
    day89_notice_at: "sent",
    day90_notice_at: "sent"
  };
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async run() {
                calls.push({ sql, args, method: "run" });
                return { meta: { changes: sql.includes("SET cleanup_claimed_until") ? 0 : 1 } };
              },
              async first() {
                calls.push({ sql, args, method: "first" });
                if (sql.includes("SELECT COUNT(*) AS total")) return { total: 1, verified: 1 };
                if (sql.includes("SELECT status,cancellation_notice_at")) return {
                  status: "deleting_active",
                  cancellation_notice_at: "sent",
                  day88_notice_at: "sent",
                  day89_notice_at: "sent",
                  day90_notice_at: "sent"
                };
                throw new Error("Unexpected first query: " + sql);
              },
              async all() {
                calls.push({ sql, args, method: "all" });
                if (sql.includes("FROM media_archive_jobs")) return { results: [job] };
                throw new Error("A worker without the deletion lease must not read archive objects.");
              }
            };
          }
        };
      }
    },
    MEDIA_BUCKET: {
      async head() { bucketTouched = true; return null; },
      async delete() { bucketTouched = true; }
    }
  };

  const processed = await processHostedStorageArchiveJobs(env, {
    nowMs: Date.parse("2026-12-31T03:00:00.000Z")
  });

  assert.equal(processed, 1);
  assert.ok(calls.some(call => call.sql.includes("status='deleting_active'") && call.sql.includes("cleanup_claimed_until")));
  assert.equal(calls.some(call => call.sql.includes("SELECT * FROM media_archive_objects")), false);
  assert.equal(bucketTouched, false);
});


test("archive copying continues after day 90 and sends a separate delay notice", async () => {
  const nowIso = "2026-12-31T03:00:00.000Z";
  const job = {
    id: "job-delayed-archive", account_id: "account-a", subscription_id: "subscription-old",
    grace_started_at: "2026-10-02T03:00:00.000Z", grace_until: "2026-12-31T03:00:00.000Z",
    status: "blocked", last_error_code: "archive_copy_not_complete_by_day_90",
    cancellation_notice_at: "sent", day88_notice_at: "sent",
    day89_notice_at: "sent", day90_notice_at: null, day90_delay_notice_at: null,
    cleanup_claimed_until: null
  };
  let leaseUntil = null;
  const emails = [];
  const calls = [];
  const env = {
    DB: {
      prepare(sql) {
        return { bind(...args) {
          return {
            async run() {
              calls.push({ sql, args });
              if (sql.startsWith("INSERT OR IGNORE INTO media_archive_jobs")) return { meta: { changes: 0 } };
              if (sql.includes("SET cleanup_claimed_until=?")) {
                leaseUntil = args[0]; return { meta: { changes: 1 } };
              }
              if (sql.includes("SET day90_delay_notice_at=?")) {
                job.day90_delay_notice_at = args[0]; return { meta: { changes: 1 } };
              }
              if (sql.includes("SET status=?,last_error_code=NULL")) {
                job.status = args[0]; job.last_error_code = null; return { meta: { changes: 1 } };
              }
              if (sql.includes("SET status='verifying'")) {
                job.status = "verifying"; return { meta: { changes: 1 } };
              }
              if (sql.includes("SET cleanup_claimed_until=NULL")) {
                leaseUntil = null; return { meta: { changes: 1 } };
              }
              throw new Error("Unexpected run query: " + sql);
            },
            async first() {
              if (sql.includes("SELECT status FROM media_storage_subscriptions")) return { status: "canceled" };
              if (sql.includes("SELECT id,status FROM media_storage_subscriptions")) return null;
              if (sql.includes("SELECT email_normalized FROM media_accounts")) return { email_normalized: "owner@example.com" };
              if (sql.includes("SELECT COUNT(*) AS count FROM media_archive_objects")) return { count: 0 };
              if (sql.startsWith("SELECT (SELECT COUNT(*) FROM media_upload_reservations")) return { count: 0 };
              throw new Error("Unexpected first query: " + sql);
            },
            async all() {
              if (sql.includes("FROM media_archive_jobs")) return { results: [job] };
              if (sql.includes("FROM media_items")) return { results: [] };
              if (sql.includes("FROM media_archive_objects")) return { results: [] };
              throw new Error("Unexpected all query: " + sql);
            }
          };
        }};
      }
    },
    MEDIA_BUCKET: {
      async head() { throw new Error("R2 should not be touched when no copy rows are pending."); },
      async delete() { throw new Error("R2 should not be touched when no copy rows are pending."); }
    }
  };
  const processed = await processHostedStorageArchiveJobs(env, {
    sendEmail: async (...args) => { emails.push(args); return true; },
    nowMs: Date.parse(nowIso)
  });
  assert.equal(processed, 1);
  assert.equal(job.status, "verifying", "the archive must continue rather than become blocked at day 90");
  assert.equal(job.day90_delay_notice_at, nowIso);
  assert.equal(leaseUntil, null);
  assert.equal(emails.length, 1);
  assert.match(emails[0][3], /grace period has ended/i);
  assert.match(emails[0][3], /will not remove active copies until every archive object passes verification/i);
  assert.equal(calls.some(call => call.sql.includes("SET status='blocked'")), false);
});

test("active-copy deletion resumes the next bounded batch after releasing its lease", async () => {
  const nowIso = "2026-12-31T03:00:00.000Z";
  const job = {
    id: "job-multi-batch",
    account_id: "account-a",
    subscription_id: "subscription-old",
    grace_until: "2026-12-20T00:00:00.000Z",
    status: "deleting_active",
    cancellation_notice_at: "sent",
    day88_notice_at: "sent",
    day89_notice_at: "sent",
    day90_notice_at: "sent"
  };
  const objects = Array.from({ length: 3 }, (_, index) => ({
    id: `archive-${index + 1}`,
    job_id: job.id,
    media_item_id: `media-${index + 1}`,
    source_object_key: `active/${index + 1}`,
    archive_object_key: `archive/${index + 1}`,
    size_bytes: 10,
    archive_etag: `etag-${index + 1}`,
    status: "verified"
  }));
  const activeKeys = new Set(objects.map(row => row.source_object_key));
  const deletedInOrder = [];
  let leaseUntil = null;
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async run() {
                if (sql.startsWith("INSERT OR IGNORE INTO media_archive_jobs")) {
                  return { meta: { changes: 0 } };
                }
                if (sql.includes("SET status='completed'")) {
                  job.status = "completed";
                  leaseUntil = null;
                  return { meta: { changes: 1 } };
                }
                if (sql.includes("SET cleanup_claimed_until=NULL")) {
                  if (leaseUntil !== args[2]) return { meta: { changes: 0 } };
                  leaseUntil = null;
                  return { meta: { changes: 1 } };
                }
                if (sql.includes("SET cleanup_claimed_until=?") && sql.includes("status='deleting_active'")) {
                  if (leaseUntil && leaseUntil > args[3]) return { meta: { changes: 0 } };
                  leaseUntil = args[0];
                  return { meta: { changes: 1 } };
                }
                if (sql.includes("SET status='deleted'")) {
                  const row = objects.find(item => item.id === args[1]);
                  row.status = "deleted";
                  deletedInOrder.push(row.id);
                  return { meta: { changes: 1 } };
                }
                throw new Error("Unexpected run query: " + sql);
              },
              async first() {
                if (sql.includes("SELECT COUNT(*) AS total")) {
                  return { total: objects.length, verified: objects.filter(row => ["verified", "deleted"].includes(row.status)).length };
                }
                if (sql.includes("SELECT status,cancellation_notice_at")) {
                  return {
                    status: job.status,
                    cancellation_notice_at: "sent",
                    day88_notice_at: "sent",
                    day89_notice_at: "sent",
                    day90_notice_at: "sent"
                  };
                }
                if (sql.includes("SELECT object_key FROM media_items")) {
                  const row = objects.find(item => item.media_item_id === args[0]);
                  return { object_key: row.archive_object_key };
                }
                if (sql.includes("SELECT COUNT(*) AS count FROM media_archive_objects")) {
                  return { count: objects.filter(row => row.status !== "deleted").length };
                }
                throw new Error("Unexpected first query: " + sql);
              },
              async all() {
                if (sql.includes("FROM media_archive_jobs")) return { results: [job] };
                if (sql.includes("FROM media_archive_objects") && sql.includes("status='verified'")) {
                  return { results: objects.filter(row => row.status === "verified").slice(0, args[1]) };
                }
                throw new Error("Unexpected all query: " + sql);
              }
            };
          }
        };
      }
    },
    MEDIA_BUCKET: {
      async head(key) {
        if (key.startsWith("archive/")) {
          const row = objects.find(item => item.archive_object_key === key);
          return { size: 10, etag: row.archive_etag };
        }
        return activeKeys.has(key) ? { size: 10 } : null;
      },
      async delete(key) {
        activeKeys.delete(key);
      }
    }
  };

  const firstProcessed = await processHostedStorageArchiveJobs(env, { nowMs: Date.parse(nowIso) });
  assert.equal(firstProcessed, 1);
  assert.deepEqual(deletedInOrder, ["archive-1", "archive-2"]);
  assert.equal(job.status, "deleting_active", "the first bounded batch must leave the job resumable");
  assert.equal(leaseUntil, null, "a normally completed partial batch must release its lease");

  const secondProcessed = await processHostedStorageArchiveJobs(env, { nowMs: Date.parse(nowIso) + 60_000 });
  assert.equal(secondProcessed, 1);
  assert.deepEqual(deletedInOrder, ["archive-1", "archive-2", "archive-3"]);
  assert.equal(job.status, "completed");
  assert.equal(leaseUntil, null);
});

test("active-copy deletion retries its D1 checkpoint after R2 confirms the source is gone", async () => {
  const job = {
    id: "job-checkpoint-retry", account_id: "account-a", status: "deleting_active",
    grace_until: "2026-12-20T00:00:00.000Z",
    cancellation_notice_at: "sent", day88_notice_at: "sent", day89_notice_at: "sent", day90_notice_at: "sent"
  };
  const row = {
    id: "archive-checkpoint", job_id: job.id, media_item_id: "media-checkpoint",
    source_object_key: "active/checkpoint", archive_object_key: "archive/checkpoint",
    size_bytes: 10, archive_etag: "archive-etag", status: "verified"
  };
  let sourceExists = true;
  let objectStatus = "verified";
  let leaseUntil = null;
  let failCheckpointOnce = true;
  const env = {
    DB: {
      prepare(sql) {
        return { bind(...args) {
          return {
            async run() {
              if (sql.startsWith("INSERT OR IGNORE INTO media_archive_jobs")) {
                return { meta: { changes: 0 } };
              }
              if (sql.includes("SET cleanup_claimed_until=?") && sql.includes("status='deleting_active'")) {
                if (leaseUntil && leaseUntil > args[3]) return { meta: { changes: 0 } };
                leaseUntil = args[0]; return { meta: { changes: 1 } };
              }
              if (sql.includes("SET cleanup_claimed_until=NULL")) {
                if (leaseUntil !== args[2]) return { meta: { changes: 0 } };
                leaseUntil = null; return { meta: { changes: 1 } };
              }
              if (sql.includes("SET status='deleted'")) {
                if (failCheckpointOnce) { failCheckpointOnce = false; throw new Error("temporary D1 checkpoint failure"); }
                objectStatus = "deleted"; return { meta: { changes: 1 } };
              }
              if (sql.includes("SET status='completed'")) {
                job.status = "completed"; leaseUntil = null; return { meta: { changes: 1 } };
              }
              throw new Error("Unexpected run query: " + sql);
            },
            async first() {
              if (sql.includes("SELECT COUNT(*) AS total")) return { total: 1, verified: 1 };
              if (sql.includes("SELECT status,cancellation_notice_at")) return {
                status: job.status, cancellation_notice_at: "sent", day88_notice_at: "sent",
                day89_notice_at: "sent", day90_notice_at: "sent"
              };
              if (sql.includes("SELECT object_key FROM media_items")) return { object_key: row.archive_object_key };
              if (sql.includes("SELECT COUNT(*) AS count FROM media_archive_objects")) return { count: objectStatus === "deleted" ? 0 : 1 };
              throw new Error("Unexpected first query: " + sql);
            },
            async all() {
              if (sql.includes("FROM media_archive_jobs")) return { results: [job] };
              if (sql.includes("FROM media_archive_objects") && sql.includes("status='verified'")) {
                return { results: objectStatus === "verified" ? [row] : [] };
              }
              throw new Error("Unexpected all query: " + sql);
            }
          };
        }};
      }
    },
    MEDIA_BUCKET: {
      async head(key) {
        if (key === row.archive_object_key) return { size: 10, etag: row.archive_etag };
        return sourceExists ? { size: 10 } : null;
      },
      async delete(key) { if (key === row.source_object_key) sourceExists = false; }
    }
  };

  const first = await processHostedStorageArchiveJobs(env, { nowMs: Date.parse("2026-12-31T03:00:00.000Z") });
  assert.equal(first, 1);
  assert.equal(sourceExists, false);
  assert.equal(objectStatus, "verified", "failed D1 checkpoint must leave the archive row retryable");
  assert.equal(job.status, "deleting_active");
  assert.equal(leaseUntil, null, "checkpoint retry must release the lease");

  const second = await processHostedStorageArchiveJobs(env, { nowMs: Date.parse("2026-12-31T03:01:00.000Z") });
  assert.equal(second, 1);
  assert.equal(objectStatus, "deleted");
  assert.equal(job.status, "completed");
});

test("a live superseded-archive cleanup lease prevents a second worker from touching R2", async () => {
  const calls = [];
  let bucketTouched = false;
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async run() {
                calls.push({ sql, args });
                return { meta: { changes: 0 } };
              },
              async all() {
                throw new Error("A worker without the cleanup lease must not read archive objects.");
              }
            };
          }
        };
      }
    },
    MEDIA_BUCKET: {
      async head() { bucketTouched = true; return null; },
      async delete() { bucketTouched = true; }
    }
  };

  const result = await cleanSupersededArchive(
    env,
    { id: "job-lease-held", account_id: "account-a", status: "superseded" },
    "2026-12-31T03:00:00.000Z"
  );

  assert.equal(result, false);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].sql.includes("cleanup_claimed_until IS NULL OR cleanup_claimed_until<=?"));
  assert.equal(bucketTouched, false);
});


test("archive copy and verification work has one shared expiring lease across Workers", async () => {
  let leaseUntil = null;
  let status = "copying";
  const writes = [];
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async run() {
                writes.push({ sql, args });
                if (sql.includes("SET cleanup_claimed_until=?")) {
                  const nowIso = args[4];
                  if (status !== args[3] || (leaseUntil && leaseUntil > nowIso)) {
                    return { meta: { changes: 0 } };
                  }
                  leaseUntil = args[0];
                  return { meta: { changes: 1 } };
                }
                if (sql.includes("SET cleanup_claimed_until=NULL")) {
                  if (leaseUntil !== args[2]) return { meta: { changes: 0 } };
                  leaseUntil = null;
                  return { meta: { changes: 1 } };
                }
                return { meta: { changes: 1 } };
              }
            };
          }
        };
      }
    }
  };
  const job = { id: "job-copy", status: "copying" };
  const nowIso = "2026-12-31T03:00:00.000Z";

  const firstLease = await claimHostedStorageArchiveProcessingLease(env, job, nowIso);
  const competingLease = await claimHostedStorageArchiveProcessingLease(env, job, nowIso);
  assert.equal(firstLease, "2026-12-31T03:20:00.000Z");
  assert.equal(competingLease, null, "a concurrent scheduled Worker must not enter the same copy job");
  assert.equal(leaseUntil, firstLease);

  assert.equal(await releaseHostedStorageArchiveProcessingLease(env, job.id, firstLease, nowIso), true);
  const nextRunLease = await claimHostedStorageArchiveProcessingLease(env, job, nowIso);
  assert.equal(nextRunLease, firstLease, "a normally completed batch must release work for the next scheduled run");
  assert.equal(writes.filter(write => write.sql.includes("SET cleanup_claimed_until=?")).length, 3);
});


test("a failed abort of a resumed archive multipart upload leaves its durable checkpoint pending", async () => {
  let abortAttempts = 0;
  const env = {
    MEDIA_BUCKET: {
      resumeMultipartUpload(key, uploadId) {
        assert.equal(key, "archives/account-a/item-a");
        assert.equal(uploadId, "already-persisted-upload-id");
        return {
          async abort() {
            abortAttempts++;
            throw new Error("R2 temporarily unavailable");
          }
        };
      }
    }
  };
  const keptPending = await abortResumedArchiveMultipartOrKeepPending(
    env,
    { id: "archive-job" },
    {
      id: "archive-object",
      archive_object_key: "archives/account-a/item-a",
      archive_upload_id: "already-persisted-upload-id"
    }
  );
  assert.equal(keptPending, false);
  assert.equal(abortAttempts, 1);
});

test("a successful abort of a resumed archive multipart upload permits normal failure handling", async () => {
  let abortAttempts = 0;
  const env = {
    MEDIA_BUCKET: {
      resumeMultipartUpload() {
        return { async abort() { abortAttempts++; } };
      }
    }
  };
  const aborted = await abortResumedArchiveMultipartOrKeepPending(
    env,
    { id: "archive-job" },
    { id: "archive-object", archive_object_key: "archives/account-a/item-a",
      archive_upload_id: "already-persisted-upload-id" }
  );
  assert.equal(aborted, true);
  assert.equal(abortAttempts, 1);
});

test("failed archive multipart abort persists its upload ID for the next scheduled retry", async () => {
  const calls = [];
  const uploadId = "new-r2-upload-id";
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async run() {
                calls.push({ sql, args, method: "run" });
                return { meta: { changes: 1 } };
              },
              async first() {
                calls.push({ sql, args, method: "first" });
                return { archive_upload_id: uploadId };
              }
            };
          }
        };
      }
    }
  };
  const persisted = await persistArchiveMultipartRetryCheckpoint(
    env,
    { id: "archive-job" },
    { id: "archive-object" },
    { uploadId }
  );
  assert.equal(persisted, true);
  assert.equal(calls.length, 1, "a confirmed D1 write does not need a follow-up read");
  assert.ok(calls[0].sql.includes("SET archive_upload_id=?"));
  assert.deepEqual(calls[0].args, [
    uploadId, "archive_multipart_abort_pending", "archive-object", "archive-job"
  ]);
});

test("a confirmed archive multipart checkpoint survives a transient read-path outage", async () => {
  let reads = 0;
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind() {
            return {
              async run() {
                assert.ok(sql.includes("SET archive_upload_id=?"));
                return { meta: { changes: 1 } };
              },
              async first() {
                reads++;
                throw new Error("D1 read path temporarily unavailable");
              }
            };
          }
        };
      }
    }
  };
  const persisted = await persistArchiveMultipartRetryCheckpoint(
    env,
    { id: "archive-job" },
    { id: "archive-object" },
    { uploadId: "confirmed-upload-id" }
  );
  assert.equal(persisted, true);
  assert.equal(reads, 0, "a successful write acknowledgement is sufficient confirmation");
});

test("archive multipart checkpoint retries transient D1 failures before giving up", async () => {
  let attempts = 0;
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind() {
            return {
              async run() {
                attempts++;
                if (attempts < 3) throw new Error("D1 temporarily unavailable");
                assert.ok(sql.includes("SET archive_upload_id=?"));
                return { meta: { changes: 1 } };
              }
            };
          }
        };
      }
    }
  };
  const persisted = await persistArchiveMultipartRetryCheckpoint(
    env,
    { id: "archive-job" },
    { id: "archive-object" },
    { uploadId: "retryable-upload-id" }
  );
  assert.equal(persisted, true);
  assert.equal(attempts, 3);
});

test("archive multipart retry remains blocked when the upload ID cannot be checkpointed", async () => {
  const env = {
    DB: {
      prepare() {
        return {
          bind() {
            return {
              async run() { throw new Error("D1 unavailable"); },
              async first() { return null; }
            };
          }
        };
      }
    }
  };
  const persisted = await persistArchiveMultipartRetryCheckpoint(
    env,
    { id: "archive-job" },
    { id: "archive-object" },
    { uploadId: "unpersisted-upload-id" }
  );
  assert.equal(persisted, false);
});


test("archive failure restores the original library pointer before deleting a failed archive copy", async () => {
  const sourceKey = "accounts/account-a/items/item-a";
  const archiveKey = "archives/hosted-media/account-a/job-a/item-a";
  const calls = [];
  const bucketCalls = [];
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async first() {
                assert.match(sql, /SELECT object_key FROM media_items/);
                return { object_key: archiveKey };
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
        if (key === sourceKey) return { size: 8000000, etag: "source-etag" };
        if (key === archiveKey) return { size: 8000000, etag: "archive-etag" };
        return null;
      },
      async delete(key) {
        bucketCalls.push({ operation: "delete", key, pointerRestored: calls.some(call =>
          call.sql.includes("UPDATE media_items SET object_key=?") && call.args[0] === sourceKey) });
      }
    }
  };

  await recordFailure(env, { id: "job-a", account_id: "account-a" }, {
    id: "archive-object-a",
    media_item_id: "item-a",
    source_object_key: sourceKey,
    archive_object_key: archiveKey,
    size_bytes: 8000000,
    source_etag: "source-etag",
    status: "verified"
  }, "active_object_delete_failed");

  const pointerRestore = calls.find(call => call.sql.includes("UPDATE media_items SET object_key=?"));
  assert.ok(pointerRestore);
  assert.equal(pointerRestore.args[0], sourceKey);
  assert.equal(bucketCalls.length, 1);
  assert.equal(bucketCalls[0].key, archiveKey);
  assert.equal(bucketCalls[0].pointerRestored, true,
    "the archive must not be deleted until the library pointer is restored");
  assert.ok(calls.some(call => call.sql.includes("SET status='blocked'")));
});

test("archive failure preserves the archive when the original source cannot be confirmed intact", async () => {
  const sourceKey = "accounts/account-a/items/item-a";
  const archiveKey = "archives/hosted-media/account-a/job-a/item-a";
  const calls = [];
  const bucketCalls = [];
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind() {
            return {
              async first() { return { object_key: archiveKey }; },
              async run() {
                calls.push(sql);
                return { meta: { changes: 1 } };
              }
            };
          }
        };
      }
    },
    MEDIA_BUCKET: {
      async head(key) {
        if (key === sourceKey) return { size: 7000000, etag: "unexpected-source-etag" };
        if (key === archiveKey) return { size: 8000000, etag: "archive-etag" };
        return null;
      },
      async delete(key) { bucketCalls.push(key); }
    }
  };

  await recordFailure(env, { id: "job-a", account_id: "account-a" }, {
    id: "archive-object-a",
    media_item_id: "item-a",
    source_object_key: sourceKey,
    archive_object_key: archiveKey,
    size_bytes: 8000000,
    source_etag: "source-etag",
    status: "verified"
  }, "active_object_delete_failed");

  assert.equal(calls.some(sql => sql.includes("UPDATE media_items SET object_key=?")), false);
  assert.deepEqual(bucketCalls, [],
    "retain the archive because the existing source cannot safely replace it");
  assert.ok(calls.some(sql => sql.includes("SET status='blocked'")));
});