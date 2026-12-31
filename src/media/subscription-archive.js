import { hostedStorageArchivePhase, mayDeleteActiveMedia } from "./subscription-billing.js";
import { StreamingSha256 } from "./sha256-stream.js";

const MAX_OBJECTS_PER_RUN = 2;
const MAX_COPY_PARTS_PER_RUN = 1;
const COPY_PART_BYTES = 32 * 1024 * 1024;
const MAX_VERIFY_PARTS_PER_RUN = 1;
const MAX_VERIFY_FULL_CHUNKS_PER_RUN = 1;
const VERIFY_CHUNK_BYTES = 32 * 1024 * 1024;
const ARCHIVE_PREFIX = "archives/hosted-media";

export function matchesVerifiedArchiveObject(row, archiveHead) {
  return !!archiveHead && Number.isSafeInteger(Number(row?.size_bytes)) &&
    archiveHead.size === Number(row.size_bytes) &&
    typeof row?.archive_etag === "string" && row.archive_etag.length > 0 &&
    archiveHead.etag === row.archive_etag;
}

function sha256Hex(bytes) {
  return crypto.subtle.digest("SHA-256", bytes).then(digest =>
    Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("")
  );
}

export async function recordFailure(env, job, object, code, notifyAdmin) {
  const safeCode = String(code || "archive_failed").slice(0, 80);
  if (object) {
    try {
      const item = await env.DB.prepare(
        "SELECT object_key FROM media_items WHERE id=? AND account_id=?"
      ).bind(object.media_item_id, job.account_id).first();
      const source = await env.MEDIA_BUCKET.head(object.source_object_key);
      const archive = await env.MEDIA_BUCKET.head(object.archive_object_key);
      if (source && item?.object_key === object.source_object_key) {
        // The original is still the active copy, so an incomplete archive is disposable.
        if (archive) await env.MEDIA_BUCKET.delete(object.archive_object_key);
        if (object.archive_upload_id && !archive) {
          try { await env.MEDIA_BUCKET.resumeMultipartUpload(object.archive_object_key, object.archive_upload_id).abort(); } catch {}
        }
      } else if (source && item?.object_key === object.archive_object_key) {
        // A prior attempt may have switched the library pointer before the
        // source deletion failed. Restore the pointer before deleting the
        // archive; otherwise the failure handler could delete the live target.
        const sourceIntact = source.size === Number(object.size_bytes) &&
          (!object.source_etag || source.etag === object.source_etag);
        if (sourceIntact) {
          const restored = await env.DB.prepare(
            "UPDATE media_items SET object_key=?,updated_at=? WHERE id=? AND account_id=? AND object_key=?"
          ).bind(object.source_object_key, new Date().toISOString(), object.media_item_id,
            job.account_id, object.archive_object_key).run();
          if (Number(restored.meta?.changes || 0) === 1 && archive) {
            await env.MEDIA_BUCKET.delete(object.archive_object_key);
          }
        }
      } else if (!source && matchesVerifiedArchiveObject(object, archive) && object.status === "verified") {
        await env.DB.prepare(
          "UPDATE media_items SET object_key=?,updated_at=? WHERE id=? AND account_id=? AND object_key=?"
        ).bind(object.archive_object_key, new Date().toISOString(), object.media_item_id, job.account_id, object.source_object_key).run();
      }
    } catch (cleanupError) {
      console.error("Hosted-storage archive failure cleanup did not complete", job.id, String(cleanupError?.message || "cleanup failed").slice(0, 120));
    }
    await env.DB.prepare(
      "UPDATE media_archive_objects SET status='failed',last_error_code=? WHERE id=? AND job_id=?"
    ).bind(safeCode, object.id, job.id).run();
  }
  await env.DB.prepare(
    "UPDATE media_archive_jobs SET status='blocked',last_error_code=?,cleanup_claimed_until=NULL,updated_at=? WHERE id=?"
  ).bind(safeCode, new Date().toISOString(), job.id).run();
  console.error("Hosted-storage archive blocked", job.id, safeCode);
  if (notifyAdmin) {
    try {
      await notifyAdmin(env, "hosted_storage_archive", "Hosted-storage archive blocked",
        "Archive job " + job.id + " for account " + job.account_id + " is blocked. No active recording was deleted. Reason: " + safeCode + ".");
    } catch (error) {
      console.error("Could not send hosted-storage archive alert", String(error?.message || "notification failed").slice(0, 120));
    }
  }
}

export async function activeUploadsRemain(env, accountId, nowIso) {
  const row = await env.DB.prepare(
    "SELECT " +
    "(SELECT COUNT(*) FROM media_upload_reservations WHERE account_id=? AND status='active' " +
    "AND (expires_at>? OR cancel_requested_at IS NOT NULL)) + " +
    "(SELECT COUNT(*) FROM live_broadcast_storage_reservations WHERE account_id=? AND status='active') + " +
    "(SELECT COUNT(*) FROM media_items WHERE account_id=? AND status='uploading') AS count"
  ).bind(accountId, nowIso, accountId, accountId).first();
  return Number(row?.count || 0) > 0;
}

