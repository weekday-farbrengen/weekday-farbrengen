import {
  createMuxLiveStream, getMuxLiveStream, disableMuxLiveStream, deleteMuxLiveStream, deleteMuxAsset
} from "./providers/mux.js";
import {
  createRealtimeKitMeeting, addRealtimeKitHostParticipant, endRealtimeKitMeeting
} from "./providers/realtimekit.js";

const PATH = "/api/admin/livestream-provider-test";
const TEST_DURATION_MS = 30 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MUX_ID = /^[A-Za-z0-9_-]{8,128}$/;

async function readBody(request) {
  const type = String(request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return { error: 415 };
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > 4096) return { error: 413 };
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > 4096) return { error: 413 };
  try {
    const data = JSON.parse(raw);
    return data && typeof data === "object" && !Array.isArray(data) ? { data } : { error: 400 };
  } catch {
    return { error: 400 };
  }
}

function validIds(data) {
  return UUID.test(String(data?.meetingId || "")) &&
    UUID.test(String(data?.broadcastId || "")) &&
    MUX_ID.test(String(data?.liveStreamId || ""));
}

async function cleanup({ env, meetingId, liveStreamId, fetchImpl }) {
  const stopped = await Promise.allSettled([
    meetingId ? endRealtimeKitMeeting({ env, meetingId, fetchImpl }) : Promise.resolve(),
    liveStreamId ? disableMuxLiveStream({ env, liveStreamId, fetchImpl }) : Promise.resolve()
  ]);
  let stream = null, lookupOk = true;
  if (liveStreamId) {
    try {
      stream = await getMuxLiveStream({ env, liveStreamId, fetchImpl, allowNotFound: true });
    } catch {
      lookupOk = false;
    }
  }
  const assetIds = [...new Set([
    stream?.active_asset_id,
    ...(Array.isArray(stream?.recent_asset_ids) ? stream.recent_asset_ids : [])
  ].filter(id => typeof id === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(id)))];
  const assetResults = await Promise.allSettled(assetIds.map(assetId =>
    deleteMuxAsset({ env, assetId, fetchImpl })
  ));
  const earlierCleanupOk = lookupOk &&
    stopped.every(x => x.status === "fulfilled") &&
    assetResults.every(x => x.status === "fulfilled");
  const inputResult = liveStreamId && earlierCleanupOk
    ? await Promise.allSettled([deleteMuxLiveStream({ env, liveStreamId, fetchImpl })]).then(x => x[0])
    : { status: earlierCleanupOk ? "fulfilled" : "rejected" };
  return earlierCleanupOk && inputResult.status === "fulfilled";
}

/**
 * Temporary owner-only provider test. It deliberately bypasses only the
 * external-RTMP confirmation guard; it never changes the Worker secret or
 * opens the customer broadcast/checkout routes.
 */
export async function handleLivestreamProviderTestRoute({
  request, env, json, fetchImpl = fetch, nowMs = Date.now()
}) {
  const url = new URL(request.url);
  if (url.pathname !== PATH) return null;
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const parsed = await readBody(request);
  if (parsed.error) {
    const messages = { 400: "Invalid JSON request body.", 413: "Request body is too large.", 415: "Send this request as JSON." };
    return json({ error: messages[parsed.error] }, parsed.error);
  }
  const data = parsed.data;
  if (data.action === "start") {
    let mux = null, meeting = null;
    try {
      const broadcastId = crypto.randomUUID();
      mux = await createMuxLiveStream({
        env, broadcastId, visibility: "private", maxDurationMs: TEST_DURATION_MS,
        fetchImpl
      });
      meeting = await createRealtimeKitMeeting({
        env, broadcastId, rtmpUrl: mux.rtmpUrl, recordingChoice: "none",
        maxDurationMs: TEST_DURATION_MS, fetchImpl,
        allowUnconfirmedExternalRtmpForOwnerTest: true
      });
      const deadline = new Date(nowMs + TEST_DURATION_MS).toISOString();
      const participant = await addRealtimeKitHostParticipant({
        env, meetingId: meeting.meetingId, broadcastId,
        hardDeadlineAt: deadline, nowMs, fetchImpl
      });
      return json({
        ok: true, broadcastId, meetingId: meeting.meetingId,
        liveStreamId: mux.liveStreamId, playbackId: mux.playbackId,
        authToken: participant.authToken, expiresAt: participant.expiresAt,
        maxDurationMs: TEST_DURATION_MS
      }, 201);
    } catch (error) {
      const cleaned = await cleanup({
        env, meetingId: meeting?.meetingId, liveStreamId: mux?.liveStreamId, fetchImpl
      });
      console.error("Owner livestream provider test setup failed", {
        error: String(error?.message || error).slice(0, 180), cleanupConfirmed: cleaned
      });
      return json({
        error: "The temporary provider test could not be prepared.",
        cleanupConfirmed: cleaned
      }, 502);
    }
  }

  if (!validIds(data)) return json({ error: "The temporary test session identifiers are invalid." }, 400);

  if (data.action === "status") {
    try {
      const stream = await getMuxLiveStream({ env, liveStreamId: data.liveStreamId, fetchImpl });
      const status = String(stream?.status || "unknown");
      return json({ ok: true, muxStatus: status, ingestActive: status === "active" });
    } catch {
      return json({ error: "Mux status could not be verified." }, 502);
    }
  }

  if (data.action === "stop") {
    const stopped = await cleanup({
      env, meetingId: data.meetingId, liveStreamId: data.liveStreamId, fetchImpl
    });
    return json({
      ok: stopped,
      message: stopped
        ? "The RealtimeKit meeting was ended and the temporary Mux input was disabled and deleted."
        : "Shutdown was attempted, but one or more provider cleanup calls failed. Keep this page open and retry."
    }, stopped ? 200 : 502);
  }

  return json({ error: "Unknown provider test action." }, 400);
}
