import test from "node:test";
import assert from "node:assert/strict";
import {
  createRealtimeKitMeeting,
  addRealtimeKitHostParticipant,
  refreshRealtimeKitParticipantToken,
  deleteRealtimeKitParticipant,
  endRealtimeKitMeeting
} from "../src/livestream/providers/realtimekit.js";

const env = {
  REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED: "true",
  REALTIMEKIT_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  REALTIMEKIT_APP_ID: "12345678-1234-4234-8234-123456789abc",
  REALTIMEKIT_API_TOKEN: "test-api-token"
};
const broadcastId = "22345678-1234-4234-8234-123456789abc";
const meetingId = "32345678-1234-4234-8234-123456789abc";
const rtmpUrl = "rtmp://global-live.mux.com:5222/app/temporary-stream-key";

function rtkResponse(data, status = 201) {
  return new Response(JSON.stringify({ success: true, data }), {
    status, headers: { "content-type": "application/json" }
  });
}

test("RealtimeKit meeting starts RTMP live output without recording when choice is none", async () => {
  let captured;
  const result = await createRealtimeKitMeeting({
    env, broadcastId, rtmpUrl, recordingChoice: "none", maxDurationMs: 6 * 60 * 60 * 1000,
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return rtkResponse({ id: meetingId });
    }
  });
  assert.equal(captured.url, "https://api.cloudflare.com/client/v4/accounts/" + env.REALTIMEKIT_ACCOUNT_ID + "/realtime/kit/" + env.REALTIMEKIT_APP_ID + "/meetings");
  assert.equal(captured.options.method, "POST");
  assert.equal(captured.options.headers.authorization, "Bearer test-api-token");
  const body = JSON.parse(captured.options.body);
  assert.equal(body.live_stream_on_start, true);
  assert.equal(body.record_on_start, false);
  assert.equal(body.recording_config.live_streaming_config.rtmp_url, rtmpUrl);
  assert.equal(body.recording_config.realtimekit_bucket_config.enabled, false);
  assert.equal("max_seconds" in body.recording_config, false);
  assert.equal(body.summarize_on_end, false);
  assert.equal(body.transcribe_on_end, false);
  assert.equal(result.meetingId, meetingId);
  assert.equal(result.recordingStorage, "none");
});

test("RealtimeKit does not create a duplicate recording; selected archives come from Mux", async () => {
  let captured;
  const result = await createRealtimeKitMeeting({
    env, broadcastId, rtmpUrl, recordingChoice: "private", maxDurationMs: 1800000,
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return rtkResponse({ id: meetingId });
    }
  });
  const body = JSON.parse(captured.options.body);
  assert.equal(body.live_stream_on_start, true);
  assert.equal(body.record_on_start, false);
  assert.equal(body.recording_config.live_streaming_config.rtmp_url, rtmpUrl);
  assert.equal("video_config" in body.recording_config, false);
  assert.equal(body.recording_config.realtimekit_bucket_config.enabled, false);
  assert.equal(result.recordingEnabled, false);
  assert.equal(result.recordingStorage, "mux-master-to-r2");
});

test("RealtimeKit rejects an invalid recording choice before making an API request", async () => {
  await assert.rejects(
    createRealtimeKitMeeting({
      env, broadcastId, rtmpUrl, recordingChoice: "unexpected", maxDurationMs: 1800000,
      fetchImpl: async () => { throw new Error("fetch must not run"); }
    }),
    /Recording choice is invalid/
  );
});

test("RealtimeKit host participant token is limited to the broadcast deadline", async () => {
  let captured;
  const nowMs = Date.parse("2026-12-21T20:00:00.000Z");
  const hardDeadlineAt = "2026-12-22T02:00:00.000Z";
  const result = await addRealtimeKitHostParticipant({
    env, meetingId, broadcastId, hardDeadlineAt, nowMs,
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return rtkResponse({ id: "42345678-1234-4234-8234-123456789abc", token: "short-lived-host-token", expires_on: "2026-12-22T02:05:00.000Z" });
    }
  });
  assert.ok(captured.url.endsWith("/meetings/" + meetingId + "/participants"));
  const body = JSON.parse(captured.options.body);
  assert.equal(body.name, "Host");
  assert.equal(body.preset_name, "group_call_host");
  assert.equal(body.custom_participant_id, broadcastId);
  assert.equal(body.token.not_before, "2026-12-21T20:00:00.000Z");
  assert.equal(body.token.expires_on, "2026-12-22T02:05:00.000Z");
  assert.equal(result.participantId, "42345678-1234-4234-8234-123456789abc");
  assert.equal(result.authToken, "short-lived-host-token");
});

test("RealtimeKit host token refuses invalid or overlong expiry", async () => {
  await assert.rejects(
    addRealtimeKitHostParticipant({
      env, meetingId, broadcastId, hardDeadlineAt: "2026-12-21T19:00:00.000Z",
      nowMs: Date.parse("2026-12-21T20:00:00.000Z"),
      fetchImpl: async () => { throw new Error("fetch must not run"); }
    }),
    /expiry is invalid/
  );
});

test("RealtimeKit host participant deletion revokes all issued tokens", async () => {
  let captured;
  const participantId = "42345678-1234-4234-8234-123456789abc";
  await deleteRealtimeKitParticipant({
    env, meetingId, participantId,
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return rtkResponse({ id: participantId }, 200);
    }
  });
  assert.ok(captured.url.endsWith("/meetings/" + meetingId + "/participants/" + participantId));
  assert.equal(captured.options.method, "DELETE");
  assert.equal(captured.options.body, undefined);
  assert.equal(captured.options.headers.authorization, "Bearer test-api-token");
});