async function sendLifecycleNotice(env, job, day, sendEmail, notifyAdmin, nowIso) {
  const column = day === 0 ? "cancellation_notice_at" : day === 88 ? "day88_notice_at" :
    day === 89 ? "day89_notice_at" : day === 91 ? "day90_delay_notice_at" : "day90_notice_at";
  if (job[column]) return true;
  if (!sendEmail) return false;
  const account = await env.DB.prepare("SELECT email_normalized FROM media_accounts WHERE id=? AND status<>'closed'")
    .bind(job.account_id).first();
  if (!account?.email_normalized) {
    if (notifyAdmin) await notifyAdmin(env, "hosted_storage_archive", "Hosted-storage notice could not be delivered",
      "Archive job " + job.id + " has no deliverable account email. No active recording was deleted.");
    return false;
  }
  const details = day === 0
    ? "Your hosted-storage subscription has been canceled and recurring billing has stopped. Your recordings remain available during the 90-day grace period. We will notify you before archive copying, verification, and any removal of active copies. Active recordings will not be deleted unless every archive object passes verification."
    : day === 88
      ? "Your hosted-storage account is in its 90-day cancellation grace period. We are now creating a full-quality private archive copy of your retained recordings. Your active recordings remain available."
      : day === 89
      ? "The private archive copies have been created. We are now independently verifying their sizes and SHA-256 integrity evidence. No active recording will be deleted unless every archive object passes verification."
      : day === 91
        ? "The 90-day grace period has ended, but the private archive copy or integrity verification is still in progress. Your active recordings remain available. We will not remove active copies until every archive object passes verification. You can continue to access your recordings while this completes."
        : "The 90-day grace period has ended. The archive has passed verification. We are now removing active copies; your library records will continue pointing to the verified archive copies.";
  const sent = await sendEmail(env, account.email_normalized,
    day === 0 ? "Your Weekday Farbrengen hosted-storage cancellation confirmation" :
      day === 91 ? "Weekday Farbrengen hosted-storage archive delay notice" :
        "Weekday Farbrengen hosted-storage archive notice — day " + day,
    details + "\n\nGrace-period deadline: " + job.grace_until + "\n\nWeekday Farbrengen");
  if (!sent) {
    console.error("Hosted-storage archive notice failed", job.id, day);
    if (notifyAdmin) {
      try { await notifyAdmin(env, "hosted_storage_archive", "Hosted-storage archive notice failed",
        "Archive job " + job.id + " could not deliver its day-" + day + " notice. No active recording was deleted."); } catch {}
    }
    return false;
  }
  await env.DB.prepare("UPDATE media_archive_jobs SET " + column + "=?,updated_at=? WHERE id=? AND " + column + " IS NULL")
    .bind(nowIso, nowIso, job.id).run();
  return true;
}

async function syncArchiveObjects(env, job, nowIso) {
  const { results: items = [] } = await env.DB.prepare(
    "SELECT id,object_key,size_bytes,sha256,checksum_type FROM media_items " +
    "WHERE account_id=? AND status='ready' ORDER BY created_at,id"
  ).bind(job.account_id).all();
  for (const item of items) {
    const archiveKey = ARCHIVE_PREFIX + "/" + job.account_id + "/" + job.id + "/" + item.id;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO media_archive_objects(id,job_id,media_item_id,source_object_key,archive_object_key," +
      "size_bytes,checksum_sha256,status) VALUES(?,?,?,?,?,?,?,'pending')"
    ).bind(crypto.randomUUID(), job.id, item.id, item.object_key, archiveKey, item.size_bytes, item.sha256 || null).run();
  }
  return items.length;
}

export async function abortResumedArchiveMultipartOrKeepPending(env, job, row) {
  if (typeof row?.archive_upload_id !== "string" || !row.archive_upload_id) return true;
  try {
    await env.MEDIA_BUCKET.resumeMultipartUpload(row.archive_object_key, row.archive_upload_id).abort();
    return true;
  } catch (error) {
    // The upload ID is already durable in D1. Keep the object pending so the
    // next scheduled run can resume/retry rather than blocking the archive
    // job and abandoning an R2 multipart upload.
    console.warn("Resumed hosted-storage archive multipart abort is still pending", job.id, row.id,
      String(error?.message || "abort failed").slice(0, 120));
    return false;
  }
}

export async function persistArchiveMultipartRetryCheckpoint(env, job, row, createdUpload) {
  if (typeof createdUpload?.uploadId !== "string" || !createdUpload.uploadId) return false;
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const saved = await env.DB.prepare(
        "UPDATE media_archive_objects SET archive_upload_id=?,last_error_code=? " +
        "WHERE id=? AND job_id=? AND status='pending' AND archive_upload_id IS NULL"
      ).bind(createdUpload.uploadId, "archive_multipart_abort_pending", row.id, job.id).run();
      // A successful D1 write response is the durable checkpoint confirmation.
      // Avoid a second read: if that read transiently fails after the write
      // committed, treating the checkpoint as missing would unnecessarily block
      // a recoverable archive job.
      if (Number(saved.meta?.changes || 0) === 1) return true;
      const checkpoint = await env.DB.prepare(
        "SELECT archive_upload_id FROM media_archive_objects WHERE id=? AND job_id=? AND status='pending'"
      ).bind(row.id, job.id).first();
      return checkpoint?.archive_upload_id === createdUpload.uploadId;
    } catch (error) {
      lastError = error;
    }
  }
  console.error("Could not persist hosted-storage archive multipart retry checkpoint", job.id,
    String(lastError?.message || "checkpoint failed").slice(0, 120));
  return false;
}

