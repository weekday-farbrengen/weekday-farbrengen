import { getMuxLiveStream, getMuxAsset, deleteMuxAsset } from "./providers/mux.js";
import { requestProviderStop } from "./scheduler.js";

const MAX_WEBHOOK_BYTES = 1024 * 1024;
const WEBHOOK_TOLERANCE_SECONDS = 5 * 60;

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index++) {
    mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return mismatch === 0;
}

function signatureParts(header) {
  const result = { timestamp: null, signatures: [] };
  for (const part of String(header || "").split(",")) {
    const separator = part.indexOf("=");
    if (separator < 1) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key === "t") result.timestamp = value;
    if (key === "v1" && /^[a-f0-9]{64}$/i.test(value)) result.signatures.push(value.toLowerCase());
  }
  return result;
}

export async function verifyMuxWebhookSignature({
  rawBody,
  signatureHeader,
  secret,
  nowMs = Date.now(),
  toleranceSeconds = WEBHOOK_TOLERANCE_SECONDS
}) {
  if (typeof secret !== "string" || !secret || typeof rawBody !== "string") return false;
  const parsed = signatureParts(signatureHeader);
  if (!parsed.timestamp || !/^\d{1,12}$/.test(parsed.timestamp) || parsed.signatures.length === 0) return false;
  const timestamp = Number(parsed.timestamp);
  if (!Number.isSafeInteger(timestamp) || Math.abs(Math.floor(nowMs / 1000) - timestamp) > toleranceSeconds) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(parsed.timestamp + "." + rawBody)
  );
  const expected = Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, "0")).join("");
  return parsed.signatures.some(candidate => constantTimeEqual(candidate, expected));
}

function eventTime(event, fallbackIso) {
  const parsed = Date.parse(event?.created_at || "");
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : fallbackIso;
}

async function findBroadcastByMuxStream(env, liveStreamId) {
  return env.DB.prepare(
    "SELECT id,status,started_at,ended_at,max_duration_ms,paid_through_ms,hard_deadline_at,recording_choice," +
    "mux_asset_id,mux_asset_cleanup_status,account_id,recording_media_item_id,recording_import_status," +
    "mux_live_stream_id,mux_last_connected_at,mux_disconnected_at,realtimekit_meeting_id,realtimekit_host_participant_id," +
    "mux_shutdown_status,realtimekit_shutdown_status,realtimekit_host_revocation_status " +
    "FROM live_broadcasts WHERE mux_live_stream_id=?"
  ).bind(liveStreamId).first();
}

async function saveActiveAsset(env, broadcastId, assetId, nowIso) {
  if (!assetId) return;
  await env.DB.prepare(
    "UPDATE live_broadcasts SET mux_asset_id=COALESCE(mux_asset_id,?),updated_at=? WHERE id=?"
  ).bind(assetId, nowIso, broadcastId).run();
}

