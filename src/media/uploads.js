import { SESSION_COOKIE_NAME, hashOpaqueToken } from "./foundation.js";
export const MAX_MEDIA_UPLOAD_BYTES = 10 * 1000 ** 3;
export const MULTIPART_PART_BYTES = 32 * 1024 * 1024;
export const UPLOAD_RESERVATION_TTL_SECONDS = 12 * 60 * 60;

const ALLOWED_CONTENT_TYPES = new Set([
  "audio/mpeg", "audio/mp4", "audio/webm", "audio/wav", "audio/x-wav",
  "video/mp4", "video/webm", "video/quicktime"
]);
const encoder = new TextEncoder();

export async function persistUploadMultipartRetryCheckpoint(env, reservationId, uploadId, nowIso) {
  if (typeof uploadId !== "string" || !uploadId) return false;
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const saved = await env.DB.prepare(
        "UPDATE media_upload_reservations SET multipart_upload_id=COALESCE(multipart_upload_id,?),updated_at=? " +
        "WHERE id=? AND status='active'"
      ).bind(uploadId, nowIso, reservationId).run();
      if (Number(saved?.meta?.changes || 0) === 1) return true;
      const existing = await env.DB.prepare(
        "SELECT multipart_upload_id,status FROM media_upload_reservations WHERE id=?"
      ).bind(reservationId).first();
      return existing?.multipart_upload_id === uploadId;
    } catch (error) {
      lastError = error;
    }
  }
  console.error("Could not durably checkpoint failed hosted upload multipart ID", reservationId,
    String(lastError?.message || "checkpoint failed").slice(0, 120));
  return false;
}

function hex(bytes) { return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join(""); }

function readCookie(request, name) {
  for (const part of String(request.headers.get("cookie") || "").split(";")) {
    const index = part.indexOf("=");
    if (index >= 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return "";
}

function safeFileName(value) {
  if (typeof value !== "string") return null;
  const clean = value.normalize("NFC").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (/[\\/]/.test(clean)) return null;
  if (!clean || clean.length > 180 || clean === "." || clean === "..") return null;
  return clean;
}

export function validateUploadRequest(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const displayName = safeFileName(data.fileName);
  const contentType = typeof data.contentType === "string" ? data.contentType.trim().toLowerCase() : "";
  const sizeBytes = data.sizeBytes;
  if (data.sha256 !== undefined && data.sha256 !== null && data.sha256 !== "") return null;
  const idempotencyKey = typeof data.idempotencyKey === "string" ? data.idempotencyKey : "";
  if (!displayName || !ALLOWED_CONTENT_TYPES.has(contentType)) return null;
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_MEDIA_UPLOAD_BYTES) return null;
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(idempotencyKey)) return null;
  return { displayName, contentType, sizeBytes, sha256: null, idempotencyKey };
}

async function authenticatedAccount(request, env, nowIso) {
  const token = readCookie(request, SESSION_COOKIE_NAME);
  if (!/^[a-f0-9]{64}$/i.test(token)) return null;
  const tokenHash = await hashOpaqueToken(token);
  return env.DB.prepare("SELECT a.id,a.email_normalized FROM media_sessions s JOIN media_accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND a.status='active'")
    .bind(tokenHash, nowIso).first();
}

async function readJson(request, maxBytes = 8192) {
  const type = String(request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return { error: 415 };
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maxBytes) return { error: 413 };
  const raw = await request.text();
  if (encoder.encode(raw).byteLength > maxBytes) return { error: 413 };
  try { return { data: JSON.parse(raw) }; } catch { return { error: 400 }; }
}

function auditStatement(env, { accountId, actorId, action, targetId, outcome, requestId, metadata = {} }) {
  return env.DB.prepare("INSERT INTO media_audit_log(id,account_id,actor_type,actor_id,action,target_type,target_id,outcome,request_id,metadata_json,created_at) SELECT ?,?,'account',?,?,'media_item',?,?,?,?,? WHERE changes()=1")
    .bind(crypto.randomUUID(), accountId, actorId, action, targetId, outcome, requestId, JSON.stringify(metadata).slice(0, 2000), new Date().toISOString());
}

async function hostedStorageUploadsBlocked(env, accountId) {
  const billingState = await env.DB.prepare(
    "SELECT status FROM media_storage_subscriptions WHERE account_id=? ORDER BY created_at DESC LIMIT 1"
  ).bind(accountId).first();
  return !!billingState && ["past_due","unpaid","paused","cancel_pending","canceled"].includes(billingState.status);
}

async function stopUploadForBilling(env, row, nowIso) {
  const marked = await env.DB.prepare(
    "UPDATE media_upload_reservations SET cancel_requested_at=COALESCE(cancel_requested_at,?),updated_at=? " +
    "WHERE id=? AND account_id=? AND status='active'"
  ).bind(nowIso, nowIso, row.reservation_id, row.account_id).run();
  if (Number(marked.meta?.changes || 0) === 1) {
    await cleanupCancelingUpload(env, { ...row, cancel_requested_at: row.cancel_requested_at || nowIso }, nowIso);
  }
}

