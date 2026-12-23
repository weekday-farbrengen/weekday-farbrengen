import test from "node:test";
import assert from "node:assert/strict";
import {
  reserveLivestreamStorage,
  releaseLivestreamStorageReservation,
  failLivestreamStorageReservation,
  completeLivestreamStorageReservation,
  extendLivestreamStorageReservation,
  resizeLivestreamStorageReservation,
  recordActualLivestreamStorageBytes
} from "../src/livestream/storage.js";

const accountId = "12345678-1234-4234-8234-123456789abc";
const broadcastId = "22345678-1234-4234-8234-123456789abc";
const nowIso = "2026-12-22T03:00:00.000Z";
const expiresAt = "2026-12-22T10:00:00.000Z";

function makeEnv({ existing = null, changes = 1 } = {}) {
  const calls = [];
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              calls.push({ sql, args, method: "first" });
              return existing;
            },
            async run() {
              calls.push({ sql, args, method: "run" });
              return { meta: { changes } };
            }
          };
        }
      };
    }
  };
  return { env: { DB }, calls };
}

test("livestream storage reservation atomically reserves quota after validating broadcast ownership", async () => {
  const { env, calls } = makeEnv();
  const result = await reserveLivestreamStorage({
    env, accountId, broadcastId, reservedBytes: 1024 ** 3, expiresAt, nowIso
  });
  assert.equal(result.ok, true);
  assert.equal(result.existing, false);
  const insert = calls.find(call => call.method === "run");
  assert.ok(insert.sql.startsWith("INSERT OR IGNORE INTO live_broadcast_storage_reservations"));
  assert.ok(insert.sql.includes("FROM live_broadcasts WHERE id=? AND account_id=?"));
  assert.ok(insert.sql.includes("FROM media_upload_reservations"));
  assert.ok(insert.sql.includes("FROM live_broadcast_storage_reservations"));
  assert.ok(insert.sql.includes("FROM media_storage_grants"));
  assert.equal(insert.args[3], 1024 ** 3);
});

test("livestream storage reservation is idempotent for the same active reservation", async () => {
  const { env, calls } = makeEnv({
    existing: { id: "reservation-1", reserved_bytes: 1000, status: "active", expires_at: expiresAt }
  });
  const result = await reserveLivestreamStorage({
    env, accountId, broadcastId, reservedBytes: 1000, expiresAt, nowIso
  });
  assert.equal(result.ok, true);
  assert.equal(result.existing, true);
  assert.equal(result.reservationId, "reservation-1");
  assert.equal(calls.length, 1);
});

test("livestream storage reservation refuses insufficient capacity or duplicate mismatches", async () => {
  const noCapacity = makeEnv({ changes: 0 });
  const result = await reserveLivestreamStorage({
    env: noCapacity.env, accountId, broadcastId, reservedBytes: 1000, expiresAt, nowIso
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "insufficient_storage_or_broadcast_not_reservable");

  const mismatch = makeEnv({
    existing: { id: "reservation-1", reserved_bytes: 2000, status: "active", expires_at: expiresAt }
  });
  const duplicate = await reserveLivestreamStorage({
    env: mismatch.env, accountId, broadcastId, reservedBytes: 1000, expiresAt, nowIso
  });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.reason, "reservation_already_exists");
});

test("livestream storage reservation validates IDs, sizes, and expiry", async () => {
  const { env } = makeEnv();
  await assert.rejects(reserveLivestreamStorage({
    env, accountId: "", broadcastId, reservedBytes: 1, expiresAt, nowIso
  }), /UUIDs/);
  await assert.rejects(reserveLivestreamStorage({
    env, accountId, broadcastId, reservedBytes: 0, expiresAt, nowIso
  }), /positive safe integer/);
  await assert.rejects(reserveLivestreamStorage({
    env, accountId, broadcastId, reservedBytes: 1, expiresAt: nowIso, nowIso
  }), /in the future/);
});

test("livestream storage reservation can be released or failed", async () => {
  const released = makeEnv();
  const releaseResult = await releaseLivestreamStorageReservation({
    env: released.env, accountId, broadcastId, nowIso
  });
  assert.equal(releaseResult.released, true);
  assert.ok(released.calls[0].sql.includes("status='released'"));

  const failed = makeEnv();
  const failResult = await failLivestreamStorageReservation({
    env: failed.env, accountId, broadcastId, nowIso
  });
  assert.equal(failResult.failed, true);
  assert.ok(failed.calls[0].sql.includes("status='failed'"));
});

test("livestream storage reservation completes only when actual size fits", async () => {
  const { env, calls } = makeEnv();
  const result = await completeLivestreamStorageReservation({
    env, accountId, broadcastId, actualBytes: 900, nowIso
  });
  assert.equal(result.completed, true);
  assert.ok(calls[0].sql.includes("actual_bytes IS NULL AND ?<=reserved_bytes"));
  await assert.rejects(completeLivestreamStorageReservation({
    env, accountId, broadcastId, actualBytes: 0, nowIso
  }), /positive safe integer/);
});

test("livestream storage reservation expiry can be extended for the paid broadcast window", async () => {
  const { env, calls } = makeEnv({
    existing: { id: "reservation-1", reserved_bytes: 1000, status: "active", expires_at: "2026-12-22T04:00:00.000Z" }
  });
  const result = await extendLivestreamStorageReservation({
    env, accountId, broadcastId, expiresAt: "2026-12-22T10:00:00.000Z", nowIso
  });
  assert.equal(result.extended, true);
  assert.ok(calls.some(call => call.method === "run" && call.sql.includes("SET expires_at=?")));
});


test("livestream storage reservation can grow only within the account's remaining quota", async () => {
  const { env, calls } = makeEnv();
  const result = await resizeLivestreamStorageReservation({
    env, accountId, broadcastId, reservedBytes: 2_000_000_000, nowIso
  });
  assert.equal(result.resized, true);
  const update = calls[0];
  assert.ok(update.sql.includes("SET reserved_bytes=?,updated_at=?"));
  assert.ok(update.sql.includes("broadcast_id<>?"));
  assert.equal(update.args[0], 2_000_000_000);

  const noCapacity = makeEnv({ changes: 0 });
  const blocked = await resizeLivestreamStorageReservation({
    env: noCapacity.env, accountId, broadcastId, reservedBytes: 9 * 1024 ** 3, nowIso
  });
  assert.equal(blocked.resized, false);
});

test("actual recording size is accounted even when it exceeds the estimate", async () => {
  const { env, calls } = makeEnv();
  const result = await recordActualLivestreamStorageBytes({
    env, accountId, broadcastId, actualBytes: 3 * 1024 ** 3, nowIso
  });
  assert.equal(result.accounted, true);
  assert.ok(calls[0].sql.includes("reserved_bytes=MAX(reserved_bytes,?)"));
  assert.equal(calls[0].args[0], 3 * 1024 ** 3);
});