async function blockActivationForOutstandingBalance({ env, broadcast, event, nowIso, fetchImpl }) {
  // The conditional UPDATE makes the account-balance check and ready->live
  // transition one SQLite write. A host token issued before an older stream
  // ended therefore cannot bypass the account-level balance gate.
  const startedAt = eventTime(event, nowIso);
  const activated = await env.DB.prepare(
    "UPDATE live_broadcasts SET status='live',started_at=COALESCE(started_at,?), " +
    "hard_deadline_at=?,mux_asset_id=COALESCE(mux_asset_id,?),updated_at=? " +
    "WHERE id=? AND status='ready' AND started_at IS NULL AND NOT EXISTS (" +
    "SELECT 1 FROM live_broadcasts prior WHERE prior.account_id=? AND prior.id<>? " +
    "AND prior.started_at IS NOT NULL AND prior.status IN ('ending','ended','failed') " +
    "AND (prior.initial_payment_status!='succeeded' OR prior.final_payment_status!='succeeded'))"
  ).bind(
    startedAt,
    new Date(Date.parse(startedAt) + Number(broadcast.paid_through_ms || broadcast.max_duration_ms)).toISOString(),
    null,
    nowIso,
    broadcast.id,
    broadcast.account_id,
    broadcast.id
  ).run();
  if (activated?.meta?.changes === 1) {
    return { updated: true, status: "live", guardedActivation: true };
  }

  const current = await env.DB.prepare(
    "SELECT status,started_at FROM live_broadcasts WHERE id=? AND account_id=?"
  ).bind(broadcast.id, broadcast.account_id).first();
  if (!current || current.status !== "ready" || current.started_at) return { ignored: true };

  const balance = await env.DB.prepare(
    "SELECT id FROM live_broadcasts WHERE account_id=? AND id<>? AND started_at IS NOT NULL " +
    "AND status IN ('ending','ended','failed') " +
    "AND (initial_payment_status!='succeeded' OR final_payment_status!='succeeded') LIMIT 1"
  ).bind(broadcast.account_id, broadcast.id).first();
  if (!balance) return { ignored: true };

  // Mark as failed before provider shutdown. The existing scheduled
  // unstarted-refund worker owns the idempotent $2.50 refund and will not
  // represent a pending Stripe refund as completed.
  const ending = await env.DB.prepare(
    "UPDATE live_broadcasts SET status='failed',provider_shutdown_status='pending',started_at=NULL,hard_deadline_at=NULL,updated_at=? " +
    "WHERE id=? AND account_id=? AND status='ready' AND started_at IS NULL"
  ).bind(nowIso, broadcast.id, broadcast.account_id).run();
  if (ending?.meta?.changes !== 1) return { ignored: true };

  const shutdown = await requestProviderStop({
    env,
    broadcast: { ...broadcast, status: "ending", started_at: null },
    nowIso,
    fetchImpl
  });
  return {
    updated: true,
    status: "failed",
    activationBlocked: true,
    refundEligible: shutdown.streamStopped,
    providerShutdownFailures: shutdown.failedProviders,
    providerShutdownRetryPending: !shutdown.allProvidersStopped
  };
}