async function createUploadIntent({ request, env, json }) {
  const now = new Date(), nowIso = now.toISOString();
  const account = await authenticatedAccount(request, env, nowIso);
  if (!account) return json({ error: "Sign in to your hosted media account first." }, 401);
  if (env.MEDIA_UPLOADS_ENABLED !== "true" || !env.MEDIA_BUCKET) return json({ error: "Hosted uploads are not enabled yet. Your account and browser-only recording remain available." }, 503);
  if (await hostedStorageUploadsBlocked(env, account.id)) {
    return json({ error: "New uploads are paused because hosted-storage billing is not active. Existing recordings remain available to download during the grace period." }, 402);
  }
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error === 413 ? "Request too large." : parsed.error === 415 ? "Send JSON." : "Invalid JSON." }, parsed.error);
  const input = validateUploadRequest(parsed.data);
  if (!input) return json({ error: "Check the file name, supported media type, file size, and idempotency key." }, 400);
  const partCount = Math.ceil(input.sizeBytes / MULTIPART_PART_BYTES);
  if (partCount < 1 || partCount > 10000) return json({ error: "This recording is larger than the supported multipart limit." }, 400);
  const itemId = crypto.randomUUID(), reservationId = crypto.randomUUID();
  const objectKey = "accounts/" + account.id + "/items/" + itemId;
  const expiresAt = new Date(now.getTime() + UPLOAD_RESERVATION_TTL_SECONDS * 1000).toISOString();
  const insertItem = env.DB.prepare(
    "INSERT INTO media_items(id,account_id,object_key,display_name,content_type,size_bytes,sha256,visibility,status,created_at,updated_at) " +
    "SELECT ?,?,?,?,?,0,?,'private','uploading',?,? WHERE ? <= (" +
    "COALESCE((SELECT allocated_bytes FROM media_storage_subscriptions WHERE account_id=? AND status IN ('active','trialing','past_due','unpaid','paused','cancel_pending','canceled') ORDER BY created_at DESC LIMIT 1), 2000000000 + COALESCE((SELECT SUM(bytes) FROM media_storage_grants WHERE account_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)),0)) " +
    "- COALESCE((SELECT SUM(size_bytes) FROM media_items WHERE account_id=? AND status IN ('ready','deleting')),0) " +
    "- COALESCE((SELECT SUM(reserved_bytes) FROM media_upload_reservations WHERE account_id=? AND status='active' AND (expires_at>? OR cancel_requested_at IS NOT NULL)),0) " +
    "- COALESCE((SELECT SUM(reserved_bytes) FROM live_broadcast_storage_reservations WHERE account_id=? AND status='active' AND expires_at>?),0)) " +
    "AND NOT EXISTS(SELECT 1 FROM media_upload_reservations WHERE account_id=? AND idempotency_key=?) " +
    "AND NOT EXISTS(SELECT 1 FROM media_storage_subscriptions WHERE account_id=? AND status IN ('past_due','unpaid','paused','cancel_pending','canceled'))"
  ).bind(itemId, account.id, objectKey, input.displayName, input.contentType, input.sha256, nowIso, nowIso,
    input.sizeBytes, account.id, account.id, nowIso, account.id, account.id, nowIso, account.id, nowIso, account.id, input.idempotencyKey, account.id);
  const insertReservation = env.DB.prepare(
    "INSERT INTO media_upload_reservations(id,account_id,media_item_id,idempotency_key,reserved_bytes,status,expires_at,created_at,updated_at) " +
    "SELECT ?,?,?,?,?,'active',?,?,? WHERE changes()=1"
  ).bind(reservationId, account.id, itemId, input.idempotencyKey, input.sizeBytes, expiresAt, nowIso, nowIso);
  const audit = auditStatement(env, { accountId: account.id, actorId: account.id, action: "upload.intent.created", targetId: itemId, outcome: "success", requestId: request.headers.get("cf-ray") || "", metadata: { bytes: input.sizeBytes, contentType: input.contentType, multipart: true } });
  const results = await env.DB.batch([insertItem, insertReservation, audit]);
  if (!results[0]?.meta?.changes || !results[1]?.meta?.changes) {
    await env.DB.prepare("DELETE FROM media_items WHERE id=? AND account_id=? AND status='uploading' AND NOT EXISTS(SELECT 1 FROM media_upload_reservations WHERE media_item_id=?)").bind(itemId, account.id, itemId).run();
    const existing = await env.DB.prepare("SELECT id FROM media_upload_reservations WHERE account_id=? AND idempotency_key=?").bind(account.id, input.idempotencyKey).first();
    return json({ error: existing ? "That upload request was already used. Start a new upload." : "There is not enough available storage for this upload." }, 409);
  }
  let multipart;
  try {
    multipart = await env.MEDIA_BUCKET.createMultipartUpload(objectKey, { httpMetadata: { contentType: input.contentType, cacheControl: "private, no-store" } });
    const saved = await env.DB.prepare("UPDATE media_upload_reservations SET multipart_upload_id=?,updated_at=? WHERE id=? AND account_id=? AND status='active'").bind(multipart.uploadId, nowIso, reservationId, account.id).run();
    if (!saved?.meta?.changes) throw new Error("Could not safely save the multipart upload reference.");
    const state = await env.DB.prepare("SELECT status,cancel_requested_at FROM media_upload_reservations WHERE id=? AND account_id=?").bind(reservationId, account.id).first();
    if (state?.status !== "active" || state?.cancel_requested_at) throw new Error("Upload cancellation began during initialization.");
  } catch (error) {
    const failedAt = new Date().toISOString();
    let abortConfirmed = !multipart;
    if (multipart) {
      // If the initial D1 checkpoint failed, retry it before and after abort
      // handling. A confirmed checkpoint lets the scheduled cleanup retry an
      // abort after this invocation has ended.
      let checkpointed = await persistUploadMultipartRetryCheckpoint(env, reservationId, multipart.uploadId, failedAt);
      try { await multipart.abort(); abortConfirmed = true; }
      catch (abortError) {
        if (!checkpointed) {
          checkpointed = await persistUploadMultipartRetryCheckpoint(env, reservationId, multipart.uploadId, failedAt);
        }
        if (!checkpointed) {
          console.error("Multipart initialization abort and durable checkpoint both failed; reservation remains held for investigation", itemId,
            String(abortError?.message || "abort error").slice(0, 120));
        } else {
          console.warn("Multipart initialization abort deferred to scheduled cleanup", itemId,
            String(abortError?.message || "abort error").slice(0, 120));
        }
      }
    }
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE media_upload_reservations SET " +
        "status=CASE WHEN ?=1 THEN CASE WHEN cancel_requested_at IS NOT NULL THEN 'cancelled' ELSE 'failed' END ELSE 'active' END," +
        "cancel_requested_at=CASE WHEN ?=1 THEN cancel_requested_at ELSE COALESCE(cancel_requested_at,?) END,updated_at=? " +
        "WHERE id=? AND status='active'"
      ).bind(abortConfirmed ? 1 : 0, abortConfirmed ? 1 : 0, failedAt, failedAt, reservationId),
      env.DB.prepare("UPDATE media_items SET status='quarantined',updated_at=? WHERE id=? AND account_id=? AND status='uploading'").bind(failedAt, itemId, account.id),
      env.DB.prepare("DELETE FROM media_upload_parts WHERE reservation_id=? AND EXISTS(SELECT 1 FROM media_upload_reservations WHERE id=? AND status IN ('cancelled','failed'))").bind(reservationId, reservationId)
    ]);
    console.error("Could not initialize multipart media upload", itemId, String(error?.message || "storage error").slice(0, 160));
    return json({ error: "Secure upload could not be initialized. Please try again." }, 503);
  }
  return json({ ok: true, mediaItemId: itemId, reservationId, partSizeBytes: MULTIPART_PART_BYTES, partCount, reservationExpiresAt: expiresAt }, 201);
}

