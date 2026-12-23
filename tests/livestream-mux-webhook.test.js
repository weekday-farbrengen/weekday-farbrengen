import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  verifyMuxWebhookSignature,
  handleMuxWebhookRoute
} from "../src/livestream/mux-webhook.js";

const secret = "mux-webhook-test-secret";
const liveStreamId = "mux-live-123456";
const assetId = "mux-asset-123456";
const broadcastId = "12345678-1234-4234-8234-123456789abc";
const nowMs = Date.parse("2026-12-22T03:00:00.000Z");
const nowIso = new Date(nowMs).toISOString();

function signedHeader(rawBody, timestamp = Math.floor(nowMs / 1000)) {
  const signature = createHmac("sha256", secret).update(String(timestamp) + "." + rawBody).digest("hex");
  return "t=" + timestamp + ",v1=" + signature;
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

function makeRequest(event, { valid = true, timestamp = Math.floor(nowMs / 1000) } = {}) {
  const rawBody = JSON.stringify(event);
  return new Request("https://example.com/api/webhooks/mux", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "mux-signature": valid ? signedHeader(rawBody, timestamp) : "t=" + timestamp + ",v1=" + "0".repeat(64)
    },
    body: rawBody
  });
}

function makeEnv(broadcastOverrides = {}, outstandingBalance = null) {
  const broadcast = {
    id: broadcastId,
    account_id: "acct_123456789",
    status: "ready",
    started_at: null,
    ended_at: null,
    max_duration_ms: 6 * 60 * 60 * 1000,
    hard_deadline_at: null,
    recording_choice: "none",
    mux_asset_id: null,
    mux_asset_cleanup_status: "pending",
    mux_live_stream_id: liveStreamId,
    mux_last_connected_at: null,
    mux_disconnected_at: null,
    realtimekit_meeting_id: "22345678-1234-4234-8234-123456789abc",
    ...broadcastOverrides
  };
  const updates = [];
  const DB = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (sql.includes("WHERE mux_live_stream_id=?")) return broadcast;
              if (sql.includes("SELECT status,started_at FROM live_broadcasts")) return broadcast;
              if (sql.includes("SELECT id FROM live_broadcasts WHERE account_id=? AND id<>?")) return outstandingBalance;
              return null;
            },
            async run() {
              let changes = 1;
              updates.push({ sql, args });
              if (sql.includes("SET mux_last_connected_at=CASE")) {
                broadcast.mux_last_connected_at = args[1] > (broadcast.mux_last_connected_at || "") ? args[1] : broadcast.mux_last_connected_at;
                if (broadcast.mux_disconnected_at && broadcast.mux_disconnected_at <= args[2]) {
                  broadcast.mux_disconnected_at = null;
                }
              } else if (sql.includes("SET mux_disconnected_at=CASE")) {
                const disconnectedAt = args[0];
                if (!broadcast.mux_disconnected_at &&
                    (!broadcast.mux_last_connected_at || broadcast.mux_last_connected_at <= disconnectedAt)) {
                  broadcast.mux_disconnected_at = disconnectedAt;
                }
                if (["ending", "ended"].includes(broadcast.status) &&
                    !broadcast.final_payment_ref && !broadcast.final_payment_attempted_at &&
                    (!broadcast.ended_at || disconnectedAt < broadcast.ended_at) &&
                    (!broadcast.mux_last_connected_at || broadcast.mux_last_connected_at <= disconnectedAt)) {
                  broadcast.ended_at = disconnectedAt;
                }
              } else if (sql.includes("SET status='live'")) {
                if (outstandingBalance) return { success: true, meta: { changes: 0 } };
                broadcast.status = "live";
                broadcast.started_at = args[0];
                broadcast.hard_deadline_at = args[1];
                broadcast.mux_asset_id = args[2] || broadcast.mux_asset_id;
              } else if (sql.includes("SET status='failed',provider_shutdown_status='pending'")) {
                broadcast.status = "failed";
                broadcast.provider_shutdown_status = "pending";
              } else if (sql.includes("SET provider_shutdown_status='succeeded'")) {
                broadcast.provider_shutdown_status = "succeeded";
              } else if (sql.includes("SET status='ending'")) {
                broadcast.status = "ending";
              } else if (sql.includes("SET status='failed'")) {
                broadcast.status = "failed";
                broadcast.started_at = null;
                broadcast.hard_deadline_at = null;
              } else if (sql.includes("SET started_at=?,hard_deadline_at=?")) {
                if (broadcast.final_payment_ref || broadcast.final_payment_attempted_at) {
                  changes = 0;
                } else {
                  broadcast.started_at = args[0];
                  broadcast.hard_deadline_at = args[1];
                }
              } else if (sql.includes("SET status=?,started_at=COALESCE")) {
                broadcast.status = args[0];
                broadcast.started_at = args[1] || broadcast.started_at;
                broadcast.hard_deadline_at = args[2] || broadcast.hard_deadline_at;
                if (sql.includes("ended_at=COALESCE")) {
                  broadcast.ended_at = args[3] || broadcast.ended_at;
                  broadcast.mux_asset_id = args[4] || broadcast.mux_asset_id;
                } else {
                  broadcast.mux_asset_id = args[3] || broadcast.mux_asset_id;
                }
              } else if (sql.includes("SET recording_import_status='pending'")) {
                if (!sql.includes("WHERE id=? AND status='ending'") || broadcast.status === "ending") {
                  broadcast.recording_import_status = "pending";
                  if (sql.includes("mux_asset_id=COALESCE")) {
                    broadcast.mux_asset_id = args[0] || broadcast.mux_asset_id;
                  }
                } else {
                  changes = 0;
                }
              } else if (sql.includes("mux_asset_cleanup_status='deleted'")) {
                broadcast.mux_asset_cleanup_status = "deleted";
                if (sql.includes("mux_asset_id=COALESCE")) broadcast.mux_asset_id = args[0] || broadcast.mux_asset_id;
              } else if (sql.includes("SET mux_asset_id=COALESCE")) {
                broadcast.mux_asset_id = args[0] || broadcast.mux_asset_id;
              }
              return { success: true, meta: { changes } };
            }
          };
        }
      };
    }
  };
  return {
    env: {
      DB,
      MUX_WEBHOOK_SECRET: secret,
      MUX_TOKEN_ID: "test-id",
      MUX_TOKEN_SECRET: "test-secret",
      REALTIMEKIT_ACCOUNT_ID: "account-test",
      REALTIMEKIT_APP_ID: "app-test",
      REALTIMEKIT_API_TOKEN: "test-token"
    },
    broadcast,
    updates
  };
}