async function handleLiveStreamState({ env, event, nowIso, fetchImpl }) {
  const liveStreamId = event?.data?.id;
  if (typeof liveStreamId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(liveStreamId)) {
    return { ignored: true };
  }
  const broadcast = await findBroadcastByMuxStream(env, liveStreamId);
  if (!broadcast) return { ignored: true };

  if (event.type === "video.live_stream.connected") {
    if (!["ready", "live"].includes(broadcast.status)) {
      if (["ending", "ended", "failed", "cancelled", "expired"].includes(broadcast.status)) {
        const cleanup = await requestProviderStop({
          env,
          broadcast: {
            ...broadcast,
            mux_shutdown_status: broadcast.mux_live_stream_id ? "pending" : "not_required",
            realtimekit_shutdown_status: broadcast.realtimekit_meeting_id ? "pending" : "not_required"
          },
          nowIso,
          fetchImpl,
          forceProviderStop: true
        });
        return { ignored: true, terminal: true, terminalConnectionStopped: cleanup.streamStopped,
          providerShutdownFailures: cleanup.failedProviders };
      }
      return { ignored: true, terminal: true };
    }
    const connectedAt = eventTime(event, nowIso);
    await env.DB.prepare(
      "UPDATE live_broadcasts SET mux_last_connected_at=CASE WHEN mux_last_connected_at IS NULL OR mux_last_connected_at<? THEN ? ELSE mux_last_connected_at END," +
      "mux_disconnected_at=CASE WHEN mux_disconnected_at IS NOT NULL AND mux_disconnected_at<=? THEN NULL ELSE mux_disconnected_at END," +
      "mux_asset_id=COALESCE(mux_asset_id,?),updated_at=? WHERE id=? AND status IN ('ready','live')"
    ).bind(connectedAt, connectedAt, connectedAt, event.data.active_asset_id || null, nowIso, broadcast.id).run();
    return { updated: true, reconnectRecorded: true };
  }

  if (event.type === "video.live_stream.disconnected") {
    if (!["ready", "live", "ending", "ended"].includes(broadcast.status) ||
        (!broadcast.started_at && !broadcast.mux_last_connected_at)) {
      return { ignored: true };
    }
    const disconnectedAt = eventTime(event, nowIso);
    if (Date.parse(disconnectedAt) <= Date.parse(broadcast.started_at)) {
      return { ignored: true, invalidDisconnectTime: true };
    }
    await env.DB.prepare(
      "UPDATE live_broadcasts SET " +
      "mux_disconnected_at=CASE WHEN mux_disconnected_at IS NULL AND (mux_last_connected_at IS NULL OR mux_last_connected_at<=?) THEN ? ELSE mux_disconnected_at END," +
      "ended_at=CASE WHEN status IN ('ending','ended') AND final_payment_ref IS NULL AND final_payment_attempted_at IS NULL " +
      "AND started_at IS NOT NULL AND ? > started_at AND (ended_at IS NULL OR ? < ended_at) " +
      "AND (mux_last_connected_at IS NULL OR mux_last_connected_at<=?) THEN ? ELSE ended_at END," +
      "updated_at=? WHERE id=? AND status IN ('ready','live','ending','ended')"
    ).bind(disconnectedAt, disconnectedAt, disconnectedAt, disconnectedAt, disconnectedAt, disconnectedAt, nowIso, broadcast.id).run();
    return { updated: true, disconnectRecorded: true };
  }

  if (event.type === "video.live_stream.recording") {
    const recordingAt = eventTime(event, nowIso);
    if (broadcast.status === "ready" && !broadcast.started_at) {
      const guarded = await blockActivationForOutstandingBalance({
        env, broadcast, event, nowIso, fetchImpl
      });
      if (guarded.activationBlocked) return guarded;
      if (!guarded.guardedActivation) return guarded;
      if (event.data.active_asset_id) await saveActiveAsset(env, broadcast.id, event.data.active_asset_id, nowIso);
      return { ...guarded, recordingStarted: true };
    }
    if (!["live", "ending", "ended"].includes(broadcast.status) || !broadcast.started_at ||
        Date.parse(recordingAt) >= Date.parse(broadcast.started_at) ||
        (broadcast.ended_at && Date.parse(recordingAt) >= Date.parse(broadcast.ended_at))) {
      return { ignored: true };
    }
    const deadline = new Date(Date.parse(recordingAt) + Number(broadcast.paid_through_ms || broadcast.max_duration_ms)).toISOString();
    const corrected = await env.DB.prepare(
      "UPDATE live_broadcasts SET started_at=?,hard_deadline_at=?,updated_at=? " +
      "WHERE id=? AND status IN ('live','ending','ended') AND started_at=? " +
      "AND final_payment_ref IS NULL AND final_payment_attempted_at IS NULL"
    ).bind(recordingAt, deadline, nowIso, broadcast.id, broadcast.started_at).run();
    return {
      updated: corrected?.meta?.changes === 1,
      recordingStartCorrected: corrected?.meta?.changes === 1,
      startedAt: corrected?.meta?.changes === 1 ? recordingAt : broadcast.started_at
    };
  }

  const liveStream = await getMuxLiveStream({ env, liveStreamId, fetchImpl });
  const providerStatus = String(liveStream?.status || "").toLowerCase();

  if (event.type === "video.live_stream.active") {
    if (providerStatus !== "active") return { ignored: true };
    const activeAt = eventTime(event, nowIso);
    if (["ready", "live"].includes(broadcast.status)) {
      await env.DB.prepare(
        "UPDATE live_broadcasts SET mux_last_connected_at=CASE WHEN mux_last_connected_at IS NULL OR mux_last_connected_at<? THEN ? ELSE mux_last_connected_at END," +
        "mux_disconnected_at=CASE WHEN mux_disconnected_at IS NOT NULL AND mux_disconnected_at<=? THEN NULL ELSE mux_disconnected_at END " +
        "WHERE id=? AND status IN ('ready','live')"
      ).bind(activeAt, activeAt, activeAt, broadcast.id).run();
    }
    if (!["ready", "live"].includes(broadcast.status)) {
      if (!["ending", "ended", "failed", "cancelled", "expired"].includes(broadcast.status)) {
        return { ignored: true };
      }
      // A delayed activation can arrive after shutdown was confirmed. Force a
      // fresh provider stop instead of trusting stale persisted success flags.
      const cleanup = await requestProviderStop({
        env,
        broadcast: {
          ...broadcast,
          mux_shutdown_status: broadcast.mux_live_stream_id ? "pending" : "not_required",
          realtimekit_shutdown_status: broadcast.realtimekit_meeting_id ? "pending" : "not_required"
        },
        nowIso,
        fetchImpl,
        forceProviderStop: true
      });
      return { ignored: true, terminalActivationStopped: cleanup.streamStopped,
        providerShutdownFailures: cleanup.failedProviders };
    }
    if (broadcast.status === "ready" && !broadcast.started_at) {
      const guarded = await blockActivationForOutstandingBalance({
        env, broadcast, event, nowIso, fetchImpl
      });
      if (guarded.activationBlocked) return guarded;
      if (!guarded.guardedActivation) return guarded;
      if (event.data.active_asset_id) await saveActiveAsset(env, broadcast.id, event.data.active_asset_id, nowIso);
      return guarded;
    }
    const startedAt = broadcast.started_at || eventTime(event, nowIso);
    const deadline = new Date(new Date(startedAt).getTime() + Number(broadcast.paid_through_ms || broadcast.max_duration_ms)).toISOString();
    await env.DB.prepare(
      "UPDATE live_broadcasts SET status='live',started_at=COALESCE(started_at,?), " +
      "hard_deadline_at=?,mux_asset_id=COALESCE(mux_asset_id,?),updated_at=? " +
      "WHERE id=? AND status='live'"
    ).bind(startedAt, deadline, event.data.active_asset_id || null, nowIso, broadcast.id).run();
    return { updated: true };
  }

  if (event.type === "video.live_stream.idle" || event.type === "video.live_stream.disabled") {
    if (!["idle", "disabled", "active"].includes(providerStatus)) return { ignored: true };
    if (!["ready", "live", "ending"].includes(broadcast.status)) return { ignored: true };
    // An idle event proves the previous session exhausted its reconnect window.
    // If the same persistent Mux input is already active again, that is a new
    // unapproved segment, not a valid reconnect; never attach its asset to this
    // broadcast and force the providers back to stopped.
    const unexpectedNewSession = providerStatus === "active";
    const assetId = event.data.active_asset_id ||
      (unexpectedNewSession
        ? broadcast.mux_asset_id
        : liveStream?.active_asset_id ||
          (Array.isArray(liveStream?.recent_asset_ids) ? liveStream.recent_asset_ids.at(-1) : null));
    let startedAt = broadcast.started_at;
    if (!startedAt && assetId) {
      const asset = await getMuxAsset({ env, assetId, fetchImpl });
      if (asset?.created_at) {
        const createdMs = typeof asset.created_at === "number"
          ? asset.created_at * 1000
          : Date.parse(asset.created_at);
        if (Number.isFinite(createdMs)) startedAt = new Date(createdMs).toISOString();
      }
    }
    if (!startedAt) {
      await env.DB.prepare(
        "UPDATE live_broadcasts SET status='failed',provider_shutdown_status='pending',updated_at=? " +
        "WHERE id=? AND status IN ('ready','ending') AND started_at IS NULL"
      ).bind(nowIso, broadcast.id).run();
      const cleanup = unexpectedNewSession
        ? await requestProviderStop({
            env,
            broadcast: {
              ...broadcast,
              status: "failed",
              started_at: null,
              mux_shutdown_status: broadcast.mux_live_stream_id ? "pending" : "not_required",
              realtimekit_shutdown_status: broadcast.realtimekit_meeting_id ? "pending" : "not_required"
            },
            nowIso,
            fetchImpl,
            forceProviderStop: true
          })
        : null;
      return {
        updated: true,
        status: "failed",
        awaitingProviderShutdownRetry: true,
        unexpectedNewSessionStopped: unexpectedNewSession ? cleanup?.streamStopped === true : false,
        providerShutdownFailures: cleanup?.failedProviders || 0
      };
    }
    const endedAt = broadcast.mux_disconnected_at || eventTime(event, nowIso);
    if (Date.parse(endedAt) <= Date.parse(startedAt)) {
      return { ignored: true, invalidEndTime: true };
    }
    const nextStatus = broadcast.recording_choice === "none" ? "ended" : "ending";
    const deadline = new Date(new Date(startedAt).getTime() + Number(broadcast.paid_through_ms || broadcast.max_duration_ms)).toISOString();
    await env.DB.prepare(
      "UPDATE live_broadcasts SET status=?,started_at=COALESCE(started_at,?), " +
      "hard_deadline_at=COALESCE(hard_deadline_at,?),ended_at=COALESCE(ended_at,?), " +
      "mux_asset_id=COALESCE(mux_asset_id,?),updated_at=? " +
      "WHERE id=? AND status IN ('ready','live','ending')"
    ).bind(nextStatus, startedAt, deadline, endedAt, assetId, nowIso, broadcast.id).run();
    let lateSessionShutdown = null;
    if (unexpectedNewSession) {
      lateSessionShutdown = await requestProviderStop({
        env,
        broadcast: {
          ...broadcast,
          status: nextStatus,
          started_at: startedAt,
          mux_shutdown_status: broadcast.mux_live_stream_id ? "pending" : "not_required",
          realtimekit_shutdown_status: broadcast.realtimekit_meeting_id ? "pending" : "not_required"
        },
        nowIso,
        fetchImpl,
        forceProviderStop: true
      });
    }
    return {
      updated: true,
      status: nextStatus,
      unexpectedNewSessionStopped: unexpectedNewSession ? lateSessionShutdown?.streamStopped === true : false,
      providerShutdownFailures: lateSessionShutdown?.failedProviders || 0
    };
  }

  return { ignored: true };
}