async function uploadMediaPart({ request, env, json }) {
  const nowIso = new Date().toISOString();
  const account = await authenticatedAccount(request, env, nowIso);
  if (!account) return json({ error: "Sign in to your hosted media account first." }, 401);
  if (env.MEDIA_UPLOADS_ENABLED !== "true" || !env.MEDIA_BUCKET) return json({ error: "Hosted uploads are not enabled yet." }, 503);
  const pathParts = new URL(request.url).pathname.split("/");
  if (pathParts.length !== 7 || pathParts[1] !== "api" || pathParts[2] !== "media" ||
      pathParts[3] !== "uploads" || pathParts[5] !== "parts" ||
      !/^[0-9a-f-]{36}$/i.test(pathParts[4]) || !/^\d+$/.test(pathParts[6]) || !request.body) {
    return json({ error: "Invalid upload part." }, 400);
  }
  const mediaItemId = pathParts[4], partNumber = Number(pathParts[6]);
  if (!Number.isSafeInteger(partNumber) || partNumber < 1 || partNumber > 10000) return json({ error: "Invalid upload part number." }, 400);
  // Upload-part requests bypass the IP-only edge limiter so large legitimate
  // uploads can complete reliably. Enforce a second 400/minute limit keyed to
  // the authenticated account to prevent distributing part traffic across IPs.
  const accountRateKey = hex(await crypto.subtle.digest(
    "SHA-256", encoder.encode("media-upload-part-account|" + account.id)
  ));
  const accountRateWindow = Math.floor(Date.parse(nowIso) / 60000);
  const accountRate = await env.DB.prepare(
    "INSERT INTO api_rate_limits(key,window_start,count) VALUES(?,?,1) " +
    "ON CONFLICT(key) DO UPDATE SET count=CASE WHEN window_start=excluded.window_start THEN count+1 ELSE 1 END," +
    "window_start=excluded.window_start RETURNING count"
  ).bind(accountRateKey, accountRateWindow).first();
  if (Number(accountRate?.count || 0) > 400) {
    return json({ error: "Too many upload parts were sent for this account. Please wait a minute and retry." }, 429,
      { "retry-after": "60" });
  }
  const row = await env.DB.prepare(
    "SELECT i.id AS media_item_id,i.object_key,r.id AS reservation_id,r.account_id,r.reserved_bytes,r.expires_at,r.status AS reservation_status,r.cancel_requested_at,r.multipart_upload_id " +
    "FROM media_items i JOIN media_upload_reservations r ON r.media_item_id=i.id AND r.account_id=i.account_id " +
    "WHERE i.id=? AND i.account_id=? AND i.status='uploading'"
  ).bind(mediaItemId, account.id).first();
  if (!row) return json({ error: "Upload not found." }, 404);
  if (row.reservation_status !== "active" || row.cancel_requested_at || row.expires_at <= nowIso || !row.multipart_upload_id) return json({ error: "Upload reservation expired or cancellation has started. Start a new upload only after cleanup is complete." }, 410);
  if (await hostedStorageUploadsBlocked(env, account.id)) {
    await stopUploadForBilling(env, row, nowIso);
    return json({ error: "This upload was stopped because hosted-storage billing is not active. Existing recordings remain available during the grace period." }, 402);
  }
  const partCount = Math.ceil(row.reserved_bytes / MULTIPART_PART_BYTES);
  if (partNumber > partCount) return json({ error: "Upload part number is outside this file." }, 400);
  const expectedBytes = Math.min(MULTIPART_PART_BYTES, row.reserved_bytes - (partNumber - 1) * MULTIPART_PART_BYTES);
  const declaredBytes = Number(request.headers.get("content-length") || 0);
  if (declaredBytes !== expectedBytes) return json({ error: "This upload part must have its exact expected Content-Length." }, 411);
  try {
    // Hash each bounded part with native Web Crypto rather than re-reading the
    // entire completed multi-gigabyte object in one Worker invocation.
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength !== expectedBytes) return json({ error: "The uploaded part did not contain its exact expected number of bytes." }, 422);
    const digest = hex(await crypto.subtle.digest("SHA-256", bytes));
    const multipart = env.MEDIA_BUCKET.resumeMultipartUpload(row.object_key, row.multipart_upload_id);
    const uploaded = await multipart.uploadPart(partNumber, bytes);
    const saved = await env.DB.prepare(
      "INSERT INTO media_upload_parts(id,reservation_id,media_item_id,account_id,part_number,size_bytes,sha256,etag,created_at,updated_at) " +
      "SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM media_upload_reservations WHERE id=? AND account_id=? AND status='active' AND cancel_requested_at IS NULL AND expires_at>?) " +
      "AND NOT EXISTS(SELECT 1 FROM media_storage_subscriptions WHERE account_id=? AND status IN ('past_due','unpaid','paused','cancel_pending','canceled')) " +
      "ON CONFLICT(reservation_id,part_number) DO UPDATE SET size_bytes=excluded.size_bytes,sha256=excluded.sha256,etag=excluded.etag,updated_at=excluded.updated_at"
    ).bind(crypto.randomUUID(), row.reservation_id, mediaItemId, account.id, partNumber, expectedBytes, digest, uploaded.etag, nowIso, nowIso, row.reservation_id, account.id, nowIso, account.id).run();
    if (!saved?.meta?.changes) {
      if (await hostedStorageUploadsBlocked(env, account.id)) {
        await stopUploadForBilling(env, row, nowIso);
        return json({ error: "This upload was stopped because hosted-storage billing is not active. Existing recordings remain available during the grace period." }, 402);
      }
      return json({ error: "The upload reservation expired before this part could be recorded. Start a new upload." }, 410);
    }
    return json({ ok: true, part: { partNumber, etag: uploaded.etag, sha256: digest }, sizeBytes: expectedBytes });
  } catch (error) {
    console.warn("Multipart media part failed", mediaItemId, partNumber, String(error?.message || "upload error").slice(0, 160));
    return json({ error: "This upload part did not finish. Please retry this part." }, 502);
  }
}

