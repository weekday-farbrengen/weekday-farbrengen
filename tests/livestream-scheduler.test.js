import test from "node:test";
import assert from "node:assert/strict";
import { enforceLivestreamDeadlines, requestProviderStop, processPendingRecordingImports, cleanupCompletedMuxAssets, processPendingLivestreamSettlements, processUnstartedLivestreamRefunds } from "../src/livestream/scheduler.js";

const env = {
  MUX_TOKEN_ID: "test-mux-id",
  MUX_TOKEN_SECRET: "test-mux-secret",
  REALTIMEKIT_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  REALTIMEKIT_APP_ID: "12345678-1234-4234-8234-123456789abc",
  REALTIMEKIT_API_TOKEN: "test-realtimekit-token"
};
const dueRows = [
  {
    id: "broadcast-live",
    account_id: "acct_123456789",
    started_at: "2026-12-22T03:00:00.000Z",
    realtimekit_meeting_id: "12345678-1234-4234-8234-123456789abc",
    mux_live_stream_id: "mux-live-123456",
    status: "live"
  },
  {
    id: "broadcast-ending",
    account_id: "acct_123456789",
    started_at: "2026-12-22T03:00:00.000Z",
    realtimekit_meeting_id: "22345678-1234-4234-8234-123456789abc",
    mux_live_stream_id: "mux-live-abcdef",
    status: "ending"
  }
];

test("ending broadcasts with ended_at still retry pending provider and host-token cleanup", async () => {
  const calls = [];
  const broadcast = {
    id: "12345678-1234-4234-8234-123456789abc",
    account_id: "acct_123456789",
    status: "ending",
    started_at: "2026-12-22T03:00:00.000Z",
    ended_at: "2026-12-22T04:00:00.000Z",
    mux_live_stream_id: null,
    realtimekit_meeting_id: "22345678-1234-4234-8234-123456789abc",
    realtimekit_host_participant_id: "32345678-1234-4234-8234-123456789abc",
    mux_shutdown_status: "not_required",
    realtimekit_shutdown_status: "succeeded",
    realtimekit_host_revocation_status: "pending",
    provider_shutdown_status: "succeeded"
  };
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async all() {
              calls.push({ sql, args, method: "all" });
              return { results: [broadcast] };
            },
            async run() {
              calls.push({ sql, args, method: "run" });
              if (sql.includes("SET realtimekit_host_revocation_status='succeeded'")) {
                broadcast.realtimekit_host_revocation_status = "succeeded";
              }
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  let providerCalls = 0;
  const result = await enforceLivestreamDeadlines({ ...env, DB }, {
    nowMs: Date.parse("2026-12-22T04:07:00.000Z"),
    fetchImpl: async () => { providerCalls++; throw new Error("No provider call should be needed"); }
  });
  const selection = calls.find(call => call.method === "all");
  assert.ok(selection.sql.includes("status='ending' AND (ended_at IS NULL OR"));
  assert.ok(selection.sql.includes("realtimekit_host_revocation_status='pending'"));
  assert.equal(result.due, 1);
  assert.equal(result.outcomes[0].status, "stream_stopped");
  assert.equal(providerCalls, 0);
  assert.equal(broadcast.realtimekit_host_revocation_status, "succeeded");
});

test("one provider stop makes refund eligible while the other provider cleanup retries", async () => {
  const calls = [];
  let status = "failed";
  let shutdownStatus = "pending";
  let muxStatus = "pending";
  let realtimeKitStatus = "pending";
  const DB = {
    prepare(sql) {
      return { bind(...args) {
        return { sql, args, async run() {
          calls.push({ sql, args });
          if (sql.includes("SET status=CASE")) status = "failed";
          if (sql.includes("SET provider_shutdown_status='succeeded'")) shutdownStatus = "succeeded";
          if (sql.includes("SET mux_shutdown_status='succeeded'")) { muxStatus = "succeeded"; broadcast.mux_shutdown_status = "succeeded"; }
          if (sql.includes("SET realtimekit_shutdown_status='succeeded'")) { realtimeKitStatus = "succeeded"; broadcast.realtimekit_shutdown_status = "succeeded"; }
          return { meta: { changes: 1 } };
        }};
      }};
    }
  };
  const broadcast = {
    id: "12345678-1234-4234-8234-123456789abc",
    account_id: "acct_123456789",
    status: "ending",
    started_at: null,
    mux_live_stream_id: "mux-live-123456",
    realtimekit_meeting_id: "22345678-1234-4234-8234-123456789abc",
    mux_shutdown_status: "pending",
    realtimekit_shutdown_status: "pending"
  };
  let muxFailuresRemaining = 2;
  const fetchImpl = async (url, options) => {
    if (String(url).endsWith("/disable") && muxFailuresRemaining > 0) {
      muxFailuresRemaining--;
      return new Response("temporary failure", { status: 503 });
    }
    return new Response(JSON.stringify({ success: true, data: {} }), { status: 200 });
  };
  const first = await requestProviderStop({ env: { ...env, DB }, broadcast, nowIso: "2026-12-22T04:00:00.000Z", fetchImpl });
  assert.equal(first.status, "stream_stopped");
  assert.equal(first.streamStopped, true);
  assert.equal(first.allProvidersStopped, false);
  assert.equal(status, "failed");
  assert.equal(shutdownStatus, "succeeded");
  assert.equal(muxStatus, "pending");
  assert.equal(realtimeKitStatus, "succeeded");
  assert.equal(calls.some(call => call.sql.includes("SET provider_shutdown_status='succeeded'")), true);
  assert.ok(calls.filter(call => call.sql.includes("SET status=CASE")).every(call => call.sql.includes("provider_shutdown_status!='succeeded'")));
  assert.ok(calls.filter(call => call.sql.includes("SET status=CASE")).every(call => call.sql.includes("THEN updated_at ELSE ? END")));
  assert.ok(calls.filter(call => call.sql.includes("SET mux_shutdown_status='succeeded'") || call.sql.includes("SET realtimekit_shutdown_status='succeeded'")).every(call => call.sql.includes("THEN updated_at ELSE ? END")));

  const callsBeforeRetry = calls.length;
  const second = await requestProviderStop({ env: { ...env, DB }, broadcast, nowIso: "2026-12-22T04:06:00.000Z", fetchImpl });
  assert.equal(calls.slice(callsBeforeRetry).filter(call => call.sql.includes("SET realtimekit_shutdown_status='succeeded'")).length, 0);
  assert.equal(second.status, "stream_stopped");
  assert.equal(second.allProvidersStopped, false);
  assert.equal(shutdownStatus, "succeeded");

  const third = await requestProviderStop({ env: { ...env, DB }, broadcast, nowIso: "2026-12-22T04:07:00.000Z", fetchImpl });
  assert.equal(third.status, "stream_stopped");
  assert.equal(third.allProvidersStopped, true);
  assert.equal(status, "failed");
  assert.equal(shutdownStatus, "succeeded");
  assert.equal(muxStatus, "succeeded");
  assert.equal(realtimeKitStatus, "succeeded");
  assert.equal(calls.some(call => call.sql.includes("UPDATE live_broadcast_storage_reservations SET status='released'")), true);
});

test("forced provider stop resets prior success and preserves retry state after a new session", async () => {
  const calls = [];
  let muxShutdownStatus = "succeeded";
  const DB = {
    prepare(sql) {
      return { bind(...args) { return { async run() {
        calls.push({ sql, args });
        if (sql.includes("SET mux_shutdown_status=CASE")) muxShutdownStatus = "pending";
        if (sql.includes("SET mux_shutdown_status='succeeded'")) muxShutdownStatus = "succeeded";
        return { meta: { changes: 1 } };
      } }; } };
    }
  };
  const broadcast = {
    id: "12345678-1234-4234-8234-123456789abc",
    status: "ended",
    started_at: "2026-12-22T03:00:00.000Z",
    mux_live_stream_id: "mux-live-123456",
    realtimekit_meeting_id: null,
    mux_shutdown_status: "pending",
    realtimekit_shutdown_status: "not_required",
    realtimekit_host_participant_id: null,
    realtimekit_host_revocation_status: "not_required"
  };
  const result = await requestProviderStop({
    env: { DB, MUX_TOKEN_ID: env.MUX_TOKEN_ID, MUX_TOKEN_SECRET: env.MUX_TOKEN_SECRET },
    broadcast,
    nowIso: "2026-12-22T04:00:00.000Z",
    forceProviderStop: true,
    fetchImpl: async (url, options) => {
      if (options.method === "PUT") return new Response("Mux still active", { status: 503 });
      return new Response(JSON.stringify({ data: { status: "active" } }), {
        status: 200, headers: { "content-type": "application/json" }
      });
    }
  });
  assert.equal(result.streamStopped, false);
  assert.equal(result.status, "retry_pending");
  assert.equal(result.failedProviders, 1);
  assert.equal(muxShutdownStatus, "pending");
  assert.ok(calls.some(call => call.sql.includes("SET mux_shutdown_status=CASE") &&
    call.sql.includes("ELSE 'pending' END")));
});

test("failed meeting shutdown still revokes the host participant without claiming the stream stopped", async () => {
  const calls = [];
  const broadcast = {
    id: "12345678-1234-4234-8234-123456789abc",
    account_id: "acct_123456789",
    status: "ending",
    started_at: "2026-12-22T03:00:00.000Z",
    mux_live_stream_id: "mux-live-123456",
    realtimekit_meeting_id: "22345678-1234-4234-8234-123456789abc",
    realtimekit_host_participant_id: "32345678-1234-4234-8234-123456789abc",
    mux_shutdown_status: "pending",
    realtimekit_shutdown_status: "pending",
    realtimekit_host_revocation_status: "pending",
    provider_shutdown_status: "pending"
  };
  const DB = {
    prepare(sql) {
      return { bind(...args) { return { async run() {
        calls.push({ sql, args });
        if (sql.includes("SET realtimekit_host_revocation_status='succeeded'")) {
          broadcast.realtimekit_host_revocation_status = "succeeded";
        }
        return { meta: { changes: 1 } };
      } }; } };
    }
  };
  const providerCalls = [];
  const fetchImpl = async (url, options) => {
    providerCalls.push({ url: String(url), method: options.method });
    if (String(url).includes("api.mux.com")) return new Response("Mux unavailable", { status: 503 });
    if (options.method === "PATCH") return new Response("Meeting shutdown unavailable", { status: 503 });
    if (options.method === "DELETE") return new Response(JSON.stringify({ success: true, data: {} }), {
      status: 200, headers: { "content-type": "application/json" }
    });
    throw new Error("Unexpected provider request");
  };
  const first = await requestProviderStop({ env: { ...env, DB }, broadcast, nowIso: "2026-12-22T04:00:00.000Z", fetchImpl });
  assert.equal(first.streamStopped, false);
  assert.equal(first.status, "retry_pending");
  assert.equal(first.failedProviders, 2);
  assert.equal(broadcast.realtimekit_host_revocation_status, "succeeded");
  assert.ok(providerCalls.some(call => call.method === "DELETE" && call.url.endsWith("/meetings/" + broadcast.realtimekit_meeting_id + "/participants/" + broadcast.realtimekit_host_participant_id)));
  assert.equal(calls.some(call => call.sql.includes("SET provider_shutdown_status='succeeded'")), false);

  providerCalls.length = 0;
  await requestProviderStop({ env: { ...env, DB }, broadcast, nowIso: "2026-12-22T04:06:00.000Z", fetchImpl });
  assert.equal(providerCalls.some(call => call.method === "DELETE"), false);
});

test("confirmed inactive meeting reconciles an interrupted host-token revocation status", async () => {
  const calls = [];
  const broadcast = {
    id: "12345678-1234-4234-8234-123456789abc",
    account_id: "acct_123456789",
    status: "ending",
    started_at: "2026-12-22T03:00:00.000Z",
    mux_live_stream_id: null,
    realtimekit_meeting_id: "22345678-1234-4234-8234-123456789abc",
    realtimekit_host_participant_id: "32345678-1234-4234-8234-123456789abc",
    mux_shutdown_status: "not_required",
    realtimekit_shutdown_status: "succeeded",
    realtimekit_host_revocation_status: "pending",
    provider_shutdown_status: "succeeded"
  };
  const DB = {
    prepare(sql) {
      return { bind(...args) { return { async run() {
        calls.push({ sql, args });
        if (sql.includes("SET realtimekit_host_revocation_status='succeeded'")) {
          broadcast.realtimekit_host_revocation_status = "succeeded";
        }
        return { meta: { changes: 1 } };
      } }; } };
    }
  };
  let providerCalls = 0;
  const result = await requestProviderStop({
    env: { ...env, DB }, broadcast, nowIso: "2026-12-22T04:00:00.000Z",
    fetchImpl: async () => { providerCalls++; throw new Error("No provider call should be needed"); }
  });
  assert.equal(result.streamStopped, true);
  assert.equal(result.failedProviders, 0);
  assert.equal(providerCalls, 0);
  assert.equal(broadcast.realtimekit_host_revocation_status, "succeeded");
  assert.ok(calls.some(call => call.sql.includes("SET realtimekit_host_revocation_status='succeeded'")));
});

test("a missing second provider does not count as shutdown confirmation", async () => {
  const calls = [];
  const DB = {
    prepare(sql) {
      return { bind(...args) {
        return { sql, args, async run() {
          calls.push({ sql, args });
          return { meta: { changes: 1 } };
        }};
      }};
    }
  };
  const result = await requestProviderStop({
    env: { ...env, DB },
    broadcast: {
      id: "12345678-1234-4234-8234-123456789abc",
      account_id: "acct_123456789",
      status: "ready",
      started_at: null,
      mux_live_stream_id: "mux-live-123456",
      realtimekit_meeting_id: null,
      mux_shutdown_status: "pending",
      realtimekit_shutdown_status: "not_required"
    },
    nowIso: "2026-12-22T04:07:00.000Z",
    fetchImpl: async () => new Response("temporary failure", { status: 503 })
  });
  assert.equal(result.status, "retry_pending");
  assert.equal(result.streamStopped, false);
  assert.equal(result.allProvidersStopped, false);
  assert.equal(calls.some(call => call.sql.includes("SET provider_shutdown_status='succeeded'")), false);
});

function makeEnv(rows = dueRows) {
  const calls = [];
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async all() {
              calls.push({ sql, args, method: "all" });
              return { results: rows };
            },
            async run() {
              calls.push({ sql, args, method: "run" });
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  return { env: { ...env, DB }, calls };
}

test("deadline scheduler stops both provider sessions", async () => {
  const { env: testEnv, calls } = makeEnv();
  const providerCalls = [];
  const result = await enforceLivestreamDeadlines(testEnv, {
    nowMs: Date.parse("2026-12-22T04:00:00.000Z"),
    fetchImpl: async (url, options) => {
      providerCalls.push({ url: String(url), method: options.method });
      if (String(url).includes("api.mux.com")) return new Response(null, { status: 204 });
      return new Response(JSON.stringify({ success: true, data: { status: "INACTIVE" } }), {
        status: 200, headers: { "content-type": "application/json" }
      });
    },
    logger: { error() { throw new Error("unexpected scheduler error log"); } }
  });
  assert.equal(result.due, 2);
  assert.ok(calls[0].sql.includes("(status='ending' AND (ended_at IS NULL OR"));
  assert.ok(calls[0].sql.includes("status IN ('ended','cancelled','expired')"));
  assert.equal(result.outcomes.every(item => item.status === "stream_stopped" && item.allProvidersStopped), true);
  assert.equal(providerCalls.length, 4);
  assert.equal(providerCalls.filter(item => item.method === "PUT").length, 2);
  assert.equal(providerCalls.filter(item => item.method === "PATCH").length, 2);
  const updates = calls.filter(call => call.method === "run");
  assert.equal(updates.length, 6);
  assert.equal(updates.filter(call => call.sql.includes("SET status=CASE")).length, 2);
  assert.equal(updates.filter(call => call.sql.includes("SET mux_shutdown_status='succeeded'") || call.sql.includes("SET realtimekit_shutdown_status='succeeded'")).length, 4);
});

test("deadline scheduler retries cleanup after one provider has already stopped the stream", async () => {
  const { env: testEnv } = makeEnv([dueRows[0]]);
  const errors = [];
  const result = await enforceLivestreamDeadlines(testEnv, {
    nowMs: Date.parse("2026-12-22T04:00:00.000Z"),
    fetchImpl: async () => new Response(JSON.stringify({ success: false }), { status: 500 }),
    logger: { error(message, detail) { errors.push({ message, detail }); } }
  });
  assert.equal(result.due, 1);
  assert.equal(result.outcomes[0].status, "retry_pending");
  assert.equal(result.outcomes[0].streamStopped, false);
  assert.equal(result.outcomes[0].failedProviders, 2);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].detail.broadcastId, "broadcast-live");
});

