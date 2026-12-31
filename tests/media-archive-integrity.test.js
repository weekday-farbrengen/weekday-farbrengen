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