async function completeUpload({ request, env, json }) {
  const now = new Date(), nowIso = now.toISOString();
  const account = await authenticatedAccount(request, env, nowIso);
  if (!account) return json({ error: "Sign in to your hosted media account first." }, 401);
  if (env.MEDIA_UPLOADS_ENABLED !== "true" || !env.MEDIA_BUCKET) return json({ error: "Hosted uploads are not enabled yet." }, 503);
  const parsed = await readJson(request, 64 * 1024);
  if (parsed.error) return json({ error: parsed.error === 413 ? "Request too large." : parsed.error === 415 ? "Send JSON." : "Invalid JSON." }, parsed.error);
  const mediaItemId = typeof parsed.data?.mediaItemId === "string" ? parsed.data.mediaItemId : "";
  if (!/^[0-9a-f-]{36}$/i.test(mediaItemId)) return json({ error: "Invalid upload completion request." }, 400);
  const row = await env.DB.prepare(
    "SELECT i.id,i.object_key,i.content_type,i.sha256,i.size_bytes,i.status AS item_status,r.id AS reservation_id,r.account_id,r.reserved_bytes,r.expires_at,r.status AS reservation_status,r.cancel_requested_at,r.multipart_upload_id " +
    "FROM media_items i JOIN media_upload_reservations r ON r.media_item_id=i.id AND r.account_id=i.account_id WHERE i.id=? AND i.account_id=?"
  ).bind(mediaItemId, account.id).first();
  if (!row) return json({ error: "Upload not found." }, 404);
  if (row.item_status === "ready" && row.reservation_status === "completed") return json({ ok: true, mediaItemId, sizeBytes: row.size_bytes, status: "ready", alreadyCompleted: true }, 200);
  if (row.item_status !== "uploading") return json({ error: "This upload cannot be completed in its current state." }, 409);
  if (row.reservation_status !== "active" || row.cancel_requested_at || row.expires_at <= nowIso || !row.multipart_upload_id) return json({ error: "Upload reservation expired or cancellation has started." }, 410);
  if (await hostedStorageUploadsBlocked(env, account.id)) {
    await stopUploadForBilling(env, row, nowIso);
    return json({ error: "This upload was stopped because hosted-storage billing is not active. Existing recordings remain available during the grace period." }, 402);
  }
  const expectedParts = Math.ceil(row.reserved_bytes / MULTIPART_PART_BYTES);
  const partResult = await env.DB.prepare(
    "SELECT part_number,size_bytes,sha256,etag FROM media_upload_parts WHERE reservation_id=? AND media_item_id=? AND account_id=? ORDER BY part_number ASC"
  ).bind(row.reservation_id, mediaItemId, account.id).all();
  const verifiedParts = partResult?.results || [];
  if (verifiedParts.length !== expectedParts || verifiedParts.some((part, index) => {
    const expectedSize = Math.min(MULTIPART_PART_BYTES, row.reserved_bytes - index * MULTIPART_PART_BYTES);
    return part.part_number !== index + 1 || part.size_bytes !== expectedSize ||
      typeof part.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(part.sha256) ||
      typeof part.etag !== "string" || !part.etag || part.etag.length > 128;
  })) return json({ error: "The uploaded parts are incomplete or failed checksum verification." }, 400);
  const manifestText = ["sha256-part-manifest-v1"].concat(verifiedParts.map(part =>
    String(part.part_number) + ":" + String(part.size_bytes) + ":" + part.sha256
  )).join("\n");
  const actualChecksum = hex(await crypto.subtle.digest("SHA-256", encoder.encode(manifestText)));
  const r2Parts = verifiedParts.map(part => ({ partNumber: part.part_number, etag: part.etag }));
  let object = await env.MEDIA_BUCKET.head(row.object_key);
  if (!object) {
    try {
      await env.MEDIA_BUCKET.resumeMultipartUpload(row.object_key, row.multipart_upload_id).complete(r2Parts);
      object = await env.MEDIA_BUCKET.head(row.object_key);
    } catch (error) {
      console.warn("Multipart media completion failed", mediaItemId, String(error?.message || "completion error").slice(0, 160));
      return json({ error: "The recording could not be assembled yet. Please retry completion." }, 409);
    }
  }
  if (!object) return json({ error: "The completed recording was not found in storage." }, 409);
  if (object.size !== row.reserved_bytes || object.httpMetadata?.contentType !== row.content_type) {
    await env.MEDIA_BUCKET.delete(row.object_key);
    await env.DB.batch([
      env.DB.prepare("UPDATE media_upload_reservations SET status='failed',updated_at=? WHERE id=? AND status='active'").bind(nowIso, row.reservation_id),
      env.DB.prepare("UPDATE media_items SET status='quarantined',updated_at=? WHERE id=? AND account_id=? AND status='uploading'").bind(nowIso, mediaItemId, account.id),
      auditStatement(env, { accountId: account.id, actorId: account.id, action: "upload.verification.failed", targetId: mediaItemId, outcome: "denied", requestId: request.headers.get("cf-ray") || "", metadata: { reason: "size_or_content_type_mismatch" } })
    ]);
    return json({ error: "The uploaded file did not pass verification. It was rejected." }, 422);
  }
  const results = await env.DB.batch([
    env.DB.prepare("UPDATE media_items SET size_bytes=?,sha256=?,checksum_type='sha256-part-manifest-v1',status='ready',completed_at=?,updated_at=? WHERE id=? AND account_id=? AND status='uploading' AND EXISTS(SELECT 1 FROM media_upload_reservations WHERE id=? AND account_id=? AND status='active' AND cancel_requested_at IS NULL AND expires_at>?) AND NOT EXISTS(SELECT 1 FROM media_storage_subscriptions WHERE account_id=? AND status IN ('past_due','unpaid','paused','cancel_pending','canceled'))").bind(object.size, actualChecksum, nowIso, nowIso, mediaItemId, account.id, row.reservation_id, account.id, nowIso, account.id),
    env.DB.prepare("UPDATE media_upload_reservations SET status='completed',completed_at=?,updated_at=? WHERE id=? AND account_id=? AND status='active' AND cancel_requested_at IS NULL AND expires_at>? AND changes()=1").bind(nowIso, nowIso, row.reservation_id, account.id, nowIso),
    auditStatement(env, { accountId: account.id, actorId: account.id, action: "upload.completed", targetId: mediaItemId, outcome: "success", requestId: request.headers.get("cf-ray") || "", metadata: { bytes: object.size, checksumType: "sha256-part-manifest-v1", sha256: actualChecksum } })
  ]);
  if (!results[0]?.meta?.changes || !results[1]?.meta?.changes) {
    const current = await env.DB.prepare("SELECT i.size_bytes,i.status AS item_status,r.status AS reservation_status FROM media_items i JOIN media_upload_reservations r ON r.media_item_id=i.id AND r.account_id=i.account_id WHERE i.id=? AND i.account_id=?").bind(mediaItemId, account.id).first();
    if (current?.item_status === "ready" && current?.reservation_status === "completed") return json({ ok: true, mediaItemId, sizeBytes: current.size_bytes, status: "ready", alreadyCompleted: true }, 200);
    if (await hostedStorageUploadsBlocked(env, account.id)) {
      await stopUploadForBilling(env, row, nowIso);
      return json({ error: "This upload was stopped because hosted-storage billing is not active. Existing recordings remain available during the grace period." }, 402);
    }
    return json({ error: "Upload completion could not be committed safely. Please retry or contact support." }, 409);
  }
  return json({ ok: true, mediaItemId, sizeBytes: object.size, status: "ready" }, 200);
}

async function cleanupCancelingUpload(env, row, nowIso) {
  // A missing upload ID can mean multipart creation is still in flight. The
  // initializer must resolve that race; cleanup must never release quota based
  // only on the absence of a persisted R2 upload ID.
  if (!row.multipart_upload_id) return false;
  let abortFailed = false;
  let abortConfirmsUploadGone = false;
  if (row.multipart_upload_id) {
    try {
      await env.MEDIA_BUCKET.resumeMultipartUpload(row.object_key, row.multipart_upload_id).abort();
    } catch (error) {
      abortFailed = true;
      abortConfirmsUploadGone = /NoSuchUpload|No such upload|upload.*not found/i.test(String(error?.message || ""));
      console.warn("Could not abort canceling multipart upload", row.media_item_id, String(error?.message || "abort error").slice(0, 160));
    }
  }
  let assembledObject = null;
  try {
    assembledObject = await env.MEDIA_BUCKET.head(row.object_key);
  } catch (error) {
    console.error("Could not inspect canceling multipart upload", row.media_item_id, String(error?.message || "storage lookup error").slice(0, 160));
    return false;
  }
  // An abort error plus no assembled object is ambiguous: the multipart upload
  // may still be open. Keep cancel_requested_at set on the active reservation
  // so it continues to count against quota, and retry cleanup later.
  if (abortFailed && !assembledObject && !abortConfirmsUploadGone) return false;
  if (assembledObject) {
    try {
      await env.MEDIA_BUCKET.delete(row.object_key);
    } catch (error) {
      console.error("Could not remove uncommitted canceled media object", row.media_item_id, String(error?.message || "storage error").slice(0, 160));
      return false;
    }
  }
  const finalStatus = row.expires_at <= nowIso ? "expired" : "cancelled";
  const action = finalStatus === "expired" ? "upload.reservation.expired" : "upload.canceled";
  const actorType = finalStatus === "expired" ? "system" : "account";
  const results = await env.DB.batch([
    env.DB.prepare(
      "UPDATE media_items SET status='quarantined',updated_at=? WHERE id=? AND account_id=? AND status='uploading' " +
      "AND EXISTS(SELECT 1 FROM media_upload_reservations WHERE id=? AND account_id=? AND status='active' AND cancel_requested_at IS NOT NULL)"
    ).bind(nowIso, row.media_item_id, row.account_id, row.reservation_id, row.account_id),
    env.DB.prepare(
      "UPDATE media_upload_reservations SET status=?,updated_at=? WHERE id=? AND account_id=? AND status='active' AND cancel_requested_at IS NOT NULL " +
      "AND EXISTS(SELECT 1 FROM media_items WHERE id=? AND account_id=? AND status='quarantined')"
    ).bind(finalStatus, nowIso, row.reservation_id, row.account_id, row.media_item_id, row.account_id),
    env.DB.prepare(
      "INSERT INTO media_audit_log(id,account_id,actor_type,action,target_type,target_id,outcome,metadata_json,created_at) " +
      "SELECT ?,?,?,?,'media_item',?,'success','{}',? WHERE changes()=1"
    ).bind(crypto.randomUUID(), row.account_id, actorType, action, row.media_item_id, nowIso),
    env.DB.prepare(
      "DELETE FROM media_upload_parts WHERE reservation_id=? AND EXISTS(" +
      "SELECT 1 FROM media_upload_reservations WHERE id=? AND status IN ('cancelled','expired'))"
    ).bind(row.reservation_id, row.reservation_id)
  ]);
  return results?.[1]?.meta?.changes === 1;
}

