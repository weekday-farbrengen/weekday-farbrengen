import test from "node:test";
import assert from "node:assert/strict";
import { requestProviderStop } from "../src/livestream/scheduler.js";

test("ambiguous Mux disable response reconciles a confirmed disabled provider state", async () => {
  const updates = [];
  const env = {
    MUX_TOKEN_ID: "test-id",
    MUX_TOKEN_SECRET: "test-secret",
    DB: {
      prepare(sql) {
        return { bind(...args) { return { async run() {
          updates.push({ sql, args });
          return { meta: { changes: 1 } };
        } }; } };
      }
    }
  };
  const broadcast = {
    id: "12345678-1234-4234-8234-123456789abc",
    account_id: "acct_123456789",
    status: "failed",
    started_at: null,
    mux_live_stream_id: "mux-live-123456",
    realtimekit_meeting_id: null,
    mux_shutdown_status: "pending",
    realtimekit_shutdown_status: "not_required",
    provider_shutdown_status: "pending"
  };
  const calls = [];
  const result = await requestProviderStop({
    env,
    broadcast,
    nowIso: "2026-12-22T05:00:00.000Z",
    fetchImpl: async (url, options) => {
      calls.push({ url, method: options.method });
      if (options.method === "PUT") return new Response("temporary failure", { status: 503 });
      if (options.method === "GET") {
        return new Response(JSON.stringify({ data: { status: "disabled" } }), {
          status: 200, headers: { "content-type": "application/json" }
        });
      }
      throw new Error("Unexpected provider request");
    }
  });

  assert.equal(result.streamStopped, true);
  assert.equal(result.allProvidersStopped, true);
  assert.equal(result.failedProviders, 0);
  assert.deepEqual(calls.map(call => call.method), ["PUT", "GET"]);
  assert.equal(calls[1].url.endsWith("/live-streams/mux-live-123456"), true);
  assert.equal(updates.some(update => update.sql.includes("SET mux_shutdown_status='succeeded'")), true);
  assert.equal(updates.some(update => update.sql.includes("SET provider_shutdown_status='succeeded'")), true);
});


test("ambiguous RealtimeKit shutdown response reconciles an inactive meeting state", async () => {
  const updates = [];
  const env = {
    REALTIMEKIT_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    REALTIMEKIT_APP_ID: "12345678-1234-4234-8234-123456789abc",
    REALTIMEKIT_API_TOKEN: "test-token",
    DB: {
      prepare(sql) {
        return { bind(...args) { return { async run() {
          updates.push({ sql, args });
          return { meta: { changes: 1 } };
        } }; } };
      }
    }
  };
  const broadcast = {
    id: "12345678-1234-4234-8234-123456789abc",
    account_id: "acct_123456789",
    status: "failed",
    started_at: null,
    mux_live_stream_id: null,
    realtimekit_meeting_id: "22345678-1234-4234-8234-123456789abc",
    mux_shutdown_status: "not_required",
    realtimekit_shutdown_status: "pending",
    provider_shutdown_status: "pending"
  };
  const calls = [];
  const result = await requestProviderStop({
    env,
    broadcast,
    nowIso: "2026-12-22T05:00:00.000Z",
    fetchImpl: async (url, options) => {
      calls.push({ url, method: options.method });
      if (options.method === "PATCH") return new Response("temporary failure", { status: 503 });
      if (options.method === "GET") {
        return new Response(JSON.stringify({ success: true, data: { id: broadcast.realtimekit_meeting_id, status: "INACTIVE" } }), {
          status: 200, headers: { "content-type": "application/json" }
        });
      }
      throw new Error("Unexpected provider request");
    }
  });

  assert.equal(result.streamStopped, true);
  assert.equal(result.allProvidersStopped, true);
  assert.equal(result.failedProviders, 0);
  assert.deepEqual(calls.map(call => call.method), ["PATCH", "GET"]);
  assert.ok(calls[1].url.endsWith("/meetings/" + broadcast.realtimekit_meeting_id));
  assert.equal(updates.some(update => update.sql.includes("SET realtimekit_shutdown_status='succeeded'")), true);
  assert.equal(updates.some(update => update.sql.includes("SET provider_shutdown_status='succeeded'")), true);
});
