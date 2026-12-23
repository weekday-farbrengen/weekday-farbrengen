import { StreamingSha256 } from "../media/sha256-stream.js";
import {
  extendLivestreamStorageReservation,
  resizeLivestreamStorageReservation,
  releaseLivestreamStorageReservation
} from "./storage.js";
import { deleteMuxAsset, enableMuxMasterAccess, getMuxAsset } from "./providers/mux.js";

const FIVE_GIB = 5 * 1024 ** 3;
const MULTIPART_PART_BYTES = 32 * 1024 * 1024;
const MASTER_HOST = "mezzanine.mux.com";

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function getMasterUrl(asset) {
  const value = asset?.master?.url;
  if (asset?.master?.status !== "ready" || typeof value !== "string") return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || url.hostname !== MASTER_HOST || url.username || url.password) return null;
  return url.toString();
}

function assertMuxAssetBelongsToBroadcast(asset, broadcast) {
  const hasLiveStreamIdentity = typeof asset?.live_stream_id === "string" && asset.live_stream_id.length > 0;
  const hasBroadcastIdentity = typeof asset?.passthrough === "string" && asset.passthrough.length > 0;
  if ((!hasLiveStreamIdentity && !hasBroadcastIdentity) ||
      (hasLiveStreamIdentity && asset.live_stream_id !== broadcast.mux_live_stream_id) ||
      (hasBroadcastIdentity && asset.passthrough !== broadcast.id)) {
    throw fail("mux_asset_mismatch", "Mux did not confirm that this archive belongs to the expected broadcast.");
  }
}

function fixedLengthStream(sizeBytes, factory) {
  const create = factory || (size => new FixedLengthStream(size));
  if (typeof create !== "function") throw fail("r2_stream_unavailable", "Fixed-length streaming is unavailable in this Worker runtime.");
  try { return create(sizeBytes); }
  catch { throw fail("r2_stream_unavailable", "Fixed-length streaming is unavailable in this Worker runtime."); }
}

async function uploadSinglePut({ env, objectKey, body, sizeBytes, hasher, fixedLengthStreamFactory }) {
  const fixed = fixedLengthStream(sizeBytes, fixedLengthStreamFactory);
  const transform = new TransformStream({
    transform(chunk, controller) {
      hasher.update(chunk);
      controller.enqueue(chunk);
    }
  });
  const pipePromise = body.pipeThrough(transform).pipeTo(fixed.writable);
  const putPromise = env.MEDIA_BUCKET.put(objectKey, fixed.readable, {
    httpMetadata: { contentType: "video/mp4", cacheControl: "private, no-store" }
  });
  const outcomes = await Promise.allSettled([putPromise, pipePromise]);
  const failed = outcomes.find(outcome => outcome.status === "rejected");
  if (failed) throw failed.reason;
  const putResult = outcomes[0].value;
  if (!putResult || Number(putResult.size) !== sizeBytes) {
    throw fail("r2_size_mismatch", "R2 did not confirm the expected recording size.");
  }
  return { sizeBytes, sha256: hasher.digest() };
}

async function uploadMultipart({ env, objectKey, body, sizeBytes, hasher }) {
  const multipart = await env.MEDIA_BUCKET.createMultipartUpload(objectKey, {
    httpMetadata: { contentType: "video/mp4", cacheControl: "private, no-store" }
  });
  const reader = body.getReader();
  const parts = [];
  let partNumber = 1;
  let partChunks = [];
  let partBytes = 0;
  let totalBytes = 0;

  const uploadPart = async () => {
    const blob = new Blob(partChunks, { type: "video/mp4" });
    const part = await multipart.uploadPart(partNumber, blob);
    parts.push(part);
    partNumber++;
    partChunks = [];
    partBytes = 0;
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      hasher.update(value);
      totalBytes += value.byteLength;
      let offset = 0;
      while (offset < value.byteLength) {
        const take = Math.min(MULTIPART_PART_BYTES - partBytes, value.byteLength - offset);
        partChunks.push(value.subarray(offset, offset + take));
        partBytes += take;
        offset += take;
        if (partBytes === MULTIPART_PART_BYTES) await uploadPart();
      }
    }
    if (totalBytes !== sizeBytes) throw fail("r2_size_mismatch", "The Mux master download length did not match its content-length.");
    if (partBytes > 0) await uploadPart();
    await multipart.complete(parts);
    return { sizeBytes, sha256: hasher.digest() };
  } catch (error) {
    try { await multipart.abort(); } catch {}
    throw error;
  } finally {
    try { reader.releaseLock(); } catch {}
  }
}