test("Mux webhook signature validates HMAC and rejects stale or forged requests", async () => {
  const body = JSON.stringify({ type: "video.live_stream.active" });
  assert.equal(await verifyMuxWebhookSignature({
    rawBody: body, signatureHeader: signedHeader(body), secret, nowMs
  }), true);
  assert.equal(await verifyMuxWebhookSignature({
    rawBody: body, signatureHeader: "t=" + Math.floor(nowMs / 1000) + ",v1=" + "0".repeat(64), secret, nowMs
  }), false);
  assert.equal(await verifyMuxWebhookSignature({
    rawBody: body, signatureHeader: signedHeader(body, Math.floor(nowMs / 1000) - 600), secret, nowMs
  }), false);
});

test("Mux recording event starts billing when the first frames are processed", async () => {
  const { env, broadcast } = makeEnv();
  const startedAt = "2026-12-22T02:00:00.000Z";
  const event = {
    id: "evt-recording-first-frames",
    type: "video.live_stream.recording",
    created_at: startedAt,
    data: { id: liveStreamId, active_asset_id: assetId }
  };
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs
  });
  const payload = await result.json();
  assert.equal(payload.recordingStarted, true);
  assert.equal(broadcast.status, "live");
  assert.equal(broadcast.started_at, startedAt);
  assert.equal(broadcast.hard_deadline_at, "2026-12-22T08:00:00.000Z");
  assert.equal(broadcast.mux_asset_id, assetId);
});

