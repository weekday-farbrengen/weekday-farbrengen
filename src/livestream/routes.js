import { SESSION_COOKIE_NAME, hashOpaqueToken } from "../media/foundation.js";
import { validateLivestreamSetup, calculatePaidExtension } from "./security.js";
import { createMuxPlaybackToken } from "./mux-playback.js";
import { refreshRealtimeKitParticipantToken, deleteRealtimeKitParticipant } from "./providers/realtimekit.js";
import { estimateLivestreamRecordingBytes } from "./billing.js";
import { requestProviderStop } from "./scheduler.js";
import { reserveLivestreamStorage, releaseLivestreamStorageReservation } from "./storage.js";
import { createStripeCustomer, createInitialLivestreamPayment, createFinalLivestreamRecoveryPayment, createLivestreamExtensionPayment, retrieveStripePaymentIntent } from "./providers/stripe.js";
import { createMuxLiveStream, deleteMuxLiveStream } from "./providers/mux.js";
import { createRealtimeKitMeeting, addRealtimeKitHostParticipant, endRealtimeKitMeeting } from "./providers/realtimekit.js";
import { applyConfirmedLivestreamExtension } from "./extensions.js";

const MAX_SETUP_BYTES = 8192;
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const BILLING_CONSENT_VERSION = "2026-12-21-v1";

function broadcastProvidersReady(env) {
  return Boolean(
    env.MUX_TOKEN_ID && env.MUX_TOKEN_SECRET &&
    env.REALTIMEKIT_ACCOUNT_ID && env.REALTIMEKIT_APP_ID && env.REALTIMEKIT_API_TOKEN &&
    env.REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED === "true"
  );
}

function paymentAvailability(env) {
  if (!broadcastProvidersReady(env)) {
    return {
      available: false,
      blockedBy: "broadcast_providers_not_integrated",
      message: "Paid checkout is not available until the broadcast providers are configured and the RealtimeKit-to-Mux connection is verified. No payment will be taken."
    };
  }
  if (!/^pk_(test|live)_[A-Za-z0-9]+$/.test(String(env.STRIPE_PUBLISHABLE_KEY || "")) ||
      !/^sk_(test|live)_[A-Za-z0-9]+$/.test(String(env.STRIPE_SECRET_KEY || ""))) {
    return {
      available: false,
      blockedBy: "stripe_not_configured",
      message: "Card checkout is not configured yet. Your draft will not be charged and no broadcast will start."
    };
  }
  return { available: true, blockedBy: null, message: "" };
}