async function ownsRecordingImportLease(env, broadcastId, recordingImportLeaseUntil) {
  if (!recordingImportLeaseUntil) return true;
  const current = await env.DB.prepare(
    "SELECT recording_import_lease_until FROM live_broadcasts WHERE id=? AND status='ending' " +
    "AND recording_import_status='importing'"
  ).bind(broadcastId).first();
  return current?.recording_import_lease_until === recordingImportLeaseUntil;
}

async function ensureMediaItemLink(env, broadcast, mediaItemId, objectKey, nowIso, recordingImportLeaseUntil = null) {
  // Link the deterministic media item to the still-ending broadcast first.
  // Never create a standalone uploading media row if the lifecycle guard lost
  // a race with cancellation, failure, or another terminal transition.
  const linked = await env.DB.prepare(
    "UPDATE live_broadcasts SET recording_media_item_id=COALESCE(recording_media_item_id,?), " +
    "mux_asset_id=COALESCE(mux_asset_id,?),updated_at=? " +
    "WHERE id=? AND account_id=? AND status='ending' AND recording_choice IN ('private','public') " +
    "AND (recording_media_item_id IS NULL OR recording_media_item_id=?)" +
    (recordingImportLeaseUntil ? " AND recording_import_status='importing' AND recording_import_lease_until=?" : "")
  ).bind(
    mediaItemId, broadcast.mux_asset_id, nowIso,
    broadcast.id, broadcast.account_id, mediaItemId,
    ...(recordingImportLeaseUntil ? [recordingImportLeaseUntil] : [])
  ).run();
  if (linked?.meta?.changes !== 1) {
    throw fail("recording_link_conflict", "The broadcast changed before its recording could be linked.");
  }

  const displayDate = (broadcast.started_at || nowIso).slice(0, 10);
  await env.DB.prepare(
    "INSERT INTO media_items " +
    "(id,account_id,object_key,display_name,content_type,size_bytes,sha256,visibility,status,created_at,updated_at) " +
    "VALUES (?,?,?,?,'video/mp4',0,NULL,'private','uploading',?,?) ON CONFLICT(id) DO NOTHING"
  ).bind(
    mediaItemId,
    broadcast.account_id,
    objectKey,
    "Weekday Farbrengen livestream - " + displayDate,
    nowIso,
    nowIso
  ).run();
}

async function completeRecordingReservation(env, broadcast, sizeBytes, nowIso, reservation = null, recordingImportLeaseUntil = null) {
  const current = reservation || await env.DB.prepare(
    "SELECT reserved_bytes,status,actual_bytes FROM live_broadcast_storage_reservations " +
    "WHERE broadcast_id=? AND account_id=?"
  ).bind(broadcast.id, broadcast.account_id).first();
  if (!current) throw fail("storage_reservation_missing", "The recording storage reservation is missing.");
  if (current.status === "completed") {
    if (Number(current.actual_bytes) !== sizeBytes) {
      throw fail("recording_reservation_mismatch", "The completed storage reservation does not match the verified recording size.");
    }
    return;
  }
  if (current.status !== "active") {
    throw fail("storage_reservation_missing", "The recording storage reservation is not active.");
  }
  if (sizeBytes > Number(current.reserved_bytes || 0)) {
    const resized = await resizeLivestreamStorageReservation({
      env,
      accountId: broadcast.account_id,
      broadcastId: broadcast.id,
      reservedBytes: sizeBytes,
      nowIso
    });
    if (!resized.resized) {
      throw fail("storage_quota_exceeded", "The completed recording is larger than the reserved space.");
    }
  }
  const completed = await env.DB.prepare(
    "UPDATE live_broadcast_storage_reservations SET status='completed',actual_bytes=?,completed_at=?,updated_at=? " +
    "WHERE broadcast_id=? AND account_id=? AND status='active' AND actual_bytes IS NULL AND ?<=reserved_bytes" +
    (recordingImportLeaseUntil ? " AND EXISTS (SELECT 1 FROM live_broadcasts WHERE id=? AND account_id=? AND status='ending' AND recording_import_status='importing' AND recording_import_lease_until=?)" : "")
  ).bind(sizeBytes, nowIso, nowIso, broadcast.id, broadcast.account_id, sizeBytes,
    ...(recordingImportLeaseUntil ? [broadcast.id, broadcast.account_id, recordingImportLeaseUntil] : [])).run();
  if (completed?.meta?.changes !== 1) {
    throw fail("recording_finalize_conflict", "The recording storage reservation could not be completed; finalization will retry.");
  }
}