test("late Mux recording event corrects a later active timestamp before settlement", async () => {
  const { env, broadcast } = makeEnv({
    status: "live",
    started_at: "2026-12-22T02:00:10.000Z",
    hard_deadline_at: "2026-12-22T08:00:10.000Z"
  });
  const event = {
    id: "evt-delayed-recording-first-frames",
    type: "video.live_stream.recording",
    created_at: "2026-12-22T02:00:00.000Z",
    data: { id: liveStreamId, active_asset_id: assetId }
  };
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs
  });
  const payload = await result.json();
  assert.equal(payload.recordingStartCorrected, true);
  assert.equal(broadcast.started_at, "2026-12-22T02:00:00.000Z");
  assert.equal(broadcast.hard_deadline_at, "2026-12-22T08:00:00.000Z");
});

test("late Mux recording event cannot change start after settlement begins", async () => {
  const { env, broadcast, updates } = makeEnv({
    status: "ended",
    started_at: "2026-12-22T02:00:10.000Z",
    ended_at: "2026-12-22T02:30:00.000Z",
    final_payment_attempted_at: "2026-12-22T02:36:00.000Z"
  });
  const event = {
    id: "evt-recording-after-settlement",
    type: "video.live_stream.recording",
    created_at: "2026-12-22T02:00:00.000Z",
    data: { id: liveStreamId, active_asset_id: assetId }
  };
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs
  });
  const payload = await result.json();
  assert.equal(payload.updated, false);
  assert.equal(payload.recordingStartCorrected, false);
  assert.equal(payload.startedAt, "2026-12-22T02:00:10.000Z");
  assert.equal(broadcast.started_at, "2026-12-22T02:00:10.000Z");
  assert.equal(updates.some(item => item.sql.includes("SET started_at=?,hard_deadline_at=?")), true);
});

test("Mux active webhook sets the authoritative start time and hard deadline", async () => {
  const { env, broadcast, updates } = makeEnv();
  const event = {
    id: "evt-active-1",
    type: "video.live_stream.active",
    created_at: nowIso,
    data: { id: liveStreamId, active_asset_id: assetId }
  };
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async () => jsonResponse({ data: { status: "active" } })
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.updated, true);
  assert.equal(broadcast.status, "live");
  assert.equal(broadcast.started_at, nowIso);
  assert.equal(broadcast.hard_deadline_at, "2026-12-22T09:00:00.000Z");
  assert.equal(broadcast.mux_asset_id, assetId);
  assert.equal(updates.length, 3);
});

test("Mux active webhook blocks a prepared broadcast when another stream has an outstanding balance", async () => {
  const balance = { id: "older-broadcast-with-balance" };
  const { env, broadcast, updates } = makeEnv({
    recording_choice: "none",
    mux_live_stream_id: liveStreamId,
    realtimekit_meeting_id: "22345678-1234-4234-8234-123456789abc"
  }, balance);
  const event = {
    id: "evt-active-balance-block",
    type: "video.live_stream.active",
    created_at: nowIso,
    data: { id: liveStreamId, active_asset_id: assetId }
  };
  const providerCalls = [];
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async (url, options) => {
      providerCalls.push({ url, method: options.method });
      if (url.endsWith("/live-streams/" + liveStreamId)) {
        return jsonResponse({ data: { status: "active" } });
      }
      return jsonResponse({ success: true, data: {} });
    }
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.activationBlocked, true);
  assert.equal(payload.refundEligible, true);
  assert.equal(broadcast.status, "failed");
  assert.equal(broadcast.started_at, null);
  assert.equal(providerCalls.some(call => call.method === "PUT" && call.url.endsWith("/disable")), true);
  assert.equal(providerCalls.some(call => call.method === "PATCH" && call.url.endsWith("/meetings/" + broadcast.realtimekit_meeting_id)), true);
  assert.ok(updates.some(item => item.sql.includes("NOT EXISTS")));
  assert.ok(updates.some(item => item.sql.includes("SET status='failed'")));
});