async function cancelUpload({ request, env, json }) {
  const nowIso = new Date().toISOString();
  const account = await authenticatedAccount(request, env, nowIso);
  if (!account) return json({ error: "Sign in to your hosted media account first." }, 401);
  if (env.MEDIA_UPLOADS_ENABLED !== "true" || !env.MEDIA_BUCKET) return json({ error: "Hosted uploads are not enabled yet." }, 503);
  const mediaItemId = new URL(request.url).pathname.split("/")[4];
  if (!/^[0-9a-f-]{36}$/i.test(mediaItemId || "")) return json({ error: "Invalid upload cancellation request." }, 400);
  let row = await env.DB.prepare(
    "SELECT i.id AS media_item_id,i.object_key,i.status AS item_status,r.id AS reservation_id,r.account_id," +
    "r.status AS reservation_status,r.cancel_requested_at,r.expires_at,r.multipart_upload_id " +
    "FROM media_items i JOIN media_upload_reservations r ON r.media_item_id=i.id AND r.account_id=i.account_id " +
    "WHERE i.id=? AND i.account_id=?"
  ).bind(mediaItemId, account.id).first();
  if (!row) return json({ error: "Upload not found." }, 404);
  if (row.item_status === "ready" && row.reservation_status === "completed") {
    return json({ error: "This recording has already completed and cannot be canceled as an upload." }, 409);
  }
  if (["cancelled", "expired", "failed"].includes(row.reservation_status)) {
    return json({ ok: true, status: row.reservation_status, alreadyCanceled: true }, 200);
  }
  if (row.reservation_status !== "active" ||
      !["uploading", "quarantined"].includes(row.item_status) ||
      (row.item_status === "quarantined" && !row.cancel_requested_at)) {
    return json({ error: "This upload cannot be canceled in its current state." }, 409);
  }
  if (!row.cancel_requested_at) {
    const claimed = await env.DB.prepare(
      "UPDATE media_upload_reservations SET cancel_requested_at=?,updated_at=? WHERE id=? AND account_id=? " +
      "AND status='active' AND cancel_requested_at IS NULL " +
      "AND EXISTS(SELECT 1 FROM media_items WHERE id=? AND account_id=? AND status='uploading')"
    ).bind(nowIso, nowIso, row.reservation_id, account.id, mediaItemId, account.id).run();
    if (claimed?.meta?.changes !== 1) {
      const current = await env.DB.prepare(
        "SELECT i.status AS item_status,r.status AS reservation_status,r.cancel_requested_at " +
        "FROM media_items i JOIN media_upload_reservations r ON r.media_item_id=i.id AND r.account_id=i.account_id " +
        "WHERE i.id=? AND i.account_id=?"
      ).bind(mediaItemId, account.id).first();
      if (current?.item_status === "ready" && current?.reservation_status === "completed") {
        return json({ error: "This recording has already completed and cannot be canceled as an upload." }, 409);
      }
      if (current?.reservation_status !== "active" || !current?.cancel_requested_at) {
        return json({ error: "The upload changed state. Refresh and try again." }, 409);
      }
      row = { ...row, cancel_requested_at: current.cancel_requested_at, item_status: current.item_status };
    } else {
      row = { ...row, cancel_requested_at: nowIso };
    }
  }
  const cleaned = await cleanupCancelingUpload(env, row, nowIso);
  if (!cleaned) return json({
    ok: false,
    status: "canceling",
    error: "Cancellation has started, but storage has not yet confirmed cleanup. Your reserved space remains protected; you can retry cancellation later."
  }, 202);
  return json({ ok: true, status: row.expires_at <= nowIso ? "expired" : "cancelled" }, 200);
}

async function listActiveUploads({ request, env, json }) {
  const nowIso = new Date().toISOString();
  const account = await authenticatedAccount(request, env, nowIso);
  if (!account) return json({ error: "Sign in to your hosted media account first." }, 401);
  if (env.MEDIA_UPLOADS_ENABLED !== "true" || !env.MEDIA_BUCKET) return json({ error: "Hosted uploads are not enabled yet." }, 503);
  const { results = [] } = await env.DB.prepare(
    "SELECT i.id AS media_item_id,i.display_name,i.content_type,r.id AS reservation_id,r.reserved_bytes,r.expires_at,r.created_at,r.status AS reservation_status,r.cancel_requested_at " +
    "FROM media_items i JOIN media_upload_reservations r ON r.media_item_id=i.id AND r.account_id=i.account_id " +
    "WHERE i.account_id=? AND ((i.status='uploading' AND r.status='active' AND (r.expires_at>? OR r.cancel_requested_at IS NOT NULL)) " +
    "OR (i.status='quarantined' AND r.status='active' AND r.cancel_requested_at IS NOT NULL)) " +
    "ORDER BY r.created_at DESC LIMIT 50"
  ).bind(account.id, nowIso).all();
  const uploads = [];
  for (const row of results) {
    const { results: parts = [] } = await env.DB.prepare(
      "SELECT part_number,size_bytes,sha256 FROM media_upload_parts WHERE reservation_id=? AND media_item_id=? AND account_id=? ORDER BY part_number ASC"
    ).bind(row.reservation_id, row.media_item_id, account.id).all();
    const partCount = Math.ceil(row.reserved_bytes / MULTIPART_PART_BYTES);
    uploads.push({
      mediaItemId: row.media_item_id,
      fileName: row.display_name,
      contentType: row.content_type,
      sizeBytes: row.reserved_bytes,
      partSizeBytes: MULTIPART_PART_BYTES,
      partCount,
      reservationExpiresAt: row.expires_at,
      createdAt: row.created_at,
      status: row.reservation_status,
      completedParts: parts.filter(part =>
        Number.isSafeInteger(part.part_number) && part.part_number >= 1 && part.part_number <= partCount &&
        part.size_bytes === Math.min(MULTIPART_PART_BYTES, row.reserved_bytes - (part.part_number - 1) * MULTIPART_PART_BYTES) &&
        typeof part.sha256 === "string" && /^[a-f0-9]{64}$/.test(part.sha256)
      ).map(part => ({ partNumber: part.part_number, sizeBytes: part.size_bytes, sha256: part.sha256 }))
    });
  }
  return json({ uploads });
}

