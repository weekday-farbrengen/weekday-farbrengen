import test from "node:test";
import assert from "node:assert/strict";
import { handleLivestreamRoute } from "../src/livestream/routes.js";
import { SESSION_COOKIE_NAME } from "../src/media/foundation.js";

const broadcastId = "12345678-1234-4234-8234-123456789abc";
const meetingId = "22345678-1234-4234-8234-123456789abc";
const participantId = "32345678-1234-4234-8234-123456789abc";
const account = { id: "acct_123456789", email_normalized: "host@example.com" };
const nowMs = Date.parse("2026-12-22T04:00:00.000Z");

function makeDb({ paid = true, leaseChanges = 1 } = {}) {
  const calls = [];
  let provisioningClaimCount = 0;
  const broadcast = {
    id: broadcastId, status: "awaiting_payment", visibility: "private",
    recording_choice: "private", max_duration_ms: 3600000,
    draft_expires_at: "2026-12-23T04:00:00.000Z",
    initial_payment_status: paid ? "succeeded" : "pending",
    initial_payment_ref: paid ? "pi_123456789" : null,
    payment_provider: paid ? "stripe" : null,
    provider_provisioning_lease_until: null
  };
  const DB = {
    async batch(statements) { calls.push(...statements.map(item => ({ sql: item.sql, args: item.args, method: "batch" }))); return statements.map(() => ({ meta: { changes: 1 } })); },
    prepare(sql) {
      return { bind(...args) {
        return {
          sql, args,
          async first() {
            calls.push({ sql, args, method: "first" });
            if (sql.includes("FROM media_sessions")) return account;
            if (sql.includes("FROM live_broadcasts WHERE id=? AND account_id=?")) return broadcast;
            return null;
          },
          async run() {
            calls.push({ sql, args, method: "run" });
            if (sql.includes("provider_provisioning_lease_until") &&
                (sql.startsWith("UPDATE live_broadcasts SET provider_provisioning_lease_until") ||
                 sql.includes("SET status='failed',mux_live_stream_id"))) {
              const hasExistingProviderResource = Boolean(
                broadcast.mux_live_stream_id || broadcast.realtimekit_meeting_id || broadcast.realtimekit_host_participant_id
              );
              const changes = sql.startsWith("UPDATE live_broadcasts SET provider_provisioning_lease_until") &&
                hasExistingProviderResource
                ? 0
                : Array.isArray(leaseChanges)
                  ? (leaseChanges[provisioningClaimCount++] ?? 1)
                  : leaseChanges;
              if (changes === 1 && sql.startsWith("UPDATE live_broadcasts SET provider_provisioning_lease_until")) {
                broadcast.provider_provisioning_lease_until = args[0];
              }
              return { meta: { changes } };
            }
            if (sql.includes("SET status='ready'")) return { meta: { changes: 1 } };
            return { meta: { changes: 1 } };
          }
        };
      }};
    }
  };
  return { DB, calls, broadcast };
}

function request() {
  return new Request("https://farbrengen.example/api/livestream/broadcasts/" + broadcastId + "/start", {
    method: "POST",
    headers: { cookie: SESSION_COOKIE_NAME + "=" + "a".repeat(64) }
  });
}
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });

function providerFetch(calls, failMeeting = false) {
  return async (url, options) => {
    const target = String(url);
    calls.push({ url: target, method: options.method, body: options.body });
    if (target.endsWith("/v1/refunds") && options.method === "POST") {
      const params = new URLSearchParams(options.body);
      return json({ id: "re_123456789", payment_intent: params.get("payment_intent"), amount: Number(params.get("amount")), status: "succeeded" });
    }
    if (target.includes("api.mux.com/video/v1/live-streams") && options.method === "POST") {
      return json({ data: {
        id: "mux_live_123456", stream_key: "never-return-this-stream-key",
        playback_ids: [{ id: "mux_playback_123456", policy: "signed" }]
      } });
    }
    if (target.includes("/realtime/kit/") && target.endsWith("/meetings") && options.method === "POST") {
      if (failMeeting) return json({ success: false, errors: [{ message: "not ready" }] }, 500);
      return json({ success: true, data: { id: meetingId } });
    }
    if (target.endsWith("/participants") && options.method === "POST") {
      return json({ success: true, data: { id: participantId, token: "host-token-never-persisted" } });
    }
    if (target.endsWith("/meetings/" + meetingId) && options.method === "PATCH") {
      return json({ success: true, data: { id: meetingId, status: "INACTIVE" } });
    }
    if (target.endsWith("/live-streams/mux_live_123456/disable") && options.method === "PUT") {
      return json({ data: { id: "mux_live_123456", status: "disabled" } });
    }
    if (target.includes("/live-streams/mux_live_123456") && options.method === "GET") {
      return json({ data: { id: "mux_live_123456", status: "disabled" } });
    }
    if (target.endsWith("/live-streams/mux_live_123456") && options.method === "DELETE") {
      return new Response(null, { status: 204 });
    }
    throw new Error("Unexpected provider call " + target);
  };
}

