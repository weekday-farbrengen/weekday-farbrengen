const MUX_API = "https://api.mux.com/video/v1";
const MUX_RTMP_INGEST = "rtmp://global-live.mux.com:5222/app";

function muxAuthorization(env) {
  if (!env.MUX_TOKEN_ID || !env.MUX_TOKEN_SECRET) {
    throw new Error("Mux API credentials are not configured.");
  }
  return "Basic " + btoa(env.MUX_TOKEN_ID + ":" + env.MUX_TOKEN_SECRET);
}

async function muxRequest({ env, path, method = "GET", body, fetchImpl = fetch, allowNotFound = false }) {
  const response = await fetchImpl(MUX_API + path, {
    method,
    headers: {
      authorization: muxAuthorization(env),
      accept: "application/json",
      ...(body ? { "content-type": "application/json" } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  if (allowNotFound && response.status === 404) return null;
  if (!response.ok) {
    throw new Error("Mux request failed with HTTP " + response.status + ".");
  }
  if (response.status === 204) return null;
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * Creates one Mux live input. The returned RTMP URL contains the stream key
 * and must be passed only to the RealtimeKit server API, never to the browser
 * or logs. Mux creates a transient live asset; the end-of-broadcast workflow
 * must delete that asset after the R2 recording is verified (or immediately
 * when recordingChoice is "none").
 */
export async function createMuxLiveStream({
  env,
  broadcastId,
  visibility,
  maxDurationMs,
  fetchImpl = fetch,
  createAsset = true
}) {
  if (typeof broadcastId !== "string" || !/^[0-9a-f-]{36}$/i.test(broadcastId)) {
    throw new Error("Broadcast ID is invalid.");
  }
  if (!["public", "private"].includes(visibility)) {
    throw new Error("Broadcast visibility is invalid.");
  }
  if (!Number.isSafeInteger(maxDurationMs) || maxDurationMs < 1800000 || maxDurationMs > 43200000 || maxDurationMs % 1800000 !== 0) {
    throw new Error("Mux live duration must be between 30 minutes and 12 hours in half-hour increments.");
  }

  const policy = visibility === "public" ? "public" : "signed";
  const result = await muxRequest({
    env,
    path: "/live-streams",
    method: "POST",
    fetchImpl,
    body: {
      playback_policies: [policy],
      ...(createAsset ? { new_asset_settings: {
        playback_policies: [policy],
        master_access: "temporary",
        video_quality: "plus"
      } } : {}),
      max_continuous_duration: maxDurationMs / 1000,
      reconnect_window: 60,
      passthrough: broadcastId
    }
  });
  const data = result?.data;
  const playback = Array.isArray(data?.playback_ids)
    ? data.playback_ids.find(item => item.policy === policy)
    : null;
  if (!data?.id || !data?.stream_key || !playback?.id) {
    throw new Error("Mux did not return the required live input details.");
  }
  return {
    liveStreamId: data.id,
    playbackId: playback.id,
    playbackPolicy: policy,
    rtmpUrl: MUX_RTMP_INGEST + "/" + data.stream_key
  };
}

export async function disableMuxLiveStream({ env, liveStreamId, fetchImpl = fetch }) {
  if (typeof liveStreamId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(liveStreamId)) {
    throw new Error("Mux live stream ID is invalid.");
  }
  return muxRequest({
    env,
    path: "/live-streams/" + encodeURIComponent(liveStreamId) + "/disable",
    method: "PUT",
    fetchImpl,
    allowNotFound: true
  });
}

export async function deleteMuxLiveStream({ env, liveStreamId, fetchImpl = fetch }) {
  if (typeof liveStreamId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(liveStreamId)) {
    throw new Error("Mux live stream ID is invalid.");
  }
  return muxRequest({
    env,
    path: "/live-streams/" + encodeURIComponent(liveStreamId),
    method: "DELETE",
    fetchImpl,
    allowNotFound: true
  });
}

export async function deleteMuxAsset({ env, assetId, fetchImpl = fetch }) {
  if (typeof assetId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(assetId)) {
    throw new Error("Mux asset ID is invalid.");
  }
  return muxRequest({
    env,
    path: "/assets/" + encodeURIComponent(assetId),
    method: "DELETE",
    fetchImpl,
    allowNotFound: true
  });
}

export async function getMuxLiveStream({ env, liveStreamId, fetchImpl = fetch }) {
  if (typeof liveStreamId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(liveStreamId)) {
    throw new Error("Mux live stream ID is invalid.");
  }
  const result = await muxRequest({
    env,
    path: "/live-streams/" + encodeURIComponent(liveStreamId),
    method: "GET",
    fetchImpl
  });
  return result?.data ?? null;
}

export async function getMuxAsset({ env, assetId, fetchImpl = fetch }) {
  if (typeof assetId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(assetId)) {
    throw new Error("Mux asset ID is invalid.");
  }
  const result = await muxRequest({
    env,
    path: "/assets/" + encodeURIComponent(assetId),
    method: "GET",
    fetchImpl
  });
  return result?.data ?? null;
}


export async function enableMuxMasterAccess({ env, assetId, fetchImpl = fetch }) {
  if (typeof assetId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(assetId)) {
    throw new Error("Mux asset ID is invalid.");
  }
  const result = await muxRequest({
    env,
    path: "/assets/" + encodeURIComponent(assetId) + "/master-access",
    method: "PUT",
    body: { master_access: "temporary" },
    fetchImpl
  });
  return result?.data ?? null;
}