test("Mux idle webhook reconciles a missing active event from the asset creation time", async () => {
  const { env, broadcast } = makeEnv();
  const assetStart = Math.floor(Date.parse("2026-12-22T02:10:00.000Z") / 1000);
  const event = {
    id: "evt-idle-1",
    type: "video.live_stream.idle",
    created_at: nowIso,
    data: { id: liveStreamId, active_asset_id: assetId }
  };
  const calls = [];
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async (url, options) => {
      calls.push({ url, method: options.method });
      if (url.endsWith("/live-streams/" + liveStreamId)) return jsonResponse({ data: { status: "idle" } });
      if (url.endsWith("/assets/" + assetId)) return jsonResponse({ data: { created_at: assetStart } });
      throw new Error("Unexpected Mux URL");
    }
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.status, "ended");
  assert.equal(broadcast.status, "ended");
  assert.equal(broadcast.started_at, "2026-12-22T02:10:00.000Z");
  assert.equal(broadcast.ended_at, nowIso);
  assert.equal(calls.length, 2);
});

test("early disconnect is retained if the active webhook is delayed", async () => {
  const { env, broadcast } = makeEnv({
    status: "ready",
    mux_last_connected_at: "2026-12-22T02:00:00.000Z"
  });
  const disconnected = {
    id: "evt-disconnect-before-active",
    type: "video.live_stream.disconnected",
    created_at: "2026-12-22T02:20:00.000Z",
    data: { id: liveStreamId }
  };
  await handleMuxWebhookRoute({
    request: makeRequest(disconnected), env, json: jsonResponse, nowMs
  });
  assert.equal(broadcast.mux_disconnected_at, "2026-12-22T02:20:00.000Z");
  const idle = {
    id: "evt-idle-before-active",
    type: "video.live_stream.idle",
    created_at: "2026-12-22T02:21:00.000Z",
    data: { id: liveStreamId, active_asset_id: assetId }
  };
  const result = await handleMuxWebhookRoute({
    request: makeRequest(idle), env, json: jsonResponse, nowMs,
    fetchImpl: async url => {
      if (String(url).endsWith("/live-streams/" + liveStreamId)) {
        return jsonResponse({ data: { status: "idle" } });
      }
      return jsonResponse({ data: { created_at: Math.floor(Date.parse("2026-12-22T02:00:00.000Z") / 1000) } });
    }
  });
  const payload = await result.json();
  assert.equal(payload.status, "ended");
  assert.equal(broadcast.started_at, "2026-12-22T02:00:00.000Z");
  assert.equal(broadcast.ended_at, "2026-12-22T02:20:00.000Z");
});

test("late disconnected webhook corrects idle end time before settlement grace expires", async () => {
  const { env, broadcast } = makeEnv({
    status: "ended",
    started_at: "2026-12-22T02:00:00.000Z",
    ended_at: "2026-12-22T02:31:00.000Z",
    mux_last_connected_at: "2026-12-22T02:00:00.000Z"
  });
  const event = {
    id: "evt-delayed-disconnected",
    type: "video.live_stream.disconnected",
    created_at: "2026-12-22T02:30:00.000Z",
    data: { id: liveStreamId }
  };
  await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs
  });
  assert.equal(broadcast.mux_disconnected_at, "2026-12-22T02:30:00.000Z");
  assert.equal(broadcast.ended_at, "2026-12-22T02:30:00.000Z");
});