async function copyPendingObjects(env, job, nowIso, notifyAdmin) {
  if (await activeUploadsRemain(env, job.account_id, nowIso)) return false;
  const { results: rows = [] } = await env.DB.prepare(
    "SELECT o.*,i.object_key AS current_object_key FROM media_archive_objects o " +
    "JOIN media_items i ON i.id=o.media_item_id AND i.account_id=? " +
    "WHERE o.job_id=? AND o.status='pending' ORDER BY o.id LIMIT ?"
  ).bind(job.account_id, job.id, MAX_OBJECTS_PER_RUN).all();
  for (const row of rows) {
    let createdUpload = null;
    try {
      let uploadId = row.archive_upload_id;
      let parts = [];
      try { parts = row.copy_parts_json ? JSON.parse(row.copy_parts_json) : []; }
      catch { throw new Error("invalid_archive_copy_checkpoint"); }
      if (!Array.isArray(parts) || parts.some((part, index) =>
          part.partNumber !== index + 1 || typeof part.etag !== "string" || !part.etag)) {
        throw new Error("invalid_archive_copy_parts");
      }
      let offset = Number(row.copy_offset || 0);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > row.size_bytes ||
          parts.reduce((sum, part) => sum + Number(part.sizeBytes || 0), 0) !== offset) {
        throw new Error("invalid_archive_copy_offset");
      }

      let sourceEtag = row.source_etag || null;
      if (!uploadId) {
        if (offset !== 0 || parts.length) throw new Error("archive_copy_checkpoint_missing_upload_id");
        const source = await env.MEDIA_BUCKET.head(row.current_object_key);
        if (!source || source.size !== row.size_bytes) {
          await recordFailure(env, job, row, "source_missing_or_size_mismatch", notifyAdmin);
          return false;
        }
        sourceEtag = source.etag || null;
        const destination = await env.MEDIA_BUCKET.head(row.archive_object_key);
        if (destination) {
          if (destination.size !== row.size_bytes) {
            await recordFailure(env, job, row, "archive_destination_size_mismatch", notifyAdmin);
            return false;
          }
          await env.DB.prepare(
            "UPDATE media_archive_objects SET status='copied',source_etag=?,archive_etag=?,copied_at=?," +
            "copy_offset=size_bytes,archive_upload_id=NULL,copy_parts_json=NULL,last_error_code=NULL " +
            "WHERE id=? AND job_id=? AND status='pending'"
          ).bind(sourceEtag, destination.etag || null, nowIso, row.id, job.id).run();
          continue;
        }

        const options = {};
        if (source.httpMetadata) options.httpMetadata = source.httpMetadata;
        if (source.customMetadata) options.customMetadata = source.customMetadata;
        createdUpload = await env.MEDIA_BUCKET.createMultipartUpload(row.archive_object_key, options);
        uploadId = createdUpload.uploadId;
        if (typeof uploadId !== "string" || !uploadId) throw new Error("archive_multipart_create_failed");
        await env.DB.prepare(
          "UPDATE media_archive_objects SET archive_upload_id=?,source_etag=?,copy_offset=0,copy_parts_json='[]' " +
          "WHERE id=? AND job_id=? AND status='pending' AND archive_upload_id IS NULL"
        ).bind(uploadId, sourceEtag, row.id, job.id).run();
        offset = 0;
        parts = [];
      } else if (offset === row.size_bytes) {
        const destination = await env.MEDIA_BUCKET.head(row.archive_object_key);
        if (destination) {
          if (destination.size !== row.size_bytes) {
            await recordFailure(env, job, row, "archive_destination_size_mismatch", notifyAdmin);
            return false;
          }
          await env.DB.prepare(
            "UPDATE media_archive_objects SET status='copied',archive_etag=?,copied_at=?,archive_upload_id=NULL," +
            "copy_parts_json=NULL,last_error_code=NULL WHERE id=? AND job_id=? AND status='pending'"
          ).bind(destination.etag || null, nowIso, row.id, job.id).run();
          continue;
        }
      }

      const upload = createdUpload || env.MEDIA_BUCKET.resumeMultipartUpload(row.archive_object_key, uploadId);
      let copiedParts = 0;
      while (offset < row.size_bytes && copiedParts < MAX_COPY_PARTS_PER_RUN) {
        const length = Math.min(COPY_PART_BYTES, row.size_bytes - offset);
        const sourcePart = await env.MEDIA_BUCKET.get(row.current_object_key, {
          range: { offset, length }
        });
        if (!sourcePart) throw new Error("archive_source_range_missing");
        const bytes = await sourcePart.arrayBuffer();
        if (bytes.byteLength !== length) throw new Error("archive_source_range_size_mismatch");
        const partNumber = parts.length + 1;
        const uploaded = await upload.uploadPart(partNumber, bytes);
        if (!uploaded || uploaded.partNumber !== partNumber || typeof uploaded.etag !== "string") {
          throw new Error("archive_multipart_part_failed");
        }
        parts.push({ partNumber, etag: uploaded.etag, sizeBytes: length });
        offset += length;
        await env.DB.prepare(
          "UPDATE media_archive_objects SET copy_offset=?,copy_parts_json=? WHERE id=? AND job_id=? AND status='pending'"
        ).bind(offset, JSON.stringify(parts), row.id, job.id).run();
        copiedParts++;
      }

      if (offset === row.size_bytes) {
        const completed = await upload.complete(parts.map(part => ({ partNumber: part.partNumber, etag: part.etag })));
        if (!completed || completed.size !== row.size_bytes) {
          throw new Error("archive_multipart_completion_unverified");
        }
        await env.DB.prepare(
          "UPDATE media_archive_objects SET status='copied',source_etag=?,archive_etag=?,copied_at=?," +
          "archive_upload_id=NULL,copy_parts_json=NULL,last_error_code=NULL WHERE id=? AND job_id=? AND status='pending'"
        ).bind(sourceEtag, completed.etag || null, nowIso, row.id, job.id).run();
      }
    } catch (error) {
      if (createdUpload?.abort) {
        try {
          await createdUpload.abort();
        } catch {
          // R2 created an upload but the D1 checkpoint may have failed. If the
          // abort is also unavailable, persist the upload ID when possible and
          // leave the object pending so the next scheduled run can resume it.
          // Never mark this job blocked while a recoverable multipart ID exists.
          if (await persistArchiveMultipartRetryCheckpoint(env, job, row, createdUpload)) {
            console.warn("Hosted-storage archive multipart abort deferred for retry", job.id, row.id);
            return false;
          }
        }
      } else if (row.archive_upload_id &&
          !await abortResumedArchiveMultipartOrKeepPending(env, job, row)) {
        return false;
      }
      await recordFailure(env, job, row, String(error?.message || "r2_archive_multipart_failed").slice(0, 80), notifyAdmin);
      return false;
    }
  }
  const pending = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM media_archive_objects WHERE job_id=? AND status='pending'"
  ).bind(job.id).first();
  if (Number(pending?.count || 0) === 0) {
    await env.DB.prepare("UPDATE media_archive_jobs SET status='verifying',updated_at=? WHERE id=? AND status IN ('scheduled','copying')")
      .bind(nowIso, job.id).run();
    return true;
  }
  await env.DB.prepare("UPDATE media_archive_jobs SET status='copying',updated_at=? WHERE id=?")
    .bind(nowIso, job.id).run();
  return false;
}