async function markBroadcastRecordingReady(env, broadcast, mediaItemId, nowIso, recordingImportLeaseUntil = null) {
  const updated = await env.DB.prepare(
    "UPDATE live_broadcasts SET status='ended',recording_import_status='ready',recording_import_lease_until=NULL," +
    "recording_import_error_code=NULL,ended_at=COALESCE(ended_at,?),recording_media_item_id=?,updated_at=? " +
    "WHERE id=? AND account_id=? AND status IN ('ending','ended') AND recording_choice IN ('private','public') " +
    "AND recording_media_item_id=?" +
    (recordingImportLeaseUntil ? " AND recording_import_status='importing' AND recording_import_lease_until=?" : "")
  ).bind(nowIso, mediaItemId, nowIso, broadcast.id, broadcast.account_id, mediaItemId,
    ...(recordingImportLeaseUntil ? [recordingImportLeaseUntil] : [])).run();
  if (updated?.meta?.changes !== 1) {
    throw fail("recording_finalize_conflict", "The broadcast changed before recording finalization completed.");
  }
}

async function setRecordingVisibility(env, broadcast, mediaItemId, objectKey, visibility, nowIso) {
  const updated = await env.DB.prepare(
    "UPDATE media_items SET visibility=?,updated_at=? WHERE id=? AND account_id=? AND object_key=? AND status='ready' " +
    "AND EXISTS (SELECT 1 FROM live_broadcasts WHERE id=? AND account_id=? AND status='ended' " +
    "AND recording_import_status='ready' AND recording_choice IN ('private','public') AND recording_media_item_id=?)"
  ).bind(
    visibility, nowIso, mediaItemId, broadcast.account_id, objectKey,
    broadcast.id, broadcast.account_id, mediaItemId
  ).run();
  if (updated?.meta?.changes !== 1) {
    throw fail("recording_finalize_conflict", "The recording visibility could not be finalized; reconciliation will retry.");
  }
}