async function handleCompletedAsset({ env, event, nowIso, fetchImpl }) {
  const assetId = event?.data?.id;
  const liveStreamId = event?.data?.live_stream_id;
  if (typeof assetId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(assetId) ||
      typeof liveStreamId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(liveStreamId)) {
    return { ignored: true };
  }
  const broadcast = await findBroadcastByMuxStream(env, liveStreamId);
  if (!broadcast) return { ignored: true };

  // Terminal broadcasts must never be reopened by delayed or reordered Mux
  // events. The one exception is a failed, never-started setup: its transient
  // asset is deleted without inventing billable runtime.
  if (["ended", "cancelled", "expired"].includes(broadcast.status) ||
      (broadcast.status === "failed" && broadcast.started_at)) {
    if (broadcast.recording_choice === "none" && broadcast.mux_asset_cleanup_status !== "deleted") {
      await deleteMuxAsset({ env, assetId, fetchImpl });
      await env.DB.prepare(
        "UPDATE live_broadcasts SET mux_asset_id=COALESCE(mux_asset_id,?),mux_asset_cleanup_status='deleted',updated_at=? " +
        "WHERE id=? AND status IN ('ended','failed','cancelled','expired')"
      ).bind(assetId, nowIso, broadcast.id).run();
      return { ignored: true, terminal: true, muxAssetDeleted: true };
    }
    return { ignored: true, terminal: true };
  }

  if (broadcast.status === "failed" && !broadcast.started_at) {
    if (broadcast.mux_asset_cleanup_status !== "deleted") {
      await deleteMuxAsset({ env, assetId, fetchImpl });
      await env.DB.prepare(
        "UPDATE live_broadcasts SET mux_asset_id=COALESCE(mux_asset_id,?)," +
        "mux_asset_cleanup_status='deleted',updated_at=? WHERE id=? AND status='failed' AND started_at IS NULL"
      ).bind(assetId, nowIso, broadcast.id).run();
    }
    return { updated: true, unstarted: true, muxAssetDeleted: true };
  }

  let startedAt = broadcast.started_at;
  if (!startedAt) {
    const asset = await getMuxAsset({ env, assetId, fetchImpl });
    const createdValue = asset?.created_at ?? event.data?.created_at;
    const createdMs = typeof createdValue === "number"
      ? (createdValue < 1e12 ? createdValue * 1000 : createdValue)
      : Date.parse(createdValue || "");
    if (Number.isFinite(createdMs)) startedAt = new Date(createdMs).toISOString();
  }
  if (!startedAt) startedAt = eventTime(event, nowIso);
  const deadline = new Date(new Date(startedAt).getTime() + Number(broadcast.paid_through_ms || broadcast.max_duration_ms)).toISOString();
  // Asset completion can lag the actual stream end. It queues the recording
  // but must never establish the billable end timestamp; the signed live-stream
  // idle/disabled event is the authoritative end-time source.
  const nextStatus = "ending";
  if (["ready", "live", "ending", "failed"].includes(broadcast.status)) {
    await env.DB.prepare(
      "UPDATE live_broadcasts SET status=?,started_at=COALESCE(started_at,?), " +
      "hard_deadline_at=COALESCE(hard_deadline_at,?),mux_asset_id=COALESCE(mux_asset_id,?),updated_at=? " +
      "WHERE id=? AND status IN ('ready','live','ending','failed')"
    ).bind(nextStatus, startedAt, deadline, assetId, nowIso, broadcast.id).run();
  } else {
    await saveActiveAsset(env, broadcast.id, assetId, nowIso);
  }

  // Mux creates a transient VOD asset for each live session. Never keep it
  // when the host explicitly chose not to record. When R2 recording was
  // selected, cleanup is deferred until the R2 copy is verified.
  if (broadcast.recording_choice === "none" && broadcast.mux_asset_cleanup_status !== "deleted") {
    await deleteMuxAsset({ env, assetId, fetchImpl });
    await env.DB.prepare(
      "UPDATE live_broadcasts SET mux_asset_cleanup_status='deleted',updated_at=? WHERE id=?"
    ).bind(nowIso, broadcast.id).run();
    return { updated: true, muxAssetDeleted: true };
  }
  if (["private", "public"].includes(broadcast.recording_choice)) {
    await env.DB.prepare(
      "UPDATE live_broadcasts SET recording_import_status='pending',recording_import_lease_until=NULL," +
      "recording_import_error_code=NULL,updated_at=? WHERE id=? AND status='ending' " +
      "AND recording_choice IN ('private','public') AND recording_import_status IN ('not_required','pending','failed')"
    ).bind(nowIso, broadcast.id).run();
    return { updated: true, muxAssetDeleted: false, recordingImportQueued: true };
  }
  return { updated: true, muxAssetDeleted: false };
}