async function verifyPartManifest(env, row, item, nowIso) {
  const { results: parts = [] } = await env.DB.prepare(
    "SELECT part_number,size_bytes,sha256 FROM media_upload_parts WHERE media_item_id=? AND account_id=? ORDER BY part_number"
  ).bind(item.id, item.account_id).all();
  if (!parts.length || parts.some((part, index) => part.part_number !== index + 1 ||
      !Number.isSafeInteger(part.size_bytes) || part.size_bytes < 1 || part.size_bytes > VERIFY_CHUNK_BYTES ||
      !/^[a-f0-9]{64}$/.test(part.sha256 || ""))) return "failed";
  const totalBytes = parts.reduce((sum, part) => sum + part.size_bytes, 0);
  if (totalBytes !== item.size_bytes) return "failed";
  const manifestText = ["sha256-part-manifest-v1"].concat(parts.map(part =>
    String(part.part_number) + ":" + String(part.size_bytes) + ":" + part.sha256
  )).join("\n");
  if (await sha256Hex(new TextEncoder().encode(manifestText)) !== item.sha256) return "failed";

  let offset = Number(row.verification_offset || 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > totalBytes) return "failed";
  let cumulative = 0, index = 0;
  while (index < parts.length && cumulative < offset) {
    cumulative += parts[index].size_bytes;
    index++;
  }
  if (cumulative !== offset) return "failed";

  let checked = 0;
  while (index < parts.length && checked < MAX_VERIFY_PARTS_PER_RUN) {
    const part = parts[index];
    const object = await env.MEDIA_BUCKET.get(row.archive_object_key, {
      range: { offset, length: part.size_bytes }
    });
    if (!object) return "failed";
    const bytes = new Uint8Array(await object.arrayBuffer());
    if (bytes.byteLength !== part.size_bytes || await sha256Hex(bytes) !== part.sha256) return "failed";
    offset += part.size_bytes;
    index++;
    checked++;
  }
  if (offset < totalBytes) {
    await env.DB.prepare(
      "UPDATE media_archive_objects SET verification_offset=?,last_error_code=NULL WHERE id=? AND status='copied'"
    ).bind(offset, row.id).run();
    return "progress";
  }
  return "verified";
}

function restoreStreamingHasher(snapshot) {
  const hasher = new StreamingSha256();
  if (!snapshot) return hasher;
  const state = JSON.parse(snapshot);
  if (!Array.isArray(state.state) || state.state.length !== 8 ||
      !Array.isArray(state.buffer) || state.buffer.length !== 64 ||
      !Number.isSafeInteger(state.bufferLength) || state.bufferLength < 0 || state.bufferLength > 63 ||
      typeof state.bytesHashed !== "string" || !/^\d+$/.test(state.bytesHashed)) {
    throw new Error("invalid_sha256_checkpoint");
  }
  hasher.state = Uint32Array.from(state.state);
  hasher.buffer = Uint8Array.from(state.buffer);
  hasher.bufferLength = state.bufferLength;
  hasher.bytesHashed = BigInt(state.bytesHashed);
  return hasher;
}

function saveStreamingHasher(hasher) {
  return JSON.stringify({
    state: Array.from(hasher.state),
    buffer: Array.from(hasher.buffer),
    bufferLength: hasher.bufferLength,
    bytesHashed: hasher.bytesHashed.toString()
  });
}

async function verifyFullFile(env, row, item) {
  const hasher = restoreStreamingHasher(row.verification_state_json);
  let offset = Number(row.verification_offset || 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > item.size_bytes ||
      hasher.bytesHashed !== BigInt(offset)) return "failed";
  let chunks = 0;
  while (offset < item.size_bytes && chunks < MAX_VERIFY_FULL_CHUNKS_PER_RUN) {
    const length = Math.min(VERIFY_CHUNK_BYTES, item.size_bytes - offset);
    const object = await env.MEDIA_BUCKET.get(row.archive_object_key, { range: { offset, length } });
    if (!object) return "failed";
    const bytes = new Uint8Array(await object.arrayBuffer());
    if (bytes.byteLength !== length) return "failed";
    hasher.update(bytes);
    offset += bytes.byteLength;
    chunks++;
  }
  if (offset === item.size_bytes) return hasher.digest() === item.sha256 ? "verified" : "failed";
  await env.DB.prepare(
    "UPDATE media_archive_objects SET verification_offset=?,verification_state_json=?,last_error_code=NULL " +
    "WHERE id=? AND status='copied'"
  ).bind(offset, saveStreamingHasher(hasher), row.id).run();
  return "progress";
}