async function finalizeImportedRecording(env, {
  broadcast, mediaItemId, objectKey, sizeBytes, sha256, nowIso, recordingImportLeaseUntil = null
}) {
  const reservation = await env.DB.prepare(
    "SELECT reserved_bytes,status,actual_bytes FROM live_broadcast_storage_reservations " +
    "WHERE broadcast_id=? AND account_id=?"
  ).bind(broadcast.id, broadcast.account_id).first();
  if (!reservation || !["active", "completed"].includes(reservation.status)) {
    throw fail("storage_reservation_missing", "The recording storage reservation is not active.");
  }
  if (reservation.status === "completed" && Number(reservation.actual_bytes) !== sizeBytes) {
    throw fail("recording_reservation_mismatch", "The completed storage reservation does not match the verified recording size.");
  }
  if (reservation.status === "active" && sizeBytes > Number(reservation.reserved_bytes || 0)) {
    const resized = await resizeLivestreamStorageReservation({
      env, accountId: broadcast.account_id, broadcastId: broadcast.id,
      reservedBytes: sizeBytes, nowIso
    });
    if (!resized.resized) {
      throw fail("storage_quota_exceeded", "The completed recording is larger than the reserved space.");
    }
  }

  // D1 batch runs transactionally. The media item is made ready but remains
  // private until the broadcast transition succeeds. Every write is guarded
  // by the same still-ending broadcast and deterministic item/reservation IDs.
  // This prevents a delayed import from publishing or finalizing an item after
  // the broadcast lifecycle has moved on.
  const leaseGuard = recordingImportLeaseUntil
    ? " AND recording_import_status='importing' AND recording_import_lease_until=?"
    : "";
  const leaseArgs = recordingImportLeaseUntil ? [recordingImportLeaseUntil] : [];
  const results = await env.DB.batch([
    env.DB.prepare(
      "UPDATE live_broadcast_storage_reservations SET status='completed',actual_bytes=?,completed_at=COALESCE(completed_at,?),updated_at=? " +
      "WHERE broadcast_id=? AND account_id=? AND " +
      "((status='active' AND actual_bytes IS NULL AND ?<=reserved_bytes) OR (status='completed' AND actual_bytes=?)) " +
      "AND EXISTS (SELECT 1 FROM live_broadcasts WHERE id=? AND account_id=? AND status='ending' " +
      "AND recording_choice IN ('private','public') AND recording_media_item_id=?)" + leaseGuard
    ).bind(
      sizeBytes, nowIso, nowIso, broadcast.id, broadcast.account_id,
      sizeBytes, sizeBytes, broadcast.id, broadcast.account_id, mediaItemId, ...leaseArgs
    ),
    env.DB.prepare(
      "UPDATE media_items SET size_bytes=?,sha256=?,visibility='private',status='ready',completed_at=COALESCE(completed_at,?),updated_at=? " +
      "WHERE id=? AND account_id=? AND object_key=? AND status IN ('uploading','ready') " +
      "AND EXISTS (SELECT 1 FROM live_broadcasts WHERE id=? AND account_id=? AND status='ending' " +
      "AND recording_choice IN ('private','public') AND recording_media_item_id=?)" + leaseGuard
    ).bind(
      sizeBytes, sha256, nowIso, nowIso, mediaItemId, broadcast.account_id, objectKey,
      broadcast.id, broadcast.account_id, mediaItemId, ...leaseArgs
    ),
    env.DB.prepare(
      "UPDATE live_broadcasts SET status='ended',recording_import_status='ready',recording_import_lease_until=NULL," +
      "recording_import_error_code=NULL,ended_at=COALESCE(ended_at,?),recording_media_item_id=?,updated_at=? " +
      "WHERE id=? AND account_id=? AND status='ending' AND recording_choice IN ('private','public') " +
      "AND recording_media_item_id=? AND EXISTS (SELECT 1 FROM media_items WHERE id=? AND account_id=? " +
      "AND object_key=? AND status='ready' AND size_bytes=? AND sha256=?) " +
      "AND EXISTS (SELECT 1 FROM live_broadcast_storage_reservations WHERE broadcast_id=? AND account_id=? " +
      "AND status='completed' AND actual_bytes=?)" + leaseGuard
    ).bind(
      nowIso, mediaItemId, nowIso, broadcast.id, broadcast.account_id, mediaItemId,
      mediaItemId, broadcast.account_id, objectKey, sizeBytes, sha256,
      broadcast.id, broadcast.account_id, sizeBytes, ...leaseArgs
    ),
    env.DB.prepare(
      "UPDATE media_items SET visibility=?,updated_at=? WHERE id=? AND account_id=? AND object_key=? AND status='ready' " +
      "AND EXISTS (SELECT 1 FROM live_broadcasts WHERE id=? AND account_id=? AND status='ended' " +
      "AND recording_import_status='ready' AND recording_media_item_id=?)"
    ).bind(
      broadcast.recording_choice === "public" ? "public" : "private",
      nowIso, mediaItemId, broadcast.account_id, objectKey,
      broadcast.id, broadcast.account_id, mediaItemId
    )
  ]);
  if (!Array.isArray(results) || results.length !== 4 ||
      results.some(result => result?.meta?.changes !== 1)) {
    const current = await env.DB.prepare(
      "SELECT status FROM live_broadcasts WHERE id=? AND account_id=?"
    ).bind(broadcast.id, broadcast.account_id).first();
    if (["failed", "cancelled", "expired"].includes(current?.status)) {
      try { await env.MEDIA_BUCKET.delete(objectKey); } catch {}
      await releaseLivestreamStorageReservation({
        env, accountId: broadcast.account_id, broadcastId: broadcast.id, nowIso
      });
      throw fail("recording_lifecycle_changed", "The broadcast became terminal before its recording could be finalized.");
    }
    throw fail("recording_finalize_conflict", "The broadcast changed before recording finalization completed; reconciliation will retry.");
  }
}

