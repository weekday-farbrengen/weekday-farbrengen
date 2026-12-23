import { SESSION_COOKIE_NAME, hashOpaqueToken } from "./foundation.js";
import { StreamingSha256 } from "./sha256-stream.js";

export const MAX_MEDIA_UPLOAD_BYTES = 10 * 1000 ** 3;
export const MULTIPART_PART_BYTES = 32 * 1024 * 1024;
export const UPLOAD_URL_TTL_SECONDS = 5 * 60;
export const UPLOAD_RESERVATION_TTL_SECONDS = 12 * 60 * 60;

const ALLOWED_CONTENT_TYPES = new Set([
  "audio/mpeg", "audio/mp4", "audio/webm", "audio/wav", "audio/x-wav",
  "video/mp4", "video/webm", "video/quicktime"
]);
const encoder = new TextEncoder();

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
  const sha256 = typeof data.sha256 === "string" ? data.sha256.toLowerCase() : "";
  const idempotencyKey = typeof data.idempotencyKey === "string" ? data.idempotencyKey : "";
  if (!displayName || !ALLOWED_CONTENT_TYPES.has(contentType)) return null;
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_MEDIA_UPLOAD_BYTES) return null;
  if (sha256 && !/^[a-f0-9]{64}$/.test(sha256)) return null;
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(idempotencyKey)) return null;
  return { displayName, contentType, sizeBytes, sha256: sha256 || null, idempotencyKey };
}

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
}
async function sha256(value) {
  return hex(await crypto.subtle.digest("SHA-256", typeof value === "string" ? encoder.encode(value) : value));
}
async function hmac(key, value) {
  const imported = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", imported, encoder.encode(value)));
}
function awsEncode(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

export async function buildPresignedPutUrl({
  accountId, bucketName, objectKey, accessKeyId, secretAccessKey,
  contentType, checksumSha256, sizeBytes, now = new Date(), expiresIn = UPLOAD_URL_TTL_SECONDS
}) {
  if (![accountId, bucketName, objectKey, accessKeyId, secretAccessKey, contentType, checksumSha256].every(v => typeof v === "string" && v.length > 0)) {
    throw new TypeError("R2 signing configuration and upload metadata are required.");
  }
  if (!Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 300) throw new RangeError("Upload URL lifetime must be at most five minutes.");
  if (!/^[a-f0-9]{32}$/i.test(accountId)) throw new TypeError("Invalid R2 account identifier.");
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucketName)) throw new TypeError("Invalid R2 bucket name.");
  if (!/^accounts\/[a-f0-9-]{36}\/items\/[a-f0-9-]{36}$/i.test(objectKey)) throw new TypeError("Invalid private media object key.");
  if (!ALLOWED_CONTENT_TYPES.has(contentType)) throw new TypeError("Unsupported media content type.");
  if (!/^[a-f0-9]{64}$/.test(checksumSha256)) throw new TypeError("Invalid SHA-256 checksum.");
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_MEDIA_UPLOAD_BYTES) throw new RangeError("Invalid signed upload size.");
  const date = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const shortDate = date.slice(0, 8);
  const amzDate = date;
  const host = accountId + ".r2.cloudflarestorage.com";
  const path = "/" + awsEncode(bucketName) + "/" + objectKey.split("/").map(awsEncode).join("/");
  const scope = shortDate + "/auto/s3/aws4_request";
  // Content-Length is browser-controlled and cannot be set by website JavaScript.
  // The signed SHA-256 checksum binds the exact body; completion verifies the actual byte count.
  const signedHeaders = "content-type;host;if-none-match;x-amz-checksum-sha256";
  const checksumBytes = new Uint8Array(checksumSha256.match(/../g).map(x => parseInt(x, 16)));
  const checksumBase64 = btoa(String.fromCharCode(...checksumBytes));
  const params = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", accessKeyId + "/" + scope],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(expiresIn)],
    ["X-Amz-SignedHeaders", signedHeaders],
    ["X-Amz-Content-Sha256", "UNSIGNED-PAYLOAD"]
  ];
  const encodePairs = pairs => pairs.map(([k, v]) => [awsEncode(k), awsEncode(v)]).sort((a,b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1])).map(([k,v]) => k + "=" + v).join("&");
  const canonicalHeaders = "content-type:" + contentType.trim() + "\n" +
    "host:" + host + "\n" +
    "if-none-match:*\n" +
    "x-amz-checksum-sha256:" + checksumBase64 + "\n";
  const canonicalRequest = ["PUT", path, encodePairs(params), canonicalHeaders, signedHeaders, "UNSIGNED-PAYLOAD"].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256(canonicalRequest)].join("\n");
  const kDate = await hmac(encoder.encode("AWS4" + secretAccessKey), shortDate);
  const kRegion = await hmac(kDate, "auto");
  const kService = await hmac(kRegion, "s3");
  const kSigning = await hmac(kService, "aws4_request");
  const signature = hex(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", kSigning, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), encoder.encode(stringToSign)));
  const url = "https://" + host + path + "?" + encodePairs(params) + "&X-Amz-Signature=" + signature;
  return { url, checksumBase64, signedHeaders };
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

async function createUploadIntent({ request, env, json }) {
  const now = new Date(), nowIso = now.toISOString();
  const account = await authenticatedAccount(request, env, nowIso);
  if (!account) return json({ error: "Sign in to your hosted media account first." }, 401);
  if (env.MEDIA_UPLOADS_ENABLED !== "true" || !env.MEDIA_BUCKET) return json({ error: "Hosted uploads are not enabled yet. Your account and browser-only recording remain available." }, 503);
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
    "2147483648 + COALESCE((SELECT SUM(bytes) FROM media_storage_grants WHERE account_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)),0) " +
    "- COALESCE((SELECT SUM(size_bytes) FROM media_items WHERE account_id=? AND status='ready'),0) " +
    "- COALESCE((SELECT SUM(reserved_bytes) FROM media_upload_reservations WHERE account_id=? AND status='active' AND expires_at>?),0) " +
    "- COALESCE((SELECT SUM(reserved_bytes) FROM live_broadcast_storage_reservations WHERE account_id=? AND status='active' AND expires_at>?),0)) " +
    "AND NOT EXISTS(SELECT 1 FROM media_upload_reservations WHERE account_id=? AND idempotency_key=?)"
  ).bind(itemId, account.id, objectKey, input.displayName, input.contentType, input.sha256, nowIso, nowIso,
    input.sizeBytes, account.id, nowIso, account.id, account.id, nowIso, account.id, nowIso, account.id, input.idempotencyKey);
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
  } catch (error) {
    if (multipart) { try { await multipart.abort(); } catch {} }
    const failedAt = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare("UPDATE media_upload_reservations SET status='failed',updated_at=? WHERE id=? AND status='active'").bind(failedAt, reservationId),
      env.DB.prepare("UPDATE media_items SET status='quarantined',updated_at=? WHERE id=? AND account_id=? AND status='uploading'").bind(failedAt, itemId, account.id)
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
  const match = new URL(request.url).pathname.match(/^\\/api\\/media\\/uploads\\/([0-9a-f-]{36})\\/parts\\/(\\d+)$/i);
  if (!match || !request.body) return json({ error: "Invalid upload part." }, 400);
  const mediaItemId = match[1], partNumber = Number(match[2]);
  if (!Number.isSafeInteger(partNumber) || partNumber < 1 || partNumber > 10000) return json({ error: "Invalid upload part number." }, 400);
  const row = await env.DB.prepare(
    "SELECT i.object_key,r.reserved_bytes,r.expires_at,r.status AS reservation_status,r.multipart_upload_id " +
    "FROM media_items i JOIN media_upload_reservations r ON r.media_item_id=i.id AND r.account_id=i.account_id " +
    "WHERE i.id=? AND i.account_id=? AND i.status='uploading'"
  ).bind(mediaItemId, account.id).first();
  if (!row) return json({ error: "Upload not found." }, 404);
  if (row.reservation_status !== "active" || row.expires_at <= nowIso || !row.multipart_upload_id) return json({ error: "Upload reservation expired. Start a new upload." }, 410);
  const partCount = Math.ceil(row.reserved_bytes / MULTIPART_PART_BYTES);
  if (partNumber > partCount) return json({ error: "Upload part number is outside this file." }, 400);
  const expectedBytes = Math.min(MULTIPART_PART_BYTES, row.reserved_bytes - (partNumber - 1) * MULTIPART_PART_BYTES);
  const declaredBytes = Number(request.headers.get("content-length") || 0);
  if (declaredBytes && declaredBytes !== expectedBytes) return json({ error: "This upload part has the wrong size." }, 400);
  let receivedBytes = 0;
  const checkedBody = request.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      receivedBytes += chunk.byteLength;
      if (receivedBytes > expectedBytes) throw new Error("Upload part exceeded its reserved size.");
      controller.enqueue(chunk);
    },
    flush() { if (receivedBytes !== expectedBytes) throw new Error("Upload part did not match its reserved size."); }
  }));
  try {
    const multipart = env.MEDIA_BUCKET.resumeMultipartUpload(row.object_key, row.multipart_upload_id);
    const uploaded = await multipart.uploadPart(partNumber, checkedBody);
    return json({ ok: true, part: { partNumber, etag: uploaded.etag }, sizeBytes: expectedBytes });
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
  const parts = parsed.data?.parts;
  if (!/^[0-9a-f-]{36}$/i.test(mediaItemId) || !Array.isArray(parts) || parts.length < 1 || parts.length > 10000) return json({ error: "Invalid upload completion request." }, 400);
  const row = await env.DB.prepare(
    "SELECT i.id,i.object_key,i.content_type,i.sha256,i.size_bytes,i.status AS item_status,r.id AS reservation_id,r.reserved_bytes,r.expires_at,r.status AS reservation_status,r.multipart_upload_id " +
    "FROM media_items i JOIN media_upload_reservations r ON r.media_item_id=i.id AND r.account_id=i.account_id WHERE i.id=? AND i.account_id=?"
  ).bind(mediaItemId, account.id).first();
  if (!row) return json({ error: "Upload not found." }, 404);
  if (row.item_status === "ready" && row.reservation_status === "completed") return json({ ok: true, mediaItemId, sizeBytes: row.size_bytes, status: "ready", alreadyCompleted: true }, 200);
  if (row.item_status !== "uploading") return json({ error: "This upload cannot be completed in its current state." }, 409);
  if (row.reservation_status !== "active" || row.expires_at <= nowIso || !row.multipart_upload_id) return json({ error: "Upload reservation expired. Start a new upload." }, 410);
  const expectedParts = Math.ceil(row.reserved_bytes / MULTIPART_PART_BYTES);
  if (parts.length !== expectedParts || parts.some((part, index) => !part || part.partNumber !== index + 1 || typeof part.etag !== "string" || !part.etag || part.etag.length > 128)) return json({ error: "The uploaded parts are incomplete or out of order." }, 400);
  let object = await env.MEDIA_BUCKET.head(row.object_key);
  if (!object) {
    try {
      await env.MEDIA_BUCKET.resumeMultipartUpload(row.object_key, row.multipart_upload_id).complete(parts);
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
  const stored = await env.MEDIA_BUCKET.get(row.object_key);
  if (!stored?.body) return json({ error: "The completed recording could not be verified. Please retry." }, 409);
  const hasher = new StreamingSha256(), reader = stored.body.getReader();
  try { while (true) { const { done, value } = await reader.read(); if (done) break; hasher.update(value); } }
  finally { try { reader.releaseLock(); } catch {} }
  const actualChecksum = hasher.digest();
  if (row.sha256 && actualChecksum !== row.sha256) {
    await env.MEDIA_BUCKET.delete(row.object_key);
    await env.DB.batch([
      env.DB.prepare("UPDATE media_upload_reservations SET status='failed',updated_at=? WHERE id=? AND status='active'").bind(nowIso, row.reservation_id),
      env.DB.prepare("UPDATE media_items SET status='quarantined',updated_at=? WHERE id=? AND account_id=? AND status='uploading'").bind(nowIso, mediaItemId, account.id),
      auditStatement(env, { accountId: account.id, actorId: account.id, action: "upload.verification.failed", targetId: mediaItemId, outcome: "denied", requestId: request.headers.get("cf-ray") || "", metadata: { reason: "checksum_mismatch" } })
    ]);
    return json({ error: "The uploaded file did not pass checksum verification. It was rejected." }, 422);
  }
  const results = await env.DB.batch([
    env.DB.prepare("UPDATE media_items SET size_bytes=?,sha256=?,status='ready',completed_at=?,updated_at=? WHERE id=? AND account_id=? AND status='uploading'").bind(object.size, actualChecksum, nowIso, nowIso, mediaItemId, account.id),
    env.DB.prepare("UPDATE media_upload_reservations SET status='completed',completed_at=?,updated_at=? WHERE id=? AND account_id=? AND status='active' AND expires_at>? AND changes()=1").bind(nowIso, nowIso, row.reservation_id, account.id, nowIso),
    auditStatement(env, { accountId: account.id, actorId: account.id, action: "upload.completed", targetId: mediaItemId, outcome: "success", requestId: request.headers.get("cf-ray") || "", metadata: { bytes: object.size, sha256: actualChecksum } })
  ]);
  if (!results[0]?.meta?.changes || !results[1]?.meta?.changes) {
    const current = await env.DB.prepare("SELECT i.size_bytes,i.status AS item_status,r.status AS reservation_status FROM media_items i JOIN media_upload_reservations r ON r.media_item_id=i.id AND r.account_id=i.account_id WHERE i.id=? AND i.account_id=?").bind(mediaItemId, account.id).first();
    if (current?.item_status === "ready" && current?.reservation_status === "completed") return json({ ok: true, mediaItemId, sizeBytes: current.size_bytes, status: "ready", alreadyCompleted: true }, 200);
    return json({ error: "Upload completion could not be committed safely. Please retry or contact support." }, 409);
  }
  return json({ ok: true, mediaItemId, sizeBytes: object.size, status: "ready" }, 200);
}

async function listMediaItems({ request, env, json }) {
  const nowIso = new Date().toISOString();
  const account = await authenticatedAccount(request, env, nowIso);
  if (!account) return json({ error: "Sign in to your hosted media account first." }, 401);
  if (env.MEDIA_UPLOADS_ENABLED !== "true" || !env.MEDIA_BUCKET) {
    return json({ error: "Hosted uploads and the media library are not enabled yet." }, 503);
  }
  const { results = [] } = await env.DB.prepare(
    "SELECT id,display_name,content_type,size_bytes,visibility,status,created_at,completed_at " +
    "FROM media_items WHERE account_id=? AND status='ready' ORDER BY created_at DESC LIMIT 100"
  ).bind(account.id).all();
  const quota = await env.DB.prepare(
    "SELECT 2147483648 + COALESCE((SELECT SUM(bytes) FROM media_storage_grants WHERE account_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)),0) AS quota_bytes, " +
    "COALESCE((SELECT SUM(size_bytes) FROM media_items WHERE account_id=? AND status='ready'),0) AS used_bytes, " +
    "COALESCE((SELECT SUM(reserved_bytes) FROM media_upload_reservations WHERE account_id=? AND status='active' AND expires_at>?),0) + " +
    "COALESCE((SELECT SUM(reserved_bytes) FROM live_broadcast_storage_reservations WHERE account_id=? AND status='active' AND expires_at>?),0) AS reserved_bytes"
  ).bind(account.id, nowIso, account.id, account.id, nowIso, account.id, nowIso).first();
  const totalBytes = Number(quota?.quota_bytes || 2147483648);
  const usedBytes = Number(quota?.used_bytes || 0);
  const reservedBytes = Number(quota?.reserved_bytes || 0);
  return json({
    ok: true,
    items: results,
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
          "Cache-Control": "public, max-age=300",
          "X-Content-Type-Options": "nosniff"
        }
      });
    }
    throw error;
  }
  if (!object) return json({ error: "The public recording is unavailable." }, 404);
  const download = new URL(request.url).searchParams.get("download") === "1";
  const safeName = item.display_name.replace(/[\u0000-\u001f\u007f"\\]/g, "_").slice(0, 180) || "recording";
  const range = object.range;
  const isPartial = !!(range && typeof range.offset === "number" &&
    typeof range.length === "number" && range.length > 0 && range.length < object.size);
  const headers = new Headers({
    "Content-Type": item.content_type,
    "Content-Length": String(isPartial ? range.length : item.size_bytes),
    "Content-Disposition": (download ? "attachment" : "inline") + "; filename*=UTF-8''" + encodeURIComponent(safeName),
    "Cache-Control": "public, max-age=3600",
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes"
  });
  if (object.httpEtag) headers.set("ETag", object.httpEtag);
  if (isPartial) {
    headers.set("Content-Range", "bytes " + range.offset + "-" + (range.offset + range.length - 1) + "/" + object.size);
  }
  return new Response(request.method === "HEAD" ? null : object.body, {
    status: isPartial ? 206 : 200,
    headers
  });
}

export async function handleMediaUploadRoute(context) {
  const { request } = context;
  const url = new URL(request.url);
  if (url.pathname === "/api/media/items" && request.method === "GET") return listMediaItems(context);
  if (/^\/api\/media\/items\/[0-9a-f-]{36}\/content$/i.test(url.pathname) && request.method === "GET") return streamMediaItem(context);
  if (/^\/api\/media\/public\/[0-9a-f-]{36}\/content$/i.test(url.pathname) && ["GET", "HEAD"].includes(request.method)) return streamPublicMediaItem(context);
  if (url.pathname === "/api/media/uploads/intents" && request.method === "POST") return createUploadIntent(context);
  if (url.pathname === "/api/media/uploads/complete" && request.method === "POST") return completeUpload(context);
  if (/^\/api\/media\/uploads\/[0-9a-f-]{36}\/parts\/\d+$/i.test(url.pathname) && request.method === "PUT") return uploadMediaPart(context);
  if (/^\\/api\\/media\\/uploads\\/[0-9a-f-]{36}\\/parts\\/\\d+$/i.test(url.pathname) && request.method === "PUT") return uploadMediaPart(context);
  return null;
}

/** Expire abandoned upload reservations and abort their incomplete R2 multipart uploads. */
export async function purgeExpiredUploadReservations(env) {
  if (!env.MEDIA_BUCKET) return 0;
  const nowIso = new Date().toISOString();
  const { results = [] } = await env.DB.prepare(
    "SELECT r.id AS reservation_id,r.account_id,r.media_item_id,r.multipart_upload_id,i.object_key FROM media_upload_reservations r " +
    "JOIN media_items i ON i.id=r.media_item_id AND i.account_id=r.account_id " +
    "WHERE r.status='active' AND r.expires_at<=? AND i.status='uploading' ORDER BY r.expires_at LIMIT 100"
  ).bind(nowIso).all();
  for (const row of results) {
    if (row.multipart_upload_id) {
      try { await env.MEDIA_BUCKET.resumeMultipartUpload(row.object_key, row.multipart_upload_id).abort(); }
      catch (error) {
        console.error("Could not abort expired multipart upload", row.media_item_id, String(error?.message || "abort error").slice(0, 160));
        continue;
      }
    }
    try { await env.MEDIA_BUCKET.delete(row.object_key); }
    catch (error) {
      console.error("Could not remove expired incomplete media object", row.media_item_id, String(error?.message || "storage error").slice(0, 160));
      continue;
    }
    await env.DB.batch([
      env.DB.prepare("UPDATE media_upload_reservations SET status='expired',updated_at=? WHERE id=? AND status='active' AND expires_at<=?")
        .bind(nowIso, row.reservation_id, nowIso),
      env.DB.prepare("UPDATE media_items SET status='quarantined',updated_at=? WHERE id=? AND account_id=? AND status='uploading' AND changes()=1")
        .bind(nowIso, row.media_item_id, row.account_id),
      env.DB.prepare("INSERT INTO media_audit_log(id,account_id,actor_type,action,target_type,target_id,outcome,metadata_json,created_at) SELECT ?,?,'system','upload.reservation.expired','media_item',?,'success','{}',? WHERE changes()=1")
        .bind(crypto.randomUUID(), row.account_id, row.media_item_id, nowIso)
    ]);
  }
  return results.length;
}