async function verifyArchiveObject(env, row, nowIso, notifyAdmin) {
  const item = await env.DB.prepare(
    "SELECT id,account_id,size_bytes,sha256,checksum_type FROM media_items WHERE id=? AND account_id=?"
  ).bind(row.media_item_id, row.account_id).first();
  if (!item) {
    await recordFailure(env, { id: row.job_id, account_id: row.account_id }, row, "media_item_missing", notifyAdmin);
    return "failed";
  }
  const [source, archive] = await Promise.all([
    env.MEDIA_BUCKET.head(row.source_object_key),
    env.MEDIA_BUCKET.head(row.archive_object_key)
  ]);
  if (!source || !archive || source.size !== item.size_bytes || archive.size !== item.size_bytes) {
    await recordFailure(env, { id: row.job_id, account_id: row.account_id }, row, "archive_object_integrity_mismatch", notifyAdmin);
    return "failed";
  }

  let result = "failed";
  try {
    if (item.checksum_type === "sha256-part-manifest-v1") {
      result = await verifyPartManifest(env, row, item, nowIso);
    } else if (item.checksum_type === "sha256-full-file-v1" && /^[a-f0-9]{64}$/.test(item.sha256 || "")) {
      result = await verifyFullFile(env, row, item);
    }
  } catch (error) {
    await recordFailure(env, { id: row.job_id, account_id: row.account_id }, row,
      String(error?.message || "archive_checksum_error").slice(0, 80), notifyAdmin);
    return "failed";
  }
  if (result === "failed") {
    await recordFailure(env, { id: row.job_id, account_id: row.account_id }, row, "archive_sha256_verification_failed", notifyAdmin);
    return "failed";
  }
  if (result === "verified") {
    await env.DB.prepare(
      "UPDATE media_archive_objects SET status='verified',verified_at=?,verification_state_json=NULL,last_error_code=NULL " +
      "WHERE id=? AND status='copied'"
    ).bind(nowIso, row.id).run();
  }
  return result;
}

async function verifyCopiedObjects(env, job, nowIso, notifyAdmin) {
  const { results: rows = [] } = await env.DB.prepare(
    "SELECT * FROM media_archive_objects WHERE job_id=? AND status='copied' ORDER BY id LIMIT ?"
  ).bind(job.id, MAX_OBJECTS_PER_RUN).all();
  for (const row of rows) {
    const result = await verifyArchiveObject(env, row, nowIso, notifyAdmin);
    if (result === "failed" || result === "progress") return false;
  }
  const state = await env.DB.prepare(
    "SELECT COUNT(*) AS total,SUM(CASE WHEN status='verified' THEN 1 ELSE 0 END) AS verified," +
    "SUM(CASE WHEN status IN ('failed','pending','copied') THEN 1 ELSE 0 END) AS unfinished " +
    "FROM media_archive_objects WHERE job_id=?"
  ).bind(job.id).first();
  if (Number(state?.unfinished || 0) > 0) {
    await env.DB.prepare("UPDATE media_archive_jobs SET status='verifying',updated_at=? WHERE id=?")
      .bind(nowIso, job.id).run();
    return false;
  }
  await env.DB.prepare(
    "UPDATE media_archive_jobs SET status='verified',verified_at=?,updated_at=? WHERE id=? AND status IN ('verifying','copying')"
  ).bind(nowIso, nowIso, job.id).run();
  return true;
}