async function finalizeReadyRecording(env, {
  broadcast, mediaItemId, objectKey, existingItem, nowIso, recordingImportLeaseUntil = null
}) {
  if (!existingItem || existingItem.status !== "ready" || existingItem.object_key !== objectKey ||
      !Number.isSafeInteger(Number(existingItem.size_bytes)) || Number(existingItem.size_bytes) < 1 ||
      typeof existingItem.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(existingItem.sha256) ||
      !["sha256-full-file-v1", "sha256-part-manifest-v1"].includes(existingItem.checksum_type || "sha256-full-file-v1")) {
    throw fail("recording_item_not_verified", "The linked recording is not verified as ready in the media library.");
  }
  const head = await env.MEDIA_BUCKET.head(objectKey);
  if (!head || Number(head.size) !== Number(existingItem.size_bytes)) {
    throw fail("r2_verification_failed", "R2 does not contain the verified recording object.");
  }
  await completeRecordingReservation(env, broadcast, Number(existingItem.size_bytes), nowIso, null, recordingImportLeaseUntil);
  await markBroadcastRecordingReady(env, broadcast, mediaItemId, nowIso, recordingImportLeaseUntil);
  await setRecordingVisibility(
    env, broadcast, mediaItemId, objectKey,
    broadcast.recording_choice === "public" ? "public" : "private", nowIso
  );
}

async function cleanupMuxAsset(env, assetId, broadcastId, nowIso, fetchImpl) {
  await deleteMuxAsset({ env, assetId, fetchImpl });
  await env.DB.prepare(
    "UPDATE live_broadcasts SET mux_asset_cleanup_status='deleted',updated_at=? WHERE id=? AND mux_asset_id=?"
  ).bind(nowIso, broadcastId, assetId).run();
}

/**
 * Stream a completed Mux master MP4 into the host's existing R2 media library.
 * The caller claims a durable recording-import lease before invoking this.
 */
