const UUID_PATTERN = /^[0-9a-f-]{36}$/i;
const ACCOUNT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function validateReservationInput({ accountId, broadcastId, reservedBytes, expiresAt, nowIso }) {
  if (!ACCOUNT_ID_PATTERN.test(String(accountId || "")) || !UUID_PATTERN.test(String(broadcastId || ""))) {
    throw new TypeError("Account and broadcast IDs must be UUIDs.");
  }
  if (!Number.isSafeInteger(reservedBytes) || reservedBytes < 1) {
    throw new RangeError("Reserved storage must be a positive safe integer.");
  }
  if (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt)) ||
      Date.parse(expiresAt) <= Date.parse(nowIso)) {
    throw new RangeError("Storage reservation expiry must be in the future.");
  }
}

/**
 * Atomically reserve storage before charging/starting a recording-enabled
 * broadcast. The reservation participates in the same quota calculation as
 * browser uploads, preventing either workflow from consuming the other's space.
 */
export async function reserveLivestreamStorage({
  env,
  accountId,
  broadcastId,
  reservedBytes,
  expiresAt,
  nowIso = new Date().toISOString()
}) {
  validateReservationInput({ accountId, broadcastId, reservedBytes, expiresAt, nowIso });
  const existing = await env.DB.prepare(
    "SELECT id,reserved_bytes,status,expires_at FROM live_broadcast_storage_reservations " +
    "WHERE broadcast_id=? AND account_id=?"
  ).bind(broadcastId, accountId).first();
  if (existing) {
    if (existing.status === "active" && existing.reserved_bytes === reservedBytes && existing.expires_at > nowIso) {
      return { ok: true, existing: true, reservationId: existing.id, reservedBytes: existing.reserved_bytes };
    }
    return { ok: false, reason: "reservation_already_exists" };
  }

  const reservationId = crypto.randomUUID();
  const result = await env.DB.prepare(
    "INSERT OR IGNORE INTO live_broadcast_storage_reservations " +
    "(id,broadcast_id,account_id,reserved_bytes,status,expires_at,created_at,updated_at) " +
    "SELECT ?,?,?,?,'active',?,?,? " +
    "WHERE EXISTS(SELECT 1 FROM live_broadcasts WHERE id=? AND account_id=? " +
    "AND recording_choice IN ('private','public') AND status IN ('draft','awaiting_payment','ready','live')) " +
    "AND ? <= (COALESCE((SELECT allocated_bytes FROM media_storage_subscriptions WHERE account_id=? AND status IN ('active','trialing','past_due','unpaid','paused','cancel_pending','canceled') ORDER BY created_at DESC LIMIT 1), 2000000000 + " +
    "COALESCE((SELECT SUM(bytes) FROM media_storage_grants WHERE account_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)),0)) " +
    "- COALESCE((SELECT SUM(size_bytes) FROM media_items WHERE account_id=? AND status IN ('ready','deleting')),0) " +
    "- COALESCE((SELECT SUM(reserved_bytes) FROM media_upload_reservations WHERE account_id=? AND (status='active' AND (expires_at>? OR cancel_requested_at IS NOT NULL)) ),0) " +
    "- COALESCE((SELECT SUM(reserved_bytes) FROM live_broadcast_storage_reservations WHERE account_id=? AND status='active' AND expires_at>? ),0))"
    + " AND NOT EXISTS(SELECT 1 FROM media_storage_subscriptions WHERE account_id=? AND status IN ('past_due','unpaid','paused','cancel_pending','canceled'))" + "\n"  ).bind(
    reservationId, broadcastId, accountId, reservedBytes, expiresAt, nowIso, nowIso,
    broadcastId, accountId, reservedBytes,
    accountId, accountId, nowIso, accountId, accountId, nowIso, accountId, nowIso, accountId
  ).run();

  if (result?.meta?.changes === 1) {
    return { ok: true, existing: false, reservationId, reservedBytes };
  }
  const raced = await env.DB.prepare(
    "SELECT id,reserved_bytes,status,expires_at FROM live_broadcast_storage_reservations " +
    "WHERE broadcast_id=? AND account_id=?"
  ).bind(broadcastId, accountId).first();
  if (raced?.status === "active" && raced.reserved_bytes === reservedBytes && raced.expires_at > nowIso) {
    return { ok: true, existing: true, reservationId: raced.id, reservedBytes: raced.reserved_bytes };
  }
  return { ok: false, reason: "insufficient_storage_or_broadcast_not_reservable" };
}

export async function releaseLivestreamStorageReservation({
  env, accountId, broadcastId, nowIso = new Date().toISOString()
}) {
  if (!ACCOUNT_ID_PATTERN.test(String(accountId || "")) || !UUID_PATTERN.test(String(broadcastId || ""))) {
    throw new TypeError("Account and broadcast IDs must be UUIDs.");
  }
  const result = await env.DB.prepare(
    "UPDATE live_broadcast_storage_reservations SET status='released',updated_at=? " +
    "WHERE broadcast_id=? AND account_id=? AND status='active'"
  ).bind(nowIso, broadcastId, accountId).run();
  return { released: result?.meta?.changes === 1 };
}

export async function failLivestreamStorageReservation({
  env, accountId, broadcastId, nowIso = new Date().toISOString()
}) {
  if (!ACCOUNT_ID_PATTERN.test(String(accountId || "")) || !UUID_PATTERN.test(String(broadcastId || ""))) {
    throw new TypeError("Account and broadcast IDs must be UUIDs.");
  }
  const result = await env.DB.prepare(
    "UPDATE live_broadcast_storage_reservations SET status='failed',updated_at=? " +
    "WHERE broadcast_id=? AND account_id=? AND status='active'"
  ).bind(nowIso, broadcastId, accountId).run();
  return { failed: result?.meta?.changes === 1 };
}

