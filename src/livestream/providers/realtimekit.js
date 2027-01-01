const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";

function realtimeKitConfig(env) {
  if (!env.REALTIMEKIT_ACCOUNT_ID || !env.REALTIMEKIT_APP_ID || !env.REALTIMEKIT_API_TOKEN) {
    throw new Error("RealtimeKit server configuration is incomplete.");
  }
  return {
    accountId: env.REALTIMEKIT_ACCOUNT_ID,
    appId: env.REALTIMEKIT_APP_ID,
    apiToken: env.REALTIMEKIT_API_TOKEN
  };
}

async function realtimeKitRequest({ env, path, method = "GET", body, fetchImpl = fetch, allowNotFound = false }) {
  const config = realtimeKitConfig(env);
  const response = await fetchImpl(
    CLOUDFLARE_API + "/accounts/" + encodeURIComponent(config.accountId) +
      "/realtime/kit/" + encodeURIComponent(config.appId) + path,
    {
      method,
      headers: {
        authorization: "Bearer " + config.apiToken,
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    }
  );
  if (allowNotFound && response.status === 404) return null;
  let payload = null;
  try { payload = await response.json(); } catch {}
  if (!response.ok || payload?.success === false) {
    throw new Error("RealtimeKit request failed with HTTP " + response.status + ".");
  }
  return payload?.data ?? null;
}

function validateBroadcastDuration(maxDurationMs) {
  if (!Number.isSafeInteger(maxDurationMs) || maxDurationMs < 1800000 ||
      maxDurationMs > 43200000 || maxDurationMs % 1800000 !== 0) {
    throw new Error("RealtimeKit livestream duration must be between 30 minutes and 12 hours in half-hour increments.");
  }
}

/**
 * Creates a RealtimeKit meeting configured to send its livestream output to
 * the Mux RTMP ingest. RealtimeKit does not create a second recording;
 * Mux creates the temporary archive master which is copied into the user's
 * R2 media library, or deleted when the host selected no recording.
 */
export async function createRealtimeKitMeeting({
  env,
  broadcastId,
  rtmpUrl,
  recordingChoice,
  maxDurationMs,
  fetchImpl = fetch,
  allowUnconfirmedExternalRtmpForOwnerTest = false
}) {
  realtimeKitConfig(env);
  validateBroadcastDuration(maxDurationMs);
  if (env.REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED !== "true" && allowUnconfirmedExternalRtmpForOwnerTest !== true) {
    throw new Error("External RTMP output behavior has not been verified for this RealtimeKit app.");
  }
  if (typeof broadcastId !== "string" || !/^[0-9a-f-]{36}$/i.test(broadcastId)) {
    throw new Error("Broadcast ID is invalid.");
  }
  if (typeof rtmpUrl !== "string" || !/^rtmps?:\/\//i.test(rtmpUrl)) {
    throw new Error("A valid RTMP destination is required.");
  }
  if (!["none", "private", "public"].includes(recordingChoice)) {
    throw new Error("Recording choice is invalid.");
  }
  const saveRecording = recordingChoice !== "none";
  const recordingConfig = {
    realtimekit_bucket_config: { enabled: false },
    live_streaming_config: { rtmp_url: rtmpUrl }
  };

  const data = await realtimeKitRequest({
    env,
    path: "/meetings",
    method: "POST",
    fetchImpl,
    body: {
      title: "Weekday Farbrengen",
      live_stream_on_start: true,
      record_on_start: false,
      recording_config: recordingConfig,
      session_keep_alive_time_in_secs: 60,
      summarize_on_end: false,
      transcribe_on_end: false,
      persist_chat: false
    }
  });
  if (!data?.id) throw new Error("RealtimeKit did not return a meeting ID.");
  return {
    meetingId: data.id,
    recordingEnabled: false,
    recordingStorage: saveRecording ? "mux-master-to-r2" : "none"
  };
}

export async function addRealtimeKitHostParticipant({
  env,
  meetingId,
  broadcastId,
  hardDeadlineAt,
  nowMs = Date.now(),
  fetchImpl = fetch
}) {
  realtimeKitConfig(env);
  if (typeof meetingId !== "string" || !/^[0-9a-f-]{36}$/i.test(meetingId)) {
    throw new Error("RealtimeKit meeting ID is invalid.");
  }
  if (typeof broadcastId !== "string" || !/^[0-9a-f-]{36}$/i.test(broadcastId)) {
    throw new Error("Broadcast ID is invalid.");
  }
  const deadlineMs = new Date(hardDeadlineAt).getTime();
  const expiresMs = deadlineMs + 5 * 60 * 1000;
  if (!Number.isFinite(deadlineMs) || expiresMs <= nowMs || expiresMs - nowMs > 100 * 24 * 60 * 60 * 1000) {
    throw new Error("RealtimeKit host token expiry is invalid.");
  }
  const data = await realtimeKitRequest({
    env,
    path: "/meetings/" + encodeURIComponent(meetingId) + "/participants",
    method: "POST",
    fetchImpl,
    body: {
      name: "Host",
      preset_name: env.REALTIMEKIT_HOST_PRESET || "group_call_host",
      custom_participant_id: broadcastId,
      token: {
        not_before: new Date(nowMs).toISOString(),
        expires_on: new Date(expiresMs).toISOString()
      }
    }
  });
  if (!data?.id || !data?.token) {
    throw new Error("RealtimeKit did not return a host participant token.");
  }
  return {
    participantId: data.id,
    authToken: data.token,
    expiresAt: data.expires_on || new Date(expiresMs).toISOString()
  };
}

/**
 * Refresh an existing host participant token without creating a duplicate
 * participant. The token expires shortly after the broadcast's hard deadline.
 */
export async function refreshRealtimeKitParticipantToken({
  env,
  meetingId,
  participantId,
  hardDeadlineAt,
  nowMs = Date.now(),
  fetchImpl = fetch
}) {
  realtimeKitConfig(env);
  if (typeof meetingId !== "string" || !/^[0-9a-f-]{36}$/i.test(meetingId) ||
      typeof participantId !== "string" || !/^[0-9a-f-]{36}$/i.test(participantId)) {
    throw new Error("RealtimeKit meeting or participant ID is invalid.");
  }
  const deadlineMs = new Date(hardDeadlineAt).getTime();
  const expiresMs = deadlineMs + 5 * 60 * 1000;
  if (!Number.isFinite(deadlineMs) || expiresMs <= nowMs || expiresMs - nowMs > 100 * 24 * 60 * 60 * 1000) {
    throw new Error("RealtimeKit host token expiry is invalid.");
  }
  const data = await realtimeKitRequest({
    env,
    path: "/meetings/" + encodeURIComponent(meetingId) +
      "/participants/" + encodeURIComponent(participantId) + "/token",
    method: "POST",
    fetchImpl,
    body: {
      token: {
        not_before: new Date(nowMs).toISOString(),
        expires_on: new Date(expiresMs).toISOString()
      }
    }
  });
  if (!data?.token) throw new Error("RealtimeKit did not return a refreshed host token.");
  return {
    participantId,
    authToken: data.token,
    expiresAt: data.expires_on || new Date(expiresMs).toISOString()
  };
}

/** Read the persisted meeting state after an ambiguous shutdown response. */
export async function getRealtimeKitMeeting({ env, meetingId, fetchImpl = fetch }) {
  if (typeof meetingId !== "string" || !/^[0-9a-f-]{36}$/i.test(meetingId)) {
    throw new Error("RealtimeKit meeting ID is invalid.");
  }
  return realtimeKitRequest({
    env,
    path: "/meetings/" + encodeURIComponent(meetingId),
    method: "GET",
    fetchImpl
  });
}

/** Delete the host participant, removing active connections and revoking every issued token. */
export async function deleteRealtimeKitParticipant({ env, meetingId, participantId, fetchImpl = fetch }) {
  if (typeof meetingId !== "string" || !/^[0-9a-f-]{36}$/i.test(meetingId) ||
      typeof participantId !== "string" || !/^[0-9a-f-]{36}$/i.test(participantId)) {
    throw new Error("RealtimeKit meeting or participant ID is invalid.");
  }
  return realtimeKitRequest({
    env,
    path: "/meetings/" + encodeURIComponent(meetingId) +
      "/participants/" + encodeURIComponent(participantId),
    method: "DELETE",
    fetchImpl,
    allowNotFound: true
  });
}

/** Setting the meeting INACTIVE removes all active participants and blocks rejoin. */
export async function endRealtimeKitMeeting({ env, meetingId, fetchImpl = fetch }) {
  if (typeof meetingId !== "string" || !/^[0-9a-f-]{36}$/i.test(meetingId)) {
    throw new Error("RealtimeKit meeting ID is invalid.");
  }
  return realtimeKitRequest({
    env,
    path: "/meetings/" + encodeURIComponent(meetingId),
    method: "PATCH",
    fetchImpl,
    body: { status: "INACTIVE" },
    allowNotFound: true
  });
}