test("late disconnect cannot revise billable end time after final settlement is claimed", async () => {
  const { env, broadcast, updates } = makeEnv({
    status: "ended",
    started_at: "2026-12-22T02:00:00.000Z",
    ended_at: "2026-12-22T02:31:00.000Z",
    mux_last_connected_at: "2026-12-22T02:00:00.000Z",
    final_payment_attempted_at: "2026-12-22T02:36:00.000Z"
  });
  const event = {
    id: "evt-disconnect-after-settlement-claim",
    type: "video.live_stream.disconnected",
    created_at: "2026-12-22T02:30:00.000Z",
    data: { id: liveStreamId }
  };
  await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs
  });
  assert.equal(broadcast.mux_disconnected_at, "2026-12-22T02:30:00.000Z");
  assert.equal(broadcast.ended_at, "2026-12-22T02:31:00.000Z");
  const update = updates.find(item => item.sql.includes("SET mux_disconnected_at=CASE"));
  assert.ok(update);
  assert.match(update.sql, /final_payment_attempted_at IS NULL/);
});

test("Mux disconnect is not billable when the encoder reconnects inside the reconnect window", async () => {
  const { env, broadcast } = makeEnv({
    status: "live",
    started_at: "2026-12-22T02:00:00.000Z"
  });
  const send = async (type, createdAt) => handleMuxWebhookRoute({
    request: makeRequest({
      id: "evt-" + type.split(".").at(-1) + "-" + createdAt,
      type,
      created_at: createdAt,
      data: { id: liveStreamId, active_asset_id: assetId }
    }),
    env, json: jsonResponse, nowMs,
    fetchImpl: async () => jsonResponse({ data: { status: "active" } })
  });
  await send("video.live_stream.disconnected", "2026-12-22T02:20:00.000Z");
  assert.equal(broadcast.mux_disconnected_at, "2026-12-22T02:20:00.000Z");
  await send("video.live_stream.connected", "2026-12-22T02:20:35.000Z");
  assert.equal(broadcast.mux_disconnected_at, null);
  assert.equal(broadcast.mux_last_connected_at, "2026-12-22T02:20:35.000Z");
});

test("Mux idle bills through the last disconnect, not the end of the reconnect window", async () => {
  const { env, broadcast } = makeEnv({
    status: "live",
    started_at: "2026-12-22T02:00:00.000Z",
    mux_last_connected_at: "2026-12-22T02:00:00.000Z",
    mux_disconnected_at: "2026-12-22T02:30:00.000Z"
  });
  const event = {
    id: "evt-idle-after-reconnect-window",
    type: "video.live_stream.idle",
    created_at: "2026-12-22T02:31:00.000Z",
    data: { id: liveStreamId, active_asset_id: assetId }
  };
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async () => jsonResponse({ data: { status: "idle" } })
  });
  const payload = await result.json();
  assert.equal(payload.status, "ended");
  assert.equal(broadcast.ended_at, "2026-12-22T02:30:00.000Z");
});

test("late disconnected webhook cannot override a newer reconnect", async () => {
  const { env, broadcast } = makeEnv({
    status: "live",
    started_at: "2026-12-22T02:00:00.000Z",
    mux_last_connected_at: "2026-12-22T02:20:00.000Z"
  });
  const event = {
    id: "evt-delayed-old-disconnect",
    type: "video.live_stream.disconnected",
    created_at: "2026-12-22T02:10:00.000Z",
    data: { id: liveStreamId }
  };
  await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs
  });
  assert.equal(broadcast.mux_disconnected_at, null);
});

test("idle event followed by a new Mux session stops the unapproved second segment", async () => {
  const oldAsset = assetId;
  const newAsset = "mux-newasset-123456";
  const { env, broadcast } = makeEnv({
    status: "live",
    started_at: "2026-12-22T02:00:00.000Z",
    mux_asset_id: oldAsset,
    mux_shutdown_status: "succeeded",
    realtimekit_shutdown_status: "succeeded",
    realtimekit_host_revocation_status: "not_required"
  });
  const event = {
    id: "evt-idle-after-new-session",
    type: "video.live_stream.idle",
    created_at: "2026-12-22T02:30:00.000Z",
    data: { id: liveStreamId, active_asset_id: oldAsset }
  };
  const calls = [];
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), method: options.method });
      if (String(url).endsWith("/live-streams/" + liveStreamId)) {
        return jsonResponse({ data: { status: "active", active_asset_id: newAsset } });
      }
      return jsonResponse({ success: true, data: {} });
    }
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.unexpectedNewSessionStopped, true);
  assert.equal(broadcast.status, "ended");
  assert.equal(broadcast.mux_asset_id, oldAsset);
  assert.equal(broadcast.ended_at, "2026-12-22T02:30:00.000Z");
  assert.ok(calls.some(call => call.method === "PUT" && call.url.endsWith("/disable")));
  assert.ok(calls.some(call => call.method === "PATCH" && call.url.endsWith("/meetings/" + broadcast.realtimekit_meeting_id)));
});