const envConfig = {
  STRIPE_SECRET_KEY: "sk_test_123456789",
  MUX_TOKEN_ID: "mux-test-id", MUX_TOKEN_SECRET: "mux-test-secret",
  REALTIMEKIT_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  REALTIMEKIT_APP_ID: "12345678-1234-4234-8234-123456789abc",
  REALTIMEKIT_API_TOKEN: "realtimekit-test-token",
  REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED: "true"
};

test("only a paid owner can provision Mux and RealtimeKit broadcast resources", async () => {
  const { DB, calls } = makeDb();
  const providerCalls = [];
  const response = await handleLivestreamRoute({
    request: request(), env: { ...envConfig, DB }, json, nowMs,
    fetchImpl: providerFetch(providerCalls)
  });
  const payload = await response.json();
  assert.equal(response.status, 201);
  assert.equal(payload.status, "ready");
  assert.equal(payload.broadcastId, broadcastId);
  assert.match(payload.studioUrl, /livestream-studio\.html\?broadcast=/);
  assert.match(payload.privateUrl, /livestream-watch\.html\?private=[a-f0-9]{64}$/);
  assert.equal(providerCalls.length, 3);
  assert.equal(JSON.stringify(payload).includes("never-return-this-stream-key"), false);
  assert.equal(JSON.stringify(calls).includes("never-return-this-stream-key"), false);
  assert.equal(providerCalls.some(call => String(call.body).includes("never-return-this-stream-key")), true);
  assert.ok(calls.some(call => call.sql.includes("SET status='ready'")));
});

test("unpaid broadcast cannot provision provider resources", async () => {
  const { DB } = makeDb({ paid: false });
  let providerCalls = 0;
  const response = await handleLivestreamRoute({
    request: request(), env: { ...envConfig, DB }, json, nowMs,
    fetchImpl: async (...args) => { providerCalls++; return providerFetch([])(...args); }
  });
  assert.equal(response.status, 409);
  assert.equal(providerCalls, 0);
});

test("RealtimeKit external RTMP remains fail-closed until the app is verified", async () => {
  const { DB } = makeDb();
  let providerCalls = 0;
  const response = await handleLivestreamRoute({
    request: request(), env: { ...envConfig, REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED: "false", DB }, json, nowMs,
    fetchImpl: async () => { providerCalls++; throw new Error("provider should not be called"); }
  });
  assert.equal(response.status, 503);
  assert.equal(providerCalls, 0);
});

test("provider provisioning failure confirms shutdown and queues the original payment refund", async () => {
  const { DB, calls } = makeDb();
  const providerCalls = [];
  const response = await handleLivestreamRoute({
    request: request(), env: { ...envConfig, DB }, json, nowMs,
    fetchImpl: providerFetch(providerCalls, true)
  });
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /queued for automatic refund/);
  assert.ok(providerCalls.some(call => call.method === "PUT" && call.url.endsWith("/live-streams/mux_live_123456/disable")));
  assert.ok(providerCalls.some(call => call.method === "DELETE" && call.url.endsWith("/live-streams/mux_live_123456")));
  assert.equal(providerCalls.some(call => call.url.endsWith("/v1/refunds")), false);
  assert.ok(calls.some(call => call.sql && call.sql.includes("SET status='failed',mux_live_stream_id=?")));
  assert.ok(calls.some(call => call.sql && call.sql.includes("provider_shutdown_status='succeeded'")));
});

test("a stale provisioning failure cannot refund after a newer start attempt claims the broadcast", async () => {
  const { DB } = makeDb({ leaseChanges: [1, 0] });
  const providerCalls = [];
  const response = await handleLivestreamRoute({
    request: request(), env: { ...envConfig, DB }, json, nowMs,
    fetchImpl: providerFetch(providerCalls, true)
  });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /state changed/);
  assert.ok(providerCalls.some(call => call.method === "DELETE" && call.url.includes("mux_live_123456")));
  assert.equal(providerCalls.some(call => call.url.endsWith("/v1/refunds")), false);
});

test("a new start attempt cannot overwrite provider resources left by an interrupted attempt", async () => {
  const { DB, calls, broadcast } = makeDb();
  broadcast.mux_live_stream_id = "mux_live_orphaned";
  broadcast.provider_provisioning_lease_until = "2026-12-22T03:59:00.000Z";
  const providerCalls = [];
  const response = await handleLivestreamRoute({
    request: request(), env: { ...envConfig, DB }, json, nowMs,
    fetchImpl: providerFetch(providerCalls)
  });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /already being prepared/);
  assert.equal(providerCalls.length, 0);
  const claim = calls.find(call => call.sql.startsWith("UPDATE live_broadcasts SET provider_provisioning_lease_until"));
  assert.ok(claim.sql.includes("mux_live_stream_id IS NULL"));
  assert.ok(claim.sql.includes("realtimekit_meeting_id IS NULL"));
  assert.ok(claim.sql.includes("realtimekit_host_participant_id IS NULL"));
});

test("concurrent start request cannot claim an active provider-provisioning lease", async () => {
  const { DB } = makeDb({ leaseChanges: 0 });
  let providerCalls = 0;
  const response = await handleLivestreamRoute({
    request: request(), env: { ...envConfig, DB }, json, nowMs,
    fetchImpl: async () => { providerCalls++; throw new Error("provider must not be called"); }
  });
  assert.equal(response.status, 409);
  assert.equal(providerCalls, 0);
});