test("RealtimeKit participant deletion treats an already-absent participant as revoked", async () => {
  const participantId = "42345678-1234-4234-8234-123456789abc";
  const result = await deleteRealtimeKitParticipant({
    env, meetingId, participantId,
    fetchImpl: async (url, options) => {
      assert.ok(String(url).endsWith("/meetings/" + meetingId + "/participants/" + participantId));
      assert.equal(options.method, "DELETE");
      return new Response(null, { status: 404 });
    }
  });
  assert.equal(result, null);
});

test("RealtimeKit host participant deletion rejects invalid IDs before making a request", async () => {
  await assert.rejects(
    deleteRealtimeKitParticipant({
      env, meetingId, participantId: "invalid",
      fetchImpl: async () => { throw new Error("fetch must not run"); }
    }),
    /ID is invalid/
  );
});

test("RealtimeKit shutdown marks the meeting inactive", async () => {
  let captured;
  await endRealtimeKitMeeting({
    env, meetingId,
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return rtkResponse({ id: meetingId, status: "INACTIVE" }, 200);
    }
  });
  assert.ok(captured.url.endsWith("/meetings/" + meetingId));
  assert.equal(captured.options.method, "PATCH");
  assert.deepEqual(JSON.parse(captured.options.body), { status: "INACTIVE" });
});

test("RealtimeKit shutdown treats an already-missing meeting as inactive", async () => {
  let captured;
  const result = await endRealtimeKitMeeting({
    env, meetingId,
    fetchImpl: async (url, options) => {
      captured = { url, method: options.method };
      return new Response(JSON.stringify({ success: false }), { status: 404 });
    }
  });
  assert.equal(result, null);
  assert.equal(captured.method, "PATCH");
  assert.ok(captured.url.endsWith("/meetings/" + meetingId));
});

test("RealtimeKit adapter fails closed until external RTMP behavior is verified", async () => {
  const unverified = { ...env, REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED: "false" };
  await assert.rejects(
    createRealtimeKitMeeting({
      env: unverified, broadcastId, rtmpUrl, recordingChoice: "none", maxDurationMs: 1800000,
      fetchImpl: async () => { throw new Error("fetch must not run"); }
    }),
    /External RTMP output behavior has not been verified/
  );
});

test("RealtimeKit refreshes the existing host participant token without creating another participant", async () => {
  let captured;
  const nowMs = Date.parse("2026-12-21T20:00:00.000Z");
  const hardDeadlineAt = "2026-12-22T02:00:00.000Z";
  const participantId = "42345678-1234-4234-8234-123456789abc";
  const result = await refreshRealtimeKitParticipantToken({
    env, meetingId, participantId, hardDeadlineAt, nowMs,
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return rtkResponse({ token: "refreshed-host-token", expires_on: "2026-12-22T02:05:00.000Z" }, 200);
    }
  });
  assert.ok(captured.url.endsWith("/meetings/" + meetingId + "/participants/" + participantId + "/token"));
  assert.equal(captured.options.method, "POST");
  const body = JSON.parse(captured.options.body);
  assert.equal(body.token.not_before, "2026-12-21T20:00:00.000Z");
  assert.equal(body.token.expires_on, "2026-12-22T02:05:00.000Z");
  assert.equal(result.participantId, participantId);
  assert.equal(result.authToken, "refreshed-host-token");
});

test("RealtimeKit host token refresh refuses expired and invalid participant details", async () => {
  await assert.rejects(
    refreshRealtimeKitParticipantToken({
      env, meetingId, participantId: "not-a-participant", hardDeadlineAt: "2026-12-22T02:00:00.000Z",
      nowMs: Date.parse("2026-12-21T20:00:00.000Z"),
      fetchImpl: async () => { throw new Error("fetch must not run"); }
    }),
    /ID is invalid/
  );
  await assert.rejects(
    refreshRealtimeKitParticipantToken({
      env, meetingId, participantId: "42345678-1234-4234-8234-123456789abc",
      hardDeadlineAt: "2026-12-21T19:00:00.000Z",
      nowMs: Date.parse("2026-12-21T20:00:00.000Z"),
      fetchImpl: async () => { throw new Error("fetch must not run"); }
    }),
    /expiry is invalid/
  );
});

test("owner-only provider smoke test may exercise external RTMP without changing the production confirmation flag", async () => {
  const unverified = { ...env, REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED: undefined };
  await assert.rejects(
    createRealtimeKitMeeting({
      env: unverified, broadcastId, rtmpUrl, recordingChoice: "none", maxDurationMs: 1800000,
      fetchImpl: async () => { throw new Error("fetch must not run"); }
    }),
    /External RTMP output behavior has not been verified/
  );
  let captured;
  const result = await createRealtimeKitMeeting({
    env: unverified, broadcastId, rtmpUrl, recordingChoice: "none", maxDurationMs: 1800000,
    allowUnconfirmedExternalRtmpForOwnerTest: true,
    fetchImpl: async (url, options) => {
      captured = { url, options };
      return rtkResponse({ id: meetingId });
    }
  });
  assert.equal(result.meetingId, meetingId);
  assert.equal(JSON.parse(captured.options.body).recording_config.live_streaming_config.rtmp_url, rtmpUrl);
  assert.equal(unverified.REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED, undefined);
});