test("Mux idle event uses the provider event timestamp for billable end time", async () => {
  const { env, broadcast } = makeEnv({
    status: "live",
    started_at: "2026-12-22T02:00:00.000Z",
    recording_choice: "none"
  });
  const actualEnd = "2026-12-22T02:31:00.000Z";
  const event = {
    id: "evt-idle-authoritative-end",
    type: "video.live_stream.idle",
    created_at: actualEnd,
    data: { id: liveStreamId, active_asset_id: assetId }
  };
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async () => jsonResponse({ data: { status: "idle" } })
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.status, "ended");
  assert.equal(broadcast.ended_at, actualEnd);
});

test("Mux idle event earlier than persisted start cannot create a negative billable duration", async () => {
  const { env, broadcast } = makeEnv({
    status: "live",
    started_at: "2026-12-22T02:30:00.000Z",
    recording_choice: "none"
  });
  const event = {
    id: "evt-idle-before-start",
    type: "video.live_stream.idle",
    created_at: "2026-12-22T02:29:59.000Z",
    data: { id: liveStreamId, active_asset_id: assetId }
  };
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async () => jsonResponse({ data: { status: "idle" } })
  });
  const payload = await result.json();
  assert.equal(payload.invalidEndTime, true);
  assert.equal(broadcast.status, "live");
  assert.equal(broadcast.ended_at, null);
});

test("Mux completion for a balance-blocked broadcast deletes its transient asset without inventing a billable start", async () => {
  const { env, broadcast } = makeEnv({
    status: "failed",
    started_at: null,
    recording_choice: "private",
    mux_asset_cleanup_status: "pending"
  });
  const event = {
    id: "evt-blocked-asset-complete",
    type: "video.asset.live_stream_completed",
    created_at: nowIso,
    data: {
      id: assetId,
      live_stream_id: liveStreamId,
      created_at: Math.floor(Date.parse("2026-12-22T02:55:00.000Z") / 1000)
    }
  };
  const calls = [];
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async (url, options) => {
      calls.push({ url, method: options.method });
      return new Response(null, { status: 204 });
    }
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.unstarted, true);
  assert.equal(payload.muxAssetDeleted, true);
  assert.equal(broadcast.status, "failed");
  assert.equal(broadcast.started_at, null);
  assert.equal(broadcast.mux_asset_cleanup_status, "deleted");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "DELETE");
});

test("late Mux activation after terminal shutdown forces providers to stop again", async () => {
  const { env, broadcast } = makeEnv({
    status: "failed",
    started_at: "2026-12-22T02:00:00.000Z",
    ended_at: nowIso,
    mux_shutdown_status: "succeeded",
    realtimekit_shutdown_status: "succeeded",
    realtimekit_host_participant_id: "32345678-1234-4234-8234-123456789abc"
  });
  const event = {
    id: "evt-late-terminal-active",
    type: "video.live_stream.active",
    created_at: nowIso,
    data: { id: liveStreamId, active_asset_id: assetId }
  };
  const calls = [];
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async (url, options) => {
      calls.push({ url, method: options.method });
      if (url.endsWith("/live-streams/" + liveStreamId)) {
        return jsonResponse({ data: { status: "active" } });
      }
      return jsonResponse({ success: true, data: {} });
    }
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.terminalActivationStopped, true);
  assert.equal(broadcast.status, "failed");
  assert.equal(calls.some(call => call.method === "PUT" && call.url.endsWith("/disable")), true);
  assert.equal(calls.some(call => call.method === "PATCH" &&
    call.url.endsWith("/meetings/" + broadcast.realtimekit_meeting_id)), true);
});