async function deleteActiveObjects(env, job, nowIso, notifyAdmin, existingLeaseUntil = null) {
  const state = await env.DB.prepare(
    "SELECT COUNT(*) AS total,SUM(CASE WHEN status='verified' OR status='deleted' THEN 1 ELSE 0 END) AS verified " +
    "FROM media_archive_objects WHERE job_id=?"
  ).bind(job.id).first();
  const total = Number(state?.total || 0), verified = Number(state?.verified || 0);
  if (total !== verified) {
    await recordFailure(env, job, null, "not_all_archive_objects_verified", notifyAdmin);
    return false;
  }
  const currentJob = await env.DB.prepare(
    "SELECT status,cancellation_notice_at,day88_notice_at,day89_notice_at,day90_notice_at FROM media_archive_jobs WHERE id=?"
  ).bind(job.id).first();
  if (!currentJob || !["verified", "deleting_active"].includes(currentJob.status) ||
      !currentJob.cancellation_notice_at || !currentJob.day88_notice_at ||
      !currentJob.day89_notice_at || !currentJob.day90_notice_at) return false;
  if (!mayDeleteActiveMedia({
    archiveObjectCount: total,
    verifiedArchiveObjectCount: verified,
    archiveJobStatus: "verified",
    now: Date.parse(nowIso),
    graceUntil: job.grace_until
  })) return false;

  const deletionLeaseUntil = existingLeaseUntil || new Date(Date.parse(nowIso) + 20 * 60 * 1000).toISOString();
  const claimed = existingLeaseUntil
    ? currentJob.status === "verified"
      ? await env.DB.prepare(
          "UPDATE media_archive_jobs SET status='deleting_active',updated_at=? " +
          "WHERE id=? AND status='verified' AND cleanup_claimed_until=?"
        ).bind(nowIso, job.id, existingLeaseUntil).run()
      : { meta: { changes: 1 } }
    : currentJob.status === "verified"
      ? await env.DB.prepare(
          "UPDATE media_archive_jobs SET status='deleting_active',cleanup_claimed_until=?,updated_at=? " +
          "WHERE id=? AND status='verified' AND (cleanup_claimed_until IS NULL OR cleanup_claimed_until<=?)"
        ).bind(deletionLeaseUntil, nowIso, job.id, nowIso).run()
      : await env.DB.prepare(
          "UPDATE media_archive_jobs SET cleanup_claimed_until=?,updated_at=? " +
          "WHERE id=? AND status='deleting_active' AND (cleanup_claimed_until IS NULL OR cleanup_claimed_until<=?)"
        ).bind(deletionLeaseUntil, nowIso, job.id, nowIso).run();
  if (Number(claimed.meta?.changes || 0) !== 1) return false;
  const { results: rows = [] } = await env.DB.prepare(
    "SELECT * FROM media_archive_objects WHERE job_id=? AND status='verified' ORDER BY id LIMIT ?"
  ).bind(job.id, MAX_OBJECTS_PER_RUN).all();
  for (const row of rows) {
    try {
      const item = await env.DB.prepare(
        "SELECT object_key FROM media_items WHERE id=? AND account_id=?"
      ).bind(row.media_item_id, job.account_id).first();
      if (!item) {
        await recordFailure(env, job, row, "media_item_missing_before_active_delete", notifyAdmin);
        return false;
      }
      const verifiedArchive = await env.MEDIA_BUCKET.head(row.archive_object_key);
      if (!matchesVerifiedArchiveObject(row, verifiedArchive)) {
        const sourceStillExists = await env.MEDIA_BUCKET.head(row.source_object_key);
        if (sourceStillExists && item.object_key === row.archive_object_key) {
          await env.DB.prepare(
            "UPDATE media_items SET object_key=?,updated_at=? WHERE id=? AND account_id=? AND object_key=?"
          ).bind(row.source_object_key, nowIso, row.media_item_id, job.account_id, row.archive_object_key).run();
        }
        await recordFailure(env, job, row, "archive_changed_after_verification", notifyAdmin);
        return false;
      }
      if (item.object_key === row.source_object_key) {
        const switched = await env.DB.prepare(
          "UPDATE media_items SET object_key=?,updated_at=? WHERE id=? AND account_id=? AND object_key=?"
        ).bind(row.archive_object_key, nowIso, row.media_item_id, job.account_id, row.source_object_key).run();
        if (Number(switched.meta?.changes || 0) !== 1) {
          await recordFailure(env, job, row, "media_item_pointer_switch_not_confirmed", notifyAdmin);
          return false;
        }
      } else if (item.object_key !== row.archive_object_key) {
        await recordFailure(env, job, row, "media_item_pointer_changed_before_active_delete", notifyAdmin);
        return false;
      }

      const source = await env.MEDIA_BUCKET.head(row.source_object_key);
      if (source) await env.MEDIA_BUCKET.delete(row.source_object_key);
      const remaining = await env.MEDIA_BUCKET.head(row.source_object_key);
      if (remaining) {
        await recordFailure(env, job, row, "active_object_delete_not_confirmed", notifyAdmin);
        return false;
      }
      await env.DB.prepare(
        "UPDATE media_archive_objects SET status='deleted',deleted_at=?,last_error_code=NULL WHERE id=? AND status='verified'"
      ).bind(nowIso, row.id).run();
    } catch (error) {
      // R2 deletion may have succeeded even if its response or the following
      // D1 status checkpoint failed. If the source is now absent and the
      // verified archive is intact, leave the row verified and the job in
      // deleting_active so the next scheduled run can safely checkpoint it.
      try {
        const [sourceAfterError, archiveAfterError] = await Promise.all([
          env.MEDIA_BUCKET.head(row.source_object_key),
          env.MEDIA_BUCKET.head(row.archive_object_key)
        ]);
        if (!sourceAfterError && matchesVerifiedArchiveObject(row, archiveAfterError)) {
          console.warn("Hosted-storage archive deletion is complete; D1 checkpoint will retry",
            job.id, row.id, String(error?.message || "checkpoint pending").slice(0, 120));
          if (!existingLeaseUntil) {
            await releaseHostedStorageArchiveProcessingLease(env, job.id, deletionLeaseUntil, nowIso);
          }
          return false;
        }
      } catch (inspectionError) {
        console.error("Could not confirm hosted-storage archive deletion after an error",
          job.id, row.id, String(inspectionError?.message || "inspection failed").slice(0, 120));
      }
      await recordFailure(env, job, row, "active_object_delete_failed", notifyAdmin);
      return false;
    }
  }
  const remaining = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM media_archive_objects WHERE job_id=? AND status<>'deleted'"
  ).bind(job.id).first();
  if (Number(remaining?.count || 0) === 0) {
    const completed = await env.DB.prepare(
      "UPDATE media_archive_jobs SET status='completed',completed_at=?,cleanup_claimed_until=NULL,updated_at=? " +
      "WHERE id=? AND status='deleting_active'"
    ).bind(nowIso, nowIso, job.id).run();
    return Number(completed.meta?.changes || 0) === 1;
  }
  // This invocation finished its bounded batch normally. Release the lease so
  // the next minute's scheduled run can continue; a crashed Worker still
  // leaves the lease to expire naturally.
  if (!existingLeaseUntil) {
    await releaseHostedStorageArchiveProcessingLease(env, job.id, deletionLeaseUntil, nowIso);
  }
  return false;
}