test("deadline scheduler recovers an expired partial provider-provisioning attempt", async () => {
  const calls = [];
  const broadcast = {
    id: "32345678-1234-4234-8234-123456789abc",
    account_id: "42345678-1234-4234-8234-123456789abc",
    status: "awaiting_payment",
    started_at: null,
    provider_provisioning_lease_until: "2026-12-22T03:59:00.000Z",
    mux_live_stream_id: "mux-live-orphan",
    realtimekit_meeting_id: null,
    realtimekit_host_participant_id: null,
    mux_shutdown_status: null,
    realtimekit_shutdown_status: null,
    realtimekit_host_revocation_status: null
  };
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async all() { calls.push({ sql, args, method: "all" }); return { results: [broadcast] }; },
            async first() { calls.push({ sql, args, method: "first" }); return { status: "active", reserved_bytes: 1024 }; },
            async run() {
              calls.push({ sql, args, method: "run" });
              if (sql.includes("SET status='failed'") && sql.includes("provider_provisioning_lease_until=?")) {
                broadcast.status = "failed";
                return { meta: { changes: 1 } };
              }
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  const providerCalls = [];
  const result = await enforceLivestreamDeadlines({ ...env, DB }, {
    nowMs: Date.parse("2026-12-22T04:00:00.000Z"),
    fetchImpl: async (url, options) => {
      providerCalls.push({ url: String(url), method: options.method });
      return new Response(null, { status: 204 });
    }
  });
  assert.equal(result.due, 1);
  assert.equal(result.outcomes[0].recoveredProvisioning, true);
  assert.equal(result.outcomes[0].status, "stream_stopped");
  assert.equal(result.outcomes[0].streamStopped, true);
  assert.ok(calls.some(call => call.sql.includes("status='awaiting_payment' AND provider_provisioning_lease_until=?") &&
    call.sql.includes("provider_provisioning_lease_until<=?")));
  assert.ok(providerCalls.some(call => call.method === "PUT" && call.url.endsWith("/live-streams/mux-live-orphan/disable")));
  assert.ok(calls.some(call => call.sql.includes("UPDATE live_broadcast_storage_reservations SET status='released'")));
});

test("deadline scheduler does nothing when no broadcast is due", async () => {
  const { env: testEnv, calls } = makeEnv([]);
  const result = await enforceLivestreamDeadlines(testEnv, {
    nowMs: Date.parse("2026-12-22T04:00:00.000Z"),
    fetchImpl: async () => { throw new Error("provider should not be called"); }
  });
  assert.equal(result.due, 0);
  assert.equal(result.outcomes.length, 0);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "all");
});