test("Mux completed-asset webhook deletes the temporary asset when recording was declined", async () => {
  const { env, broadcast } = makeEnv({
    status: "ended",
    started_at: "2026-12-22T02:00:00.000Z",
    ended_at: nowIso
  });
  const event = {
    id: "evt-asset-1",
    type: "video.asset.live_stream_completed",
    created_at: nowIso,
    data: { id: assetId, live_stream_id: liveStreamId, created_at: Math.floor(Date.parse("2026-12-22T02:00:00.000Z") / 1000) }
  };
  const calls = [];
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async (url, options) => {
      calls.push({ url, method: options.method });
      return new Response(null, { status: 204 });
    }
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.muxAssetDeleted, true);
  assert.equal(calls[0].method, "DELETE");
  assert.equal(calls[0].url.endsWith("/assets/" + assetId), true);
  assert.equal(broadcast.mux_asset_id, assetId);
  assert.equal(broadcast.mux_asset_cleanup_status, "deleted");
});

test("Mux completed-asset webhook defers cleanup until an R2 recording is verified", async () => {
  const { env, broadcast } = makeEnv({
    status: "ending",
    recording_choice: "private",
    started_at: "2026-12-22T02:00:00.000Z",
    ended_at: null
  });
  const event = {
    id: "evt-asset-2",
    type: "video.asset.live_stream_completed",
    created_at: nowIso,
    data: { id: assetId, live_stream_id: liveStreamId }
  };
  let fetchCalls = 0;
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async () => { fetchCalls++; return new Response(null, { status: 204 }); }
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.muxAssetDeleted, false);
  assert.equal(broadcast.status, "ending");
  assert.equal(broadcast.ended_at, null);
  assert.equal(broadcast.recording_import_status, "pending");
  assert.equal(fetchCalls, 0);
  assert.equal(broadcast.mux_asset_id, assetId);
  assert.equal(broadcast.mux_asset_cleanup_status, "pending");
});

test("late Mux completion cannot reopen a failed broadcast that had started", async () => {
  const { env, broadcast, updates } = makeEnv({
    status: "failed",
    started_at: "2026-12-22T02:00:00.000Z",
    ended_at: nowIso,
    recording_choice: "private",
    recording_import_status: "failed",
    mux_asset_cleanup_status: "pending"
  });
  const event = {
    id: "evt-late-failed-completion",
    type: "video.asset.live_stream_completed",
    created_at: nowIso,
    data: { id: assetId, live_stream_id: liveStreamId }
  };
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async () => { throw new Error("terminal completion must not call Mux"); }
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.terminal, true);
  assert.equal(payload.ignored, true);
  assert.equal(broadcast.status, "failed");
  assert.equal(broadcast.recording_import_status, "failed");
  assert.equal(updates.some(item => item.sql.includes("SET status=?")), false);
  assert.equal(updates.some(item => item.sql.includes("recording_import_status='pending'")), false);
});

test("late Mux master-ready event cannot queue an import for a failed broadcast", async () => {
  const { env, broadcast, updates } = makeEnv({
    status: "failed",
    started_at: "2026-12-22T02:00:00.000Z",
    ended_at: nowIso,
    recording_choice: "private",
    recording_import_status: "failed"
  });
  const event = {
    id: "evt-late-failed-master-ready",
    type: "video.asset.master.ready",
    created_at: nowIso,
    data: { id: assetId, live_stream_id: liveStreamId }
  };
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async () => { throw new Error("terminal master-ready must not call Mux"); }
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.terminal, true);
  assert.equal(broadcast.status, "failed");
  assert.equal(broadcast.recording_import_status, "failed");
  assert.equal(updates.some(item => item.sql.includes("recording_import_status='pending'")), false);
});

