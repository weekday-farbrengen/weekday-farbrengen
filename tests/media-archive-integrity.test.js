import test from "node:test";
import assert from "node:assert/strict";
import { cleanSupersededArchive, matchesVerifiedArchiveObject } from "../src/media/subscription-archive.js";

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
  assert.ok(calls.some(call => call.sql.includes("UPDATE media_archive_jobs SET status='superseded'")));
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
