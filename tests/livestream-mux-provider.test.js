import test from "node:test";
import assert from "node:assert/strict";
import {
  createMuxLiveStream,
  getMuxLiveStream,
  disableMuxLiveStream,
  deleteMuxLiveStream,
  deleteMuxAsset,
  enableMuxMasterAccess
} from "../src/livestream/providers/mux.js";

const env = { MUX_TOKEN_ID: "test-token-id", MUX_TOKEN_SECRET: "test-token-secret" };
const broadcastId = "12345678-1234-4234-8234-123456789abc";

function muxResponse(data, status = 201) {
  return new Response(JSON.stringify({ data }), { status, headers: { "content-type": "application/json" } });
}

test("Mux live input uses signed playback for private broadcasts and returns RTMP only server-side", async () => {
  let captured;
  const result = await createMuxLiveStream({
    env, broadcastId, visibility: "private", maxDurationMs: 6 * 60 * 60 * 1000,
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return muxResponse({
        id: "mux-live-123456",
        stream_key: "temporary-stream-key",
        playback_ids: [{ id: "private-playback-123", policy: "signed" }]
      });
    }
  });
  assert.equal(captured.url, "https://api.mux.com/video/v1/live-streams");
  assert.equal(captured.options.method, "POST");
  assert.equal(captured.options.headers.authorization, "Basic " + btoa("test-token-id:test-token-secret"));
  const body = JSON.parse(captured.options.body);
  assert.deepEqual(body.playback_policies, ["signed"]);
  assert.deepEqual(body.new_asset_settings.playback_policies, ["signed"]);
  assert.equal(body.new_asset_settings.master_access, "temporary");
  assert.equal(body.max_continuous_duration, 21600);
  assert.equal(body.passthrough, broadcastId);
  assert.equal(result.liveStreamId, "mux-live-123456");
  assert.equal(result.playbackId, "private-playback-123");
  assert.equal(result.playbackPolicy, "signed");
  assert.equal(result.rtmpUrl, "rtmp://global-live.mux.com:5222/app/temporary-stream-key");
  assert.equal("streamKey" in result, false);
});

test("Mux live input uses public playback policy for public broadcasts", async () => {
  const result = await createMuxLiveStream({
    env, broadcastId, visibility: "public", maxDurationMs: 30 * 60 * 1000,
    fetchImpl: async () => muxResponse({
      id: "mux-live-abcdef",
      stream_key: "key",
      playback_ids: [{ id: "public-playback-123", policy: "public" }]
    })
  });
  assert.equal(result.playbackPolicy, "public");
});

test("Mux live input rejects duration beyond its 12-hour limit", async () => {
  await assert.rejects(
    createMuxLiveStream({
      env, broadcastId, visibility: "public",
      maxDurationMs: 12 * 60 * 60 * 1000 + 30 * 60 * 1000,
      fetchImpl: async () => { throw new Error("fetch must not run"); }
    }),
    /between 30 minutes and 12 hours/
  );
});

test("Mux live input requires credentials and a matching playback ID", async () => {
  await assert.rejects(
    createMuxLiveStream({
      env: {}, broadcastId, visibility: "public", maxDurationMs: 1800000
    }),
    /credentials are not configured/
  );
  await assert.rejects(
    createMuxLiveStream({
      env, broadcastId, visibility: "public", maxDurationMs: 1800000,
      fetchImpl: async () => muxResponse({ id: "mux-live-123456", stream_key: "key", playback_ids: [] })
    }),
    /required live input details/
  );
});

test("Mux stream and asset cleanup call the provider's disable/delete endpoints", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, method: options.method });
    return new Response(null, { status: 204 });
  };
  await disableMuxLiveStream({ env, liveStreamId: "mux-live-123456", fetchImpl });
  await deleteMuxLiveStream({ env, liveStreamId: "mux-live-123456", fetchImpl });
  await deleteMuxAsset({ env, assetId: "mux-asset-123456", fetchImpl });
  assert.deepEqual(calls.map(call => call.method), ["PUT", "DELETE", "DELETE"]);
  assert.ok(calls[0].url.endsWith("/live-streams/mux-live-123456/disable"));
  assert.ok(calls[1].url.endsWith("/live-streams/mux-live-123456"));
  assert.ok(calls[2].url.endsWith("/assets/mux-asset-123456"));
});


test("Mux shutdown treats an already-missing live input as stopped", async () => {
  let captured;
  const result = await disableMuxLiveStream({
    env, liveStreamId: "mux-live-123456",
    fetchImpl: async (url, options) => {
      captured = { url, method: options.method };
      return new Response("not found", { status: 404 });
    }
  });
  assert.equal(result, null);
  assert.equal(captured.method, "PUT");
  assert.ok(captured.url.endsWith("/live-streams/mux-live-123456/disable"));
});

test("Mux master access can be refreshed when an archive import is delayed", async () => {
  let captured;
  const result = await enableMuxMasterAccess({
    env,
    assetId: "mux-asset-123456",
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return muxResponse({ id: "mux-asset-123456", master_access: "temporary" }, 200);
    }
  });
  assert.ok(captured.url.endsWith("/assets/mux-asset-123456/master-access"));
  assert.equal(captured.options.method, "PUT");
  assert.deepEqual(JSON.parse(captured.options.body), { master_access: "temporary" });
  assert.equal(result.master_access, "temporary");
});

test("Mux cleanup lookup treats an already-deleted live input as absent when explicitly requested", async () => {
  const result = await getMuxLiveStream({
    env, liveStreamId: "mux-live-123456", allowNotFound: true,
    fetchImpl: async (url, options) => {
      assert.ok(String(url).endsWith("/live-streams/mux-live-123456"));
      assert.equal(options.method, "GET");
      return new Response("not found", { status: 404 });
    }
  });
  assert.equal(result, null);
});