async function listPublicMediaItems({ request, env, json }) {
  if (env.MEDIA_UPLOADS_ENABLED !== "true" || !env.MEDIA_BUCKET) {
    return json({ error: "Public media is not available yet." }, 503);
  }
  const cursor = new URL(request.url).searchParams.get("cursor");
  let page;
  if (cursor !== null) {
    const split = cursor.split("|");
    const beforeCreatedAt = split[0], beforeId = split[1];
    if (split.length !== 2 || !Number.isFinite(Date.parse(beforeCreatedAt)) ||
        !/^[0-9a-f-]{36}$/i.test(beforeId || "")) {
      return json({ error: "Invalid public-media page cursor." }, 400);
    }
    page = await env.DB.prepare(
      "SELECT id,display_name,content_type,size_bytes,created_at FROM media_items " +
      "WHERE visibility='public' AND status='ready' AND (created_at<? OR (created_at=? AND id<?)) " +
      "ORDER BY created_at DESC,id DESC LIMIT 51"
    ).bind(beforeCreatedAt, beforeCreatedAt, beforeId).all();
  } else {
    page = await env.DB.prepare(
      "SELECT id,display_name,content_type,size_bytes,created_at FROM media_items " +
      "WHERE visibility='public' AND status='ready' ORDER BY created_at DESC,id DESC LIMIT 51"
    ).all();
  }
  const results = page?.results || [];
  const hasMore = results.length > 50;
  const items = results.slice(0, 50).map(item => ({
    id: item.id,
    display_name: item.display_name,
    content_type: item.content_type,
    size_bytes: Number(item.size_bytes),
    created_at: item.created_at,
    content_url: "/api/media/public/" + encodeURIComponent(item.id) + "/content"
  }));
  const last = items[items.length - 1];
  return json({
    ok: true,
    items,
    nextCursor: hasMore && last ? last.created_at + "|" + last.id : null
  });
}

async function listMediaItems({ request, env, json }) {
  const nowIso = new Date().toISOString();
  const account = await authenticatedAccount(request, env, nowIso);
  if (!account) return json({ error: "Sign in to your hosted media account first." }, 401);
  if (env.MEDIA_UPLOADS_ENABLED !== "true" || !env.MEDIA_BUCKET) {
    return json({ error: "Hosted uploads and the media library are not enabled yet." }, 503);
  }
  const cursor = new URL(request.url).searchParams.get("cursor");
  let results = [];
  if (cursor !== null) {
    const split = cursor.split("|");
    const beforeCreatedAt = split[0], beforeId = split[1];
    if (split.length !== 2 || !Number.isFinite(Date.parse(beforeCreatedAt)) ||
        !/^[0-9a-f-]{36}$/i.test(beforeId || "")) {
      return json({ error: "Invalid media-library page cursor." }, 400);
    }
    const page = await env.DB.prepare(
      "SELECT id,display_name,content_type,size_bytes,visibility,status,created_at,completed_at " +
      "FROM media_items WHERE account_id=? AND status='ready' AND " +
      "(created_at<? OR (created_at=? AND id<?)) ORDER BY created_at DESC,id DESC LIMIT 101"
    ).bind(account.id, beforeCreatedAt, beforeCreatedAt, beforeId).all();
    results = page.results || [];
  } else {
    const page = await env.DB.prepare(
      "SELECT id,display_name,content_type,size_bytes,visibility,status,created_at,completed_at " +
      "FROM media_items WHERE account_id=? AND status='ready' ORDER BY created_at DESC,id DESC LIMIT 101"
    ).bind(account.id).all();
    results = page.results || [];
  }
  const hasMore = results.length > 100;
  const items = results.slice(0, 100);
  const last = items[items.length - 1];
  const nextCursor = hasMore && last ? last.created_at + "|" + last.id : null;
  const quota = await env.DB.prepare(
    "SELECT COALESCE((SELECT allocated_bytes FROM media_storage_subscriptions WHERE account_id=? AND status IN ('active','trialing','past_due','unpaid','paused','cancel_pending','canceled') ORDER BY created_at DESC LIMIT 1), 2000000000 + COALESCE((SELECT SUM(bytes) FROM media_storage_grants WHERE account_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)),0)) AS quota_bytes, " +
    "COALESCE((SELECT SUM(size_bytes) FROM media_items WHERE account_id=? AND status IN ('ready','deleting')),0) AS used_bytes, " +
    "COALESCE((SELECT SUM(reserved_bytes) FROM media_upload_reservations WHERE account_id=? AND (status='active' AND (expires_at>? OR cancel_requested_at IS NOT NULL))),0) + " +
    "COALESCE((SELECT SUM(reserved_bytes) FROM live_broadcast_storage_reservations WHERE account_id=? AND status='active' AND expires_at>?),0) AS reserved_bytes"
  ).bind(account.id, account.id, nowIso, account.id, account.id, nowIso, account.id, nowIso).first();
  const totalBytes = Number(quota?.quota_bytes || 2000000000);
  const usedBytes = Number(quota?.used_bytes || 0);
  const reservedBytes = Number(quota?.reserved_bytes || 0);
  return json({
    ok: true,
    items,
    nextCursor,
    quota: {
      totalBytes,
      usedBytes,
      reservedBytes,
      availableBytes: Math.max(0, totalBytes - usedBytes - reservedBytes)
    }
  });
}

async function streamMediaItem({ request, env, json }) {
  const nowIso = new Date().toISOString();
  const account = await authenticatedAccount(request, env, nowIso);
  if (!account) return json({ error: "Sign in to your hosted media account first." }, 401);
  if (env.MEDIA_UPLOADS_ENABLED !== "true" || !env.MEDIA_BUCKET) {
    return json({ error: "Hosted media is not enabled yet." }, 503);
  }
  const pathParts = new URL(request.url).pathname.split("/");
  const id = pathParts[pathParts.length - 2];
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Invalid media item." }, 400);
  const item = await env.DB.prepare(
    "SELECT object_key,display_name,content_type,size_bytes FROM media_items WHERE id=? AND account_id=? AND status='ready'"
  ).bind(id, account.id).first();
  if (!item) return json({ error: "Media item not found." }, 404);
  // Let R2 parse a single byte range so browsers can seek without buffering the full recording.
  // Per Cloudflare's R2 Workers API, If-Range means ignore Range and return the full object.
  const rangeHeaders = request.headers.has("If-Range") ? undefined : request.headers;
  let object;
  try {
    object = await env.MEDIA_BUCKET.get(item.object_key, { range: rangeHeaders });
  } catch (error) {
    if (error instanceof Error && error.message.endsWith("(10039)")) {
      const head = await env.MEDIA_BUCKET.head(item.object_key);
      if (!head) return json({ error: "The stored media file is unavailable." }, 404);
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": "bytes */" + head.size, "Accept-Ranges": "bytes", "Cache-Control": "private, no-store" }
      });
    }
    throw error;
  }
  if (!object) return json({ error: "The stored media file is unavailable." }, 404);
  const download = new URL(request.url).searchParams.get("download") === "1";
  const safeName = item.display_name.replace(/[\u0000-\u001f\u007f"\\]/g, "_").slice(0, 180) || "recording";
  const range = object.range;
  const isPartial = !!(range && typeof range.offset === "number" &&
    typeof range.length === "number" && range.length > 0 && range.length < object.size);
  const headers = new Headers({
    "Content-Type": item.content_type,
    "Content-Length": String(isPartial ? range.length : item.size_bytes),
    "Content-Disposition": (download ? "attachment" : "inline") + "; filename*=UTF-8''" + encodeURIComponent(safeName),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes"
  });
  if (isPartial) {
    headers.set("Content-Range", "bytes " + range.offset + "-" + (range.offset + range.length - 1) + "/" + object.size);
  }
  return new Response(object.body, { status: isPartial ? 206 : 200, headers });
}


const PUBLIC_MEDIA_VIEW_COOKIE = "wf_public_media_viewer";

function createPublicMediaViewerToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), byte =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