test("recording import waits for the authoritative stream end timestamp", async () => {
  let selectedSql = "";
  const DB = {
    prepare(sql) {
      selectedSql = sql;
      return { bind() { return this; }, async first() { return null; } };
    }
  };
  const result = await processPendingRecordingImports({ DB }, {
    nowMs: Date.parse("2026-12-22T04:00:00.000Z")
  });
  assert.deepEqual(result, { due: false });
  assert.match(selectedSql, /ended_at IS NOT NULL/);
});

test("recording import scheduler repairs a ready archive left private after interrupted finalization", async () => {
  const broadcastId = "52345678-1234-4234-8234-123456789abc";
  const accountId = "62345678-1234-4234-8234-123456789abc";
  const mediaItemId = "72345678-1234-4234-8234-123456789abc";
  const objectKey = "accounts/" + accountId + "/items/" + mediaItemId;
  const calls = [];
  const broadcast = {
    id: broadcastId, account_id: accountId, recording_choice: "public",
    status: "ended", started_at: "2026-12-22T02:00:00.000Z",
    ended_at: "2026-12-22T03:00:00.000Z", mux_live_stream_id: null,
    mux_asset_id: null, recording_media_item_id: mediaItemId,
    recording_import_status: "ready", recording_import_lease_until: null,
    mux_asset_cleanup_status: "not_required"
  };
  const item = {
    id: mediaItemId, account_id: accountId, object_key: objectKey,
    status: "ready", size_bytes: 4096, sha256: "a".repeat(64), visibility: "private"
  };
  const DB = {
    prepare(sql) {
      const statement = {
        async first() {
          calls.push({ sql, method: "first" });
          if (sql.includes("JOIN media_items")) return { id: broadcastId };
          if (sql.includes("FROM live_broadcasts WHERE id=?")) return broadcast;
          if (sql.includes("FROM media_items WHERE id=?")) return item;
          if (sql.includes("FROM live_broadcast_storage_reservations")) {
            return { reserved_bytes: 8192, status: "completed", actual_bytes: 4096 };
          }
          return null;
        },
        async run() {
          calls.push({ sql, method: "run" });
          if (sql.includes("UPDATE media_items SET visibility=?")) item.visibility = "public";
          return { meta: { changes: 1 } };
        }
      };
      return {
        ...statement,
        bind(...args) {
          return {
            ...statement,
            async run() {
              calls.push({ sql, args, method: "run" });
              if (sql.includes("UPDATE media_items SET visibility=?")) item.visibility = args[0];
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  const env = {
    DB, MEDIA_UPLOADS_ENABLED: "true",
    MEDIA_BUCKET: { async head(key) { assert.equal(key, objectKey); return { size: 4096 }; } }
  };
  const result = await processPendingRecordingImports(env, {
    nowMs: Date.parse("2026-12-22T04:00:00.000Z"),
    logger: { error() { throw new Error("visibility reconciliation should succeed"); } }
  });
  assert.equal(result.due, true);
  assert.equal(result.reconciledVisibility, true);
  assert.equal(result.alreadyImported, true);
  assert.equal(item.visibility, "public");
  assert.ok(calls.some(call => call.sql.includes("m.visibility!=b.recording_choice")));
  assert.ok(calls.some(call => call.sql.includes("UPDATE media_items SET visibility=?")));
  assert.equal(calls.some(call => call.sql.includes("SET recording_import_status='importing'")), false);
});

test("recording import scheduler claims a pending item and records a retryable configuration failure", async () => {
  const calls = [];
  const broadcast = { id: "broadcast-import", status: "ending", recording_import_status: "pending" };
  const DB = {
    prepare(sql) {
      return {
        async first() { calls.push({ sql, method: "first" }); return null; },
        bind(...args) {
          return {
            async first() {
              calls.push({ sql, args, method: "first" });
              return sql.includes("JOIN media_items") ? null : broadcast;
            },
            async run() {
              calls.push({ sql, args, method: "run" });
              if (sql.includes("SET recording_import_status='importing'")) broadcast.recording_import_status = "importing";
              if (sql.includes("SET recording_import_status='failed'")) {
                broadcast.recording_import_status = "failed";
                broadcast.recording_import_error_code = args[1];
                broadcast.recording_import_lease_until = args[0];
              }
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  const errors = [];
  const result = await processPendingRecordingImports({ DB }, {
    nowMs: Date.parse("2026-12-22T04:00:00.000Z"),
    logger: { error(message, detail) { errors.push({ message, detail }); } }
  });
  assert.equal(result.due, true);
  assert.equal(result.claimed, true);
  assert.equal(result.imported, false);
  assert.equal(result.errorCode, "r2_not_configured");
  assert.equal(broadcast.recording_import_status, "failed");
  assert.equal(errors.length, 1);
});

test("concurrent recording-import schedulers allow only one worker to claim the lease", async () => {
  const calls = [];
  const broadcast = {
    id: "12345678-1234-4234-8234-123456789abc",
    status: "ending",
    recording_choice: "private",
    recording_import_status: "pending",
    recording_import_lease_until: null,
    ended_at: "2026-12-22T03:59:00.000Z"
  };
  const DB = {
    prepare(sql) {
      return {
        async first() {
          calls.push({ sql, method: "first" });
          if (sql.includes("JOIN media_items")) return null;
          return { id: broadcast.id };
        },
        bind(...args) {
          return {
            sql, args,
            async first() {
              calls.push({ sql, args, method: "first" });
              return { id: broadcast.id };
            },
            async run() {
              calls.push({ sql, args, method: "run" });
              if (sql.includes("SET recording_import_status='importing'")) {
                if (broadcast.recording_import_lease_until &&
                    broadcast.recording_import_lease_until > args[3]) return { meta: { changes: 0 } };
                broadcast.recording_import_status = "importing";
                broadcast.recording_import_lease_until = args[0];
                return { meta: { changes: 1 } };
              }
              if (sql.includes("SET recording_import_status='failed'")) {
                if (broadcast.recording_import_lease_until !== args[4]) return { meta: { changes: 0 } };
                broadcast.recording_import_status = "failed";
                broadcast.recording_import_lease_until = args[0];
                return { meta: { changes: 1 } };
              }
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  const env = { DB, MEDIA_UPLOADS_ENABLED: "false" };
  const options = { nowMs: Date.parse("2026-12-22T04:00:00.000Z"), logger: { error() {} } };
  const results = await Promise.all([
    processPendingRecordingImports(env, options),
    processPendingRecordingImports(env, options)
  ]);
  assert.equal(results.filter(result => result.claimed === true).length, 1);
  assert.equal(results.filter(result => result.claimed === false).length, 1);
  assert.equal(results.filter(result => result.errorCode === "r2_not_configured").length, 1);
  assert.equal(calls.filter(call => call.method === "run" && call.sql.includes("SET recording_import_status='importing'")).length, 2);
});

test("stale recording-import failure cannot overwrite a newer lease", async () => {
  const calls = [];
  const oldLease = "2026-12-22T04:30:00.000Z";
  const newLease = "2026-12-22T05:00:00.000Z";
  const broadcast = {
    id: "broadcast-import",
    status: "ending",
    recording_import_status: "pending",
    recording_import_lease_until: null
  };
  const DB = {
    prepare(sql) {
      return {
        async first() { calls.push({ sql, method: "first" }); return null; },
        bind(...args) {
          return {
            async first() {
              calls.push({ sql, args, method: "first" });
              return broadcast;
            },
            async run() {
              calls.push({ sql, args, method: "run" });
              if (sql.includes("SET recording_import_status='importing'")) {
                broadcast.recording_import_status = "importing";
                broadcast.recording_import_lease_until = args[0];
                return { meta: { changes: 1 } };
              }
              if (sql.includes("SET recording_import_status='failed'")) {
                assert.match(sql, /status='ending'/);
                assert.match(sql, /recording_import_lease_until=\?/);
                assert.equal(args[4], oldLease);
                return { meta: { changes: broadcast.recording_import_lease_until === args[4] ? 1 : 0 } };
              }
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  const env = { DB, MEDIA_UPLOADS_ENABLED: "true" };
  Object.defineProperty(env, "MEDIA_BUCKET", {
    get() {
      broadcast.recording_import_lease_until = newLease;
      return null;
    }
  });

  const result = await processPendingRecordingImports(env, {
    nowMs: Date.parse("2026-12-22T04:00:00.000Z")
  });
  assert.equal(result.leaseLost, true);
  assert.equal(broadcast.recording_import_status, "importing");
  assert.equal(broadcast.recording_import_lease_until, newLease);
  assert.equal(calls.filter(call => call.method === "run").length, 2);
});

test("recording import failure cannot change a broadcast after it becomes terminal", async () => {
  const calls = [];
  const lease = "2026-12-22T04:30:00.000Z";
  const broadcast = {
    id: "broadcast-import-terminal",
    status: "ending",
    recording_import_status: "pending",
    recording_import_lease_until: null
  };
  const DB = {
    prepare(sql) {
      return {
        async first() { calls.push({ sql, method: "first" }); return null; },
        bind(...args) {
          return {
            async first() {
              calls.push({ sql, args, method: "first" });
              return broadcast;
            },
            async run() {
              calls.push({ sql, args, method: "run" });
              if (sql.includes("SET recording_import_status='importing'")) {
                broadcast.recording_import_status = "importing";
                broadcast.recording_import_lease_until = args[0];
                return { meta: { changes: 1 } };
              }
              if (sql.includes("SET recording_import_status='failed'")) {
                assert.match(sql, /status='ending'/);
                return { meta: { changes: broadcast.status === "ending" ? 1 : 0 } };
              }
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  const env = { DB, MEDIA_UPLOADS_ENABLED: "true" };
  Object.defineProperty(env, "MEDIA_BUCKET", {
    get() {
      broadcast.status = "failed";
      return null;
    }
  });
  const result = await processPendingRecordingImports(env, {
    nowMs: Date.parse("2026-12-22T04:00:00.000Z")
  });
  assert.equal(result.leaseLost, true);
  assert.equal(broadcast.status, "failed");
  assert.equal(broadcast.recording_import_status, "importing");
  assert.equal(broadcast.recording_import_lease_until, lease);
  assert.equal(calls.filter(call => call.method === "run" && call.sql.includes("SET recording_import_status='failed'")).length, 1);
});

test("recording import scheduler does not claim when no archive is pending", async () => {
  let updates = 0;
  const DB = {
    prepare() {
      return {
        async first() { return null; },
        bind() {
          return {
            async first() { return null; },
            async run() { updates++; return { meta: { changes: 1 } }; }
          };
        }
      };
    }
  };
  const result = await processPendingRecordingImports({ DB }, {
    nowMs: Date.parse("2026-12-22T04:00:00.000Z")
  });
  assert.deepEqual(result, { due: false });
  assert.equal(updates, 0);
});

test("completed Mux asset cleanup selects only ended recordings awaiting deletion", async () => {
  const calls = [];
  const rows = [{ id: "broadcast-cleanup", mux_asset_id: "mux-asset-123456" }];
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async all() { calls.push({ sql, args, method: "all" }); return { results: rows }; },
            async run() { calls.push({ sql, args, method: "run" }); return { meta: { changes: 1 } }; }
          };
        }
      };
    }
  };
  const result = await cleanupCompletedMuxAssets({
    DB,
    MUX_TOKEN_ID: "mux-id",
    MUX_TOKEN_SECRET: "mux-secret"
  }, {
    nowMs: Date.parse("2026-12-22T04:00:00.000Z"),
    fetchImpl: async () => new Response(null, { status: 204 })
  });
  assert.equal(result.checked, 1);
  assert.equal(result.cleaned, 1);
  assert.ok(calls[0].sql.includes("recording_import_status='ready'"));
  assert.ok(calls[0].sql.includes("recording_choice='none' AND status='ended'"));
  assert.ok(calls[1].sql.includes("mux_asset_cleanup_status='deleted'"));
});


function makeSettlementDb(row, {
  correctEndBeforeClaim = false, correctStartBeforeClaim = false, extensions = [], refundStates = {}
} = {}) {
  const calls = [];
  const DB = {
    prepare(sql) {
      return { bind(...args) {
        return {
          async first() {
            calls.push({ sql, args, method: "first" });
            if (sql.includes("FROM live_broadcast_extension_refunds WHERE extension_id=?")) {
              return refundStates[args[0]] || { succeeded_cents: 0, pending_cents: 0, failed_attempts: 0 };
            }
            if (sql.includes("b.ended_at<=?") && row &&
                Date.parse(row.ended_at) > Date.parse(args[0])) return null;
            return row;
          },
          async all() {
            calls.push({ sql, args, method: "all" });
            if (sql.includes("FROM live_broadcast_extensions")) return { results: extensions };
            return { results: [] };
          },
          async run() {
            calls.push({ sql, args, method: "run" });
            if (sql.includes("SET final_payment_status='pending',final_payment_cents=?")) {
              if (correctEndBeforeClaim) row.ended_at = "2026-12-22T04:00:00.000Z";
              if (correctStartBeforeClaim) row.started_at = "2026-12-22T02:59:00.000Z";
              return { meta: { changes: row.ended_at === args[4] && row.started_at === args[5] ? 1 : 0 } };
            }
            return { meta: { changes: 1 } };
          }
        };
      }};
    }
  };
  return { DB, calls };
}

test("final settlement waits five minutes after provider end time for delayed disconnect webhooks", async () => {
  const row = {
    id: "12345678-1234-4234-8234-123456789abc", account_id: "acct_123456789",
    status: "ended", started_at: "2026-12-22T03:00:00.000Z",
    ended_at: "2026-12-22T04:01:00.000Z", maximum_charge_cents: 3000,
    initial_payment_cents: 250, initial_payment_status: "succeeded",
    initial_payment_method_ref: "pm_123456789", provider_customer_ref: "cus_123456789",
    final_payment_ref: null, final_payment_status: "not_started"
  };
  const { DB, calls } = makeSettlementDb(row);
  const result = await processPendingLivestreamSettlements({ DB }, {
    nowMs: Date.parse("2026-12-22T04:04:00.000Z"),
    fetchImpl: async () => { throw new Error("Settlement must wait for the webhook grace period"); }
  });
  assert.deepEqual(result, { due: false });
  const query = calls.find(call => call.method === "first");
  assert.ok(query.sql.includes("b.ended_at<=?"));
  assert.equal(query.args[0], "2026-12-22T03:59:00.000Z");
});

test("settlement claim aborts if a delayed disconnect corrects ended_at after the read", async () => {
  const row = {
    id: "12345678-1234-4234-8234-123456789abc", account_id: "acct_123456789",
    status: "ended", started_at: "2026-12-22T03:00:00.000Z",
    ended_at: "2026-12-22T04:01:00.000Z", maximum_charge_cents: 3000,
    initial_payment_cents: 250, initial_payment_status: "succeeded",
    initial_payment_method_ref: "pm_123456789", provider_customer_ref: "cus_123456789",
    final_payment_ref: null, final_payment_status: "not_started"
  };
  const { DB, calls } = makeSettlementDb(row, { correctEndBeforeClaim: true });
  let stripeCalls = 0;
  const result = await processPendingLivestreamSettlements({
    DB, STRIPE_SECRET_KEY: "sk_test_123456789"
  }, {
    nowMs: Date.parse("2026-12-22T04:07:00.000Z"),
    fetchImpl: async () => { stripeCalls++; throw new Error("Stale amount must not be charged"); }
  });
  assert.deepEqual(result, { due: true, claimed: false });
  assert.equal(stripeCalls, 0);
  const claim = calls.find(call => call.method === "run" &&
    call.sql.includes("SET final_payment_status='pending',final_payment_cents=?"));
  assert.ok(claim.sql.includes("ended_at=?"));
  assert.ok(claim.sql.includes("started_at=?"));
  assert.equal(claim.args[4], "2026-12-22T04:01:00.000Z");
  assert.equal(claim.args[5], "2026-12-22T03:00:00.000Z");
});

test("settlement claim aborts if a delayed first-frame event corrects started_at after the read", async () => {
  const row = {
    id: "12345678-1234-4234-8234-123456789abc", account_id: "acct_123456789",
    status: "ended", started_at: "2026-12-22T03:00:10.000Z",
    ended_at: "2026-12-22T04:01:00.000Z", maximum_charge_cents: 3000,
    initial_payment_cents: 250, initial_payment_status: "succeeded",
    initial_payment_method_ref: "pm_123456789", provider_customer_ref: "cus_123456789",
    final_payment_ref: null, final_payment_status: "not_started"
  };
  const { DB, calls } = makeSettlementDb(row, { correctStartBeforeClaim: true });
  let stripeCalls = 0;
  const result = await processPendingLivestreamSettlements({
    DB, STRIPE_SECRET_KEY: "sk_test_123456789"
  }, {
    nowMs: Date.parse("2026-12-22T04:07:00.000Z"),
    fetchImpl: async () => { stripeCalls++; throw new Error("Stale start time must not be charged"); }
  });
  assert.deepEqual(result, { due: true, claimed: false });
  assert.equal(stripeCalls, 0);
  const claim = calls.find(call => call.method === "run" &&
    call.sql.includes("SET final_payment_status='pending',final_payment_cents=?"));
  assert.ok(claim.sql.includes("started_at=?"));
  assert.equal(claim.args[5], "2026-12-22T03:00:10.000Z");
});

test("final settlement rounds actual duration up and charges only the balance after the upfront $2.50", async () => {
  const row = {
    id: "12345678-1234-4234-8234-123456789abc", account_id: "acct_123456789",
    status: "ending", started_at: "2026-12-22T03:00:00.000Z",
    ended_at: "2026-12-22T04:01:00.000Z", maximum_charge_cents: 3000,
    initial_payment_cents: 250, initial_payment_status: "succeeded",
    initial_payment_method_ref: "pm_123456789", provider_customer_ref: "cus_123456789",
    final_payment_ref: null, final_payment_status: "not_started"
  };
  const { DB, calls } = makeSettlementDb(row);
  const result = await processPendingLivestreamSettlements({
    DB, STRIPE_SECRET_KEY: "sk_test_123456789"
  }, {
    nowMs: Date.parse("2026-12-22T04:07:00.000Z"),
    fetchImpl: async (url, options) => {
      assert.ok(String(url).endsWith("/payment_intents"));
      const params = new URLSearchParams(options.body);
      assert.equal(params.get("amount"), "500");
      assert.equal(params.get("off_session"), "true");
      assert.equal(params.get("confirm"), "true");
      return new Response(JSON.stringify({
        id: "pi_final_123456789", amount: 500, currency: "usd",
        customer: "cus_123456789", status: "succeeded"
      }));
    }
  });
  assert.equal(result.finalBalanceCents, 500);
  assert.equal(result.saved, true);
  assert.equal(result.providerStatus, "succeeded");
  assert.ok(calls.some(call => call.sql.includes("final_payment_cents=?")));
  assert.ok(calls.some(call => call.sql.includes("SET final_payment_ref=?")));
});

test("final settlement credits a paid 30-minute extension before creating the remaining balance", async () => {
  const row = {
    id: "12345678-1234-4234-8234-123456789abc", account_id: "acct_123456789",
    status: "ending", started_at: "2026-12-22T03:00:00.000Z",
    ended_at: "2026-12-22T04:01:00.000Z", maximum_charge_cents: 3000,
    initial_payment_cents: 250, initial_payment_status: "succeeded",
    initial_payment_method_ref: "pm_123456789", provider_customer_ref: "cus_123456789",
    final_payment_ref: null, final_payment_status: "not_started", extension_paid_cents: 250
  };
  const { DB } = makeSettlementDb(row);
  const result = await processPendingLivestreamSettlements({
    DB, STRIPE_SECRET_KEY: "sk_test_123456789"
  }, {
    nowMs: Date.parse("2026-12-22T04:07:00.000Z"),
    fetchImpl: async (_url, options) => {
      const params = new URLSearchParams(options.body);
      assert.equal(params.get("amount"), "250");
      return new Response(JSON.stringify({
        id: "pi_final_after_extension_123", amount: 250, currency: "usd",
        customer: "cus_123456789", status: "succeeded"
      }));
    }
  });
  assert.equal(result.finalBalanceCents, 250);
  assert.equal(result.saved, true);
});

test("unused paid extension intervals are refunded instead of retained as credits", async () => {
  const row = {
    id: "12345678-1234-4234-8234-123456789abc", account_id: "acct_123456789",
    status: "ended", started_at: "2026-12-22T03:00:00.000Z",
    ended_at: "2026-12-22T03:30:00.000Z", maximum_charge_cents: 3000,
    initial_payment_cents: 250, initial_payment_status: "succeeded",
    initial_payment_method_ref: "pm_123456789", provider_customer_ref: "cus_123456789",
    final_payment_ref: null, final_payment_status: "not_started", extension_paid_cents: 250
  };
  const extension = {
    id: "33333333-3333-4333-8333-333333333333",
    payment_intent_id: "pi_extension123456",
    extension_price_cents: 250
  };
  const { DB, calls } = makeSettlementDb(row, { extensions: [extension] });
  const stripeCalls = [];
  const result = await processPendingLivestreamSettlements({
    DB, STRIPE_SECRET_KEY: "sk_test_123456789"
  }, {
    nowMs: Date.parse("2026-12-22T03:37:00.000Z"),
    fetchImpl: async (_url, options) => {
      const params = new URLSearchParams(options.body);
      stripeCalls.push(params);
      return new Response(JSON.stringify({
        id: "re_extension123456", payment_intent: "pi_extension123456",
        amount: 250, currency: "usd", status: "succeeded", created: 1797910620
      }));
    }
  });
  assert.equal(result.settled, true);
  assert.equal(result.finalBalanceCents, 0);
  assert.equal(stripeCalls.length, 1);
  assert.equal(stripeCalls[0].get("amount"), "250");
  assert.equal(stripeCalls[0].get("payment_intent"), "pi_extension123456");
  assert.ok(calls.some(call => call.method === "first" && call.sql.includes("payment_succeeded_at IS NOT NULL")));
  assert.ok(calls.some(call => call.method === "run" && call.sql.includes("INSERT INTO live_broadcast_extension_refunds")));
});

test("concurrent settlement schedulers create only one final PaymentIntent", async () => {
  const due = {
    id: "12345678-1234-4234-8234-123456789abc",
    account_id: "acct_123456789",
    account_email: "host@example.com",
    status: "ended",
    started_at: "2026-12-22T03:00:00.000Z",
    ended_at: "2026-12-22T04:01:00.000Z",
    maximum_charge_cents: 3000,
    initial_payment_cents: 250,
    initial_payment_status: "succeeded",
    initial_payment_method_ref: "pm_123456789",
    provider_customer_ref: "cus_123456789",
    final_payment_ref: null,
    final_payment_status: "not_started",
    final_payment_attempted_at: null
  };
  const calls = [];
  let stripeRequests = 0;
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              calls.push({ sql, args, method: "first" });
              return due;
            },
            async run() {
              calls.push({ sql, args, method: "run" });
              if (sql.includes("SET final_payment_status='pending',final_payment_cents=?")) {
                if (due.final_payment_attempted_at && due.final_payment_attempted_at > args[6]) {
                  return { meta: { changes: 0 } };
                }
                due.final_payment_status = "pending";
                due.final_payment_cents = args[0];
                due.final_payment_attempted_at = args[1];
                return { meta: { changes: 1 } };
              }
              if (sql.includes("SET final_payment_ref=?")) {
                if (due.final_payment_ref || due.final_payment_attempted_at !== args[7]) {
                  return { meta: { changes: 0 } };
                }
                due.final_payment_ref = args[0];
                return { meta: { changes: 1 } };
              }
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  const run = () => processPendingLivestreamSettlements({
    DB, STRIPE_SECRET_KEY: "sk_test_123456789"
  }, {
    nowMs: Date.parse("2026-12-22T04:07:00.000Z"),
    fetchImpl: async (_url, options) => {
      stripeRequests++;
      const params = new URLSearchParams(options.body);
      assert.equal(params.get("amount"), "500");
      return new Response(JSON.stringify({
        id: "pi_final_concurrent_123", amount: 500, currency: "usd",
        customer: "cus_123456789", status: "succeeded"
      }));
    }
  });
  const results = await Promise.all([run(), run()]);
  assert.equal(results.filter(result => result.claimed === true).length, 1);
  assert.equal(results.filter(result => result.claimed === false).length, 1);
  assert.equal(stripeRequests, 1);
  assert.equal(due.final_payment_ref, "pi_final_concurrent_123");
  assert.equal(due.final_payment_attempted_at, "2026-12-22T04:07:00.000Z");
  assert.equal(calls.filter(call => call.method === "run" && call.sql.includes("SET final_payment_status='pending',final_payment_cents=?")).length, 2);
});

test("final settlement skips a second charge when the upfront payment covers the minimum", async () => {
  const row = {
    id: "12345678-1234-4234-8234-123456789abc", account_id: "acct_123456789",
    status: "ended", started_at: "2026-12-22T04:00:00.000Z",
    ended_at: "2026-12-22T04:00:10.000Z", maximum_charge_cents: 3000,
    initial_payment_cents: 250, initial_payment_status: "succeeded",
    initial_payment_method_ref: "pm_123456789", provider_customer_ref: "cus_123456789",
    final_payment_ref: null, final_payment_status: "not_started"
  };
  const { DB, calls } = makeSettlementDb(row);
  const result = await processPendingLivestreamSettlements({ DB }, {
    nowMs: Date.parse("2026-12-22T04:06:00.000Z"),
    fetchImpl: async () => { throw new Error("No second payment should be created"); }
  });
  assert.deepEqual(result, { due: true, settled: true, finalBalanceCents: 0 });
  assert.ok(calls.some(call => call.sql.includes("final_payment_status='succeeded'")));
});

test("final settlement stores a PaymentIntent that requires customer authentication", async () => {
  const row = {
    id: "12345678-1234-4234-8234-123456789abc", account_id: "acct_123456789", account_email: "host@example.com",
    status: "ended", started_at: "2026-12-22T03:00:00.000Z",
    ended_at: "2026-12-22T04:01:00.000Z", maximum_charge_cents: 3000,
    initial_payment_cents: 250, initial_payment_status: "succeeded",
    initial_payment_method_ref: "pm_123456789", provider_customer_ref: "cus_123456789",
    final_payment_ref: null, final_payment_status: "not_started"
  };
  const { DB, calls } = makeSettlementDb(row);
  const result = await processPendingLivestreamSettlements({ DB, STRIPE_SECRET_KEY: "sk_test_123456789" }, {
    nowMs: Date.parse("2026-12-22T04:07:00.000Z"),
    fetchImpl: async () => new Response(JSON.stringify({
      error: { code: "authentication_required", payment_intent: {
        id: "pi_action_123456789", amount: 500, currency: "usd",
        customer: "cus_123456789", status: "requires_action",
        client_secret: "pi_action_secret"
      } }
    }), { status: 402 })
  });
  assert.equal(result.saved, true);
  assert.equal(result.requiresCustomerAction, true);
  assert.ok(calls.some(call => call.sql.includes("final_payment_requires_action=?")));
  const settlementQuery = calls.find(call => call.method === "first");
  assert.ok(settlementQuery.sql.includes("JOIN media_accounts a ON a.id=b.account_id"));
  assert.ok(settlementQuery.sql.includes("b.started_at IS NOT NULL"));
  assert.ok(settlementQuery.sql.includes("b.ended_at<=?"));
  assert.equal(settlementQuery.args[0], "2026-12-22T04:02:00.000Z");
  assert.ok(settlementQuery.sql.includes("b.final_payment_status IN"));
  const queued = calls.find(call => call.sql.includes("live_broadcast_email_outbox"));
  assert.ok(queued, "payment action email should be durably queued");
  assert.equal(queued.args[3], "host@example.com");
  assert.match(queued.args[4], /Action needed/);
  assert.match(queued.args[5], /remaining balance of \$5\.00/);
  assert.match(queued.args[5], /open the livestream host page/);
});


test("unstarted failed broadcast refunds only after Stripe confirms the original PaymentIntent succeeded", async () => {
  const due = {
    id: "12345678-1234-4234-8234-123456789abc",
    account_id: "acct_123456789",
    initial_payment_ref: "pi_initial_123456789",
    initial_payment_status: "failed",
    provider_customer_ref: "cus_123456789",
    initial_payment_cents: 250
  };
  const calls = [];
  const DB = {
    prepare(sql) {
      return { bind(...args) {
        return {
          sql, args,
          async all() { calls.push({ sql, args, method: "all" }); return { results: [] }; },
          async first() { calls.push({ sql, args, method: "first" }); return due; },
          async run() { calls.push({ sql, args, method: "run" }); return { meta: { changes: 1 } }; }
        };
      }};
    },
    async batch(statements) {
      calls.push(...statements.map(item => ({ sql: item.sql, args: item.args, method: "batch" })));
      return statements.map(() => ({ meta: { changes: 1 } }));
    }
  };
  const result = await processUnstartedLivestreamRefunds({
    DB, STRIPE_SECRET_KEY: "sk_test_123456789"
  }, {
    nowMs: Date.parse("2026-12-22T04:00:00.000Z"),
    fetchImpl: async (url, options) => {
      if (options.method === "GET") {
        assert.ok(String(url).endsWith("/payment_intents/" + due.initial_payment_ref));
        return new Response(JSON.stringify({
          id: due.initial_payment_ref, customer: due.provider_customer_ref,
          amount: 250, currency: "usd", status: "succeeded",
          metadata: { broadcast_id: due.id, account_id: due.account_id, payment_stage: "initial" }
        }));
      }
      assert.ok(String(url).endsWith("/refunds"));
      const params = new URLSearchParams(options.body);
      assert.equal(params.get("payment_intent"), due.initial_payment_ref);
      assert.equal(params.get("amount"), "250");
      assert.equal(options.headers["idempotency-key"], "wf-live-unstarted-refund-" + due.id + "-attempt-1");
      return new Response(JSON.stringify({
        id: "re_unstarted_123456", payment_intent: due.initial_payment_ref,
        amount: 250, currency: "usd", status: "succeeded", created: 1_800_000_000
      }));
    }
  });
  assert.deepEqual(result, { due: true, claimed: true, refunded: true, status: "refunded" });
  assert.ok(calls.some(call => call.method === "first" && call.sql.includes("initial_payment_status IN ('succeeded','pending','failed')")));
  assert.ok(calls.some(call => call.method === "run" && call.sql.includes("SET updated_at=?") && call.sql.includes("initial_payment_status IN ('succeeded','pending','failed')")));
  assert.ok(calls.some(call => call.sql.includes("initial_payment_status=CASE")));
  const refundLedger = calls.find(call => call.sql.includes("INSERT INTO live_broadcast_refunds"));
  assert.ok(refundLedger, "the provider-confirmed refund is written to the financial refund ledger");
  assert.deepEqual(refundLedger.args.slice(0, 6), [
    "re_unstarted_123456", due.id, due.initial_payment_ref, 250, "succeeded", null
  ]);
  assert.equal(refundLedger.args[6], new Date(1_800_000_000 * 1000).toISOString());
  assert.equal(refundLedger.args[8], null, "the refund creation timestamp is not misrepresented as provider success time");
});

test("expired unstarted draft cancels an unpaid PaymentIntent instead of trying to refund it", async () => {
  const due = {
    id: "12345678-1234-4234-8234-123456789abc",
    account_id: "acct_123456789",
    initial_payment_ref: "pi_initial_123456789",
    initial_payment_status: "pending",
    provider_customer_ref: "cus_123456789",
    initial_payment_cents: 250
  };
  const calls = [];
  const DB = {
    prepare(sql) {
      return { bind(...args) {
        return {
          sql, args,
          async all() { return { results: [] }; },
          async first() { return due; },
          async run() { calls.push({ sql, args }); return { meta: { changes: 1 } }; }
        };
      }};
    }
  };
  const providerCalls = [];
  const result = await processUnstartedLivestreamRefunds({
    DB, STRIPE_SECRET_KEY: "sk_test_123456789"
  }, {
    nowMs: Date.parse("2026-12-22T04:00:00.000Z"),
    fetchImpl: async (url, options) => {
      providerCalls.push({ url: String(url), method: options.method });
      if (options.method === "GET") {
        return new Response(JSON.stringify({
          id: due.initial_payment_ref, customer: due.provider_customer_ref,
          amount: 250, currency: "usd", status: "requires_action",
          metadata: { broadcast_id: due.id, account_id: due.account_id, payment_stage: "initial" }
        }));
      }
      assert.ok(String(url).endsWith("/payment_intents/" + due.initial_payment_ref + "/cancel"));
      assert.equal(options.headers["idempotency-key"],
        "wf-live-unstarted-cancel-" + due.id + "-" + due.initial_payment_ref);
      return new Response(JSON.stringify({ id: due.initial_payment_ref, status: "canceled" }));
    }
  });
  assert.equal(result.paymentState, "failed");
  assert.equal(result.reason, "payment_intent_not_charged");
  assert.equal(providerCalls.some(call => call.url.endsWith("/refunds")), false);
  assert.ok(providerCalls.some(call => call.url.endsWith("/cancel")));
  assert.ok(calls.some(call => call.sql.includes("SET initial_payment_status=?") && call.args[0] === "failed"));
});

test("an unstarted PaymentIntent still processing is left pending for provider reconciliation", async () => {
  const due = {
    id: "12345678-1234-4234-8234-123456789abc",
    account_id: "acct_123456789",
    initial_payment_ref: "pi_initial_123456789",
    initial_payment_status: "pending",
    provider_customer_ref: "cus_123456789",
    initial_payment_cents: 250
  };
  const calls = [];
  const DB = {
    prepare(sql) {
      return { bind(...args) {
        return {
          sql, args,
          async all() { return { results: [] }; },
          async first() { return due; },
          async run() { calls.push({ sql, args }); return { meta: { changes: 1 } }; }
        };
      }};
    }
  };
  const result = await processUnstartedLivestreamRefunds({
    DB, STRIPE_SECRET_KEY: "sk_test_123456789"
  }, {
    nowMs: Date.parse("2026-12-22T04:00:00.000Z"),
    fetchImpl: async () => new Response(JSON.stringify({
      id: due.initial_payment_ref, customer: due.provider_customer_ref,
      amount: 250, currency: "usd", status: "processing",
      metadata: { broadcast_id: due.id, account_id: due.account_id, payment_stage: "initial" }
    }))
  });
  assert.equal(result.reason, "payment_intent_still_processing");
  assert.equal(result.paymentState, "pending");
  assert.equal(calls.some(call => call.sql.includes("SET initial_payment_status=?") && call.args[0] === "failed"), false);
  assert.equal(calls.some(call => call.sql.includes("SET updated_at=?")), true);
});

test("an ambiguous unstarted-refund timeout retries with the same Stripe idempotency key", async () => {
  const broadcast = {
    id: "12345678-1234-4234-8234-123456789abc",
    account_id: "acct_123456789",
    initial_payment_ref: "pi_initial_123456789",
    initial_payment_status: "succeeded",
    provider_customer_ref: "cus_123456789",
    initial_payment_cents: 250,
    status: "failed",
    updated_at: "2026-12-22T03:50:00.000Z",
    provider_shutdown_status: "succeeded"
  };
  const calls = [];
  const DB = {
    prepare(sql) {
      return {
        sql,
        bind(...args) {
          return {
            sql, args,
            async all() {
              calls.push({ sql, args, method: "all" });
              return { results: [] };
            },
            async first() {
              calls.push({ sql, args, method: "first" });
              return broadcast.updated_at <= args[0] ? {
                id: broadcast.id, account_id: broadcast.account_id,
                initial_payment_ref: broadcast.initial_payment_ref,
                initial_payment_status: broadcast.initial_payment_status,
                provider_customer_ref: broadcast.provider_customer_ref,
                initial_payment_cents: broadcast.initial_payment_cents,
                account_email: "host@example.com"
              } : null;
            },
            async run() {
              calls.push({ sql, args, method: "run" });
              if (sql.includes("SET updated_at=?") && sql.includes("initial_payment_status IN ('succeeded','pending','failed')")) {
                if (broadcast.updated_at > args[3] || broadcast.initial_payment_status === "refunded") {
                  return { meta: { changes: 0 } };
                }
                broadcast.updated_at = args[0];
                return { meta: { changes: 1 } };
              }
              if (sql.includes("SET initial_payment_status='succeeded',updated_at=?")) {
                if (!["pending", "succeeded"].includes(broadcast.initial_payment_status) || broadcast.updated_at !== args[4]) {
                  return { meta: { changes: 0 } };
                }
                broadcast.initial_payment_status = "succeeded";
                broadcast.updated_at = args[0];
                return { meta: { changes: 1 } };
              }
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    },
    async batch(statements) {
      calls.push(...statements.map(item => ({ sql: item.sql, args: item.args, method: "batch" })));
      broadcast.initial_payment_status = statements[0].args[0];
      broadcast.updated_at = statements[0].args[1];
      return statements.map(() => ({ meta: { changes: 1 } }));
    }
  };
  const idempotencyKeys = [];
  const first = await processUnstartedLivestreamRefunds({
    DB, STRIPE_SECRET_KEY: "sk_test_123456789"
  }, {
    nowMs: Date.parse("2026-12-22T04:00:00.000Z"),
    fetchImpl: async (url, options) => {
      if (options.method === "GET") {
        return new Response(JSON.stringify({
          id: broadcast.initial_payment_ref, customer: broadcast.provider_customer_ref,
          amount: 250, currency: "usd", status: "succeeded",
          metadata: { broadcast_id: broadcast.id, account_id: broadcast.account_id, payment_stage: "initial" }
        }));
      }
      idempotencyKeys.push(options.headers["idempotency-key"]);
      throw new TypeError("connection dropped after Stripe accepted the refund");
    },
    logger: { error() {} }
  });
  assert.equal(first.reason, "refund_request_failed");
  assert.equal(broadcast.initial_payment_status, "succeeded");

  const second = await processUnstartedLivestreamRefunds({
    DB, STRIPE_SECRET_KEY: "sk_test_123456789"
  }, {
    nowMs: Date.parse("2026-12-22T04:06:00.000Z"),
    fetchImpl: async (url, options) => {
      if (options.method === "GET") {
        return new Response(JSON.stringify({
          id: broadcast.initial_payment_ref, customer: broadcast.provider_customer_ref,
          amount: 250, currency: "usd", status: "succeeded",
          metadata: { broadcast_id: broadcast.id, account_id: broadcast.account_id, payment_stage: "initial" }
        }));
      }
      idempotencyKeys.push(options.headers["idempotency-key"]);
      return new Response(JSON.stringify({
        id: "re_unstarted_recovered", payment_intent: broadcast.initial_payment_ref,
        amount: 250, currency: "usd", status: "succeeded"
      }));
    },
    logger: { error() {} }
  });
  assert.deepEqual(idempotencyKeys, [
    "wf-live-unstarted-refund-" + broadcast.id + "-attempt-1",
    "wf-live-unstarted-refund-" + broadcast.id + "-attempt-1"
  ]);
  assert.deepEqual(second, { due: true, claimed: true, refunded: true, status: "refunded" });
  assert.equal(broadcast.initial_payment_status, "refunded");
});

test("failed final-payment request waits five minutes before retrying", async () => {
  const nowMs = Date.parse("2026-12-22T04:07:00.000Z");
  const nowIso = new Date(nowMs).toISOString();
  const row = {
    id: "12345678-1234-4234-8234-123456789abc", account_id: "acct_123456789",
    status: "ended", started_at: "2026-12-22T03:00:00.000Z",
    ended_at: "2026-12-22T04:01:00.000Z", maximum_charge_cents: 3000,
    initial_payment_cents: 250, initial_payment_status: "succeeded",
    initial_payment_method_ref: "pm_123456789", provider_customer_ref: "cus_123456789",
    final_payment_ref: null, final_payment_status: "not_started"
  };
  const { DB, calls } = makeSettlementDb(row);
  const result = await processPendingLivestreamSettlements({
    DB, STRIPE_SECRET_KEY: "sk_test_123456789"
  }, {
    nowMs,
    fetchImpl: async () => { throw new Error("temporary Stripe network failure"); },
    logger: { error() {} }
  });
  assert.deepEqual(result, {
    due: true, claimed: true, saved: false, reason: "stripe_request_failed"
  });
  const retryUpdate = calls.find(call =>
    call.method === "run" &&
    call.sql.includes("SET final_payment_attempted_at=?") &&
    call.sql.includes("final_payment_status='pending'")
  );
  assert.ok(retryUpdate);
  assert.equal(retryUpdate.args[0], nowIso);
  assert.equal(retryUpdate.args[1], nowIso);
});



test("an ambiguous final-charge timeout retries the same Stripe PaymentIntent idempotently", async () => {
  const row = {
    id: "12345678-1234-4234-8234-123456789abc", account_id: "acct_123456789",
    status: "ended", started_at: "2026-12-22T03:00:00.000Z",
    ended_at: "2026-12-22T04:01:00.000Z", maximum_charge_cents: 3000,
    initial_payment_cents: 250, initial_payment_status: "succeeded",
    initial_payment_method_ref: "pm_123456789", provider_customer_ref: "cus_123456789",
    final_payment_ref: null, final_payment_status: "not_started",
    final_payment_attempted_at: null, final_payment_cents: null
  };
  const calls = [];
  const DB = {
    prepare(sql) {
      return { bind(...args) {
        return {
          sql, args,
          async first() {
            calls.push({ sql, args, method: "first" });
            if (row.ended_at > args[0] ||
                (row.final_payment_attempted_at && row.final_payment_attempted_at > args[1]) ||
                row.final_payment_ref) return null;
            return { ...row, account_email: "host@example.com" };
          },
          async run() {
            calls.push({ sql, args, method: "run" });
            if (sql.includes("SET final_payment_status='pending',final_payment_cents=?")) {
              const canClaim = !row.final_payment_attempted_at || row.final_payment_attempted_at <= args[6];
              if (!canClaim || row.final_payment_ref || row.ended_at !== args[4] || row.started_at !== args[5]) return { meta: { changes: 0 } };
              row.final_payment_status = "pending";
              row.final_payment_cents = args[0];
              row.final_payment_attempted_at = args[1];
              return { meta: { changes: 1 } };
            }
            if (sql.includes("SET final_payment_attempted_at=?") && sql.includes("final_payment_status='pending'")) {
              if (row.final_payment_attempted_at !== args[5] || row.final_payment_ref) return { meta: { changes: 0 } };
              row.final_payment_attempted_at = args[0];
              return { meta: { changes: 1 } };
            }
            if (sql.includes("SET final_payment_ref=?")) {
              if (row.final_payment_attempted_at !== args[7] || row.final_payment_ref ||
                  row.final_payment_cents !== args[6]) return { meta: { changes: 0 } };
              row.final_payment_ref = args[0];
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 1 } };
          }
        };
      }};
    }
  };
  const idempotencyKeys = [];
  const first = await processPendingLivestreamSettlements({ DB, STRIPE_SECRET_KEY: "sk_test_123456789" }, {
    nowMs: Date.parse("2026-12-22T04:07:00.000Z"),
    fetchImpl: async (url, options) => {
      idempotencyKeys.push(options.headers["idempotency-key"]);
      assert.equal(new URLSearchParams(options.body).get("amount"), "500");
      throw new TypeError("connection dropped after Stripe accepted the PaymentIntent");
    },
    logger: { error() {} }
  });
  assert.deepEqual(first, { due: true, claimed: true, saved: false, reason: "stripe_request_failed" });
  assert.equal(row.final_payment_ref, null);

  const second = await processPendingLivestreamSettlements({ DB, STRIPE_SECRET_KEY: "sk_test_123456789" }, {
    nowMs: Date.parse("2026-12-22T04:13:00.000Z"),
    fetchImpl: async (url, options) => {
      idempotencyKeys.push(options.headers["idempotency-key"]);
      assert.equal(new URLSearchParams(options.body).get("amount"), "500");
      return new Response(JSON.stringify({
        id: "pi_final_recovered_123456", amount: 500, currency: "usd",
        customer: row.provider_customer_ref, status: "succeeded"
      }));
    },
    logger: { error() {} }
  });
  assert.deepEqual(idempotencyKeys, ["wf-live-final-" + row.id, "wf-live-final-" + row.id]);
  assert.equal(second.saved, true);
  assert.equal(second.paymentIntentId, "pi_final_recovered_123456");
  assert.equal(row.final_payment_ref, "pi_final_recovered_123456");
  assert.equal(row.final_payment_cents, 500);
});

test("an older settlement failure cannot move a newer attempt's retry marker backwards", async () => {
  const nowIso = "2026-12-22T04:07:00.000Z";
  const newerAttempt = "2026-12-22T04:12:00.000Z";
  const row = {
    id: "12345678-1234-4234-8234-123456789abc",
    account_id: "acct_123456789",
    status: "ended",
    started_at: "2026-12-22T03:00:00.000Z",
    ended_at: "2026-12-22T04:01:00.000Z",
    maximum_charge_cents: 3000,
    initial_payment_cents: 250,
    initial_payment_status: "succeeded",
    initial_payment_method_ref: "pm_123456789",
    provider_customer_ref: "cus_123456789",
    final_payment_ref: null,
    final_payment_status: "not_started",
    final_payment_attempted_at: null
  };
  const calls = [];
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() { calls.push({ sql, args, method: "first" }); return row; },
            async run() {
              calls.push({ sql, args, method: "run" });
              if (sql.includes("SET final_payment_status='pending',final_payment_cents=?")) {
                row.final_payment_status = "pending";
                row.final_payment_attempted_at = args[1];
                return { meta: { changes: 1 } };
              }
              if (sql.includes("SET final_payment_attempted_at=?") &&
                  sql.includes("final_payment_status='pending'")) {
                assert.match(sql, /AND final_payment_attempted_at=\?/);
                assert.equal(args[5], nowIso);
                return { meta: { changes: row.final_payment_attempted_at === args[5] ? 1 : 0 } };
              }
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  const result = await processPendingLivestreamSettlements({
    DB, STRIPE_SECRET_KEY: "sk_test_123456789"
  }, {
    nowMs: Date.parse(nowIso),
    fetchImpl: async () => {
      // Simulate a second scheduler claiming the same broadcast after the
      // first attempt's five-minute retry window has elapsed.
      row.final_payment_attempted_at = newerAttempt;
      throw new Error("older Stripe request timed out");
    }
  });
  assert.equal(result.staleAttempt, true);
  assert.equal(result.reason, "settlement_attempt_superseded");
  assert.equal(row.final_payment_attempted_at, newerAttempt);
});

test("an older unstarted-refund failure cannot overwrite a newer retry claim", async () => {
  const nowIso = "2026-12-22T04:00:00.000Z";
  const newerClaim = "2026-12-22T04:06:00.000Z";
  const due = {
    id: "12345678-1234-4234-8234-123456789abc",
    account_id: "acct_123456789",
    initial_payment_ref: "pi_initial_123456789",
    initial_payment_status: "succeeded",
    provider_customer_ref: "cus_123456789",
    initial_payment_cents: 250,
    updated_at: "2026-12-22T03:50:00.000Z"
  };
  const calls = [];
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async all() { calls.push({ sql, args, method: "all" }); return { results: [] }; },
            async first() { calls.push({ sql, args, method: "first" }); return due; },
            async run() {
              calls.push({ sql, args, method: "run" });
              if (sql.includes("SET updated_at=?") && sql.includes("initial_payment_status IN ('succeeded','pending','failed')")) {
                if (due.updated_at > args[3]) return { meta: { changes: 0 } };
                due.updated_at = args[0];
                return { meta: { changes: 1 } };
              }
              if (sql.includes("SET initial_payment_status=?,updated_at=?")) {
                assert.match(sql, /AND updated_at=\?/);
                return { meta: { changes: due.updated_at === args[5] ? 1 : 0 } };
              }
              if (sql.includes("SET initial_payment_status='succeeded',updated_at=?")) {
                assert.match(sql, /AND updated_at=\?/);
                assert.equal(args[4], nowIso);
                return { meta: { changes: due.updated_at === args[4] ? 1 : 0 } };
              }
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    }
  };
  const result = await processUnstartedLivestreamRefunds({
    DB, STRIPE_SECRET_KEY: "sk_test_123456789"
  }, {
    nowMs: Date.parse(nowIso),
    fetchImpl: async () => {
      due.updated_at = newerClaim;
      throw new Error("older Stripe lookup timed out");
    }
  });
  assert.equal(result.staleAttempt, true);
  assert.equal(result.reason, "refund_attempt_superseded");
  assert.equal(due.initial_payment_status, "succeeded");
  assert.equal(due.updated_at, newerClaim);
});

test("a definitive failed refund is recorded and retried later with a fresh idempotency key", async () => {
  const due = {
    id: "12345678-1234-4234-8234-123456789abc",
    account_id: "42345678-1234-4234-8234-123456789abc",
    initial_payment_ref: "pi_initial_123456789",
    initial_payment_status: "succeeded",
    provider_customer_ref: "cus_123456789",
    initial_payment_cents: 250,
    failed_refund_attempts: 2,
    account_email: "host@example.com"
  };
  const calls = [];
  let savedAt = null;
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            sql, args,
            async all() { return { results: [] }; },
            async first() {
              if (sql.includes("SELECT initial_payment_status")) return { initial_payment_status: "pending" };
              return due;
            },
            async run() {
              calls.push({ sql, args });
              return { meta: { changes: 1 } };
            }
          };
        }
      };
    },
    async batch(statements) {
      calls.push(...statements.map(item => ({ sql: item.sql, args: item.args })));
      savedAt = statements[0].args[1];
      return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }];
    }
  };
  let stripeRequest;
  const nowMs = Date.parse("2026-12-22T04:00:00.000Z");
  const result = await processUnstartedLivestreamRefunds({
    DB, STRIPE_SECRET_KEY: "sk_test_123456789"
  }, {
    nowMs,
    fetchImpl: async (url, options) => {
      if (options.method === "GET") {
        return new Response(JSON.stringify({
          id: due.initial_payment_ref, customer: due.provider_customer_ref,
          amount: 250, currency: "usd", status: "succeeded",
          metadata: { broadcast_id: due.id, account_id: due.account_id, payment_stage: "initial" }
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      stripeRequest = { url: String(url), headers: options.headers, body: options.body };
      return new Response(JSON.stringify({
        id: "re_failed_123456789", payment_intent: due.initial_payment_ref,
        amount: 250, currency: "usd", status: "failed"
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
  });
  assert.equal(result.refundFailed, true, JSON.stringify(result));
  assert.equal(result.status, "pending");
  assert.equal(result.retryAt, new Date(nowMs + 30 * 60 * 1000).toISOString());
  assert.equal(savedAt, new Date(nowMs + 25 * 60 * 1000).toISOString());
  assert.equal(stripeRequest.headers["idempotency-key"], "wf-live-unstarted-refund-" + due.id + "-attempt-3");
  const eventInsert = calls.find(call => call.sql.includes("INSERT OR IGNORE INTO live_broadcast_payment_events"));
  assert.equal(eventInsert.args[7], "failed");
  assert.equal(eventInsert.args[4], "refund.unstarted");
  const refundLedger = calls.find(call => call.sql.includes("INSERT INTO live_broadcast_refunds"));
  assert.equal(refundLedger.args[4], "failed");
  const queued = calls.find(call => call.sql.includes("live_broadcast_email_outbox"));
  assert.ok(queued, "failed refund email should be durably queued");
  assert.equal(queued.args[3], due.account_email);
  assert.match(queued.args[4], /refund needs review/);
  assert.match(queued.args[5], /temporarily blocked from starting another livestream/);
  assert.match(queued.args[5], /do not submit another payment/);
});

test("unstarted livestream refund sends one progress email when Stripe is still processing", async () => {
  const due = {
    id: "12345678-1234-4234-8234-123456789abc",
    account_id: "acct_123456789",
    initial_payment_ref: "pi_initial_123456789",
    initial_payment_status: "pending",
    provider_customer_ref: "cus_123456789",
    initial_payment_cents: 250,
    account_email: "host@example.com"
  };
  const calls = [];
  let refundEventInserted = false;
  const DB = {
    prepare(sql) {
      return { bind(...args) {
        return { sql, args,
          async all() { return { results: [] }; },
          async first() { return due; },
          async run() { calls.push({ sql, args }); return { meta: { changes: 1 } }; }
        };
      }};
    },
    async batch(statements) {
      calls.push(...statements.map(item => ({ sql: item.sql, args: item.args })));
      const inserted = !refundEventInserted;
      refundEventInserted = true;
      return [{ meta: { changes: 1 } }, { meta: { changes: inserted ? 1 : 0 } }];
    }
  };
  const result = await processUnstartedLivestreamRefunds({ DB, STRIPE_SECRET_KEY: "sk_test_123456789" }, {
    nowMs: Date.parse("2026-12-22T04:00:00.000Z"),
    fetchImpl: async (url, options) => {
      if (options.method === "GET") {
        return new Response(JSON.stringify({
          id: due.initial_payment_ref, customer: due.provider_customer_ref,
          amount: 250, currency: "usd", status: "succeeded",
          metadata: { broadcast_id: due.id, account_id: due.account_id, payment_stage: "initial" }
        }));
      }
      return new Response(JSON.stringify({
        id: "re_unstarted_pending_123", payment_intent: due.initial_payment_ref,
        amount: 250, currency: "usd", status: "pending"
      }));
    }
  });
  assert.deepEqual(result, { due: true, claimed: true, refunded: false, status: "pending" });
  const queued = calls.find(call => call.sql.includes("live_broadcast_email_outbox"));
  assert.ok(queued, "pending refund email should be durably queued");
  assert.equal(queued.args[3], "host@example.com");
  assert.match(queued.args[4], /refund is in progress/);
  assert.match(queued.args[5], /do not need to submit another payment or refund request/);
  assert.ok(calls.some(call => call.sql.includes("INSERT OR IGNORE INTO live_broadcast_payment_events")));
  const refundLedger = calls.find(call => call.sql.includes("INSERT INTO live_broadcast_refunds"));
  assert.ok(refundLedger);
  assert.equal(refundLedger.args[4], "pending");
  assert.equal(refundLedger.args[8], null, "a pending refund has no provider-success timestamp");
});


test("unstarted refund eligibility query qualifies joined updated_at columns", async () => {
  const calls = [];
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async all() {
              calls.push({ sql, args, method: "all" });
              return { results: [] };
            },
            async first() {
              calls.push({ sql, args, method: "first" });
              return null;
            }
          };
        }
      };
    }
  };
  const result = await processUnstartedLivestreamRefunds({ DB }, {
    nowMs: Date.parse("2026-12-30T02:00:00.000Z")
  });
  const dueQuery = calls.find(call =>
    call.method === "first" && call.sql.includes("FROM live_broadcasts b JOIN media_accounts a")
  );
  assert.ok(dueQuery, "the refund eligibility query should execute");
  assert.ok(dueQuery.sql.includes("AND b.updated_at<=?"));
  assert.ok(dueQuery.sql.includes("ORDER BY b.updated_at ASC"));
  assert.equal(dueQuery.sql.includes("AND updated_at<=?"), false);
  assert.deepEqual(result, { due: false });
});