async function handleMasterReady({ env, event, nowIso, fetchImpl }) {
  const assetId = event?.data?.id;
  const liveStreamId = event?.data?.live_stream_id;
  if (typeof assetId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(assetId) ||
      typeof liveStreamId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(liveStreamId)) {
    return { ignored: true };
  }
  const broadcast = await findBroadcastByMuxStream(env, liveStreamId);
  if (!broadcast) return { ignored: true };
  if (broadcast.recording_choice === "none") {
    const cleanup = await handleCompletedAsset({ env, event, nowIso, fetchImpl });
    return { ignored: true, noRecording: true, ...cleanup };
  }
  if (["ended", "cancelled", "expired"].includes(broadcast.status) ||
      (broadcast.status === "failed" && broadcast.started_at)) {
    return { ignored: true, terminal: true, broadcastId: broadcast.id };
  }
  if (broadcast.status === "ended" && broadcast.recording_media_item_id) {
    return { alreadyImported: true, broadcastId: broadcast.id };
  }

  // Ensure the idle/completed transition is recorded before queueing the R2 copy.
  await handleCompletedAsset({ env, event, nowIso, fetchImpl });
  const result = await env.DB.prepare(
    "UPDATE live_broadcasts SET recording_import_status='pending',mux_asset_id=COALESCE(mux_asset_id,?), " +
    "recording_import_lease_until=NULL,recording_import_error_code=NULL,updated_at=? " +
    "WHERE id=? AND status='ending' AND recording_choice IN ('private','public') " +
    "AND recording_import_status IN ('not_required','pending','failed')"
  ).bind(assetId, nowIso, broadcast.id).run();
  return {
    queued: result?.meta?.changes === 1,
    broadcastId: broadcast.id,
    assetId
  };
}