async function recordPublicMediaView({ request, env, mediaItemId, nowIso }) {
  // Count one successful GET per recording per browser cookie. Range requests
  // and refreshes share the same opaque cookie; no IP address or fingerprint
  // is collected or stored.
  let viewerToken = readCookie(request, PUBLIC_MEDIA_VIEW_COOKIE);
  const needsCookie = !/^[a-f0-9]{64}$/i.test(viewerToken);
  if (needsCookie) viewerToken = createPublicMediaViewerToken();
  const viewerHash = await hashOpaqueToken(viewerToken);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT OR IGNORE INTO media_public_views(id,media_item_id,viewer_hash,created_at) VALUES(?,?,?,?)"
    ).bind(crypto.randomUUID(), mediaItemId, viewerHash, nowIso),
    env.DB.prepare(
      "UPDATE media_items SET public_view_count=public_view_count+1,updated_at=? " +
      "WHERE id=? AND visibility='public' AND status='ready' AND changes()=1"
    ).bind(nowIso, mediaItemId)
  ]);
  return needsCookie ? PUBLIC_MEDIA_VIEW_COOKIE + "=" + viewerToken +
    "; Max-Age=31536000; Path=/; Secure; HttpOnly; SameSite=Lax" : null;
}

async function streamPublicMediaItem({ request, env, json }) {
  if (env.MEDIA_UPLOADS_ENABLED !== "true" || !env.MEDIA_BUCKET) {
    return json({ error: "Hosted media is not enabled yet." }, 503);
  }
  const pathParts = new URL(request.url).pathname.split("/");
  const id = pathParts[pathParts.length - 2];
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Invalid media item." }, 400);
  const item = await env.DB.prepare(
    "SELECT object_key,display_name,content_type,size_bytes FROM media_items " +
    "WHERE id=? AND visibility='public' AND status='ready'"
  ).bind(id).first();
  if (!item) return json({ error: "Public recording not found." }, 404);

  const rangeHeaders = request.headers.has("If-Range") ? undefined : request.headers;
  let object;
  try {
    object = await env.MEDIA_BUCKET.get(item.object_key, { range: rangeHeaders });
  } catch (error) {
    if (error instanceof Error && error.message.endsWith("(10039)")) {
      const head = await env.MEDIA_BUCKET.head(item.object_key);
      if (!head) return json({ error: "The public recording is unavailable." }, 404);
      return new Response(null, {
        status: 416,
        headers: {
          "Content-Range": "bytes */" + head.size,
          "Accept-Ranges": "bytes",
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff"
        }
      });
    }
    throw error;
  }
  if (!object) return json({ error: "The public recording is unavailable." }, 404);
  let viewerCookie = null;
  if (request.method === "GET") {
    try {
      viewerCookie = await recordPublicMediaView({
        request, env, mediaItemId: id, nowIso: new Date().toISOString()
      });
    } catch (error) {
      // A counting failure must never make an otherwise public recording unavailable.
      console.warn("Could not record public media view", id, String(error?.message || "view counter error").slice(0, 120));
    }
  }
  const download = new URL(request.url).searchParams.get("download") === "1";
  const safeName = item.display_name.replace(/[\u0000-\u001f\u007f"\\]/g, "_").slice(0, 180) || "recording";
  const range = object.range;
  const isPartial = !!(range && typeof range.offset === "number" &&
    typeof range.length === "number" && range.length > 0 && range.length < object.size);
  const headers = new Headers({
    "Content-Type": item.content_type,
    "Content-Length": String(isPartial ? range.length : item.size_bytes),
    "Content-Disposition": (download ? "attachment" : "inline") + "; filename*=UTF-8''" + encodeURIComponent(safeName),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes"
  });
  if (object.httpEtag) headers.set("ETag", object.httpEtag);
  if (viewerCookie) headers.set("Set-Cookie", viewerCookie);
  if (isPartial) {
    headers.set("Content-Range", "bytes " + range.offset + "-" + (range.offset + range.length - 1) + "/" + object.size);
  }
  return new Response(request.method === "HEAD" ? null : object.body, {
    status: isPartial ? 206 : 200,
    headers
  });
}

async function updateMediaItem({ request, env, json, action }) {
  const nowIso = new Date().toISOString();
  const account = await authenticatedAccount(request, env, nowIso);
  if (!account) return json({ error: "Sign in to your hosted media account first." }, 401);
  if (env.MEDIA_UPLOADS_ENABLED !== "true" || !env.MEDIA_BUCKET) {
    return json({ error: "Hosted media is not enabled yet." }, 503);
  }
  const match = new URL(request.url).pathname.match(/^\/api\/media\/items\/([0-9a-f-]{36})\/(name|visibility)$/i);
  if (!match) return null;
  const id = match[1];
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error === 413 ? "Request too large." : parsed.error === 415 ? "Send JSON." : "Invalid JSON." }, parsed.error);
  const item = await env.DB.prepare(
    "SELECT id,display_name,visibility FROM media_items WHERE id=? AND account_id=? AND status='ready'"
  ).bind(id, account.id).first();
  if (!item) return json({ error: "Media item not found." }, 404);

  if (action === "name") {
    const displayName = safeFileName(parsed.data?.displayName);
    if (!displayName) return json({ error: "Choose a valid recording name (1–180 characters, without path separators)." }, 400);
    const updated = await env.DB.prepare(
      "UPDATE media_items SET display_name=?,updated_at=? WHERE id=? AND account_id=? AND status='ready'"
    ).bind(displayName, nowIso, id, account.id).run();
    if (Number(updated?.meta?.changes || 0) !== 1) return json({ error: "The recording changed before its name could be saved. Refresh and try again." }, 409);
    return json({ ok: true, id, displayName });
  }

  const visibility = parsed.data?.visibility;
  if (!["private", "public"].includes(visibility)) {
    return json({ error: "Choose public or private visibility." }, 400);
  }
  const updated = await env.DB.prepare(
    "UPDATE media_items SET visibility=?,updated_at=? WHERE id=? AND account_id=? AND status='ready'"
  ).bind(visibility, nowIso, id, account.id).run();
  if (Number(updated?.meta?.changes || 0) !== 1) return json({ error: "The recording changed before its visibility could be saved. Refresh and try again." }, 409);
  if (visibility === "private") {
    await env.DB.prepare(
      "UPDATE youtube_publications SET status='cancelled',updated_at=?,last_error_code='source_made_private' " +
      "WHERE media_item_id=? AND account_id=? AND status IN ('pending_review','approved','uploading')"
    ).bind(nowIso, id, account.id).run();
  }
  return json({
    ok: true, id, visibility,
    message: visibility === "private"
      ? "The hosted recording is private now. Any copy already published to YouTube remains separate."
      : "The hosted recording is public. Anyone with its public link can view it."
  });
}