export async function cleanSupersededArchive(env, job, nowIso, notifyAdmin) {
  // Claim cleanup before touching R2. This serializes resubscription cleanup
  // against the irreversible active-copy deletion phase.
  const claimUntil = new Date(Date.parse(nowIso) + 20 * 60 * 1000).toISOString();
  const claim = await env.DB.prepare(
    "UPDATE media_archive_jobs SET status='superseded',cleanup_claimed_until=?,updated_at=? WHERE id=? " +
    "AND (cleanup_claimed_until IS NULL OR cleanup_claimed_until<=?) AND " +
    "(status IN ('scheduled','copying','verifying','verified','blocked') OR " +
    "(status='superseded' AND completed_at IS NULL))"
  ).bind(claimUntil, nowIso, job.id, nowIso).run();
  if (Number(claim.meta?.changes || 0) !== 1) return false;
  const { results: rows = [] } = await env.DB.prepare(
    "SELECT o.*,i.object_key AS current_object_key FROM media_archive_objects o " +
    "JOIN media_items i ON i.id=o.media_item_id AND i.account_id=? WHERE o.job_id=?"
  ).bind(job.account_id, job.id).all();
  for (const row of rows) {
    try {
      let activeKey = row.current_object_key === row.archive_object_key;
      const source = await env.MEDIA_BUCKET.head(row.source_object_key);
      const archive = await env.MEDIA_BUCKET.head(row.archive_object_key);
      if (activeKey && !matchesVerifiedArchiveObject(row, archive)) {
        // A resubscription can supersede an archive job after the library
        // pointer has moved. Never discard the original until the archive
        // still matches its verified size/ETag; restore the original source
        // when its own captured size/ETag remain intact.
        const sourceIntact = !!source && source.size === Number(row.size_bytes) &&
          (!row.source_etag || source.etag === row.source_etag);
        if (!sourceIntact) {
          await recordFailure(env, job, row, "resubscription_archive_and_source_integrity_unconfirmed", notifyAdmin);
          return false;
        }
        const restored = await env.DB.prepare(
          "UPDATE media_items SET object_key=?,updated_at=? WHERE id=? AND account_id=? AND object_key=?"
        ).bind(row.source_object_key, nowIso, row.media_item_id, job.account_id, row.archive_object_key).run();
        if (Number(restored.meta?.changes || 0) !== 1) {
          await recordFailure(env, job, row, "resubscription_archive_source_restore_failed", notifyAdmin);
          return false;
        }
        activeKey = false;
      }
      if (activeKey) {
        if (source) {
          await env.MEDIA_BUCKET.delete(row.source_object_key);
          const remainingSource = await env.MEDIA_BUCKET.head(row.source_object_key);
          if (remainingSource) {
            await recordFailure(env, job, row, "superseded_active_copy_delete_not_confirmed", notifyAdmin);
            return false;
          }
        }
        continue;
      }
      if (source) {
        if (archive) await env.MEDIA_BUCKET.delete(row.archive_object_key);
        if (row.archive_upload_id && !archive) {
          try {
            await env.MEDIA_BUCKET.resumeMultipartUpload(row.archive_object_key, row.archive_upload_id).abort();
          } catch (error) {
            // Keep the upload ID and the superseded job pending so the next
            // scheduled run can retry. Never orphan an unconfirmed multipart abort.
            console.warn("Superseded hosted-storage archive multipart abort is still pending",
              job.id, row.id, String(error?.message || "abort failed").slice(0, 120));
            await env.DB.prepare(
              "UPDATE media_archive_jobs SET cleanup_claimed_until=NULL,updated_at=? " +
              "WHERE id=? AND status='superseded' AND cleanup_claimed_until=?"
            ).bind(nowIso, job.id, claimUntil).run();
            return false;
          }
        }
        await env.DB.prepare(
          "UPDATE media_archive_objects SET archive_upload_id=NULL,copy_parts_json=NULL,status=CASE WHEN status='deleted' THEN status ELSE 'failed' END," +
          "last_error_code='superseded_before_active_delete' WHERE id=? AND job_id=?"
        ).bind(row.id, job.id).run();
      } else if (matchesVerifiedArchiveObject(row, archive) && ["verified","deleted"].includes(row.status)) {
        await env.DB.prepare(
          "UPDATE media_items SET object_key=?,updated_at=? WHERE id=? AND account_id=? AND object_key=?"
        ).bind(row.archive_object_key, nowIso, row.media_item_id, job.account_id, row.source_object_key).run();
      } else {
        await recordFailure(env, job, row, "source_missing_before_archive_was_verified", notifyAdmin);
        return false;
      }
    } catch (error) {
      await recordFailure(env, job, row, "superseded_archive_cleanup_failed", notifyAdmin);
      return false;
    }
  }
  await env.DB.prepare(
    "UPDATE media_archive_jobs SET status='superseded',completed_at=COALESCE(completed_at,?),cleanup_claimed_until=NULL,updated_at=? " +
    "WHERE id=? AND status='superseded' AND completed_at IS NULL"
  ).bind(nowIso, nowIso, job.id).run();
  return true;
}

/** Copy on day 88, SHA-256 verify on day 89, and only then remove active copies on day 90. */
export async function claimHostedStorageArchiveProcessingLease(env, job, nowIso) {
  const leaseUntil = new Date(Date.parse(nowIso) + 20 * 60 * 1000).toISOString();
  const claim = await env.DB.prepare(
    "UPDATE media_archive_jobs SET cleanup_claimed_until=?,updated_at=? WHERE id=? AND status=? " +
    "AND (cleanup_claimed_until IS NULL OR cleanup_claimed_until<=?)"
  ).bind(leaseUntil, nowIso, job.id, job.status, nowIso).run();
  return Number(claim?.meta?.changes || 0) === 1 ? leaseUntil : null;
}

export async function releaseHostedStorageArchiveProcessingLease(env, jobId, leaseUntil, nowIso) {
  if (!leaseUntil) return false;
  const released = await env.DB.prepare(
    "UPDATE media_archive_jobs SET cleanup_claimed_until=NULL,updated_at=? " +
    "WHERE id=? AND cleanup_claimed_until=?"
  ).bind(nowIso, jobId, leaseUntil).run();
  return Number(released?.meta?.changes || 0) === 1;
}