export async function handleMuxWebhookRoute({ request, env, json, fetchImpl = fetch, nowMs = Date.now() }) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/webhooks/mux" || request.method !== "POST") return null;
  if (!env.MUX_WEBHOOK_SECRET) return json({ error: "Mux webhook verification is not configured." }, 503);

  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > MAX_WEBHOOK_BYTES) return json({ error: "Webhook payload is too large." }, 413);
  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_WEBHOOK_BYTES) {
    return json({ error: "Webhook payload is too large." }, 413);
  }
  const valid = await verifyMuxWebhookSignature({
    rawBody,
    signatureHeader: request.headers.get("mux-signature"),
    secret: env.MUX_WEBHOOK_SECRET,
    nowMs
  });
  if (!valid) return json({ error: "Invalid webhook signature." }, 401);

  let event;
  try { event = JSON.parse(rawBody); }
  catch { return json({ error: "Invalid webhook JSON." }, 400); }
  if (!event || typeof event.type !== "string" || !event.data) {
    return json({ error: "Invalid webhook event." }, 400);
  }

  const nowIso = new Date(nowMs).toISOString();
  let result = { ignored: true };
  if (["video.live_stream.connected", "video.live_stream.disconnected", "video.live_stream.recording", "video.live_stream.active", "video.live_stream.idle", "video.live_stream.disabled"].includes(event.type)) {
    result = await handleLiveStreamState({ env, event, nowIso, fetchImpl });
  } else if (event.type === "video.asset.live_stream_completed") {
    result = await handleCompletedAsset({ env, event, nowIso, fetchImpl });
  } else if (event.type === "video.asset.master.ready") {
    result = await handleMasterReady({ env, event, nowIso, fetchImpl });
  }
  return json({ ok: true, eventType: event.type, ...result });
}
