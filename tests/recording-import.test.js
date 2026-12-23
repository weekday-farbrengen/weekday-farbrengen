import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { importMuxRecordingToR2 } from "../src/livestream/recording-import.js";

const broadcastId = "12345678-1234-4234-8234-123456789abc";
const accountId = "acct-1";
const assetId = "mux-asset-123456";
const liveStreamId = "mux-live-123456";
const nowMs = Date.parse("2026-12-22T04:00:00.000Z");
const fileBytes = new Uint8Array([0, 1, 2, 3, 4, 5, 250, 251]);
const sha256 = createHash("sha256").update(fileBytes).digest("hex");

function fixedLengthStreamFactory() {
  const stream = new TransformStream();
  return { readable: stream.readable, writable: stream.writable };
}

function makeHarness({ recordingChoice = "private", reservedBytes = 1024, resizeChanges = 1, linkChanges = 1, reservationCompleteChanges = [1], assetLiveStreamId = liveStreamId, assetPassthrough = broadcastId, masterHost = "mezzanine.mux.com", redirectResponse = false, statusOnHead = null } = {}) {
  const broadcast = {
    id: broadcastId,
    account_id: accountId,
    recording_choice: recordingChoice,
    status: "ending",
    started_at: "2026-12-22T03:00:00.000Z",
    ended_at: "2026-12-22T04:00:00.000Z",
    mux_live_stream_id: liveStreamId,
    mux_asset_id: assetId,
    mux_asset_cleanup_status: "pending",
    recording_media_item_id: null,
    recording_import_status: "importing"
  };
  const reservation = {
    reserved_bytes: reservedBytes,
    status: "active",
    expires_at: "2026-12-22T05:00:00.000Z",
    actual_bytes: null
  };
  const reservationResults = [...reservationCompleteChanges];
  let mediaItem = null;
  const dbCalls = [];
  const DB = {
    prepare(sql) {
      return {
        sql,
        args: [],
        bind(...args) { this.args = args; return this; },
        async first() {
          dbCalls.push({ sql, args: this.args, method: "first" });
          if (sql.includes("FROM live_broadcasts WHERE id=?")) return broadcast;
          if (sql.includes("FROM live_broadcast_storage_reservations")) return reservation;
          if (sql.includes("FROM media_items WHERE id=?")) return mediaItem;
          return null;
        },
        async run() {
          dbCalls.push({ sql, args: this.args, method: "run" });
          if (sql.includes("SET expires_at=?")) reservation.expires_at = this.args[0];
          if (sql.includes("SET reserved_bytes=?")) {
            if (resizeChanges) reservation.reserved_bytes = this.args[0];
            return { meta: { changes: resizeChanges } };
          }
          if (sql.includes("SET recording_media_item_id=COALESCE")) {
            if (linkChanges !== 1 || broadcast.status !== "ending" ||
                (broadcast.recording_media_item_id && broadcast.recording_media_item_id !== this.args[0])) {
              return { meta: { changes: 0 } };
            }
            broadcast.recording_media_item_id = this.args[0];
            broadcast.mux_asset_id = this.args[1] || broadcast.mux_asset_id;
          }
          if (sql.includes("UPDATE media_items SET size_bytes")) {
            Object.assign(mediaItem, {
              size_bytes: this.args[0],
              sha256: this.args[1],
              visibility: this.args[2],
              status: "ready"
            });
          }
          if (sql.includes("SET status='released'")) {
            if (reservation.status === "active") reservation.status = "released";
            return { meta: { changes: 1 } };
          }
          if (sql.includes("SET status='completed',actual_bytes")) {
            const changes = reservationResults.length ? reservationResults.shift() : 1;
            if (changes === 1) {
              reservation.status = "completed";
              reservation.actual_bytes = this.args[0];
            }
            return { meta: { changes } };
          }
          if (sql.includes("SET status='ended',recording_import_status='ready'")) {
            broadcast.status = "ended";
            broadcast.recording_import_status = "ready";
            broadcast.recording_media_item_id = this.args[1];
          }
          if (sql.includes("UPDATE media_items SET visibility=?")) mediaItem.visibility = this.args[0];
          if (sql.includes("INSERT INTO media_items")) {
            mediaItem = {
              id: this.args[0], account_id: this.args[1], object_key: this.args[2],
              display_name: this.args[3], status: "uploading", visibility: "private",
              size_bytes: 0, sha256: null
            };
          }
          if (sql.includes("mux_asset_cleanup_status='deleted'")) broadcast.mux_asset_cleanup_status = "deleted";
          return { meta: { changes: 1 } };
        }
      };
    },
    async batch(statements) {
      const results = [];
      for (const statement of statements) {
        const { sql, args } = statement;
        dbCalls.push({ sql, args, method: "batch" });
        let changes = 0;
        if (sql.includes("SET status='completed',actual_bytes")) {
          const configured = reservationResults.length ? reservationResults.shift() : 1;
          const validReservation = reservation.status === "active" ||
            (reservation.status === "completed" && reservation.actual_bytes === args[0]);
          if (configured === 1 && broadcast.status === "ending" && validReservation &&
              args[0] <= reservation.reserved_bytes) {
            reservation.status = "completed";
            reservation.actual_bytes = args[0];
            changes = 1;
          }
        } else if (sql.includes("UPDATE media_items SET size_bytes")) {
          if (broadcast.status === "ending" && mediaItem &&
              (mediaItem.status === "uploading" || mediaItem.status === "ready")) {
            Object.assign(mediaItem, {
              size_bytes: args[0], sha256: args[1], visibility: "private",
              status: "ready"
            });
            changes = 1;
          }
        } else if (sql.includes("SET status='ended',recording_import_status='ready'")) {
          if (broadcast.status === "ending" && reservation.status === "completed" &&
              reservation.actual_bytes === args[13] && mediaItem?.status === "ready") {
            broadcast.status = "ended";
            broadcast.recording_import_status = "ready";
            broadcast.recording_media_item_id = args[1];
            changes = 1;
          }
        } else if (sql.includes("UPDATE media_items SET visibility=?")) {
          if (broadcast.status === "ended" && broadcast.recording_import_status === "ready" && mediaItem?.status === "ready") {
            mediaItem.visibility = args[0];
            changes = 1;
          }
        } else if (sql.includes("INSERT INTO media_items")) {
          mediaItem = {
            id: args[0], account_id: args[1], object_key: args[2],
            display_name: args[3], status: "uploading", visibility: "private",
            size_bytes: 0, sha256: null
          };
          changes = 1;
        } else if (sql.includes("SET recording_media_item_id=COALESCE")) {
          broadcast.recording_media_item_id = args[0];
          changes = 1;
        }
        results.push({ meta: { changes } });
      }
      return results;
    }
  };

  const objects = new Map();
  const MEDIA_BUCKET = {
    async put(key, readable) {
      const reader = readable.getReader();
      const chunks = [];
      let size = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value);
        size += value.byteLength;
      }
      objects.set(key, new Uint8Array(Buffer.concat(chunks.map(chunk => Buffer.from(chunk)))));
      return { size, etag: "r2-etag" };
    },
    async head(key) {
      const bytes = objects.get(key);
      if (bytes && statusOnHead) broadcast.status = statusOnHead;
      return bytes ? { size: bytes.length } : null;
    },
    async delete(key) { objects.delete(key); }
  };

  const env = {
    DB,
    MEDIA_BUCKET,
    MEDIA_UPLOADS_ENABLED: "true",
    MUX_TOKEN_ID: "mux-test-id",
    MUX_TOKEN_SECRET: "mux-test-secret"
  };
  const fetchCalls = [];
  const fetchImpl = async (url, options = {}) => {
    const value = String(url);
    fetchCalls.push({ url: value, method: options.method || "GET", redirect: options.redirect || "follow" });
    if (value.includes("/assets/" + assetId) && (options.method || "GET") === "GET") {
      return new Response(JSON.stringify({
        data: {
          id: assetId,
          status: "ready",
          live_stream_id: assetLiveStreamId,
          passthrough: assetPassthrough,
          master: {
            status: "ready",
            url: "https://" + masterHost + "/temporary/master.mp4?signature=private"
          }
        }
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (value.startsWith("https://mezzanine.mux.com/")) {
      if (redirectResponse && options.redirect === "error") throw new TypeError("Unexpected redirect rejected.");
      return new Response(fileBytes, {
        status: 200,
        headers: { "content-type": "video/mp4", "content-length": String(fileBytes.length) }
      });
    }
    if (value.includes("/assets/" + assetId) && options.method === "DELETE") {
      return new Response(null, { status: 204 });
    }
    throw new Error("Unexpected fetch: " + value);
  };

  return { env, broadcast, reservation, mediaItem: () => mediaItem, objects, dbCalls, fetchCalls, fetchImpl };
}

test("recording import rejects a Mux asset without matching broadcast identity", async () => {
  const harness = makeHarness({ assetLiveStreamId: null, assetPassthrough: null });
  await assert.rejects(
    importMuxRecordingToR2({
      env: harness.env, broadcastId, fetchImpl: harness.fetchImpl,
      nowMs, fixedLengthStreamFactory
    }),
    error => error.code === "mux_asset_mismatch"
  );
  assert.equal(harness.mediaItem(), null);
  assert.equal(harness.objects.size, 0);
  assert.equal(harness.broadcast.recording_media_item_id, null);
});

test("recording import does not create an orphan media item when the broadcast link loses a lifecycle race", async () => {
  const harness = makeHarness({ linkChanges: 0 });
  await assert.rejects(
    importMuxRecordingToR2({
      env: harness.env, broadcastId, fetchImpl: harness.fetchImpl,
      nowMs, fixedLengthStreamFactory
    }),
    error => error.code === "recording_link_conflict"
  );
  assert.equal(harness.mediaItem(), null);
  assert.equal(harness.objects.size, 0);
  assert.equal(harness.broadcast.recording_media_item_id, null);
});

test("recording import refuses to proceed after its lease has been replaced", async () => {
  const harness = makeHarness();
  await assert.rejects(
    importMuxRecordingToR2({
      env: harness.env, broadcastId, fetchImpl: harness.fetchImpl, nowMs,
      fixedLengthStreamFactory, recordingImportLeaseUntil: "2026-12-22T04:30:00.000Z"
    }),
    error => error.code === "recording_import_lease_lost"
  );
  assert.equal(harness.fetchCalls.length, 0);
  assert.equal(harness.mediaItem(), null);
  assert.equal(harness.objects.size, 0);
});

test("completed Mux master streams into R2, finalizes the media item, and deletes the Mux asset", async () => {
  const harness = makeHarness({ recordingChoice: "public" });
  const result = await importMuxRecordingToR2({
    env: harness.env,
    broadcastId,
    fetchImpl: harness.fetchImpl,
    nowMs,
    fixedLengthStreamFactory
  });
  assert.equal(result.imported, true);
  assert.equal(result.sizeBytes, fileBytes.length);
  assert.equal(harness.broadcast.status, "ended");
  assert.equal(harness.broadcast.recording_import_status, "ready");
  assert.equal(harness.broadcast.recording_media_item_id, broadcastId);
  assert.equal(harness.broadcast.mux_asset_cleanup_status, "deleted");
  assert.equal(harness.mediaItem().status, "ready");
  assert.equal(harness.mediaItem().visibility, "public");
  assert.equal(harness.mediaItem().sha256, sha256);
  assert.equal(harness.objects.get("accounts/" + accountId + "/items/" + broadcastId).length, fileBytes.length);
  assert.ok(harness.fetchCalls.some(call => call.method === "DELETE"));
  assert.ok(harness.fetchCalls.some(call => call.url.startsWith("https://mezzanine.mux.com/") && call.redirect === "error"));
});

test("recording finalization retries reservation completion without reuploading or deleting the Mux source", async () => {
  const harness = makeHarness({ reservationCompleteChanges: [0, 1] });
  await assert.rejects(
    importMuxRecordingToR2({
      env: harness.env, broadcastId, fetchImpl: harness.fetchImpl,
      nowMs, fixedLengthStreamFactory
    }),
    error => error.code === "recording_finalize_conflict"
  );
  assert.equal(harness.mediaItem().status, "ready");
  assert.equal(harness.broadcast.status, "ending");
  assert.equal(harness.reservation.status, "active");
  assert.equal(harness.broadcast.mux_asset_cleanup_status, "pending");
  assert.equal(harness.objects.get("accounts/" + accountId + "/items/" + broadcastId).length, fileBytes.length);
  const downloadsBeforeRetry = harness.fetchCalls.filter(call => call.url.startsWith("https://mezzanine.mux.com/")).length;

  const retry = await importMuxRecordingToR2({
    env: harness.env, broadcastId, fetchImpl: harness.fetchImpl,
    nowMs: nowMs + 60_000, fixedLengthStreamFactory
  });
  assert.equal(retry.alreadyImported, true);
  assert.equal(harness.broadcast.status, "ended");
  assert.equal(harness.broadcast.recording_import_status, "ready");
  assert.equal(harness.reservation.status, "completed");
  assert.equal(harness.reservation.actual_bytes, fileBytes.length);
  assert.equal(harness.broadcast.mux_asset_cleanup_status, "deleted");
  const downloadsAfterRetry = harness.fetchCalls.filter(call => call.url.startsWith("https://mezzanine.mux.com/")).length;
  assert.equal(downloadsAfterRetry, downloadsBeforeRetry);
});

test("recording finalization cannot publish or retain an archive after the broadcast becomes terminal", async () => {
  const harness = makeHarness({ recordingChoice: "public", statusOnHead: "failed" });
  await assert.rejects(
    importMuxRecordingToR2({
      env: harness.env, broadcastId, fetchImpl: harness.fetchImpl,
      nowMs, fixedLengthStreamFactory
    }),
    error => error.code === "recording_lifecycle_changed"
  );
  assert.equal(harness.broadcast.status, "failed");
  assert.equal(harness.mediaItem().status, "uploading");
  assert.equal(harness.mediaItem().visibility, "private");
  assert.equal(harness.reservation.status, "released");
  assert.equal(harness.objects.size, 0);
  assert.equal(harness.broadcast.recording_import_status, "importing");
});

test("private recording remains private in the host media library", async () => {
  const harness = makeHarness({ recordingChoice: "private" });
  await importMuxRecordingToR2({
    env: harness.env, broadcastId, fetchImpl: harness.fetchImpl, nowMs, fixedLengthStreamFactory
  });
  assert.equal(harness.mediaItem().visibility, "private");
});

test("import rejects a Mux master URL outside the trusted Mux host", async () => {
  const harness = makeHarness({ masterHost: "attacker.example" });
  await assert.rejects(
    importMuxRecordingToR2({
      env: harness.env, broadcastId, fetchImpl: harness.fetchImpl, nowMs, fixedLengthStreamFactory
    }),
    /outside its trusted download host/
  );
  assert.equal(harness.objects.size, 0);
});

test("import refuses to exceed the approved storage reservation", async () => {
  const harness = makeHarness({ reservedBytes: 2, resizeChanges: 0 });
  await assert.rejects(
    importMuxRecordingToR2({
      env: harness.env, broadcastId, fetchImpl: harness.fetchImpl, nowMs, fixedLengthStreamFactory
    }),
    error => error.code === "storage_quota_exceeded"
  );
  assert.equal(harness.objects.size, 0);
});

test("import fails closed when R2 media storage is not configured", async () => {
  const harness = makeHarness();
  delete harness.env.MEDIA_BUCKET;
  await assert.rejects(
    importMuxRecordingToR2({
      env: harness.env, broadcastId, fetchImpl: harness.fetchImpl, nowMs, fixedLengthStreamFactory
    }),
    error => error.code === "r2_not_configured"
  );
});

test("Mux master import refuses redirects rather than following an untrusted destination", async () => {
  const harness = makeHarness({ redirectResponse: true });
  await assert.rejects(
    importMuxRecordingToR2({
      env: harness.env, broadcastId, fetchImpl: harness.fetchImpl, nowMs, fixedLengthStreamFactory
    }),
    /Unexpected redirect rejected/
  );
  assert.equal(harness.objects.size, 0);
  assert.equal(harness.broadcast.status, "ending");
});