export async function importMuxRecordingToR2({
  env,
  broadcastId,
  fetchImpl = fetch,
  nowMs = Date.now(),
  fixedLengthStreamFactory,
  recordingImportLeaseUntil = null
}) {
  if (!env.MEDIA_BUCKET || env.MEDIA_UPLOADS_ENABLED !== "true") {
    throw fail("r2_not_configured", "Hosted media storage is not enabled.");
  }
  const nowIso = new Date(nowMs).toISOString();
  const broadcast = await env.DB.prepare(
    "SELECT id,account_id,recording_choice,status,started_at,ended_at,mux_live_stream_id,mux_asset_id," +
    "recording_media_item_id,recording_import_status,recording_import_lease_until,mux_asset_cleanup_status FROM live_broadcasts WHERE id=?"
  ).bind(broadcastId).first();
  if (!broadcast) throw fail("broadcast_missing", "The livestream record no longer exists.");
  if (recordingImportLeaseUntil && (broadcast.status !== "ending" || broadcast.recording_import_status !== "importing" || broadcast.recording_import_lease_until !== recordingImportLeaseUntil)) {
    throw fail("recording_import_lease_lost", "This recording import no longer owns the active lease.");
  }
  if (!["private", "public"].includes(broadcast.recording_choice)) {
    throw fail("recording_not_selected", "This broadcast was not configured to save a recording.");
  }
  if (broadcast.status === "ended" && broadcast.recording_media_item_id) {
    const mediaItemId = broadcast.recording_media_item_id;
    const objectKey = "accounts/" + broadcast.account_id + "/items/" + mediaItemId;
    const existingReadyItem = await env.DB.prepare(
      "SELECT id,account_id,object_key,status,size_bytes,sha256,checksum_type FROM media_items WHERE id=? AND account_id=?"
    ).bind(mediaItemId, broadcast.account_id).first();
    await finalizeReadyRecording(env, {
      broadcast, mediaItemId, objectKey, existingItem: existingReadyItem, nowIso
    });
    if (broadcast.mux_asset_id && broadcast.mux_asset_cleanup_status !== "deleted") {
      await cleanupMuxAsset(env, broadcast.mux_asset_id, broadcast.id, nowIso, fetchImpl);
    }
    return { alreadyImported: true, broadcastId };
  }
  if (broadcast.status !== "ending") {
    throw fail("broadcast_not_ending", "The broadcast must be ending before its archive can be imported.");
  }
  if (!broadcast.mux_asset_id) throw fail("mux_asset_missing", "The completed Mux asset is not linked to this broadcast.");

  const reservation = await env.DB.prepare(
    "SELECT reserved_bytes,status,expires_at,actual_bytes FROM live_broadcast_storage_reservations WHERE broadcast_id=? AND account_id=?"
  ).bind(broadcast.id, broadcast.account_id).first();
  if (!reservation || !["active", "completed"].includes(reservation.status)) {
    throw fail("storage_reservation_missing", "The recording storage reservation is not active.");
  }
  if (reservation.status === "active") {
    const extended = await extendLivestreamStorageReservation({
      env,
      accountId: broadcast.account_id,
      broadcastId: broadcast.id,
      expiresAt: new Date(nowMs + 24 * 60 * 60 * 1000).toISOString(),
      nowIso
    });
    if (!extended.extended) throw fail("storage_reservation_expired", "The recording storage reservation could not be extended.");
  }

  let asset = await getMuxAsset({ env, assetId: broadcast.mux_asset_id, fetchImpl });
  assertMuxAssetBelongsToBroadcast(asset, broadcast);
  if (asset?.status !== "ready") {
    throw fail("mux_asset_not_ready", "Mux has not finished preparing the completed broadcast asset.");
  }

  const mediaItemId = broadcast.recording_media_item_id || broadcast.id;
  const objectKey = "accounts/" + broadcast.account_id + "/items/" + mediaItemId;
  const existingItem = await env.DB.prepare(
    "SELECT id,account_id,object_key,status,size_bytes,sha256,checksum_type FROM media_items WHERE id=? AND account_id=?"
  ).bind(mediaItemId, broadcast.account_id).first();
  if (existingItem?.status === "ready") {
    await finalizeReadyRecording(env, {
      broadcast, mediaItemId, objectKey, existingItem, nowIso, recordingImportLeaseUntil
    });
    await cleanupMuxAsset(env, broadcast.mux_asset_id, broadcast.id, nowIso, fetchImpl);
    return { alreadyImported: true, broadcastId, mediaItemId, sizeBytes: Number(existingItem.size_bytes) };
  }

  let masterUrl = null;
  if (asset.master?.status === "ready" && typeof asset.master.url === "string") {
    masterUrl = getMasterUrl(asset);
    if (!masterUrl) throw fail("mux_master_url_untrusted", "Mux returned an archive URL outside its trusted download host.");
  } else {
    await enableMuxMasterAccess({ env, assetId: broadcast.mux_asset_id, fetchImpl });
    asset = await getMuxAsset({ env, assetId: broadcast.mux_asset_id, fetchImpl });
    assertMuxAssetBelongsToBroadcast(asset, broadcast);
    if (asset?.status === "ready" && asset.master?.status === "ready" && typeof asset.master.url === "string") {
      masterUrl = getMasterUrl(asset);
      if (!masterUrl) throw fail("mux_master_url_untrusted", "Mux returned an archive URL outside its trusted download host.");
    }
  }
  if (!masterUrl) throw fail("mux_master_not_ready", "Mux has not made the archive master MP4 available yet.");
  // The master URL is supplied by the authenticated Mux API and restricted to
  // mezzanine.mux.com above. Do not follow redirects: an unexpected redirect
  // must not turn this server-side fetch into an SSRF/open-redirect path.
  const masterResponse = await fetchImpl(masterUrl, { method: "GET", redirect: "error" });
  if (!masterResponse.ok || !masterResponse.body) {
    throw fail("mux_master_download_failed", "The Mux archive master could not be downloaded.");
  }
  const sizeBytes = Number(masterResponse.headers.get("content-length") || 0);
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1) {
    try { await masterResponse.body.cancel(); } catch {}
    throw fail("mux_master_size_missing", "Mux did not provide a safe archive file size.");
  }
  const currentReservationBytes = Number(reservation.reserved_bytes || 0);
  if (reservation.status === "completed" && Number(reservation.actual_bytes) !== sizeBytes) {
    try { await masterResponse.body.cancel(); } catch {}
    throw fail("recording_reservation_mismatch", "The completed storage reservation does not match the Mux archive size.");
  }
  if (reservation.status === "active" && sizeBytes > currentReservationBytes) {
    const resized = await resizeLivestreamStorageReservation({
      env,
      accountId: broadcast.account_id,
      broadcastId: broadcast.id,
      reservedBytes: sizeBytes,
      nowIso
    });
    if (!resized.resized) {
      try { await masterResponse.body.cancel(); } catch {}
      throw fail("storage_quota_exceeded", "The completed recording is larger than the reserved space. Request an additional 2 GiB before retrying the archive.");
    }
  }

  try {
    await ensureMediaItemLink(env, broadcast, mediaItemId, objectKey, nowIso, recordingImportLeaseUntil);
  } catch (error) {
    try { await masterResponse.body.cancel(); } catch {}
    throw error;
  }
  const linkedItem = await env.DB.prepare(
    "SELECT id,account_id,object_key,status,size_bytes,sha256,checksum_type FROM media_items WHERE id=? AND account_id=?"
  ).bind(mediaItemId, broadcast.account_id).first();
  if (!linkedItem || linkedItem.object_key !== objectKey || linkedItem.status !== "uploading") {
    try { await masterResponse.body.cancel(); } catch {}
    throw fail("media_item_conflict", "The archive media item could not be safely prepared.");
  }

  {
    const hasher = new StreamingSha256();
    let uploaded;
    try {
      uploaded = sizeBytes <= FIVE_GIB
        ? await uploadSinglePut({
            env, objectKey, body: masterResponse.body, sizeBytes, hasher, fixedLengthStreamFactory
          })
        : await uploadMultipart({
            env, objectKey, body: masterResponse.body, sizeBytes, hasher
          });
    } catch (error) {
      // A lease may have expired while the upload was in flight. Never let a
      // stale worker delete the deterministic object written by its successor.
      if (await ownsRecordingImportLease(env, broadcast.id, recordingImportLeaseUntil)) {
        try { await env.MEDIA_BUCKET.delete(objectKey); } catch {}
      }
      throw error;
    }
    const head = await env.MEDIA_BUCKET.head(objectKey);
    if (!head || Number(head.size) !== sizeBytes) {
      throw fail("r2_verification_failed", "R2 did not verify the uploaded recording size.");
    }
    await finalizeImportedRecording(env, {
      broadcast, mediaItemId, objectKey, sizeBytes: uploaded.sizeBytes, sha256: uploaded.sha256, nowIso, recordingImportLeaseUntil
    });
  }

  await cleanupMuxAsset(env, broadcast.mux_asset_id, broadcast.id, nowIso, fetchImpl);
  return { imported: true, broadcastId, mediaItemId, sizeBytes };
}