function readCookie(request, name) {
  for (const part of String(request.headers.get("cookie") || "").split(";")) {
    const index = part.indexOf("=");
    if (index >= 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return "";
}

async function readSetup(request) {
  const contentType = String(request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") return { error: 415 };
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > MAX_SETUP_BYTES) return { error: 413 };
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_SETUP_BYTES) return { error: 413 };
  try {
    const data = JSON.parse(raw);
    return data && typeof data === "object" && !Array.isArray(data) ? { data } : { error: 400 };
  } catch {
    return { error: 400 };
  }
}

async function authenticatedAccount(request, env, nowIso) {
  const token = readCookie(request, SESSION_COOKIE_NAME);
  if (!/^[a-f0-9]{64,128}$/i.test(token)) return null;
  const tokenHash = await hashOpaqueToken(token);
  return env.DB.prepare(
    "SELECT a.id,a.email_normalized FROM media_sessions s " +
    "JOIN media_accounts a ON a.id=s.account_id " +
    "WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND a.status='active'"
  ).bind(tokenHash, nowIso).first();
}

async function getOutstandingLivestreamBalance(env, accountId) {
  return env.DB.prepare(
    "SELECT id,status,started_at,initial_payment_cents,initial_payment_status,final_payment_cents," +
    "final_payment_status,final_payment_requires_action,ended_at " +
    "FROM live_broadcasts WHERE account_id=? AND (" +
    "(started_at IS NOT NULL AND status IN ('ending','ended','failed') " +
    "AND (initial_payment_status!='succeeded' OR final_payment_status!='succeeded')) OR " +
    "(started_at IS NULL AND status IN ('failed','expired') AND initial_payment_ref IS NOT NULL " +
    "AND initial_payment_status IN ('succeeded','pending'))" +
    ") ORDER BY COALESCE(ended_at,updated_at) ASC LIMIT 1"
  ).bind(accountId).first();
}

function outstandingBalanceResponse(balance) {
  const unstartedRefundUnresolved = !balance.started_at &&
    ["failed", "expired"].includes(balance.status) &&
    ["succeeded", "pending"].includes(balance.initial_payment_status);
  const initialRefundedAfterStart = balance.initial_payment_status === "refunded" &&
    balance.final_payment_status === "succeeded";
  return {
    error: unstartedRefundUnresolved
      ? "An earlier livestream could not start and its initial $2.50 payment or refund is still unresolved. Wait for the refund to be confirmed or contact support before starting another livestream."
      : initialRefundedAfterStart
        ? "An earlier livestream's $2.50 initial payment was refunded after it started. This balance must be resolved before creating or starting another livestream. Please contact support."
        : "An earlier livestream still has an unpaid balance. Pay or resolve it before creating or starting another livestream.",
    code: "outstanding_livestream_balance",
    outstandingBalance: {
      broadcastId: balance.id,
      paymentStage: unstartedRefundUnresolved ? "initial_refund" : initialRefundedAfterStart ? "initial" : "final_balance",
      amountCents: unstartedRefundUnresolved || initialRefundedAfterStart
        ? Number(balance.initial_payment_cents || 250)
        : Number(balance.final_payment_cents || 0),
      paymentStatus: unstartedRefundUnresolved || initialRefundedAfterStart
        ? balance.initial_payment_status
        : balance.final_payment_status,
      requiresCustomerAction: !unstartedRefundUnresolved && !initialRefundedAfterStart &&
        balance.final_payment_requires_action === 1
    }
  };
}

async function validateCircle(env, setup, email) {
  if (setup.visibility !== "public") return true;
  const circle = await env.DB.prepare(
    "SELECT id FROM circles WHERE id=? AND status='open' AND creator_status='active' " +
    "AND audience='Men' AND lower(trim(host_email))=?"
  ).bind(setup.circleId, email).first();
  return Boolean(circle);
}

async function getRecordingStorageSummary(env, accountId, nowIso) {
  const row = await env.DB.prepare(
    "SELECT COALESCE((SELECT allocated_bytes FROM media_storage_subscriptions WHERE account_id=? AND status IN ('active','trialing','past_due','unpaid','paused','cancel_pending','canceled') ORDER BY created_at DESC LIMIT 1), 2000000000 + COALESCE((SELECT SUM(bytes) FROM media_storage_grants " +
    "WHERE account_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)),0)) AS quota_bytes, " +
    "COALESCE((SELECT SUM(size_bytes) FROM media_items WHERE account_id=? AND status IN ('ready','deleting')),0) AS used_bytes, " +
    "COALESCE((SELECT SUM(reserved_bytes) FROM media_upload_reservations " +
    "WHERE account_id=? AND (status='active' AND (expires_at>? OR cancel_requested_at IS NOT NULL)) ),0) AS upload_reserved_bytes, " +
    "COALESCE((SELECT SUM(reserved_bytes) FROM live_broadcast_storage_reservations " +
    "WHERE account_id=? AND status='active' AND expires_at>? ),0) AS livestream_reserved_bytes"
  ).bind(accountId, accountId, nowIso, accountId, accountId, nowIso, accountId, nowIso).first();
  const quotaBytes = Number(row?.quota_bytes || 2000000000);
  const usedBytes = Number(row?.used_bytes || 0);
  const reservedBytes = Number(row?.upload_reserved_bytes || 0) + Number(row?.livestream_reserved_bytes || 0);
  return {
    quotaBytes,
    usedBytes,
    reservedBytes,
    availableBytes: Math.max(0, quotaBytes - usedBytes - reservedBytes)
  };
}

function setupMatches(row, setup) {
  return row.visibility === setup.visibility &&
    row.circle_id === setup.circleId &&
    row.recording_choice === setup.recordingChoice &&
    row.max_duration_ms === setup.maxDurationMs &&
    row.maximum_charge_cents === setup.maximumChargeCents &&
    (row.scheduled_start_at || null) === (setup.scheduledStartAt || null);
}

function createPrivateLinkToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

function publicDraft(row, env) {
  const availability = paymentAvailability(env);
  return {
    id: row.id,
    visibility: row.visibility,
    circleId: row.circle_id,
    recordingChoice: row.recording_choice,
    status: row.status,
    maxDurationMs: row.max_duration_ms,
    maximumChargeCents: row.maximum_charge_cents,
    createdAt: row.created_at,
    expiresAt: row.draft_expires_at,
    scheduledStartAt: row.scheduled_start_at || null,
    initialPaymentStatus: row.initial_payment_status || "not_started",
    initialPaymentRequiresAction: row.initial_payment_requires_action === 1,
    finalPaymentStatus: row.final_payment_status || "not_started",
    finalPaymentCents: Number(row.final_payment_cents || 0),
    finalPaymentRequiresAction: row.final_payment_requires_action === 1,
    paymentAvailable: availability.available,
    paymentBlockedBy: availability.blockedBy
  };
}

async function reconcilePendingPaymentIntents({ env, broadcast, accountId, nowIso, nowMs, fetchImpl }) {
  const lastReconciledAt = Date.parse(broadcast.last_payment_reconciled_at || "");
  if (Number.isFinite(lastReconciledAt) && nowMs - lastReconciledAt < 15000) return broadcast;
  const cutoff = new Date(nowMs - 15000).toISOString();
  const claimed = await env.DB.prepare(
    "UPDATE live_broadcasts SET last_payment_reconciled_at=? WHERE id=? AND account_id=? " +
    "AND (last_payment_reconciled_at IS NULL OR last_payment_reconciled_at<=?)"
  ).bind(nowIso, broadcast.id, accountId, cutoff).run();
  if (Number(claimed?.meta?.changes || 0) !== 1) return broadcast;

  const stages = [
    {
      stage: "initial", reference: broadcast.initial_payment_ref,
      status: broadcast.initial_payment_status, amount: Number(broadcast.initial_payment_cents),
      statusColumn: "initial_payment_status", actionColumn: "initial_payment_requires_action"
    },
    {
      stage: "final_balance", reference: broadcast.final_payment_ref,
      status: broadcast.final_payment_status, amount: Number(broadcast.final_payment_cents || 0),
      statusColumn: "final_payment_status", actionColumn: "final_payment_requires_action"
    }
  ];
  for (const item of stages) {
    if ((item.status !== "pending" &&
        !(item.status === "failed" && (item.stage === "initial" || broadcast.final_payment_requires_action === 1))) ||
        !item.reference) continue;
    try {
      const intent = await retrieveStripePaymentIntent({ env, paymentIntentId: item.reference, fetchImpl });
      if (intent.customerId !== broadcast.provider_customer_ref ||
          intent.amountCents !== item.amount || intent.currency !== "usd" ||
          intent.metadata?.broadcast_id !== broadcast.id ||
          intent.metadata?.account_id !== accountId ||
          intent.metadata?.payment_stage !== item.stage) {
        console.error("Livestream payment reconciliation found a PaymentIntent identity mismatch", broadcast.id, item.stage);
        continue;
      }
      let nextStatus = "pending", requiresAction = 0;
      if (intent.status === "succeeded") nextStatus = "succeeded";
      else if (intent.status === "processing") nextStatus = "pending";
      else if (intent.status === "requires_action") {
        nextStatus = "pending";
        requiresAction = 1;
      } else if (["requires_payment_method", "requires_confirmation", "canceled"].includes(intent.status)) {
        nextStatus = "failed";
        requiresAction = item.stage === "final_balance" ? 1 : 0;
      } else {
        continue;
      }
      await env.DB.prepare(
        "UPDATE live_broadcasts SET " + item.statusColumn + "=?," + item.actionColumn + "=?,updated_at=? " +
        "WHERE id=? AND account_id=? AND " +
        (item.stage === "initial" ? "initial_payment_ref=?" : "final_payment_ref=?") +
        " AND " + item.statusColumn + " IN ('pending','failed')"
      ).bind(nextStatus, requiresAction, nowIso, broadcast.id, accountId, item.reference).run();
    } catch (error) {
      console.warn("Livestream PaymentIntent reconciliation will retry", broadcast.id, item.stage,
        String(error?.message || "provider lookup failed").slice(0, 120));
    }
  }
  return await env.DB.prepare(
    "SELECT id,status,provider_customer_ref,initial_payment_ref,final_payment_ref,initial_payment_cents,final_payment_cents," +
    "maximum_charge_cents,initial_payment_status,initial_payment_requires_action,final_payment_status,final_payment_requires_action,last_payment_reconciled_at " +
    "FROM live_broadcasts WHERE id=? AND account_id=?"
  ).bind(broadcast.id, accountId).first() || broadcast;
}

/** Authenticated livestream setup and draft endpoints. */
export async function handleLivestreamRoute({ request, env, json, fetchImpl = fetch, nowMs = Date.now() }) {
  const url = new URL(request.url);
  const isPreflight = url.pathname === "/api/livestream/preflight" && request.method === "POST";
  const paymentIntentMatch = url.pathname.match(/^\/api\/livestream\/drafts\/([0-9a-f-]{36})\/payment-intent$/i);
  const isCreatePaymentIntent = Boolean(paymentIntentMatch) && request.method === "POST";
  const isCreateDraft = url.pathname === "/api/livestream/drafts" && request.method === "POST";
  const isListMine = url.pathname === "/api/livestream/mine" && request.method === "GET";
  const isListCircles = url.pathname === "/api/livestream/circles" && request.method === "GET";
  const isListPublic = url.pathname === "/api/livestream/public" && request.method === "GET";
  const isListPublicRecordings = url.pathname === "/api/livestream/public-recordings" && request.method === "GET";
  const publicMatch = url.pathname.match(/^\/api\/livestream\/public\/([0-9a-f-]{36})$/i);
  const isGetPublic = Boolean(publicMatch) && request.method === "GET";
  const isGetPrivate = url.pathname === "/api/livestream/private" && request.method === "GET";
  const cancelMatch = url.pathname.match(/^\/api\/livestream\/drafts\/([0-9a-f-]{36})\/cancel$/i);
  const isCancelDraft = Boolean(cancelMatch) && request.method === "POST";
  const finalPaymentSessionMatch = url.pathname.match(/^\/api\/livestream\/broadcasts\/([0-9a-f-]{36})\/final-payment-session$/i);
  const isGetFinalPaymentSession = Boolean(finalPaymentSessionMatch) && request.method === "GET";
  const finalPaymentRetryMatch = url.pathname.match(/^\/api\/livestream\/broadcasts\/([0-9a-f-]{36})\/final-payment-retry$/i);
  const isRetryFinalPayment = Boolean(finalPaymentRetryMatch) && request.method === "POST";
  const paymentStatusMatch = url.pathname.match(/^\/api\/livestream\/broadcasts\/([0-9a-f-]{36})\/payment-status$/i);
  const isGetPaymentStatus = Boolean(paymentStatusMatch) && request.method === "GET";
  const broadcastStatusMatch = url.pathname.match(/^\/api\/livestream\/broadcasts\/([0-9a-f-]{36})\/status$/i);
  const isGetBroadcastStatus = Boolean(broadcastStatusMatch) && request.method === "GET";
  const hostTokenMatch = url.pathname.match(/^\/api\/livestream\/broadcasts\/([0-9a-f-]{36})\/host-token$/i);
  const isHostToken = Boolean(hostTokenMatch) && request.method === "POST";
  const privateLinkMatch = url.pathname.match(/^\/api\/livestream\/broadcasts\/([0-9a-f-]{36})\/private-link$/i);
  const isCreatePrivateLink = Boolean(privateLinkMatch) && request.method === "POST";
  const startBroadcastMatch = url.pathname.match(/^\/api\/livestream\/broadcasts\/([0-9a-f-]{36})\/start$/i);
  const isStartBroadcast = Boolean(startBroadcastMatch) && request.method === "POST";
  const endBroadcastMatch = url.pathname.match(/^\/api\/livestream\/broadcasts\/([0-9a-f-]{36})\/end$/i);
  const isEndBroadcast = Boolean(endBroadcastMatch) && request.method === "POST";
  const extensionSessionMatch = url.pathname.match(/^\/api\/livestream\/broadcasts\/([0-9a-f-]{36})\/extension-session$/i);
  const isCreateExtensionSession = Boolean(extensionSessionMatch) && request.method === "POST";
  const extensionConfirmMatch = url.pathname.match(/^\/api\/livestream\/broadcasts\/([0-9a-f-]{36})\/extension-confirm$/i);
  const isConfirmExtension = Boolean(extensionConfirmMatch) && request.method === "POST";
  if (!isPreflight && !isCreatePaymentIntent && !isCreateDraft && !isListMine && !isListCircles && !isCancelDraft && !isHostToken && !isCreatePrivateLink && !isEndBroadcast && !isStartBroadcast && !isGetFinalPaymentSession && !isRetryFinalPayment && !isGetPaymentStatus && !isGetBroadcastStatus && !isCreateExtensionSession && !isConfirmExtension &&
      !isListPublic && !isListPublicRecordings && !isGetPublic && !isGetPrivate) return null;

  const now = new Date(nowMs);
  const nowIso = now.toISOString();
  const needsAccount = isPreflight || isCreatePaymentIntent || isCreateDraft || isListMine || isListCircles || isCancelDraft || isHostToken || isCreatePrivateLink || isEndBroadcast || isStartBroadcast || isGetFinalPaymentSession || isRetryFinalPayment || isGetPaymentStatus || isGetBroadcastStatus || isCreateExtensionSession || isConfirmExtension;
  const account = needsAccount ? await authenticatedAccount(request, env, nowIso) : null;

  if (isListPublicRecordings) {
    const { results = [] } = await env.DB.prepare(
      "SELECT b.id,b.recording_media_item_id AS media_item_id,b.started_at,b.ended_at," +
      "mi.display_name,mi.public_view_count,c.id AS circle_id,c.name AS circle_name,c.neighborhood AS circle_neighborhood " +
      "FROM live_broadcasts b " +
      "JOIN media_items mi ON mi.id=b.recording_media_item_id AND mi.account_id=b.account_id " +
      "JOIN circles c ON c.id=b.circle_id " +
      "WHERE b.recording_choice='public' AND b.status='ended' " +
      "AND b.recording_import_status='ready' AND mi.visibility='public' AND mi.status='ready' " +
      "AND c.status='open' AND c.creator_status='active' AND c.audience='Men' " +
      "ORDER BY b.ended_at DESC LIMIT 100"
    ).bind().all();
    return json({
      recordings: results.map(row => ({
        id: row.id,
        mediaItemId: row.media_item_id,
        displayName: row.display_name,
        viewCount: Number(row.public_view_count || 0),
        startedAt: row.started_at,
        endedAt: row.ended_at,
        circle: {
          id: row.circle_id,
          name: row.circle_name,
          neighborhood: row.circle_neighborhood
        }
      }))
    });
  }

  if (isListPublic) {
    const { results = [] } = await env.DB.prepare(
      "SELECT b.id,b.mux_playback_id,b.started_at,b.hard_deadline_at,c.id AS circle_id," +
      "c.name AS circle_name,c.neighborhood AS circle_neighborhood " +
      "FROM live_broadcasts b JOIN circles c ON c.id=b.circle_id " +
      "WHERE b.visibility='public' AND b.status='live' AND b.hard_deadline_at>? " +
      "AND b.mux_playback_policy='public' AND c.status='open' AND c.creator_status='active' " +
      "AND c.audience='Men' ORDER BY b.started_at DESC LIMIT 50"
    ).bind(nowIso).all();
    const { results: upcoming = [] } = await env.DB.prepare(
      "SELECT b.id,b.scheduled_start_at,c.id AS circle_id,c.name AS circle_name," +
      "c.neighborhood AS circle_neighborhood FROM live_broadcasts b " +
      "JOIN circles c ON c.id=b.circle_id WHERE b.visibility='public' " +
      "AND b.status='awaiting_payment' AND b.initial_payment_status='succeeded' " +
      "AND b.scheduled_start_at>? AND b.draft_expires_at>? " +
      "AND c.status='open' AND c.creator_status='active' AND c.audience='Men' " +
      "ORDER BY b.scheduled_start_at ASC LIMIT 50"
    ).bind(nowIso, nowIso).all();
    return json({
      broadcasts: results.map(row => ({
        id: row.id,
        playbackId: row.mux_playback_id,
        startedAt: row.started_at,
        hardDeadlineAt: row.hard_deadline_at,
        circle: { id: row.circle_id, name: row.circle_name, neighborhood: row.circle_neighborhood }
      })),
      upcoming: upcoming.map(row => ({
        id: row.id,
        scheduledStartAt: row.scheduled_start_at,
        circle: { id: row.circle_id, name: row.circle_name, neighborhood: row.circle_neighborhood }
      }))
    });
  }

  if (isGetPublic) {
    const row = await env.DB.prepare(
      "SELECT b.id,b.mux_playback_id,b.started_at,b.hard_deadline_at,c.id AS circle_id," +
      "c.name AS circle_name,c.neighborhood AS circle_neighborhood " +
      "FROM live_broadcasts b JOIN circles c ON c.id=b.circle_id " +
      "WHERE b.id=? AND b.visibility='public' AND b.status='live' AND b.hard_deadline_at>? " +
      "AND b.mux_playback_policy='public' AND c.status='open' AND c.creator_status='active' " +
      "AND c.audience='Men'"
    ).bind(publicMatch[1], nowIso).first();
    if (!row) return json({ error: "This public livestream is not currently available." }, 404);
    return json({
      id: row.id,
      playbackId: row.mux_playback_id,
      startedAt: row.started_at,
      hardDeadlineAt: row.hard_deadline_at,
      circle: { id: row.circle_id, name: row.circle_name, neighborhood: row.circle_neighborhood }
    });
  }

  if (isGetPrivate) {
    const authorization = String(request.headers.get("authorization") || "");
    const privateToken = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
    if (!/^[a-f0-9]{64}$/i.test(privateToken)) {
      return json({ error: "This private livestream link is invalid." }, 400);
    }
    const tokenHash = await hashOpaqueToken(privateToken);
    const row = await env.DB.prepare(
      "SELECT b.id,b.mux_playback_id,b.hard_deadline_at,b.started_at,c.name AS circle_name," +
      "c.neighborhood AS circle_neighborhood " +
      "FROM live_broadcasts b LEFT JOIN circles c ON c.id=b.circle_id " +
      "WHERE b.visibility='private' AND b.status='live' AND b.hard_deadline_at>? " +
      "AND b.mux_playback_policy='signed' AND b.private_link_token_hash=?"
    ).bind(nowIso, tokenHash).first();
    if (!row) return json({ error: "This private livestream link is invalid or no longer active." }, 404);
    if (!env.MUX_SIGNING_KEY_ID || !env.MUX_SIGNING_PRIVATE_KEY) {
      return json({ error: "Private livestream playback is temporarily unavailable." }, 503);
    }
    const expiresAtMs = new Date(row.hard_deadline_at).getTime() + 5 * 60 * 1000;
    let playbackToken;
    try {
      playbackToken = await createMuxPlaybackToken({
        playbackId: row.mux_playback_id,
        keyId: env.MUX_SIGNING_KEY_ID,
        privateKey: env.MUX_SIGNING_PRIVATE_KEY,
        expiresAtMs,
        nowMs: now.getTime()
      });
    } catch {
      return json({ error: "Private livestream playback could not be authorized." }, 503);
    }
    return json({
      id: row.id,
      playbackId: row.mux_playback_id,
      playbackToken,
      expiresAt: new Date(expiresAtMs).toISOString(),
      circle: row.circle_name ? { name: row.circle_name, neighborhood: row.circle_neighborhood } : null
    });
  }


  if (isStartBroadcast) {
    if (!account) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);
    const broadcast = await env.DB.prepare(
      "SELECT id,status,visibility,recording_choice,max_duration_ms,paid_through_ms,draft_expires_at,scheduled_start_at," +
      "initial_payment_status,initial_payment_ref,payment_provider,provider_provisioning_lease_until " +
      "FROM live_broadcasts WHERE id=? AND account_id=?"
    ).bind(startBroadcastMatch[1], account.id).first();
    if (!broadcast) return json({ error: "Livestream draft not found." }, 404);
    if (broadcast.scheduled_start_at && Date.parse(broadcast.scheduled_start_at) > nowMs) {
      return json({
        error: "This broadcast is scheduled for " + new Date(broadcast.scheduled_start_at).toLocaleString("en-US", { timeZone: "UTC", timeZoneName: "short" }) + ". You can prepare the studio at or after that time. No broadcast has started.",
        scheduledStartAt: broadcast.scheduled_start_at
      }, 409);
    }
    if (broadcast.status !== "live") {
      const outstandingBalance = await getOutstandingLivestreamBalance(env, account.id);
      if (outstandingBalance) return json(outstandingBalanceResponse(outstandingBalance), 402);
    }
    if (!broadcastProvidersReady(env)) {
      return json({
        error: "The RealtimeKit-to-Mux streaming connection has not yet been verified for this app. Your payment is safe; no broadcast has started."
      }, 503);
    }

    if (["ready", "live"].includes(broadcast.status)) {
      return json({ ok: true, status: broadcast.status, studioUrl: url.origin + "/livestream-studio.html?broadcast=" + encodeURIComponent(broadcast.id) });
    }
    if (broadcast.status !== "awaiting_payment" || broadcast.initial_payment_status !== "succeeded" ||
        broadcast.payment_provider !== "stripe" || !broadcast.initial_payment_ref) {
      return json({ error: "The initial $2.50 payment must be confirmed before a broadcast can be prepared." }, 409);
    }
    if (!broadcast.draft_expires_at || broadcast.draft_expires_at <= nowIso) {
      await env.DB.prepare(
        "UPDATE live_broadcasts SET status='expired',updated_at=? WHERE id=? AND account_id=? AND status='awaiting_payment'"
      ).bind(nowIso, broadcast.id, account.id).run();
      await releaseLivestreamStorageReservation({ env, accountId: account.id, broadcastId: broadcast.id, nowIso });
      return json({ error: "This livestream draft has expired. Any confirmed upfront payment will be refunded automatically to the original payment method." }, 410);
    }
    const leaseUntil = new Date(nowMs + 5 * 60 * 1000).toISOString();
    const claim = await env.DB.prepare(
      "UPDATE live_broadcasts SET provider_provisioning_lease_until=?," +
      "provider_provisioning_attempts=provider_provisioning_attempts+1,updated_at=? " +
      "WHERE id=? AND account_id=? AND status='awaiting_payment' AND initial_payment_status='succeeded' " +
      "AND mux_live_stream_id IS NULL AND realtimekit_meeting_id IS NULL AND realtimekit_host_participant_id IS NULL " +
      "AND (provider_provisioning_lease_until IS NULL OR provider_provisioning_lease_until<=?)"
    ).bind(leaseUntil, nowIso, broadcast.id, account.id, nowIso).run();
    if (claim?.meta?.changes !== 1) {
      return json({ error: "This broadcast is already being prepared. Refresh your drafts in a moment." }, 409);
    }

    let mux = null, meeting = null, participant = null;
    try {
      const hardDeadlineAt = new Date(nowMs + Number(broadcast.paid_through_ms || 1800000)).toISOString();
      const hostTokenExpiresAt = new Date(nowMs + Number(broadcast.max_duration_ms)).toISOString();
      mux = await createMuxLiveStream({
        env, broadcastId: broadcast.id, visibility: broadcast.visibility,
        maxDurationMs: broadcast.max_duration_ms, fetchImpl
      });
      const muxCheckpoint = await env.DB.prepare(
        "UPDATE live_broadcasts SET mux_live_stream_id=?,updated_at=? WHERE id=? AND account_id=? " +
        "AND status='awaiting_payment' AND provider_provisioning_lease_until=? " +
        "AND (mux_live_stream_id IS NULL OR mux_live_stream_id=?)"
      ).bind(mux.liveStreamId, nowIso, broadcast.id, account.id, leaseUntil, mux.liveStreamId).run();
      if (muxCheckpoint?.meta?.changes !== 1) throw new Error("livestream_mux_checkpoint_conflict");
      meeting = await createRealtimeKitMeeting({
        env, broadcastId: broadcast.id, rtmpUrl: mux.rtmpUrl,
        recordingChoice: broadcast.recording_choice,
        maxDurationMs: broadcast.max_duration_ms, fetchImpl
      });
      const meetingCheckpoint = await env.DB.prepare(
        "UPDATE live_broadcasts SET realtimekit_meeting_id=?,realtimekit_shutdown_status='pending',updated_at=? " +
        "WHERE id=? AND account_id=? AND status='awaiting_payment' AND provider_provisioning_lease_until=? " +
        "AND (realtimekit_meeting_id IS NULL OR realtimekit_meeting_id=?)"
      ).bind(meeting.meetingId, nowIso, broadcast.id, account.id, leaseUntil, meeting.meetingId).run();
      if (meetingCheckpoint?.meta?.changes !== 1) throw new Error("livestream_meeting_checkpoint_conflict");
      participant = await addRealtimeKitHostParticipant({
        env, meetingId: meeting.meetingId, broadcastId: broadcast.id,
        hardDeadlineAt: hostTokenExpiresAt, nowMs, fetchImpl
      });
      const participantCheckpoint = await env.DB.prepare(
        "UPDATE live_broadcasts SET realtimekit_host_participant_id=?,realtimekit_host_revocation_status='pending',updated_at=? " +
        "WHERE id=? AND account_id=? AND status='awaiting_payment' AND provider_provisioning_lease_until=? " +
        "AND (realtimekit_host_participant_id IS NULL OR realtimekit_host_participant_id=?)"
      ).bind(participant.participantId, nowIso, broadcast.id, account.id, leaseUntil, participant.participantId).run();
      if (participantCheckpoint?.meta?.changes !== 1) throw new Error("livestream_participant_checkpoint_conflict");
      const privateToken = broadcast.visibility === "private" ? createPrivateLinkToken() : null;
      const privateTokenHash = privateToken ? await hashOpaqueToken(privateToken) : null;
      const saved = await env.DB.prepare(
        "UPDATE live_broadcasts SET status='ready',realtimekit_meeting_id=?," +
        "realtimekit_host_participant_id=?,realtimekit_host_revocation_status='pending',mux_live_stream_id=?,mux_playback_id=?," +
        "mux_playback_policy=?,hard_deadline_at=?,private_link_token_hash=?," +
        "provider_provisioning_lease_until=NULL,updated_at=? " +
        "WHERE id=? AND account_id=? AND status='awaiting_payment' " +
        "AND initial_payment_status='succeeded' AND provider_provisioning_lease_until=?"
      ).bind(
        meeting.meetingId, participant.participantId, mux.liveStreamId, mux.playbackId,
        mux.playbackPolicy, hardDeadlineAt, privateTokenHash, nowIso,
        broadcast.id, account.id, leaseUntil
      ).run();
      if (saved?.meta?.changes !== 1) {
        throw new Error("livestream_provider_state_persistence_conflict");
      }
      return json({
        ok: true,
        status: "ready",
        broadcastId: broadcast.id,
        studioUrl: url.origin + "/livestream-studio.html?broadcast=" + encodeURIComponent(broadcast.id),
        privateUrl: privateToken ? url.origin + "/livestream-watch.html?private=" + privateToken : null,
        hardDeadlineAt
      }, 201);
    } catch (error) {
      // Persist every provider resource that was created before asking the
      // shared shutdown reconciler to stop it. The refund scheduler will only
      // issue the original $2.50 refund after a provider stop is confirmed.
      const failedState = await env.DB.prepare(
        "UPDATE live_broadcasts SET status='failed',mux_live_stream_id=?,realtimekit_meeting_id=?," +
        "realtimekit_host_participant_id=?,mux_shutdown_status=CASE WHEN ? IS NULL THEN 'not_required' ELSE 'pending' END," +
        "realtimekit_shutdown_status=CASE WHEN ? IS NULL THEN 'not_required' ELSE 'pending' END," +
        "realtimekit_host_revocation_status=CASE WHEN ? IS NULL THEN 'not_required' ELSE 'pending' END," +
        "provider_shutdown_status='pending',provider_provisioning_lease_until=NULL,updated_at=? " +
        "WHERE id=? AND account_id=? AND status='awaiting_payment' AND initial_payment_status='succeeded' " +
        "AND provider_provisioning_lease_until=?"
      ).bind(
        mux?.liveStreamId || null, meeting?.meetingId || null, participant?.participantId || null,
        mux?.liveStreamId || null, meeting?.meetingId || null, participant?.participantId || null,
        nowIso, broadcast.id, account.id, leaseUntil
      ).run();

      if (failedState?.meta?.changes !== 1) {
        // A newer start may already own or have completed the broadcast. Clean
        // only this request's uncommitted provider resources; never refund it.
        if (meeting?.meetingId) {
          let meetingStopped = false;
          try {
            await endRealtimeKitMeeting({ env, meetingId: meeting.meetingId, fetchImpl });
            meetingStopped = true;
          } catch {}
          if (!meetingStopped && participant?.participantId) {
            try {
              await deleteRealtimeKitParticipant({
                env, meetingId: meeting.meetingId, participantId: participant.participantId, fetchImpl
              });
            } catch {}
          }
        }
        if (mux?.liveStreamId) {
          try { await deleteMuxLiveStream({ env, liveStreamId: mux.liveStreamId, fetchImpl }); } catch {}
        }
        console.error("Stale livestream provisioning failure did not change payment state", error?.message || "unknown");
        return json({
          error: "The livestream setup state changed while recovery was running. No refund was initiated by this attempt. Refresh your host page before trying again."
        }, 409);
      }

      let shutdown = { streamStopped: false, status: "retry_pending" };
      try {
        shutdown = await requestProviderStop({
          env,
          broadcast: {
            id: broadcast.id,
            account_id: account.id,
            status: "failed",
            started_at: null,
            mux_live_stream_id: mux?.liveStreamId || null,
            realtimekit_meeting_id: meeting?.meetingId || null,
            realtimekit_host_participant_id: participant?.participantId || null,
            mux_shutdown_status: mux?.liveStreamId ? "pending" : "not_required",
            realtimekit_shutdown_status: meeting?.meetingId ? "pending" : "not_required",
            realtimekit_host_revocation_status: participant?.participantId ? "pending" : "not_required",
            provider_shutdown_status: "pending"
          },
          nowIso,
          fetchImpl
        });
      } catch (shutdownError) {
        console.error("Livestream provisioning cleanup will retry", shutdownError?.message || "provider_shutdown_failed");
      }

      if (shutdown.streamStopped && mux?.liveStreamId) {
        // The confirmed disable is the safety boundary. Deleting the now-
        // disabled input is best-effort resource cleanup, not refund proof.
        try { await deleteMuxLiveStream({ env, liveStreamId: mux.liveStreamId, fetchImpl }); } catch {}
      }

      console.error("Livestream provider provisioning failed", error?.message || "unknown");
      return json({
        error: shutdown.streamStopped
          ? "The broadcast could not be prepared. The initial $2.50 payment is queued for automatic refund after the safety window."
          : "The broadcast could not be prepared. Provider shutdown is still being confirmed; the refund will be issued only after the stream is confirmed stopped."
      }, 502);
    }
  }

  if (isEndBroadcast) {
    if (!account) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);
    const broadcast = await env.DB.prepare(
      "SELECT id,account_id,status,started_at,realtimekit_meeting_id,mux_live_stream_id," +
      "mux_shutdown_status,realtimekit_shutdown_status,realtimekit_host_participant_id,realtimekit_host_revocation_status,ended_at " +
      "FROM live_broadcasts WHERE id=? AND account_id=?"
    ).bind(endBroadcastMatch[1], account.id).first();
    if (!broadcast) return json({ error: "Livestream not found." }, 404);
    if (broadcast.status === "ended") return json({ ok: true, status: "ended" });
    if (!["live", "ending"].includes(broadcast.status)) {
      return json({ error: "Only a live broadcast can be ended from the studio." }, 409);
    }
    const outcome = await requestProviderStop({
      env,
      broadcast,
      nowIso,
      fetchImpl
    });
    return json({
      ok: true,
      status: "ending",
      providerStop: outcome.status,
      message: outcome.streamStopped
        ? (outcome.allProvidersStopped
          ? "The broadcast has stopped. Your selected recording will be processed for your media library."
          : "The broadcast has been cut off. The server is still closing the other provider session in the background; your selected recording will be processed.")
        : "The stream has not yet been confirmed stopped. The server is retrying both provider shutdown requests."
    }, 202);
  }

  if (isCreatePrivateLink) {
    if (!account) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);
    const broadcast = await env.DB.prepare(
      "SELECT id,visibility,status FROM live_broadcasts WHERE id=? AND account_id=?"
    ).bind(privateLinkMatch[1], account.id).first();
    if (!broadcast) return json({ error: "Livestream not found." }, 404);
    if (broadcast.visibility !== "private") {
      return json({ error: "Only a private livestream uses a share link. Public livestreams are listed on the Livestream page." }, 409);
    }
    if (!["ready", "live"].includes(broadcast.status)) {
      return json({ error: "A private share link is available only while the livestream is ready or live." }, 409);
    }
    const privateToken = createPrivateLinkToken();
    const tokenHash = await hashOpaqueToken(privateToken);
    const updated = await env.DB.prepare(
      "UPDATE live_broadcasts SET private_link_token_hash=?,updated_at=? " +
      "WHERE id=? AND account_id=? AND visibility='private' AND status IN ('ready','live')"
    ).bind(tokenHash, nowIso, broadcast.id, account.id).run();
    if (updated?.meta?.changes !== 1) {
      return json({ error: "The private share link could not be refreshed. Please try again." }, 409);
    }
    return json({
      ok: true,
      privateUrl: url.origin + "/livestream-watch.html?private=" + privateToken,
      message: "A new private link is ready. Any previously shared private link has been revoked."
    });
  }




  if (isRetryFinalPayment) {
    if (!account) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);
    if (!/^pk_(test|live)_[A-Za-z0-9]+$/.test(String(env.STRIPE_PUBLISHABLE_KEY || ""))) {
      return json({ error: "Card payment recovery is not configured yet." }, 503);
    }
    const broadcast = await env.DB.prepare(
      "SELECT id,status,started_at,provider_customer_ref,final_payment_ref,final_payment_cents," +
      "maximum_charge_cents,initial_payment_cents,final_payment_status FROM live_broadcasts WHERE id=? AND account_id=?"
    ).bind(finalPaymentRetryMatch[1], account.id).first();
    if (!broadcast) return json({ error: "Livestream not found." }, 404);
    if (!broadcast.started_at || !["ending", "ended", "failed"].includes(broadcast.status) ||
        broadcast.final_payment_status !== "refunded" || !broadcast.final_payment_ref ||
        !broadcast.provider_customer_ref || !Number.isSafeInteger(Number(broadcast.final_payment_cents)) ||
        Number(broadcast.final_payment_cents) < 1) {
      return json({ error: "There is no refunded final balance available for repayment." }, 409);
    }
    const amountCents = Number(broadcast.final_payment_cents);
    const maximumAuthorizedCents = Number(broadcast.maximum_charge_cents) - Number(broadcast.initial_payment_cents);
    if (!Number.isSafeInteger(maximumAuthorizedCents) || maximumAuthorizedCents < amountCents) {
      return json({ error: "The outstanding balance could not be verified against the original billing authorization." }, 409);
    }
    try {
      const payment = await createFinalLivestreamRecoveryPayment({
        env, customerId: broadcast.provider_customer_ref, broadcastId: broadcast.id,
        accountId: account.id, amountCents, maximumAuthorizedCents,
        idempotencyKey: "wf-live-final-repay-" + broadcast.id + "-" + broadcast.final_payment_ref,
        fetchImpl
      });
      const saved = await env.DB.prepare(
        "UPDATE live_broadcasts SET final_payment_ref=?,final_payment_status='pending'," +
        "final_payment_requires_action=1,updated_at=? WHERE id=? AND account_id=? " +
        "AND final_payment_status='refunded' AND final_payment_ref=? AND final_payment_cents=?"
      ).bind(payment.paymentIntentId, nowIso, broadcast.id, account.id, broadcast.final_payment_ref, amountCents).run();
      if (saved?.meta?.changes !== 1) {
        const current = await env.DB.prepare(
          "SELECT final_payment_ref,final_payment_status,final_payment_cents FROM live_broadcasts WHERE id=? AND account_id=?"
        ).bind(broadcast.id, account.id).first();
        if (current?.final_payment_ref !== payment.paymentIntentId || current.final_payment_status !== "pending" ||
            Number(current.final_payment_cents) !== amountCents) {
          return json({ error: "The repayment session changed while it was being prepared. Refresh your livestream page and try again." }, 409);
        }
      }
      return json({ ok: true, paymentIntentId: payment.paymentIntentId, amountCents, status: payment.status });
    } catch {
      return json({ error: "The replacement payment session could not be created. Your outstanding balance remains due; please try again." }, 503);
    }
  }

  if (isGetFinalPaymentSession) {
    if (!account) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);
    if (!/^pk_(test|live)_[A-Za-z0-9]+$/.test(String(env.STRIPE_PUBLISHABLE_KEY || ""))) {
      return json({ error: "Card payment recovery is not configured yet." }, 503);
    }
    const broadcast = await env.DB.prepare(
      "SELECT id,provider_customer_ref,final_payment_ref,final_payment_cents,final_payment_status," +
      "final_payment_requires_action,initial_payment_cents,maximum_charge_cents " +
      "FROM live_broadcasts WHERE id=? AND account_id=?"
    ).bind(finalPaymentSessionMatch[1], account.id).first();
    if (!broadcast) return json({ error: "Livestream not found." }, 404);
    if (broadcast.final_payment_requires_action !== 1 ||
        !["pending", "failed"].includes(broadcast.final_payment_status)) {
      return json({ error: "There is no final payment awaiting customer action." }, 409);
    }
    const amountCents = Number(broadcast.final_payment_cents);
    const maximumAuthorizedCents = Number(broadcast.maximum_charge_cents) - Number(broadcast.initial_payment_cents);
    if (!broadcast.provider_customer_ref || !Number.isSafeInteger(amountCents) || amountCents < 1 ||
        !Number.isSafeInteger(maximumAuthorizedCents) || amountCents > maximumAuthorizedCents) {
      return json({ error: "The outstanding balance is outside the authorized livestream payment limit." }, 409);
    }
    const referenceToReplace = broadcast.final_payment_ref || null;
    let payment = null;
    let reusedExistingPayment = false;
    if (referenceToReplace) {
      try {
        const existingPayment = await retrieveStripePaymentIntent({
          env, paymentIntentId: referenceToReplace, fetchImpl
        });
        if (existingPayment.customerId !== broadcast.provider_customer_ref ||
            existingPayment.amountCents !== amountCents || existingPayment.currency !== "usd" ||
            existingPayment.metadata?.broadcast_id !== broadcast.id ||
            existingPayment.metadata?.account_id !== account.id ||
            existingPayment.metadata?.payment_stage !== "final_balance") {
          return json({ error: "The final payment session could not be verified." }, 409);
        }
        if (existingPayment.status === "succeeded") {
          await env.DB.prepare(
            "UPDATE live_broadcasts SET final_payment_status='succeeded',final_payment_requires_action=0,updated_at=? " +
            "WHERE id=? AND account_id=? AND final_payment_ref=? AND final_payment_status IN ('pending','failed')"
          ).bind(nowIso, broadcast.id, account.id, referenceToReplace).run();
          return json({ ok: true, paymentIntentId: existingPayment.paymentIntentId,
            amountCents, status: "succeeded", publishableKey: env.STRIPE_PUBLISHABLE_KEY });
        }
        if (existingPayment.status === "processing") {
          await env.DB.prepare(
            "UPDATE live_broadcasts SET final_payment_status='pending',final_payment_requires_action=0,updated_at=? " +
            "WHERE id=? AND account_id=? AND final_payment_ref=? AND final_payment_status IN ('pending','failed')"
          ).bind(nowIso, broadcast.id, account.id, referenceToReplace).run();
          return json({ ok: true, paymentIntentId: existingPayment.paymentIntentId,
            amountCents, status: "processing", publishableKey: env.STRIPE_PUBLISHABLE_KEY });
        }
        if (["requires_payment_method", "requires_action", "requires_confirmation"].includes(existingPayment.status)) {
          payment = existingPayment;
          reusedExistingPayment = true;
        } else if (existingPayment.status !== "canceled") {
          return json({ error: "Stripe returned an unexpected final payment state. Refresh your livestream page or contact support." }, 409);
        }
      } catch (error) {
        if (error?.status !== 404) {
          return json({ error: "The existing final payment could not be checked safely. Please retry shortly; no second payment was created." }, 503);
        }
      }
    }
    try {
      if (!payment) {
        payment = await createFinalLivestreamRecoveryPayment({
          env, customerId: broadcast.provider_customer_ref, broadcastId: broadcast.id,
          accountId: account.id, amountCents, maximumAuthorizedCents,
          idempotencyKey: "wf-live-final-recovery-" + broadcast.id + "-" + (referenceToReplace || amountCents),
          fetchImpl
        });
      }
      if (!payment.clientSecret || payment.amountCents !== amountCents) {
        return json({ error: "Stripe did not return a usable final payment session." }, 503);
      }
      const nextStatus = payment.status === "requires_action" ? "pending" :
        reusedExistingPayment && ["requires_payment_method", "requires_confirmation"].includes(payment.status) ? "failed" : "pending";
      const saved = await env.DB.prepare(
        "UPDATE live_broadcasts SET final_payment_ref=?,final_payment_status=?,final_payment_requires_action=1,updated_at=? " +
        "WHERE id=? AND account_id=? AND final_payment_ref IS ? AND final_payment_status IN ('pending','failed') " +
        "AND final_payment_requires_action=1 AND final_payment_cents=?"
      ).bind(payment.paymentIntentId, nextStatus, nowIso, broadcast.id, account.id, referenceToReplace, amountCents).run();
      if (saved?.meta?.changes !== 1) {
        const current = await env.DB.prepare(
          "SELECT final_payment_ref,final_payment_status,final_payment_cents FROM live_broadcasts WHERE id=? AND account_id=?"
        ).bind(broadcast.id, account.id).first();
        if (current?.final_payment_ref !== payment.paymentIntentId ||
            !["pending", "failed"].includes(current.final_payment_status) ||
            Number(current.final_payment_cents) !== amountCents) {
          return json({ error: "The final payment session changed while it was being prepared. Refresh your livestream page and try again." }, 409);
        }
      }
      return json({
        ok: true, paymentIntentId: payment.paymentIntentId, clientSecret: payment.clientSecret,
        publishableKey: env.STRIPE_PUBLISHABLE_KEY, amountCents, status: payment.status,
        needsCard: payment.status !== "requires_action"
      });
    } catch {
      return json({ error: "The final payment session is temporarily unavailable. Your outstanding balance remains due; please retry." }, 503);
    }
  }


  if (isCreateExtensionSession) {
    if (!account) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);
    if (!/^pk_(test|live)_[A-Za-z0-9]+$/.test(String(env.STRIPE_PUBLISHABLE_KEY || "")) ||
        !/^sk_(test|live)_[A-Za-z0-9]+$/.test(String(env.STRIPE_SECRET_KEY || ""))) {
      return json({ error: "Paid livestream extensions are not configured yet." }, 503);
    }
    const parsed = await readSetup(request);
    if (parsed.error) return json({ error: parsed.error === 413 ? "Request too large." : parsed.error === 415 ? "Send JSON." : "Invalid JSON." }, parsed.error);
    const extensionMs = parsed.data?.extensionMs;
    const idempotencyKey = String(parsed.data?.idempotencyKey || "");
    if (parsed.data?.consent !== true) return json({ error: "Explicit consent to the extension charge is required." }, 400);
    if (!Number.isSafeInteger(extensionMs) || extensionMs < 1800000 || extensionMs % 1800000 !== 0 ||
        !/^[A-Za-z0-9._:-]{16,128}$/.test(idempotencyKey)) {
      return json({ error: "Choose an extension in 30-minute increments and provide a unique request key." }, 400);
    }
    const broadcast = await env.DB.prepare(
      "SELECT id,status,started_at,hard_deadline_at,paid_through_ms,max_duration_ms,maximum_charge_cents,provider_customer_ref " +
      "FROM live_broadcasts WHERE id=? AND account_id=?"
    ).bind(extensionSessionMatch[1], account.id).first();
    if (!broadcast) return json({ error: "Livestream not found." }, 404);
    const outstandingBalance = await getOutstandingLivestreamBalance(env, account.id);
    if (outstandingBalance) return json(outstandingBalanceResponse(outstandingBalance), 402);
    if (broadcast.status !== "live" || !broadcast.started_at || Date.parse(broadcast.hard_deadline_at || "") <= nowMs) {
      return json({ error: "Extensions are available only while the broadcast is live and before its current deadline." }, 409);
    }
    if (!broadcast.provider_customer_ref) return json({ error: "The livestream payment customer could not be verified." }, 409);
    let pricing;
    try {
      pricing = calculatePaidExtension({
        paidThroughMs: Number(broadcast.paid_through_ms),
        extensionMs,
        selectedMaxDurationMs: Number(broadcast.max_duration_ms)
      });
    } catch (error) {
      return json({ error: error.message || "That extension exceeds the maximum duration authorized before the broadcast." }, 400);
    }

    let extension = await env.DB.prepare(
      "SELECT id,extension_ms,extension_price_cents,payment_intent_id,status FROM live_broadcast_extensions " +
      "WHERE broadcast_id=? AND account_id=? AND idempotency_key=?"
    ).bind(broadcast.id, account.id, idempotencyKey).first();
    if (!extension) {
      const extensionId = crypto.randomUUID();
      const inserted = await env.DB.prepare(
        "INSERT INTO live_broadcast_extensions(id,broadcast_id,account_id,idempotency_key,extension_ms,extension_price_cents,status,created_at,updated_at) " +
        "SELECT ?,b.id,b.account_id,?,?,?,'pending',?,? FROM live_broadcasts b " +
        "WHERE b.id=? AND b.account_id=? AND b.status='live' AND b.hard_deadline_at>? AND b.max_duration_ms=? " +
        "AND NOT EXISTS(SELECT 1 FROM live_broadcast_extensions e WHERE e.broadcast_id=b.id AND e.status='pending') " +
        "AND b.paid_through_ms+?<=b.max_duration_ms"
      ).bind(extensionId,idempotencyKey,extensionMs,pricing.extensionPriceCents,nowIso,nowIso,
        broadcast.id,account.id,nowIso,broadcast.max_duration_ms,extensionMs).run();
      if (Number(inserted?.meta?.changes || 0) !== 1) {
        const pending = await env.DB.prepare(
          "SELECT id,extension_ms,extension_price_cents,payment_intent_id,status FROM live_broadcast_extensions " +
          "WHERE broadcast_id=? AND account_id=? AND status='pending' ORDER BY created_at DESC LIMIT 1"
        ).bind(broadcast.id, account.id).first();
        if (!pending || Number(pending.extension_ms) !== extensionMs ||
            Number(pending.extension_price_cents) !== pricing.extensionPriceCents) {
          return json({ error: "Another extension payment is pending or the 12-hour maximum would be exceeded. Resume the pending payment or refresh the livestream status." }, 409);
        }
        extension = pending;
      } else {
        extension = { id: extensionId, extension_ms: extensionMs, extension_price_cents: pricing.extensionPriceCents, payment_intent_id: null, status: "pending" };
      }
    } else if (Number(extension.extension_ms) !== extensionMs || Number(extension.extension_price_cents) !== pricing.extensionPriceCents) {
      return json({ error: "That extension request key was already used for different choices." }, 409);
    }
    if (extension.status === "succeeded") return json({ ok: true, extensionId: extension.id, status: "succeeded" });
    if (extension.status !== "pending") return json({ error: "That extension payment is no longer pending. Start a new extension request." }, 409);
    try {
      let payment;
      if (extension.payment_intent_id) {
        payment = await retrieveStripePaymentIntent({ env, paymentIntentId: extension.payment_intent_id, fetchImpl });
        if (payment.customerId !== broadcast.provider_customer_ref ||
            payment.amountCents !== pricing.extensionPriceCents || payment.currency !== "usd" ||
            payment.metadata?.broadcast_id !== broadcast.id || payment.metadata?.account_id !== account.id ||
            payment.metadata?.extension_id !== extension.id || payment.metadata?.payment_stage !== "extension") {
          return json({ error: "The existing extension payment could not be verified." }, 409);
        }
      } else {
        payment = await createLivestreamExtensionPayment({
          env, customerId: broadcast.provider_customer_ref, broadcastId: broadcast.id,
          accountId: account.id, extensionId: extension.id, amountCents: pricing.extensionPriceCents,
          idempotencyKey: "wf-live-extension-" + extension.id, fetchImpl
        });
        const saved = await env.DB.prepare(
          "UPDATE live_broadcast_extensions SET payment_intent_id=?,updated_at=? WHERE id=? AND status='pending' AND payment_intent_id IS NULL"
        ).bind(payment.paymentIntentId, nowIso, extension.id).run();
        if (Number(saved?.meta?.changes || 0) !== 1) {
          const current = await env.DB.prepare("SELECT payment_intent_id FROM live_broadcast_extensions WHERE id=?").bind(extension.id).first();
          if (current?.payment_intent_id !== payment.paymentIntentId) {
            return json({ error: "The extension payment reference could not be saved safely. Refresh and retry the same request." }, 503);
          }
        }
      }
      if (payment.status === "canceled") {
        await env.DB.prepare(
          "UPDATE live_broadcast_extensions SET status='failed',updated_at=? WHERE id=? AND status='pending'"
        ).bind(nowIso, extension.id).run();
        return json({ error: "Stripe canceled this extension payment. Start a new extension request if you still need more time." }, 409);
      }
      if (payment.status === "processing") {
        return json({ ok: true, extensionId: extension.id, status: "processing", message: "Stripe is still processing the extension payment. Do not pay again; the deadline will update after confirmation." }, 202);
      }
      if (!["requires_payment_method","requires_action","requires_confirmation"].includes(payment.status) &&
          payment.status !== "succeeded") {
        return json({ error: "Stripe returned an unexpected extension payment state. Do not pay again; refresh the host page." }, 409);
      }
      if (payment.status === "succeeded") {
        const applied = await applyConfirmedLivestreamExtension({
          env, extensionId: extension.id, broadcastId: broadcast.id, accountId: account.id,
          paymentIntent: payment, nowIso, fetchImpl
        });
        return json({ ok: true, extensionId: extension.id, status: applied.processed ? "succeeded" : "pending", ...applied });
      }
      return json({
        ok: true, extensionId: extension.id, paymentIntentId: payment.paymentIntentId,
        clientSecret: payment.clientSecret, publishableKey: env.STRIPE_PUBLISHABLE_KEY,
        amountCents: pricing.extensionPriceCents, extensionMs, status: payment.status
      });
    } catch {
      return json({ error: "The extension payment session could not be prepared. Your broadcast deadline has not changed; retry the same extension request." }, 503);
    }
  }

  if (isConfirmExtension) {
    if (!account) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);
    const parsed = await readSetup(request);
    if (parsed.error) return json({ error: parsed.error === 413 ? "Request too large." : parsed.error === 415 ? "Send JSON." : "Invalid JSON." }, parsed.error);
    const extensionId = String(parsed.data?.extensionId || "");
    if (!/^[0-9a-f-]{36}$/i.test(extensionId)) return json({ error: "A valid extension reference is required." }, 400);
    const extension = await env.DB.prepare(
      "SELECT payment_intent_id FROM live_broadcast_extensions WHERE id=? AND broadcast_id=? AND account_id=?"
    ).bind(extensionId, extensionConfirmMatch[1], account.id).first();
    if (!extension?.payment_intent_id) return json({ error: "The extension payment has not been prepared." }, 404);
    try {
      const payment = await retrieveStripePaymentIntent({ env, paymentIntentId: extension.payment_intent_id, fetchImpl });
      const result = await applyConfirmedLivestreamExtension({
        env, extensionId, broadcastId: extensionConfirmMatch[1], accountId: account.id,
        paymentIntent: payment, nowIso, fetchImpl
      });
      if (result.retry) return json({ error: "Stripe confirmed the extension payment, but the livestream deadline update is still being reconciled. Refresh shortly; do not pay again." }, 503);
      if (result.refunded) return json({ error: "The broadcast reached its previous deadline before the extension was applied. The extension payment has been refunded." }, 409);
      if (result.pending) return json({ error: "Stripe has not confirmed the extension payment yet. Do not pay again; refresh shortly." }, 409);
      if (!result.processed) return json({ error: "The extension could not be applied safely. Contact support before making another payment." }, 409);
      return json({ ok: true, extensionId, status: "succeeded", hardDeadlineAt: result.hardDeadlineAt });
    } catch {
      return json({ error: "The extension payment could not be verified. Do not pay again; refresh the livestream status and retry." }, 503);
    }
  }

  if (isGetPaymentStatus) {
    if (!account) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);
    let payment = await env.DB.prepare(
      "SELECT id,status,provider_customer_ref,initial_payment_ref,final_payment_ref,initial_payment_cents,final_payment_cents," +
      "maximum_charge_cents,initial_payment_status,initial_payment_requires_action,final_payment_status,final_payment_requires_action,last_payment_reconciled_at " +
      "FROM live_broadcasts WHERE id=? AND account_id=?"
    ).bind(paymentStatusMatch[1], account.id).first();
    if (!payment) return json({ error: "Livestream draft not found." }, 404);
    if ((["pending", "failed"].includes(payment.initial_payment_status) && payment.initial_payment_ref) ||
        (["pending", "failed"].includes(payment.final_payment_status) && payment.final_payment_requires_action === 1 && payment.final_payment_ref)) {
      payment = await reconcilePendingPaymentIntents({ env, broadcast: payment, accountId: account.id, nowIso, nowMs, fetchImpl });
    }
    return json({
      id: payment.id, status: payment.status,
      initialPaymentStatus: payment.initial_payment_status,
      initialPaymentRequiresAction: payment.initial_payment_requires_action === 1,
      finalPaymentStatus: payment.final_payment_status,
      finalPaymentRequiresAction: payment.final_payment_requires_action === 1,
      initialPaymentCents: Number(payment.initial_payment_cents),
      maximumChargeCents: Number(payment.maximum_charge_cents),
      publishableKey: env.STRIPE_PUBLISHABLE_KEY || null,
      canStart: false
    });
  }

  if (isGetBroadcastStatus) {
    if (!account) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);
    const broadcast = await env.DB.prepare(
      "SELECT id,status,visibility,started_at,hard_deadline_at,ended_at,recording_choice,recording_import_status " +
      "FROM live_broadcasts WHERE id=? AND account_id=?"
    ).bind(broadcastStatusMatch[1], account.id).first();
    if (!broadcast) return json({ error: "Livestream not found." }, 404);
    return json({
      id: broadcast.id,
      status: broadcast.status,
      visibility: broadcast.visibility,
      startedAt: broadcast.started_at,
      hardDeadlineAt: broadcast.hard_deadline_at,
      endedAt: broadcast.ended_at,
      recordingChoice: broadcast.recording_choice,
      recordingImportStatus: broadcast.recording_import_status
    });
  }

  if (isHostToken) {
    if (!account) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);
    const broadcast = await env.DB.prepare(
      "SELECT id,status,visibility,realtimekit_meeting_id,realtimekit_host_participant_id,hard_deadline_at,started_at,max_duration_ms " +
      "FROM live_broadcasts WHERE id=? AND account_id=?"
    ).bind(hostTokenMatch[1], account.id).first();
    if (!broadcast) return json({ error: "Livestream not found." }, 404);
    if (broadcast.status !== "live") {
      const outstandingBalance = await getOutstandingLivestreamBalance(env, account.id);
      if (outstandingBalance) return json(outstandingBalanceResponse(outstandingBalance), 402);
    }
    if (!["ready", "live"].includes(broadcast.status) || !broadcast.realtimekit_meeting_id ||
        !broadcast.realtimekit_host_participant_id || !broadcast.hard_deadline_at) {
      return json({ error: "This livestream is not ready for its host to join." }, 409);
    }
    if (Date.parse(broadcast.hard_deadline_at) <= nowMs) {
      return json({ error: "The maximum broadcast duration has been reached." }, 410);
    }
    if (!env.REALTIMEKIT_ACCOUNT_ID || !env.REALTIMEKIT_APP_ID || !env.REALTIMEKIT_API_TOKEN) {
      return json({ error: "The livestream provider is not configured." }, 503);
    }
    try {
      const startedAtMs = Date.parse(broadcast.started_at || "");
      const hostTokenExpiresAt = new Date((Number.isFinite(startedAtMs) ? startedAtMs : nowMs) + Number(broadcast.max_duration_ms)).toISOString();
      const participant = await refreshRealtimeKitParticipantToken({
        env,
        meetingId: broadcast.realtimekit_meeting_id,
        participantId: broadcast.realtimekit_host_participant_id,
        hardDeadlineAt: hostTokenExpiresAt,
        nowMs,
        fetchImpl
      });
      // Re-read after the provider call. If shutdown won the race while a
      // refresh was in flight, revoke the participant again before returning
      // no token to the browser.
      const current = await env.DB.prepare(
        "SELECT status,realtimekit_meeting_id,realtimekit_host_participant_id FROM live_broadcasts WHERE id=? AND account_id=?"
      ).bind(broadcast.id, account.id).first();
      if (!current || !["ready", "live"].includes(current.status) ||
          current.realtimekit_meeting_id !== broadcast.realtimekit_meeting_id ||
          current.realtimekit_host_participant_id !== broadcast.realtimekit_host_participant_id) {
        try {
          await deleteRealtimeKitParticipant({
            env,
            meetingId: broadcast.realtimekit_meeting_id,
            participantId: broadcast.realtimekit_host_participant_id,
            fetchImpl
          });
        } catch {}
        return json({ error: "This livestream is ending or no longer accepts host connections." }, 409);
      }
      return json({
        ok: true,
        broadcastId: broadcast.id,
        visibility: broadcast.visibility,
        authToken: participant.authToken,
        expiresAt: participant.expiresAt,
        hardDeadlineAt: broadcast.hard_deadline_at
      });
    } catch {
      return json({ error: "A secure host session could not be created. Please try again." }, 503);
    }
  }



  if (isCreatePaymentIntent) {
    if (!account) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);
    const outstandingBalance = await getOutstandingLivestreamBalance(env, account.id);
    if (outstandingBalance) return json(outstandingBalanceResponse(outstandingBalance), 402);
    const idempotencyKey = String(request.headers.get("idempotency-key") || "").trim();
    if (!/^[A-Za-z0-9._:-]{16,128}$/.test(idempotencyKey)) {
      return json({ error: "A unique payment request key is required." }, 400);
    }
    const broadcast = await env.DB.prepare(
      "SELECT id,status,draft_expires_at,provider_customer_ref,initial_payment_ref," +
      "initial_payment_status,initial_payment_cents,maximum_charge_cents " +
      "FROM live_broadcasts WHERE id=? AND account_id=?"
    ).bind(paymentIntentMatch[1], account.id).first();
    if (!broadcast) return json({ error: "Livestream draft not found." }, 404);
    if (!["draft", "awaiting_payment"].includes(broadcast.status) || broadcast.draft_expires_at <= nowIso) {
      return json({ error: "This draft is expired or is no longer available for payment." }, 409);
    }
    const availability = paymentAvailability(env);
    if (!availability.available) {
      return json({ error: availability.message, blockedBy: availability.blockedBy }, 503);
    }
    if (broadcast.initial_payment_status === "succeeded") {
      return json({ error: "The initial payment has already succeeded for this draft." }, 409);
    }
    if (broadcast.initial_payment_status === "refunded") {
      return json({ error: "The initial payment was refunded. Create a new livestream draft to pay again." }, 409);
    }
    let customerId = broadcast.provider_customer_ref;
    try {
      const savedCustomer = await env.DB.prepare(
        "SELECT provider_customer_ref FROM live_billing_customers WHERE account_id=? AND provider='stripe'"
      ).bind(account.id).first();
      if (savedCustomer?.provider_customer_ref) customerId = savedCustomer.provider_customer_ref;
      if (!customerId) {
        const customer = await createStripeCustomer({
          env, accountId: account.id, email: account.email_normalized,
          idempotencyKey: "wf-customer-" + account.id, fetchImpl
        });
        customerId = customer.customerId;
      }
      await env.DB.prepare(
        "INSERT OR IGNORE INTO live_billing_customers (account_id,provider,provider_customer_ref,created_at,updated_at) " +
        "VALUES (?,'stripe',?,?,?)"
      ).bind(account.id, customerId, nowIso, nowIso).run();
      const canonicalCustomer = await env.DB.prepare(
        "SELECT provider_customer_ref FROM live_billing_customers WHERE account_id=? AND provider='stripe'"
      ).bind(account.id).first();
      if (!canonicalCustomer?.provider_customer_ref) {
        return json({ error: "The secure payment customer could not be saved. Please try again." }, 503);
      }
      customerId = canonicalCustomer.provider_customer_ref;
      const customerSaved = await env.DB.prepare(
        "UPDATE live_broadcasts SET payment_provider='stripe',provider_customer_ref=?,updated_at=? " +
        "WHERE id=? AND account_id=? AND status IN ('draft','awaiting_payment')"
      ).bind(customerId, nowIso, broadcast.id, account.id).run();
      if (customerSaved?.meta?.changes !== 1) {
        return json({ error: "The draft changed before its payment customer could be saved. Refresh your drafts." }, 409);
      }
      let payment = null;
      let reusedExistingPayment = false;
      let replacementForReference = broadcast.initial_payment_ref || null;
      if (broadcast.initial_payment_ref) {
        try {
          const existingPayment = await retrieveStripePaymentIntent({
            env, paymentIntentId: broadcast.initial_payment_ref, fetchImpl
          });
          if (existingPayment.customerId !== customerId || existingPayment.amountCents !== Number(broadcast.initial_payment_cents) ||
              existingPayment.currency !== "usd" || existingPayment.metadata?.broadcast_id !== broadcast.id ||
              existingPayment.metadata?.account_id !== account.id || existingPayment.metadata?.payment_stage !== "initial") {
            return json({ error: "The saved initial payment could not be verified against this livestream." }, 409);
          }
          if (existingPayment.status === "succeeded") {
            await env.DB.prepare(
              "UPDATE live_broadcasts SET initial_payment_status='succeeded',initial_payment_requires_action=0,updated_at=? " +
              "WHERE id=? AND account_id=? AND initial_payment_ref=? AND initial_payment_status<>'refunded'"
            ).bind(nowIso, broadcast.id, account.id, broadcast.initial_payment_ref).run();
            return json({ error: "The initial payment has already succeeded for this draft." }, 409);
          }
          if (existingPayment.status === "processing") {
            await env.DB.prepare(
              "UPDATE live_broadcasts SET initial_payment_status='pending',initial_payment_requires_action=0,updated_at=? " +
              "WHERE id=? AND account_id=? AND initial_payment_ref=? AND initial_payment_status<>'refunded'"
            ).bind(nowIso, broadcast.id, account.id, broadcast.initial_payment_ref).run();
            return json({ error: "Stripe is still processing the initial payment. Do not submit another payment; refresh the draft shortly." }, 409);
          }
          if (["requires_action", "requires_payment_method", "requires_confirmation"].includes(existingPayment.status)) {
            payment = existingPayment;
            reusedExistingPayment = true;
          } else if (existingPayment.status !== "canceled") {
            return json({ error: "Stripe returned an unexpected initial payment state. Refresh the draft or contact support." }, 409);
          }
        } catch (error) {
          if (error?.status !== 404) {
            return json({ error: "The existing initial payment could not be checked safely. Please retry shortly; no second payment was created." }, 503);
          }
        }
      }
      if (!payment) {
        payment = await createInitialLivestreamPayment({
          env, customerId, broadcastId: broadcast.id, accountId: account.id,
          idempotencyKey: replacementForReference
            ? "wf-live-initial-retry-" + broadcast.id + "-" + replacementForReference
            : "wf-live-initial-" + broadcast.id,
          fetchImpl
        });
      }
      const nextPaymentStatus = payment.status === "requires_action" ? "pending" :
        reusedExistingPayment && ["requires_payment_method", "requires_confirmation"].includes(payment.status) ? "failed" : "pending";
      const requiresAction = payment.status === "requires_action" ? 1 : 0;
      if (!payment.clientSecret || payment.amountCents !== Number(broadcast.initial_payment_cents)) {
        return json({ error: "Stripe did not return a usable initial payment session." }, 503);
      }
      const updated = await env.DB.prepare(
        "UPDATE live_broadcasts SET status='awaiting_payment',payment_provider='stripe'," +
        "provider_customer_ref=?,initial_payment_ref=?,initial_payment_status=?,initial_payment_requires_action=?,updated_at=? " +
        "WHERE id=? AND account_id=? AND status IN ('draft','awaiting_payment') " +
        "AND initial_payment_ref IS ? AND initial_payment_status NOT IN ('succeeded','refunded')"
      ).bind(customerId, payment.paymentIntentId, nextPaymentStatus, requiresAction, nowIso,
        broadcast.id, account.id, replacementForReference).run();
      if (updated?.meta?.changes !== 1) {
        const current = await env.DB.prepare(
          "SELECT initial_payment_ref,initial_payment_status FROM live_broadcasts WHERE id=? AND account_id=?"
        ).bind(broadcast.id, account.id).first();
        if (current?.initial_payment_ref !== payment.paymentIntentId ||
            !["pending", "failed"].includes(current.initial_payment_status)) {
          return json({ error: "The draft changed while payment was being prepared. Refresh your drafts." }, 409);
        }
      }
      return json({
        ok: true, broadcastId: broadcast.id, paymentIntentId: payment.paymentIntentId,
        clientSecret: payment.clientSecret, publishableKey: env.STRIPE_PUBLISHABLE_KEY,
        amountCents: payment.amountCents, status: payment.status,
        maximumChargeCents: Number(broadcast.maximum_charge_cents)
      });
    } catch (error) {
      console.error("Livestream Stripe payment setup failed", error?.code || error?.message || "unknown");
      return json({ error: "The initial card payment could not be prepared. No broadcast has started. Please try again." }, 502);
    }
  }

  if (isPreflight) {
    const parsed = await readSetup(request);
    if (parsed.error) {
      const status = parsed.error;
      return json({ error: status === 415 ? "Send this request as JSON." : status === 413 ? "Livestream setup is too large." : "Invalid livestream setup." }, status);
    }
    if (!account) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);
    const outstandingBalance = await getOutstandingLivestreamBalance(env, account.id);
    if (outstandingBalance) return json(outstandingBalanceResponse(outstandingBalance), 402);
    const setup = validateLivestreamSetup(parsed.data, { nowMs });
    if (!setup.valid) return json({ error: setup.error, maximumChargeCents: setup.maximumChargeCents ?? null }, 400);
    if (!await validateCircle(env, setup, account.email_normalized)) {
      return json({ error: "Choose an active circle that belongs to your Weekday Farbrengen account." }, 404);
    }
    const estimatedRecordingBytes = setup.recordingChoice === "none"
      ? 0
      : estimateLivestreamRecordingBytes(setup.maxDurationMs);
    const recordingStorage = setup.recordingChoice === "none"
      ? null
      : await getRecordingStorageSummary(env, account.id, nowIso);
    if (recordingStorage && recordingStorage.availableBytes < estimatedRecordingBytes) {
      return json({
        error: "There is no available hosted media storage for the selected maximum duration. Request another 2 GB from your media account or choose a shorter maximum duration.",
        recordingStorage,
        estimatedRecordingBytes,
        shortfallBytes: estimatedRecordingBytes - recordingStorage.availableBytes
      }, 409);
    }
    return json({
      ok: true,
      preflightOnly: true,
      canStart: false,
      blockedBy: paymentAvailability(env).blockedBy,
      paymentAvailable: paymentAvailability(env).available,
      account: { email: account.email_normalized },
      setup: {
        visibility: setup.visibility,
        circleId: setup.circleId,
        recordingChoice: setup.recordingChoice,
        maxDurationMs: setup.maxDurationMs,
        scheduledStartAt: setup.scheduledStartAt
      },
      recordingStorage,
      estimatedRecordingBytes,
      quote: {
        initialPaymentCents: setup.initialPaymentCents,
        maximumAuthorizedChargeCents: setup.maximumChargeCents,
        intervalPriceCents: setup.intervalPriceCents,
        intervalMinutes: 30
      },
      message: paymentAvailability(env).available
        ? "Your choices are valid. Save the setup as a draft. This preflight does not charge your card; payment is collected only after you choose to continue to checkout."
        : "Your choices are valid. You can review this setup, but cannot save a draft or start a broadcast until paid checkout and the required providers are verified. No payment will be taken."
    }, 200);
  }

  if (isCreateDraft) {
    const parsed = await readSetup(request);
    if (parsed.error) {
      const status = parsed.error;
      return json({ error: status === 415 ? "Send this request as JSON." : status === 413 ? "Livestream setup is too large." : "Invalid livestream setup." }, status);
    }
    if (!account) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);
    const outstandingBalance = await getOutstandingLivestreamBalance(env, account.id);
    if (outstandingBalance) return json(outstandingBalanceResponse(outstandingBalance), 402);

    const idempotencyKey = String(request.headers.get("idempotency-key") || "").trim();
    if (!/^[A-Za-z0-9._:-]{16,128}$/.test(idempotencyKey)) {
      return json({ error: "A unique idempotency key of 16–128 safe characters is required." }, 400);
    }

    const availability = paymentAvailability(env);
    if (!availability.available) {
      return json({
        error: availability.message,
        blockedBy: availability.blockedBy,
        paymentAvailable: false
      }, 503);
    }

    const setup = validateLivestreamSetup(parsed.data, { nowMs });
    if (!setup.valid) return json({ error: setup.error, maximumChargeCents: setup.maximumChargeCents ?? null }, 400);
    if (!await validateCircle(env, setup, account.email_normalized)) {
      return json({ error: "Choose an active circle that belongs to your Weekday Farbrengen account." }, 404);
    }
    const estimatedRecordingBytes = setup.recordingChoice === "none"
      ? 0
      : estimateLivestreamRecordingBytes(setup.maxDurationMs);
    const existingDraftForKey = await env.DB.prepare(
      "SELECT id,status,draft_expires_at FROM live_broadcasts WHERE account_id=? AND idempotency_key=?"
    ).bind(account.id, idempotencyKey).first();
    const existingReservation = existingDraftForKey
      ? await env.DB.prepare(
          "SELECT reserved_bytes,status,expires_at FROM live_broadcast_storage_reservations WHERE broadcast_id=? AND account_id=?"
        ).bind(existingDraftForKey.id, account.id).first()
      : null;
    const recordingStorage = setup.recordingChoice === "none"
      ? null
      : await getRecordingStorageSummary(env, account.id, nowIso);
    const reusableReservationBytes = existingReservation?.status === "active" && existingReservation.expires_at > nowIso
      ? Number(existingReservation.reserved_bytes || 0)
      : 0;
    if (recordingStorage && recordingStorage.availableBytes + reusableReservationBytes < estimatedRecordingBytes) {
      return json({
        error: "The selected maximum duration needs more recording space than is currently available. Request another 2 GB from your media account or choose a shorter maximum duration.",
        recordingStorage,
        estimatedRecordingBytes,
        shortfallBytes: estimatedRecordingBytes - recordingStorage.availableBytes - reusableReservationBytes
      }, 409);
    }

    const activeDraftCount = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM live_broadcasts WHERE account_id=? AND status='draft' AND draft_expires_at>?"
    ).bind(account.id, nowIso).first();
    if (Number(activeDraftCount?.count || 0) >= 5) {
      return json({ error: "You can have up to five unexpired livestream drafts at a time. Cancel an old draft before creating another." }, 429);
    }

    const createdAt = new Date();
    const createdIso = createdAt.toISOString();
    const expiresIso = setup.scheduledStartAt
      ? new Date(Date.parse(setup.scheduledStartAt) + 2 * 60 * 60 * 1000).toISOString()
      : new Date(createdAt.getTime() + DRAFT_TTL_MS).toISOString();
    const id = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO live_broadcasts (" +
      "id,account_id,circle_id,visibility,recording_choice,status,idempotency_key,draft_expires_at,scheduled_start_at," +
      "max_duration_ms,initial_payment_cents,maximum_charge_cents,billing_consent_version," +
      "billing_consent_at,created_at,updated_at" +
      ") VALUES (?,?,?,?,?,'draft',?,?,?,?,?,?,?,?,?,?) " +
      "ON CONFLICT(account_id,idempotency_key) DO NOTHING"
    ).bind(
      id, account.id, setup.circleId, setup.visibility, setup.recordingChoice,
      idempotencyKey, expiresIso, setup.scheduledStartAt, setup.maxDurationMs, setup.initialPaymentCents,
      setup.maximumChargeCents, BILLING_CONSENT_VERSION, createdIso, createdIso, createdIso
    ).run();

    const existing = await env.DB.prepare(
      "SELECT id,visibility,circle_id,recording_choice,status,max_duration_ms,maximum_charge_cents," +
      "created_at,draft_expires_at,scheduled_start_at FROM live_broadcasts WHERE account_id=? AND idempotency_key=?"
    ).bind(account.id, idempotencyKey).first();
    if (!existing) return json({ error: "The livestream draft could not be saved. Please try again." }, 500);
    if (!setupMatches(existing, setup)) {
      return json({ error: "This idempotency key was already used for a different setup. Refresh the form and try again." }, 409);
    }
    if (existing.status !== "draft" || existing.draft_expires_at <= createdIso) {
      return json({ error: "This draft has expired or is no longer editable. Create a new draft." }, 410);
    }
    if (estimatedRecordingBytes > 0) {
      const reservation = await reserveLivestreamStorage({
        env,
        accountId: account.id,
        broadcastId: existing.id,
        reservedBytes: estimatedRecordingBytes,
        expiresAt: existing.draft_expires_at,
        nowIso: createdIso
      });
      if (!reservation.ok) {
        if (reservation.reason === "insufficient_storage_or_broadcast_not_reservable") {
          await env.DB.prepare(
            "UPDATE live_broadcasts SET status='cancelled',updated_at=? WHERE id=? AND account_id=? AND status='draft'"
          ).bind(createdIso, existing.id, account.id).run();
          return json({
            error: "Recording storage could not be reserved safely. Request another 2 GB from your media account or choose a shorter maximum duration.",
            recordingStorage,
            estimatedRecordingBytes
          }, 409);
        }
        return json({ error: "A different storage reservation already exists for this draft. Cancel it and create a new draft." }, 409);
      }
    }
    const hasReusableReservation = existingReservation?.status === "active" && existingReservation.expires_at > createdIso;
    const recordingStorageAfter = recordingStorage && estimatedRecordingBytes > 0
      ? {
          ...recordingStorage,
          reservedBytes: recordingStorage.reservedBytes + (hasReusableReservation ? 0 : estimatedRecordingBytes),
          availableBytes: Math.max(0, recordingStorage.availableBytes - (hasReusableReservation ? 0 : estimatedRecordingBytes))
        }
      : recordingStorage;
    return json({
      ok: true,
      created: existing.id === id,
      draft: publicDraft(existing, env),
      paymentAvailable: paymentAvailability(env).available,
      paymentBlockedBy: paymentAvailability(env).blockedBy,
      recordingStorage: recordingStorageAfter,
      estimatedRecordingBytes,
      canStart: false,
      message: !paymentAvailability(env).available
        ? "Your setup is saved as a draft. It has not been charged and no broadcast has started. Paid checkout is not available yet; no payment will be taken until the required providers and payment configuration are verified."
        : setup.scheduledStartAt
          ? "Your scheduled setup is saved until two hours after the selected start time. It has not been charged and no broadcast has started. Complete the initial $2.50 payment before the scheduled start; the public event appears only after payment is confirmed."
          : "Your setup is saved as a draft for 24 hours. It has not been charged and no broadcast has started. Continue to secure checkout when you are ready."
    }, existing.id === id ? 201 : 200);
  }

  if (isListCircles) {
    if (!account) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);
    const { results = [] } = await env.DB.prepare(
      "SELECT id,name,neighborhood FROM circles WHERE status='open' AND creator_status='active' " +
      "AND audience='Men' AND lower(trim(host_email))=? ORDER BY name LIMIT 100"
    ).bind(account.email_normalized).all();
    return json({ circles: results });
  }

  if (isListMine) {
    if (!account) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);
    await env.DB.prepare(
      "UPDATE live_broadcasts SET status='expired',updated_at=? " +
      "WHERE account_id=? AND status IN ('draft','awaiting_payment') AND draft_expires_at<=?"
    ).bind(nowIso, account.id, nowIso).run();
    await env.DB.prepare(
      "UPDATE live_broadcast_storage_reservations SET status='released',updated_at=? " +
      "WHERE account_id=? AND status='active' AND expires_at<=?"
    ).bind(nowIso, account.id, nowIso).run();
    const { results = [] } = await env.DB.prepare(
      "SELECT id,visibility,circle_id,recording_choice,status,max_duration_ms,maximum_charge_cents," +
      "created_at,draft_expires_at,scheduled_start_at,initial_payment_status,initial_payment_requires_action,final_payment_status,final_payment_cents,final_payment_requires_action FROM live_broadcasts WHERE account_id=? AND status IN ('draft','awaiting_payment','expired','cancelled','ready','live','ending','ended','failed') " +
      "ORDER BY created_at DESC LIMIT 50"
    ).bind(account.id).all();
    return json({ broadcasts: results.map(row => publicDraft(row, env)) });
  }

  if (isCancelDraft) {
    if (!account) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);
    const id = cancelMatch[1];
    const current = await env.DB.prepare(
      "SELECT id,status FROM live_broadcasts WHERE id=? AND account_id=?"
    ).bind(id, account.id).first();
    if (!current) return json({ error: "Livestream draft not found." }, 404);
    if (current.status !== "draft") return json({ error: "Only an unstarted draft can be cancelled here." }, 409);
    const updated = await env.DB.prepare(
      "UPDATE live_broadcasts SET status='cancelled',updated_at=? WHERE id=? AND account_id=? AND status='draft'"
    ).bind(nowIso, id, account.id).run();
    if (!updated.meta?.changes) return json({ error: "The draft changed before it could be cancelled. Refresh and try again." }, 409);
    await env.DB.prepare(
      "UPDATE live_broadcast_storage_reservations SET status='released',updated_at=? " +
      "WHERE broadcast_id=? AND account_id=? AND status='active'"
    ).bind(nowIso, id, account.id).run();
    return json({ ok: true, id, status: "cancelled" });
  }

  return null;
}