test("Mux webhook rejects invalid signatures and missing configuration", async () => {
  const { env } = makeEnv();
  const event = { id: "evt-bad", type: "video.live_stream.active", data: { id: liveStreamId } };
  const bad = await handleMuxWebhookRoute({
    request: makeRequest(event, { valid: false }), env, json: jsonResponse, nowMs
  });
  assert.equal(bad.status, 401);
  const missing = await handleMuxWebhookRoute({
    request: makeRequest(event), env: { ...env, MUX_WEBHOOK_SECRET: undefined }, json: jsonResponse, nowMs
  });
  assert.equal(missing.status, 503);
});


test("Mux idle webhook leaves a recording-enabled broadcast ending until R2 import", async () => {
  const { env, broadcast } = makeEnv({ recording_choice: "private" });
  const event = {
    id: "evt-idle-recording",
    type: "video.live_stream.idle",
    created_at: nowIso,
    data: { id: liveStreamId, active_asset_id: assetId }
  };
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async url => url.endsWith("/live-streams/" + liveStreamId)
      ? jsonResponse({ data: { status: "idle" } })
      : jsonResponse({ data: { created_at: Math.floor((nowMs - 5 * 60 * 1000) / 1000) } })
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.status, "ending");
  assert.equal(broadcast.status, "ending");
  assert.equal(broadcast.ended_at, nowIso);
});


test("Mux master-ready webhook queues the R2 recording import after the stream ends", async () => {
  const { env, broadcast, updates } = makeEnv({
    status: "ending",
    started_at: "2026-12-22T03:00:00.000Z",
    recording_choice: "private",
    recording_import_status: "not_required"
  });
  const event = {
    id: "evt-master-ready",
    type: "video.asset.master.ready",
    created_at: nowIso,
    data: { id: assetId, live_stream_id: liveStreamId }
  };
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async () => { throw new Error("Mux asset API should not be needed when started_at is known"); }
  });
  const payload = await result.json();
  assert.equal(result.status, 200);
  assert.equal(payload.queued, true);
  assert.equal(broadcast.status, "ending");
  assert.equal(broadcast.recording_import_status, "pending");
  assert.equal(broadcast.mux_asset_id, assetId);
  assert.ok(updates.some(update => update.sql.includes("recording_import_status='pending'")));
});

test("Mux active event resets the setup deadline to the actual broadcast start time", async () => {
  const { env, broadcast } = makeEnv({ hard_deadline_at: "2026-12-22T04:30:00.000Z" });
  const event = {
    id: "evt-active-reset-1",
    type: "video.live_stream.active",
    created_at: nowIso,
    data: { id: liveStreamId, active_asset_id: assetId }
  };
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async () => jsonResponse({ data: { status: "active" } })
  });
  assert.equal(result.status, 200);
  assert.equal(broadcast.hard_deadline_at, "2026-12-22T09:00:00.000Z");
});

test("Mux idle before any live start leaves the broadcast ending for complete provider shutdown", async () => {
  const { env, broadcast, updates } = makeEnv({ recording_choice: "private" });
  const event = {
    id: "evt-idle-never-live",
    type: "video.live_stream.idle",
    created_at: nowIso,
    data: { id: liveStreamId }
  };
  const result = await handleMuxWebhookRoute({
    request: makeRequest(event), env, json: jsonResponse, nowMs,
    fetchImpl: async () => jsonResponse({ data: { status: "idle" } })
  });
  assert.equal(result.status, 200);
  assert.equal(broadcast.status, "failed");
  assert.equal(broadcast.provider_shutdown_status, "pending");
  assert.equal(broadcast.started_at, null);
  assert.ok(updates.some(item => item.sql.includes("provider_shutdown_status='pending'")));
  assert.equal(updates.some(item => item.sql.includes("UPDATE live_broadcast_storage_reservations SET status='released'")), false);
});