async function requestMediaItemDeletion({ request, env, json }) {
  const nowIso = new Date().toISOString();
  const account = await authenticatedAccount(request, env, nowIso);
  if (!account) return json({ error: "Sign in to your hosted media account first." }, 401);
  if (env.MEDIA_UPLOADS_ENABLED !== "true" || !env.MEDIA_BUCKET) {
    return json({ error: "Hosted media is not enabled yet." }, 503);
  }
  const id = new URL(request.url).pathname.match(/^\/api\/media\/items\/([0-9a-f-]{36})\/delete$/i)?.[1];
  if (!id) return null;
  const parsed = await readJson(request);
  if (parsed.error) return json({ error: parsed.error === 413 ? "Request too large." : parsed.error === 415 ? "Send JSON." : "Invalid JSON." }, parsed.error);
  if (parsed.data?.confirm !== true) return json({ error: "Confirm that you want to delete this hosted recording." }, 400);
  const item = await env.DB.prepare(
    "SELECT id FROM media_items WHERE id=? AND account_id=? AND status='ready'"
  ).bind(id, account.id).first();
  if (!item) return json({ error: "Media item not found." }, 404);
  const archive = await env.DB.prepare(
    "SELECT j.id,j.status FROM media_archive_objects o JOIN media_archive_jobs j ON j.id=o.job_id " +
    "WHERE o.media_item_id=? AND j.status NOT IN ('completed','superseded','failed') LIMIT 1"
  ).bind(id).first();
  if (archive) return json({ error: "This recording is currently part of a storage archive operation. Try again after that operation finishes or contact support." }, 409);
  const marked = await env.DB.prepare(
    "UPDATE media_items SET status='deleting',visibility='private',updated_at=? WHERE id=? AND account_id=? AND status='ready' " +
    "AND NOT EXISTS (SELECT 1 FROM media_archive_objects o JOIN media_archive_jobs j ON j.id=o.job_id " +
    "WHERE o.media_item_id=? AND j.status NOT IN ('completed','superseded','failed'))"
  ).bind(nowIso, id, account.id, id).run();
  if (Number(marked?.meta?.changes || 0) !== 1) return json({ error: "The recording changed before deletion could begin. Refresh and try again." }, 409);
  await env.DB.prepare(
    "UPDATE youtube_publications SET status='cancelled',updated_at=?,last_error_code='source_deleted' " +
    "WHERE media_item_id=? AND account_id=? AND status IN ('pending_review','approved','uploading')"
  ).bind(nowIso, id, account.id).run();
  const purge = await purgeDeletingMediaItems(env, { mediaItemId: id, nowIso });
  const deleted = Number(purge.deleted || 0) === 1;
  return json({
    ok: true, id, status: deleted ? "deleted" : "deleting",
    message: deleted
      ? "The hosted recording was deleted and its storage is available again. Any YouTube copy already published or already uploading may remain separate and may need to be removed in YouTube Studio."
      : "Deletion has been queued for safe retry. The recording is no longer accessible from your library."
  }, deleted ? 200 : 202);
}

/** Retry object deletion after an owner has explicitly requested removal. */
export async function purgeDeletingMediaItems(env, { mediaItemId = null, nowIso = new Date().toISOString() } = {}) {
  if (!env.MEDIA_BUCKET || !env.DB) return { checked: 0, deleted: 0, failed: 0 };
  const query = mediaItemId
    ? "SELECT id,object_key FROM media_items WHERE id=? AND status='deleting' LIMIT 1"
    : "SELECT id,object_key FROM media_items WHERE status='deleting' ORDER BY updated_at LIMIT 25";
  const statement = env.DB.prepare(query);
  const result = mediaItemId ? await statement.bind(mediaItemId).all() : await statement.all();
  let deleted = 0, failed = 0;
  const items = result?.results || [];
  for (const item of items) {
    try {
      const archives = await env.DB.prepare(
        "SELECT source_object_key,archive_object_key FROM media_archive_objects WHERE media_item_id=?"
      ).bind(item.id).all();
      const keys = new Set([item.object_key]);
      for (const archive of archives?.results || []) {
        if (archive.source_object_key) keys.add(archive.source_object_key);
        if (archive.archive_object_key) keys.add(archive.archive_object_key);
      }
      for (const key of keys) await env.MEDIA_BUCKET.delete(key);
      await env.DB.prepare("DELETE FROM media_archive_objects WHERE media_item_id=?").bind(item.id).run();
      const finished = await env.DB.prepare(
        "UPDATE media_items SET status='deleted',deleted_at=?,updated_at=? WHERE id=? AND status='deleting'"
      ).bind(nowIso, nowIso, item.id).run();
      if (Number(finished?.meta?.changes || 0) === 1) deleted++;
    } catch (error) {
      failed++;
      console.error("Owner-requested media deletion will retry", item.id, String(error?.message || "R2 deletion failed").slice(0, 120));
    }
  }
  return { checked: items.length, deleted, failed };
}

export async function handleMediaUploadRoute(context) {
  const { request } = context;
  const url = new URL(request.url);
  if (url.pathname === "/api/media/public" && request.method === "GET") return listPublicMediaItems(context);
  if (url.pathname === "/api/media/items" && request.method === "GET") return listMediaItems(context);
  if (/^\/api\/media\/items\/[0-9a-f-]{36}\/name$/i.test(url.pathname) && request.method === "POST") return updateMediaItem({ ...context, action: "name" });
  if (/^\/api\/media\/items\/[0-9a-f-]{36}\/visibility$/i.test(url.pathname) && request.method === "POST") return updateMediaItem({ ...context, action: "visibility" });
  if (/^\/api\/media\/items\/[0-9a-f-]{36}\/delete$/i.test(url.pathname) && request.method === "POST") return requestMediaItemDeletion(context);
  if (/^\/api\/media\/items\/[0-9a-f-]{36}\/content$/i.test(url.pathname) && request.method === "GET") return streamMediaItem(context);
  if (/^\/api\/media\/public\/[0-9a-f-]{36}\/content$/i.test(url.pathname) && ["GET", "HEAD"].includes(request.method)) return streamPublicMediaItem(context);
  if (url.pathname === "/api/media/uploads/active" && request.method === "GET") return listActiveUploads(context);
  if (/^\/api\/media\/uploads\/[0-9a-f-]{36}\/cancel$/i.test(url.pathname) && request.method === "POST") return cancelUpload(context);
  if (url.pathname === "/api/media/uploads/intents" && request.method === "POST") return createUploadIntent(context);
  if (url.pathname === "/api/media/uploads/complete" && request.method === "POST") return completeUpload(context);
  if (/^\/api\/media\/uploads\/[0-9a-f-]{36}\/parts\/\d+$/i.test(url.pathname) && request.method === "PUT") return uploadMediaPart(context);
  return null;
}

/** Retry expired-upload cleanup and user-requested multipart cancellations. */
export async function purgeExpiredUploadReservations(env) {
  if (!env.MEDIA_BUCKET) return 0;
  const nowIso = new Date().toISOString();
  const { results = [] } = await env.DB.prepare(
    "SELECT r.id AS reservation_id,r.account_id,r.media_item_id,r.multipart_upload_id,r.status AS reservation_status," +
    "r.cancel_requested_at,r.expires_at,i.object_key " +
    "FROM media_upload_reservations r JOIN media_items i ON i.id=r.media_item_id AND i.account_id=r.account_id " +
    "WHERE (r.status='active' AND (r.expires_at<=? OR r.cancel_requested_at IS NOT NULL)) " +
    "AND i.status IN ('uploading','quarantined') ORDER BY r.expires_at LIMIT 100"
  ).bind(nowIso).all();
  for (const row of results) {
    if (!row.cancel_requested_at) {
      const claimed = await env.DB.prepare(
        "UPDATE media_upload_reservations SET cancel_requested_at=?,updated_at=? WHERE id=? AND status='active' " +
        "AND cancel_requested_at IS NULL AND expires_at<=?"
      ).bind(nowIso, nowIso, row.reservation_id, nowIso).run();
      if (claimed?.meta?.changes !== 1) continue;
    }
    await cleanupCancelingUpload(env, row, nowIso);
  }
  return results.length;
}