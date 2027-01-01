import test from "node:test";
import assert from "node:assert/strict";
import { handleLivestreamProviderTestRoute } from "../src/livestream/provider-test.js";

const env = {
  MUX_TOKEN_ID: "mux-test-id", MUX_TOKEN_SECRET: "mux-test-secret",
  REALTIMEKIT_ACCOUNT_ID: "account-id", REALTIMEKIT_APP_ID: "app-id",
  REALTIMEKIT_API_TOKEN: "realtimekit-test-token"
};
const broadcastId = "12345678-1234-4234-8234-123456789abc";
const meetingId = "22345678-1234-4234-8234-123456789abc";
const participantId = "32345678-1234-4234-8234-123456789abc";
const liveStreamId = "mux-live-123456";
const playbackId = "mux-playback-123";

function response(data, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), {
    status, headers: { "content-type": "application/json" }
  });
}
function request(action, extra = {}) {
  return new Request("https://example.test/api/admin/livestream-provider-test", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, ...extra })
  });
}
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json" }
});

test("owner test creates a private Mux input and RealtimeKit meeting without enabling production confirmation", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, method: options.method, body: options.body ? JSON.parse(options.body) : null });
    if (url.endsWith("/live-streams") && options.method === "POST") {
      assert.equal(options.body.includes("new_asset_settings"), true);
      return response({ id: liveStreamId, stream_key: "never-return-this", playback_ids: [{ id: playbackId, policy: "signed" }] }, 201);
    }
    if (url.endsWith("/meetings") && options.method === "POST") {
      assert.equal(options.body.includes("rtmp://global-live.mux.com:5222/app/never-return-this"), true);
      return response({ id: meetingId }, 201);
    }
    if (url.endsWith("/participants") && options.method === "POST") {
      return response({ id: participantId, token: "temporary-host-token" }, 201);
    }
    throw new Error("Unexpected provider request: " + options.method + " " + url);
  };
  const result = await handleLivestreamProviderTestRoute({
    request: request("start"), env, json, fetchImpl, nowMs: Date.parse("2027-01-01T12:00:00.000Z")
  });
  assert.equal(result.status, 201);
  const payload = await result.json();
  assert.equal(payload.liveStreamId, liveStreamId);
  assert.equal(payload.meetingId, meetingId);
  assert.equal(payload.authToken, "temporary-host-token");
  assert.equal(JSON.stringify(payload).includes("never-return-this"), false);
  assert.equal(env.REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED, undefined);
  assert.equal(calls.length, 3);
});

test("owner test reports only Mux ingest state, never provider secrets", async () => {
  const result = await handleLivestreamProviderTestRoute({
    request: request("status", { broadcastId, meetingId, liveStreamId }), env, json,
    fetchImpl: async () => response({ id: liveStreamId, status: "active", stream_key: "secret", playback_ids: [{ id: playbackId }] })
  });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { ok: true, muxStatus: "active", ingestActive: true });
});

test("owner test stops the RealtimeKit meeting and disables/deletes Mux input", async () => {
  const calls = [];
  const result = await handleLivestreamProviderTestRoute({
    request: request("stop", { broadcastId, meetingId, liveStreamId }), env, json,
    fetchImpl: async (url, options) => {
      calls.push({ url, method: options.method });
      if (options.method === "GET") return response({
        id: liveStreamId, status: "disabled", active_asset_id: null,
        recent_asset_ids: ["mux-asset-123456", "mux-asset-abcdef"]
      }, 200);
      return new Response(null, { status: 204 });
    }
  });
  assert.equal(result.status, 200);
  assert.equal((await result.json()).ok, true);
  assert.deepEqual(calls.map(x => x.method), ["PATCH", "PUT", "GET", "DELETE", "DELETE", "DELETE"]);
  assert.ok(calls[3].url.endsWith("/assets/mux-asset-123456"));
  assert.ok(calls[4].url.endsWith("/assets/mux-asset-abcdef"));
  assert.ok(calls[5].url.endsWith("/live-streams/" + liveStreamId));
});

test("owner test rejects malformed provider resource identifiers", async () => {
  const result = await handleLivestreamProviderTestRoute({
    request: request("stop", { broadcastId: "bad", meetingId, liveStreamId }), env, json
  });
  assert.equal(result.status, 400);
});

test("owner test endpoint rejects non-POST methods", async () => {
  const result = await handleLivestreamProviderTestRoute({
    request: new Request("https://example.test/api/admin/livestream-provider-test"), env, json
  });
  assert.equal(result.status, 405);
});