export async function completeLivestreamStorageReservation({
  env, accountId, broadcastId, actualBytes, nowIso = new Date().toISOString()
}) {
  if (!ACCOUNT_ID_PATTERN.test(String(accountId || "")) || !UUID_PATTERN.test(String(broadcastId || ""))) {
    throw new TypeError("Account and broadcast IDs must be UUIDs.");
  }
  if (!Number.isSafeInteger(actualBytes) || actualBytes < 1) {
    throw new RangeError("Actual recording size must be a positive safe integer.");
  }
  const result = await env.DB.prepare(
    "UPDATE live_broadcast_storage_reservations SET status='completed',actual_bytes=?,completed_at=?,updated_at=? " +
    "WHERE broadcast_id=? AND account_id=? AND status='active' AND actual_bytes IS NULL AND ?<=reserved_bytes"
  ).bind(actualBytes, nowIso, nowIso, broadcastId, accountId, actualBytes).run();
  return { completed: result?.meta?.changes === 1 };
}

export async function extendLivestreamStorageReservation({
  env, accountId, broadcastId, expiresAt, nowIso = new Date().toISOString()
}) {
  if (!ACCOUNT_ID_PATTERN.test(String(accountId || "")) || !UUID_PATTERN.test(String(broadcastId || ""))) {
    throw new TypeError("Account and broadcast IDs are invalid.");
  }
  if (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt)) ||
      Date.parse(expiresAt) <= Date.parse(nowIso)) {
    throw new RangeError("Storage reservation expiry must be in the future.");
  }
  const current = await env.DB.prepare(
    "SELECT expires_at,status FROM live_broadcast_storage_reservations WHERE broadcast_id=? AND account_id=?"
  ).bind(broadcastId, accountId).first();
  if (!current || current.status !== "active") return { extended: false };
  if (current.expires_at >= expiresAt) return { extended: true, unchanged: true };
  const result = await env.DB.prepare(
    "UPDATE live_broadcast_storage_reservations SET expires_at=?,updated_at=? " +
    "WHERE broadcast_id=? AND account_id=? AND status='active'"
  ).bind(expiresAt, nowIso, broadcastId, accountId).run();
  return { extended: result?.meta?.changes === 1 };
}


/**
 * Increase a live recording's reserved capacity if the account still has
 * sufficient quota after accounting for all other active reservations.
 */
export async function resizeLivestreamStorageReservation({
  env, accountId, broadcastId, reservedBytes, nowIso = new Date().toISOString()
}) {
  if (!ACCOUNT_ID_PATTERN.test(String(accountId || "")) || !UUID_PATTERN.test(String(broadcastId || ""))) {
    throw new TypeError("Account and broadcast IDs must be UUIDs.");
  }
  if (!Number.isSafeInteger(reservedBytes) || reservedBytes < 1) {
    throw new RangeError("Reserved storage must be a positive safe integer.");
  }
  const result = await env.DB.prepare(
    "UPDATE live_broadcast_storage_reservations SET reserved_bytes=?,updated_at=? " +
    "WHERE broadcast_id=? AND account_id=? AND status='active' " +
    "AND ? <= (COALESCE((SELECT allocated_bytes FROM media_storage_subscriptions WHERE account_id=? AND status IN ('active','trialing','past_due','unpaid','paused','cancel_pending','canceled') ORDER BY created_at DESC LIMIT 1), 2000000000 + " +
    "COALESCE((SELECT SUM(bytes) FROM media_storage_grants WHERE account_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)),0)) " +
    "- COALESCE((SELECT SUM(size_bytes) FROM media_items WHERE account_id=? AND status IN ('ready','deleting')),0) " +
    "- COALESCE((SELECT SUM(reserved_bytes) FROM media_upload_reservations WHERE account_id=? AND (status='active' AND (expires_at>? OR cancel_requested_at IS NOT NULL)) ),0) " +
    "- COALESCE((SELECT SUM(reserved_bytes) FROM live_broadcast_storage_reservations " +
    "WHERE account_id=? AND status='active' AND expires_at>? AND broadcast_id<>?),0))"
  ).bind(
    reservedBytes, nowIso, broadcastId, accountId, reservedBytes,
    accountId, accountId, nowIso, accountId, accountId, nowIso, accountId, nowIso, broadcastId
  ).run();
  return { resized: result?.meta?.changes === 1 };
}

/**
 * Account for bytes already written by the recording provider, even if they
 * exceed the estimate. This is accounting, not permission to exceed quota:
 * the active reservation continues to block new uploads until the owner has
 * enough approved storage and the recording can be finalized.
 */
export async function recordActualLivestreamStorageBytes({
  env, accountId, broadcastId, actualBytes, nowIso = new Date().toISOString()
}) {
  if (!ACCOUNT_ID_PATTERN.test(String(accountId || "")) || !UUID_PATTERN.test(String(broadcastId || ""))) {
    throw new TypeError("Account and broadcast IDs are invalid.");
  }
  if (!Number.isSafeInteger(actualBytes) || actualBytes < 1) {
    throw new RangeError("Actual recording size must be a positive safe integer.");
  }
  const result = await env.DB.prepare(
    "UPDATE live_broadcast_storage_reservations SET reserved_bytes=MAX(reserved_bytes,?),updated_at=? " +
    "WHERE broadcast_id=? AND account_id=? AND status='active'"
  ).bind(actualBytes, nowIso, broadcastId, accountId).run();
  return { accounted: result?.meta?.changes === 1 };
}