export async function processHostedStorageArchiveJobs(env, { notifyAdmin, sendEmail, nowMs = Date.now() } = {}) {
  if (!env.MEDIA_BUCKET || !env.DB) return 0;
  const nowIso = new Date(nowMs).toISOString();
  let jobs = [];
  try {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO media_archive_jobs(id,account_id,subscription_id,grace_started_at,grace_until,status,created_at,updated_at) " +
      "SELECT lower(hex(randomblob(16))),s.account_id,s.id,s.grace_started_at,s.grace_until,'scheduled',?,? " +
      "FROM media_storage_subscriptions s WHERE s.status='canceled' AND s.grace_started_at IS NOT NULL " +
      "AND s.grace_until IS NOT NULL " +
      "AND NOT EXISTS (SELECT 1 FROM media_storage_subscriptions newer WHERE newer.account_id=s.account_id AND newer.id<>s.id " +
      "AND newer.status IN ('checkout_pending','incomplete','trialing','active','cancel_pending')) " +
      "AND NOT EXISTS (SELECT 1 FROM media_archive_jobs j WHERE j.subscription_id=s.id)"
    ).bind(nowIso, nowIso).run();
    const result = await env.DB.prepare(
      "SELECT * FROM media_archive_jobs WHERE status IN ('scheduled','copying','verifying','verified','deleting_active','superseded','blocked') " +
      "AND ((status='superseded' AND completed_at IS NULL) OR " +
      "(status NOT IN ('superseded','blocked') AND (cancellation_notice_at IS NULL OR grace_until<=?)) OR " +
      "(status='blocked' AND (last_error_code IN ('archive_copy_not_complete_by_day_90'," +
      "'archive_verification_not_complete_by_day_90','active_uploads_still_pending_at_day_90') OR " +
      "EXISTS (SELECT 1 FROM media_storage_subscriptions newer " +
      "WHERE newer.account_id=media_archive_jobs.account_id AND newer.id<>media_archive_jobs.subscription_id " +
      "AND newer.status IN ('active','trialing'))))) ORDER BY grace_until LIMIT 5"
    ).bind(new Date(nowMs + 2 * 24 * 60 * 60 * 1000).toISOString()).all();
    jobs = result.results || [];
  } catch (error) {
    console.error("Hosted-storage archive schema is not available in this environment", String(error?.message || "schema unavailable").slice(0, 120));
    return 0;
  }
  let processed = 0;
  for (const job of jobs) {
    if (job.status === "superseded") {
      await cleanSupersededArchive(env, job, nowIso, notifyAdmin);
      processed++;
      continue;
    }
    // Once the worker has atomically claimed active-copy deletion, finish the
    // verified pointer migration. Resubscription cleanup must not race it.
    if (job.status === "deleting_active") {
      await deleteActiveObjects(env, job, nowIso, notifyAdmin);
      processed++;
      continue;
    }
    const [subscription, replacement] = await Promise.all([
      env.DB.prepare(
        "SELECT status FROM media_storage_subscriptions WHERE id=? AND account_id=?"
      ).bind(job.subscription_id, job.account_id).first(),
      env.DB.prepare(
        "SELECT id,status FROM media_storage_subscriptions WHERE account_id=? AND id<>? " +
        "AND status IN ('checkout_pending','incomplete','trialing','active','cancel_pending') ORDER BY created_at DESC LIMIT 1"
      ).bind(job.account_id, job.subscription_id).first()
    ]);
    if (subscription && subscription.status !== "canceled") {
      await cleanSupersededArchive(env, job, nowIso, notifyAdmin);
      processed++;
      continue;
    }
    if (replacement && ["active","trialing"].includes(replacement.status)) {
      await cleanSupersededArchive(env, job, nowIso, notifyAdmin);
      processed++;
      continue;
    }
    if (replacement && ["checkout_pending","incomplete","cancel_pending"].includes(replacement.status)) {
      continue;
    }
    if (job.status === "blocked" && [
      "archive_copy_not_complete_by_day_90",
      "archive_verification_not_complete_by_day_90",
      "active_uploads_still_pending_at_day_90"
    ].includes(job.last_error_code)) {
      const resumedStatus = job.last_error_code === "archive_verification_not_complete_by_day_90" ? "verifying" : "copying";
      const resumed = await env.DB.prepare(
        "UPDATE media_archive_jobs SET status=?,last_error_code=NULL,updated_at=? WHERE id=? " +
        "AND status='blocked' AND last_error_code=? AND (cleanup_claimed_until IS NULL OR cleanup_claimed_until<=?)"
      ).bind(resumedStatus, nowIso, job.id, job.last_error_code, nowIso).run();
      if (Number(resumed?.meta?.changes || 0) !== 1) continue;
      job.status = resumedStatus;
      job.last_error_code = null;
    }
    // Serialize normal archive copy/verification work against overlapping
    // cron invocations and resubscription cleanup. The same expiring lease is
    // used by cleanup and active-copy deletion.
    const processingLeaseUntil = await claimHostedStorageArchiveProcessingLease(env, job, nowIso);
    if (!processingLeaseUntil) continue;
    try {
    const phase = hostedStorageArchivePhase({ graceStartedAt: job.grace_started_at, now: nowMs });
    if (!job.cancellation_notice_at && !await sendLifecycleNotice(env, job, 0, sendEmail, notifyAdmin, nowIso)) continue;
    if (phase === "grace") continue;
    if (!job.day88_notice_at && !await sendLifecycleNotice(env, job, 88, sendEmail, notifyAdmin, nowIso)) continue;
    if (phase === "day_90" && ["scheduled", "copying", "verifying"].includes(job.status) &&
        !job.day90_delay_notice_at) {
      await sendLifecycleNotice(env, job, 91, sendEmail, notifyAdmin, nowIso);
    }
    if (await activeUploadsRemain(env, job.account_id, nowIso)) continue;
    if (job.status === "scheduled" || job.status === "copying") {
      await syncArchiveObjects(env, job, nowIso);
      await copyPendingObjects(env, job, nowIso, notifyAdmin);
      processed++;
      continue;
    }
    if (job.status === "verifying") {
      const verified = await verifyCopiedObjects(env, job, nowIso, notifyAdmin);
      if (verified && phase !== "day_88") {
        await sendLifecycleNotice(env, job, 89, sendEmail, notifyAdmin, nowIso);
      }
      processed++;
      continue;
    }
    if (job.status === "verified" && phase !== "day_88" &&
        !await sendLifecycleNotice(env, job, 89, sendEmail, notifyAdmin, nowIso)) continue;
    if ((job.status === "verified" || job.status === "deleting_active") && phase === "day_90") {
      if (!await sendLifecycleNotice(env, job, 90, sendEmail, notifyAdmin, nowIso)) continue;
      await deleteActiveObjects(env, job, nowIso, notifyAdmin, processingLeaseUntil);
      processed++;
    }
    } finally {
      // Release after a normally completed invocation; if the Worker is
      // terminated before finally runs, the lease expires and recovery resumes.
      await releaseHostedStorageArchiveProcessingLease(env, job.id, processingLeaseUntil, nowIso);
    }
  }
  return processed;
}