import { disableMuxLiveStream, getMuxLiveStream } from "./providers/mux.js";
import { enqueueLivestreamEmail } from "./notifications.js";
import { endRealtimeKitMeeting, getRealtimeKitMeeting, deleteRealtimeKitParticipant } from "./providers/realtimekit.js";
import { deleteMuxAsset } from "./providers/mux.js";
import { importMuxRecordingToR2 } from "./recording-import.js";
import { calculateLivestreamCharge } from "./billing.js";
import {
  createFinalLivestreamPayment, refundLivestreamPayment,
  retrieveStripePaymentIntent, cancelLivestreamPaymentIntent
} from "./providers/stripe.js";
import { releaseLivestreamStorageReservation } from "./storage.js";

async function disableMuxAndConfirm({ env, liveStreamId, fetchImpl }) {
  try {
    await disableMuxLiveStream({ env, liveStreamId, fetchImpl });
    return { confirmed: true, source: "disable" };
  } catch (disableError) {
    // A timeout or lost response can happen after Mux has already disabled
    // the stream. Reconcile provider state before scheduling another retry.
    try {
      const current = await getMuxLiveStream({ env, liveStreamId, fetchImpl });
      if (String(current?.status || "").toLowerCase() === "disabled") {
        return { confirmed: true, source: "provider_state" };
      }
    } catch {
      // Keep the original shutdown failure; the scheduler will retry.
    }
    throw disableError;
  }
}

async function endRealtimeKitAndConfirm({ env, meetingId, fetchImpl }) {
  try {
    await endRealtimeKitMeeting({ env, meetingId, fetchImpl });
    return { confirmed: true, source: "inactive_update" };
  } catch (endError) {
    // The PATCH may have succeeded remotely even if its response was lost.
    try {
      const current = await getRealtimeKitMeeting({ env, meetingId, fetchImpl });
      if (String(current?.status || "").toUpperCase() === "INACTIVE") {
        return { confirmed: true, source: "provider_state" };
      }
    } catch {
      // Preserve the original failure so the scheduler retries.
    }
    throw endError;
  }
}

export async function requestProviderStop({
  env, broadcast, nowIso, fetchImpl = fetch, logger = console, forceProviderStop = false
}) {
  if (forceProviderStop) {
    await env.DB.prepare(
      "UPDATE live_broadcasts SET mux_shutdown_status=CASE WHEN mux_live_stream_id IS NULL THEN 'not_required' ELSE 'pending' END," +
      "realtimekit_shutdown_status=CASE WHEN realtimekit_meeting_id IS NULL THEN 'not_required' ELSE 'pending' END,updated_at=? WHERE id=?"
    ).bind(nowIso, broadcast.id).run();
  }
  await env.DB.prepare(
    "UPDATE live_broadcasts SET status=CASE WHEN started_at IS NULL THEN 'failed' ELSE 'ending' END," +
    "provider_shutdown_status=CASE WHEN started_at IS NULL AND provider_shutdown_status!='succeeded' THEN 'pending' ELSE provider_shutdown_status END," +
    "mux_shutdown_status=CASE WHEN mux_live_stream_id IS NULL THEN 'not_required' ELSE mux_shutdown_status END," +
    "realtimekit_shutdown_status=CASE WHEN realtimekit_meeting_id IS NULL THEN 'not_required' ELSE realtimekit_shutdown_status END," +
    "realtimekit_host_revocation_status=CASE WHEN realtimekit_host_participant_id IS NULL THEN 'not_required' ELSE realtimekit_host_revocation_status END," +
    "updated_at=CASE WHEN started_at IS NULL AND provider_shutdown_status='succeeded' THEN updated_at ELSE ? END " +
    "WHERE id=? AND status IN ('ready','live','ending','failed')"
  ).bind(nowIso, broadcast.id).run();

  const muxStatus = broadcast.mux_shutdown_status || (broadcast.mux_live_stream_id ? "pending" : "not_required");
  const realtimeKitStatus = broadcast.realtimekit_shutdown_status ||
    (broadcast.realtimekit_meeting_id ? "pending" : "not_required");
  const tasks = await Promise.allSettled([
    muxStatus === "pending" && broadcast.mux_live_stream_id
      ? disableMuxAndConfirm({ env, liveStreamId: broadcast.mux_live_stream_id, fetchImpl })
      : Promise.resolve(null),
    realtimeKitStatus === "pending" && broadcast.realtimekit_meeting_id
      ? endRealtimeKitAndConfirm({ env, meetingId: broadcast.realtimekit_meeting_id, fetchImpl })
      : Promise.resolve(null)
  ]);

  const muxStopped = muxStatus === "succeeded" ||
    (muxStatus === "pending" && Boolean(broadcast.mux_live_stream_id) && tasks[0].status === "fulfilled" && tasks[0].value?.confirmed === true);
  const realtimeKitStopped = realtimeKitStatus === "succeeded" ||
    (realtimeKitStatus === "pending" && Boolean(broadcast.realtimekit_meeting_id) && tasks[1].status === "fulfilled" && tasks[1].value?.confirmed === true);
  let hostRevocationStatus = broadcast.realtimekit_host_revocation_status ||
    (broadcast.realtimekit_host_participant_id ? "pending" : "not_required");
  let hostRevocationConfirmed = hostRevocationStatus === "succeeded" ||
    hostRevocationStatus === "not_required" || !broadcast.realtimekit_host_participant_id ||
    realtimeKitStatus === "succeeded";
  let hostRevocationFailed = false;

  // An INACTIVE meeting invalidates every host session. If meeting shutdown
  // fails, delete the host participant directly so previously issued tokens
  // cannot reconnect while the meeting-level cleanup keeps retrying.
  if (!hostRevocationConfirmed && realtimeKitStatus === "pending" &&
      broadcast.realtimekit_meeting_id && tasks[1].status === "fulfilled" &&
      tasks[1].value?.confirmed === true) {
    hostRevocationConfirmed = true;
  } else if (!hostRevocationConfirmed && realtimeKitStatus === "pending" &&
      broadcast.realtimekit_meeting_id && broadcast.realtimekit_host_participant_id &&
      tasks[1].status === "rejected") {
    try {
      await deleteRealtimeKitParticipant({
        env,
        meetingId: broadcast.realtimekit_meeting_id,
        participantId: broadcast.realtimekit_host_participant_id,
        fetchImpl
      });
      hostRevocationConfirmed = true;
    } catch {
      hostRevocationFailed = true;
    }
  }

  if (hostRevocationConfirmed && hostRevocationStatus === "pending") {
    await env.DB.prepare(
      "UPDATE live_broadcasts SET realtimekit_host_revocation_status='succeeded',updated_at=CASE WHEN started_at IS NULL AND provider_shutdown_status='succeeded' THEN updated_at ELSE ? END WHERE id=?"
    ).bind(nowIso, broadcast.id).run();
  }
  const muxComplete = muxStopped || muxStatus === "not_required";
  const realtimeKitComplete = realtimeKitStopped || realtimeKitStatus === "not_required";
  const failedProviders = (tasks[0].status === "rejected" ? 1 : 0) +
    (tasks[1].status === "rejected" || hostRevocationFailed ? 1 : 0);
  // A missing provider is not proof that the configured provider stopped.
  // One real success is enough; if neither provider was configured, there is
  // no external stream to stop.
  const allProvidersStopped = muxComplete && realtimeKitComplete;
  const streamStopped = muxStopped || realtimeKitStopped || allProvidersStopped;

  if (tasks[0].status === "fulfilled" && muxStatus === "pending") {
    await env.DB.prepare(
      "UPDATE live_broadcasts SET mux_shutdown_status='succeeded',updated_at=CASE WHEN started_at IS NULL AND provider_shutdown_status='succeeded' THEN updated_at ELSE ? END WHERE id=?"
    ).bind(nowIso, broadcast.id).run();
  }
  if (tasks[1].status === "fulfilled" && realtimeKitStatus === "pending") {
    await env.DB.prepare(
      "UPDATE live_broadcasts SET realtimekit_shutdown_status='succeeded',updated_at=CASE WHEN started_at IS NULL AND provider_shutdown_status='succeeded' THEN updated_at ELSE ? END WHERE id=?"
    ).bind(nowIso, broadcast.id).run();
  }
  if (streamStopped && !broadcast.started_at) {
    const stopped = await env.DB.prepare(
      "UPDATE live_broadcasts SET provider_shutdown_status='succeeded',updated_at=? " +
      "WHERE id=? AND status='failed' AND started_at IS NULL AND provider_shutdown_status='pending'"
    ).bind(nowIso, broadcast.id).run();
    if (stopped?.meta?.changes === 1) {
      await releaseLivestreamStorageReservation({
        env, accountId: broadcast.account_id, broadcastId: broadcast.id, nowIso
      });
    }
  }

  if (failedProviders) {
    logger?.error?.("Livestream provider cleanup will retry.", {
      broadcastId: broadcast.id,
      failedProviders,
      refundEligible: streamStopped
    });
  }
  return {
    status: streamStopped ? "stream_stopped" : "retry_pending",
    streamStopped,
    allProvidersStopped,
    failedProviders
  };
}

/**
 * Stop provider sessions at the persisted hard deadline, and retry any early
 * host-requested shutdown while the broadcast is still ending.
 */
export async function enforceLivestreamDeadlines(env, {
  nowMs = Date.now(),
  fetchImpl = fetch,
  logger = console
} = {}) {
  const nowIso = new Date(nowMs).toISOString();
  const result = await env.DB.prepare(
    "SELECT id,account_id,realtimekit_meeting_id,mux_live_stream_id,status,started_at," +
    "mux_shutdown_status,realtimekit_shutdown_status,realtimekit_host_participant_id,realtimekit_host_revocation_status," +
    "provider_provisioning_lease_until " +
    "FROM live_broadcasts WHERE (status='live' AND hard_deadline_at IS NOT NULL AND hard_deadline_at<=?) " +
    "OR (status='ready' AND hard_deadline_at IS NOT NULL AND hard_deadline_at<=?) OR " +
    "(status='ending' AND (ended_at IS NULL OR mux_shutdown_status='pending' OR realtimekit_shutdown_status='pending' OR realtimekit_host_revocation_status='pending')) " +
    "OR (status='failed' AND started_at IS NULL AND (mux_shutdown_status='pending' OR realtimekit_shutdown_status='pending' OR realtimekit_host_revocation_status='pending')) " +
    "OR (status IN ('ended','cancelled','expired') AND (mux_shutdown_status='pending' OR realtimekit_shutdown_status='pending' OR realtimekit_host_revocation_status='pending')) " +
    "OR (status='awaiting_payment' AND provider_provisioning_lease_until IS NOT NULL AND provider_provisioning_lease_until<=? " +
    "AND (mux_live_stream_id IS NOT NULL OR realtimekit_meeting_id IS NOT NULL OR realtimekit_host_participant_id IS NOT NULL)) " +
    "ORDER BY hard_deadline_at ASC LIMIT 25"
  ).bind(nowIso, nowIso, nowIso).all();
  const broadcasts = result?.results || [];
  const outcomes = [];

  for (const broadcast of broadcasts) {
    let recoveredProvisioning = false;
    if (broadcast.status === "awaiting_payment") {
      const recovered = await env.DB.prepare(
        "UPDATE live_broadcasts SET status='failed'," +
        "mux_shutdown_status=CASE WHEN mux_live_stream_id IS NULL THEN 'not_required' ELSE 'pending' END," +
        "realtimekit_shutdown_status=CASE WHEN realtimekit_meeting_id IS NULL THEN 'not_required' ELSE 'pending' END," +
        "realtimekit_host_revocation_status=CASE WHEN realtimekit_meeting_id IS NULL OR realtimekit_host_participant_id IS NULL THEN 'not_required' ELSE 'pending' END," +
        "provider_shutdown_status='pending',provider_provisioning_lease_until=NULL,updated_at=? " +
        "WHERE id=? AND status='awaiting_payment' AND provider_provisioning_lease_until=? " +
        "AND provider_provisioning_lease_until<=? AND (mux_live_stream_id IS NOT NULL OR " +
        "realtimekit_meeting_id IS NOT NULL OR realtimekit_host_participant_id IS NOT NULL)"
      ).bind(nowIso, broadcast.id, broadcast.provider_provisioning_lease_until, nowIso).run();
      if (recovered?.meta?.changes !== 1) {
        outcomes.push({ broadcastId: broadcast.id, status: "provisioning_lease_lost", recoveredProvisioning: false });
        continue;
      }
      broadcast.status = "failed";
      broadcast.started_at = null;
      broadcast.mux_shutdown_status = broadcast.mux_live_stream_id ? "pending" : "not_required";
      broadcast.realtimekit_shutdown_status = broadcast.realtimekit_meeting_id ? "pending" : "not_required";
      broadcast.realtimekit_host_revocation_status =
        broadcast.realtimekit_meeting_id && broadcast.realtimekit_host_participant_id ? "pending" : "not_required";
      broadcast.provider_shutdown_status = "pending";
      recoveredProvisioning = true;
    }
    const outcome = await requestProviderStop({
      env, broadcast, nowIso, fetchImpl, logger
    });
    outcomes.push({ broadcastId: broadcast.id, ...outcome, ...(recoveredProvisioning ? { recoveredProvisioning: true } : {}) });
  }

  return {
    checkedAt: nowIso,
    due: broadcasts.length,
    outcomes
  };
}


export async function processPendingRecordingImports(env, {
  nowMs = Date.now(),
  fetchImpl = fetch,
  fixedLengthStreamFactory,
  logger = console
} = {}) {
  const nowIso = new Date(nowMs).toISOString();
  // A D1 batch can commit guarded statements that matched zero rows. If the
  // broadcast/item transition succeeded but the final visibility write did
  // not, reconcile the ready item independently without downloading again.
  const visibilityDue = await env.DB.prepare(
    "SELECT b.id FROM live_broadcasts b JOIN media_items m ON m.id=b.recording_media_item_id " +
    "AND m.account_id=b.account_id WHERE b.status='ended' AND b.recording_import_status='ready' " +
    "AND b.recording_choice IN ('private','public') AND m.status='ready' " +
    "AND m.visibility!=b.recording_choice ORDER BY b.updated_at ASC LIMIT 1"
  ).first();
  if (visibilityDue?.id) {
    try {
      const reconciled = await importMuxRecordingToR2({
        env, broadcastId: visibilityDue.id, fetchImpl, nowMs, fixedLengthStreamFactory
      });
      return { due: true, reconciledVisibility: true, ...reconciled };
    } catch (error) {
      const code = /^[a-z0-9_]{1,64}$/.test(error?.code || "") ? error.code : "recording_visibility_reconcile_failed";
      logger?.error?.("Livestream recording visibility reconciliation will retry.", {
        broadcastId: visibilityDue.id, errorCode: code
      });
      return { due: true, reconciledVisibility: false, errorCode: code };
    }
  }

  const due = await env.DB.prepare(
    "SELECT id FROM live_broadcasts WHERE status='ending' " +
    "AND recording_choice IN ('private','public') " +
    "AND recording_import_status IN ('pending','failed','importing') " +
    "AND ended_at IS NOT NULL " +
    "AND (recording_import_lease_until IS NULL OR recording_import_lease_until<=?) " +
    "ORDER BY updated_at ASC LIMIT 1"
  ).bind(nowIso).first();
  if (!due) return { due: false };

  const leaseUntil = new Date(nowMs + 30 * 60 * 1000).toISOString();
  const claimed = await env.DB.prepare(
    "UPDATE live_broadcasts SET recording_import_status='importing'," +
    "recording_import_attempts=recording_import_attempts+1,recording_import_lease_until=?," +
    "recording_import_error_code=NULL,updated_at=? WHERE id=? AND status='ending' " +
    "AND recording_import_status IN ('pending','failed','importing') " +
    "AND (recording_import_lease_until IS NULL OR recording_import_lease_until<=?)"
  ).bind(leaseUntil, nowIso, due.id, nowIso).run();
  if (claimed?.meta?.changes !== 1) return { due: true, claimed: false };

  try {
    const result = await importMuxRecordingToR2({
      env, broadcastId: due.id, fetchImpl, nowMs, fixedLengthStreamFactory, recordingImportLeaseUntil: leaseUntil
    });
    return { due: true, claimed: true, imported: true, ...result };
  } catch (error) {
    const code = /^[a-z0-9_]{1,64}$/.test(error?.code || "") ? error.code : "recording_import_failed";
    const retryDelayMs = code === "storage_quota_exceeded" ? 30 * 60 * 1000 : 5 * 60 * 1000;
    const retryAt = new Date(nowMs + retryDelayMs).toISOString();
    const failureUpdate = await env.DB.prepare(
      "UPDATE live_broadcasts SET recording_import_status='failed',recording_import_lease_until=?," +
      "recording_import_error_code=?,updated_at=? WHERE id=? AND status='ending' " +
      "AND recording_import_status='importing' AND recording_import_lease_until=?"
    ).bind(retryAt, code, nowIso, due.id, leaseUntil).run();
    if (failureUpdate?.meta?.changes !== 1) {
      return { due: true, claimed: true, imported: false, leaseLost: true };
    }
    logger?.error?.("Livestream recording import will retry.", {
      broadcastId: due.id,
      errorCode: code
    });
    return { due: true, claimed: true, imported: false, errorCode: code, retryAt };
  }
}

export async function cleanupCompletedMuxAssets(env, {
  nowMs = Date.now(),
  fetchImpl = fetch,
  logger = console
} = {}) {
  const nowIso = new Date(nowMs).toISOString();
  const result = await env.DB.prepare(
    "SELECT id,mux_asset_id FROM live_broadcasts WHERE status='ended' " +
    "AND mux_asset_cleanup_status='pending' AND mux_asset_id IS NOT NULL " +
    "AND ((recording_choice='none' AND status='ended') OR " +
    "(recording_choice IN ('private','public') AND recording_import_status='ready' AND recording_media_item_id IS NOT NULL)) " +
    "AND updated_at<=? ORDER BY updated_at ASC LIMIT 5"
  ).bind(new Date(nowMs - 5 * 60 * 1000).toISOString()).all();
  const rows = result?.results || [];
  let cleaned = 0;
  for (const row of rows) {
    try {
      await deleteMuxAsset({ env, assetId: row.mux_asset_id, fetchImpl });
      await env.DB.prepare(
        "UPDATE live_broadcasts SET mux_asset_cleanup_status='deleted',updated_at=? " +
        "WHERE id=? AND mux_asset_id=? AND mux_asset_cleanup_status='pending'"
      ).bind(nowIso, row.id, row.mux_asset_id).run();
      cleaned++;
    } catch {
      await env.DB.prepare(
        "UPDATE live_broadcasts SET updated_at=? WHERE id=? AND mux_asset_cleanup_status='pending'"
      ).bind(nowIso, row.id).run();
      logger?.error?.("Completed Mux asset cleanup will retry.", { broadcastId: row.id });
    }
  }
  return { checked: rows.length, cleaned };
}


/**
 * Settle the unpaid portion of a broadcast only after the Mux webhook has
 * persisted its actual end time. The charge is rounded up to 30-minute
 * intervals and capped at the host-approved maximum.
 */
async function refundUnusedPaidExtensions(env, broadcast, overpaymentCents, nowIso, fetchImpl, logger) {
  if (overpaymentCents <= 0) return { refundedCents: 0 };
  const extensions = await env.DB.prepare(
    "SELECT id,payment_intent_id,extension_price_cents FROM live_broadcast_extensions " +
    "WHERE broadcast_id=? AND account_id=? AND status='succeeded' AND payment_intent_id IS NOT NULL " +
    "ORDER BY created_at DESC,id DESC"
  ).bind(broadcast.id, broadcast.account_id).all();
  let remaining = overpaymentCents;
  let refundedCents = 0;
  for (const extension of extensions?.results || []) {
    if (remaining <= 0) break;
    const state = await env.DB.prepare(
      "SELECT COALESCE(SUM(CASE WHEN status='succeeded' THEN amount_cents ELSE 0 END),0) AS succeeded_cents," +
      "COALESCE(SUM(CASE WHEN status='pending' THEN amount_cents ELSE 0 END),0) AS pending_cents," +
      "COALESCE(SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END),0) AS failed_attempts " +
      "FROM live_broadcast_extension_refunds WHERE extension_id=?"
    ).bind(extension.id).first();
    if (Number(state?.pending_cents || 0) > 0) {
      return { retry: true, reason: "extension_overpayment_refund_pending", refundedCents };
    }
    const alreadyRefunded = Number(state?.succeeded_cents || 0);
    const available = Math.max(0, Number(extension.extension_price_cents) - alreadyRefunded);
    if (available <= 0) continue;
    const amountCents = Math.min(available, remaining);
    const attempt = Number(state?.failed_attempts || 0) + 1;
    try {
      const refund = await refundLivestreamPayment({
        env,
        paymentIntentId: extension.payment_intent_id,
        amountCents,
        idempotencyKey: "wf-live-extension-settlement-refund-" + extension.id + "-" + attempt + "-" + amountCents,
        metadata: {
          broadcast_id: broadcast.id,
          account_id: broadcast.account_id,
          extension_id: extension.id,
          reason: "unused_paid_livestream_extension"
        },
        fetchImpl
      });
      const status = refund.status === "succeeded" ? "succeeded" :
        ["failed","canceled"].includes(refund.status) ? "failed" : "pending";
      await env.DB.prepare(
        "INSERT INTO live_broadcast_extension_refunds(id,stripe_refund_id,extension_id,broadcast_id,account_id," +
        "payment_reference,amount_cents,currency,status,failure_reason,created_at,updated_at,provider_succeeded_at) " +
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(stripe_refund_id) DO UPDATE SET " +
        "status=CASE WHEN live_broadcast_extension_refunds.status='succeeded' THEN 'succeeded' ELSE excluded.status END," +
        "failure_reason=excluded.failure_reason,updated_at=excluded.updated_at," +
        "provider_succeeded_at=COALESCE(live_broadcast_extension_refunds.provider_succeeded_at,excluded.provider_succeeded_at)"
      ).bind(crypto.randomUUID(), refund.refundId, extension.id, broadcast.id, broadcast.account_id,
        extension.payment_intent_id, refund.amountCents, refund.currency, status, refund.failureReason,
        nowIso, nowIso, status === "succeeded" ? (refund.createdAt || nowIso) : null).run();
      if (status !== "succeeded") {
        logger?.error?.("Unused livestream extension refund will retry.", {
          broadcastId: broadcast.id, extensionId: extension.id, status
        });
        return { retry: true, reason: status === "failed" ? "extension_overpayment_refund_failed" : "extension_overpayment_refund_pending", refundedCents };
      }
      remaining -= amountCents;
      refundedCents += amountCents;
    } catch (error) {
      logger?.error?.("Unused livestream extension refund will retry.", {
        broadcastId: broadcast.id, extensionId: extension.id, errorCode: error?.code || "stripe_refund_failed"
      });
      return { retry: true, reason: "extension_overpayment_refund_request_failed", refundedCents };
    }
  }
  if (remaining > 0) return { retry: true, reason: "extension_overpayment_exceeds_refundable_payments", refundedCents };
  return { refundedCents };
}

export async function processPendingLivestreamSettlements(env, {
  nowMs = Date.now(),
  fetchImpl = fetch,
  logger = console,
  notifyCustomer = null
} = {}) {
  const nowIso = new Date(nowMs).toISOString();
  const retryBefore = new Date(nowMs - 5 * 60 * 1000).toISOString();
  const due = await env.DB.prepare(
    "SELECT b.id,b.account_id,a.email_normalized AS account_email,b.status,b.started_at,b.ended_at,b.maximum_charge_cents,b.initial_payment_cents," +
    "b.initial_payment_status,b.initial_payment_method_ref,b.provider_customer_ref,b.final_payment_ref," +
    "b.final_payment_status,b.final_payment_attempted_at," +
    "COALESCE((SELECT SUM(e.extension_price_cents-COALESCE((SELECT SUM(r.amount_cents) FROM live_broadcast_extension_refunds r " +
    "WHERE r.extension_id=e.id AND r.status='succeeded'),0)) FROM live_broadcast_extensions e " +
    "WHERE e.broadcast_id=b.id AND e.payment_succeeded_at IS NOT NULL),0) AS extension_paid_cents " +
    "FROM live_broadcasts b JOIN media_accounts a ON a.id=b.account_id WHERE b.status IN ('ending','ended') AND b.ended_at IS NOT NULL " +
    "AND b.started_at IS NOT NULL AND b.initial_payment_status='succeeded' " +
    "AND b.final_payment_status IN ('not_started','pending') AND b.final_payment_ref IS NULL " +
    "AND b.ended_at<=? " +
    "AND (b.final_payment_attempted_at IS NULL OR b.final_payment_attempted_at<=?) " +
    "ORDER BY b.ended_at ASC LIMIT 1"
  ).bind(retryBefore, retryBefore).first();
  if (!due) return { due: false };

  const startedAtMs = Date.parse(due.started_at);
  const endedAtMs = Date.parse(due.ended_at);
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs) || endedAtMs <= startedAtMs) {
    return { due: true, settled: false, reason: "invalid_broadcast_duration" };
  }
  const charge = calculateLivestreamCharge(endedAtMs - startedAtMs);
  const maximumTotalCents = Number(due.maximum_charge_cents);
  const initialCents = Number(due.initial_payment_cents);
  if (!Number.isSafeInteger(maximumTotalCents) || maximumTotalCents < initialCents ||
      !Number.isSafeInteger(initialCents) || initialCents !== 250) {
    return { due: true, settled: false, reason: "invalid_billing_limits" };
  }
  let extensionPaidCents = Number(due.extension_paid_cents || 0);
  if (!Number.isSafeInteger(extensionPaidCents) || extensionPaidCents < 0 ||
      initialCents + extensionPaidCents > maximumTotalCents) {
    return { due: true, settled: false, reason: "invalid_extension_payment_ledger" };
  }
  const totalCents = Math.min(charge.totalCents, maximumTotalCents);
  const overpaymentCents = Math.max(0, initialCents + extensionPaidCents - totalCents);
  if (overpaymentCents > 0) {
    const refund = await refundUnusedPaidExtensions(env, due, overpaymentCents, nowIso, fetchImpl, logger);
    if (refund.retry) {
      return { due: true, settled: false, reason: refund.reason, refundedCents: refund.refundedCents || 0 };
    }
    extensionPaidCents = Math.max(0, extensionPaidCents - Number(refund.refundedCents || 0));
  }
  const finalBalanceCents = Math.max(0, totalCents - initialCents - extensionPaidCents);
  const maximumRemainingCents = Math.max(0, maximumTotalCents - initialCents - extensionPaidCents);

  if (finalBalanceCents === 0) {
    const completed = await env.DB.prepare(
      "UPDATE live_broadcasts SET final_payment_status='succeeded',final_payment_cents=NULL," +
      "final_payment_requires_action=0,final_payment_attempted_at=?,updated_at=? " +
      "WHERE id=? AND ended_at=? AND started_at=? AND final_payment_ref IS NULL AND final_payment_status IN ('not_started','pending')"
    ).bind(nowIso, nowIso, due.id, due.ended_at, due.started_at).run();
    return { due: true, settled: completed?.meta?.changes === 1, finalBalanceCents: 0 };
  }

  if (!due.provider_customer_ref || !due.initial_payment_method_ref) {
    await env.DB.prepare(
      "UPDATE live_broadcasts SET final_payment_status='failed',final_payment_requires_action=1," +
      "final_payment_cents=?,final_payment_attempted_at=?,updated_at=? " +
      "WHERE id=? AND ended_at=? AND started_at=? AND final_payment_ref IS NULL AND final_payment_status IN ('not_started','pending')"
    ).bind(finalBalanceCents, nowIso, nowIso, due.id, due.ended_at, due.started_at).run();
    logger?.error?.("Livestream final payment needs customer attention.", {
      broadcastId: due.id, reason: "saved_payment_method_missing"
    });
    return { due: true, settled: false, reason: "saved_payment_method_missing" };
  }

  const claimed = await env.DB.prepare(
    "UPDATE live_broadcasts SET final_payment_status='pending',final_payment_cents=?," +
    "final_payment_attempted_at=?,updated_at=? WHERE id=? AND final_payment_ref IS NULL " +
    "AND final_payment_status IN ('not_started','pending') AND ended_at=? AND started_at=? " +
    "AND (final_payment_attempted_at IS NULL OR final_payment_attempted_at<=?)"
  ).bind(finalBalanceCents, nowIso, nowIso, due.id, due.ended_at, due.started_at, retryBefore).run();
  if (claimed?.meta?.changes !== 1) return { due: true, claimed: false };

  try {
    const payment = await createFinalLivestreamPayment({
      env,
      customerId: due.provider_customer_ref,
      paymentMethodId: due.initial_payment_method_ref,
      broadcastId: due.id,
      accountId: due.account_id,
      amountCents: finalBalanceCents,
      maximumAuthorizedCents: maximumRemainingCents,
      idempotencyKey: "wf-live-final-" + due.id,
      fetchImpl
    });
    const saved = await env.DB.prepare(
      "UPDATE live_broadcasts SET final_payment_ref=?,final_payment_requires_action=?,updated_at=? " +
      "WHERE id=? AND ended_at=? AND started_at=? AND final_payment_ref IS NULL AND final_payment_status='pending' " +
      "AND final_payment_cents=? AND final_payment_attempted_at=?"
    ).bind(
      payment.paymentIntentId,
      payment.requiresCustomerAction ? 1 : 0,
      nowIso,
      due.id,
      due.ended_at,
      due.started_at,
      finalBalanceCents,
      nowIso
    ).run();
    if (saved?.meta?.changes !== 1) {
      return { due: true, claimed: true, saved: false, reason: "payment_reference_persistence_conflict" };
    }
    if (payment.requiresCustomerAction && due.account_email) {
      await enqueueLivestreamEmail(env, {
        broadcastId: due.id,
        dedupeKey: "final-payment-action:" + due.id + ":" + payment.paymentIntentId,
        recipient: due.account_email,
        subject: "Action needed to complete your Weekday Farbrengen livestream payment",
        body: "Your livestream has ended. The remaining balance of $" + (finalBalanceCents / 100).toFixed(2) +
          " needs a bank verification step or an updated card. Please sign in to your Weekday Farbrengen account and open the livestream host page to complete payment.\n\n" +
          "Your stream has already ended; this will not restart or extend it. If you believe this message is incorrect, contact Weekday Farbrengen support.\n\nWeekday Farbrengen",
        nowIso
      });
    }
    return {
      due: true,
      claimed: true,
      saved: true,
      paymentIntentId: payment.paymentIntentId,
      finalBalanceCents,
      providerStatus: payment.status,
      requiresCustomerAction: payment.requiresCustomerAction
    };
  } catch (error) {
    const retryMarker = await env.DB.prepare(
      "UPDATE live_broadcasts SET final_payment_attempted_at=?,updated_at=? " +
      "WHERE id=? AND ended_at=? AND started_at=? AND final_payment_ref IS NULL AND final_payment_status='pending' " +
      "AND final_payment_attempted_at=?"
    ).bind(nowIso, nowIso, due.id, due.ended_at, due.started_at, nowIso).run();
    if (retryMarker?.meta?.changes !== 1) {
      return { due: true, claimed: true, saved: false, staleAttempt: true, reason: "settlement_attempt_superseded" };
    }
    logger?.error?.("Livestream final payment will retry.", {
      broadcastId: due.id,
      errorCode: error?.code || "stripe_request_failed"
    });
    return { due: true, claimed: true, saved: false, reason: "stripe_request_failed" };
  }
}


/**
 * Refund the upfront charge when provider events confirm a broadcast failed
 * before it ever became live. This is separate from duration settlement:
 * an unstarted session has no billable elapsed time.
 */
export async function processUnstartedLivestreamRefunds(env, {
  nowMs = Date.now(),
  fetchImpl = fetch,
  logger = console,
  notifyCustomer = null
} = {}) {
  const nowIso = new Date(nowMs).toISOString();
  const retryBefore = new Date(nowMs - 5 * 60 * 1000).toISOString();
  const expired = await env.DB.prepare(
    "SELECT id,account_id FROM live_broadcasts WHERE status IN ('draft','awaiting_payment') " +
    "AND draft_expires_at<=? ORDER BY draft_expires_at ASC LIMIT 25"
  ).bind(nowIso).all();
  for (const item of expired?.results || []) {
    const changed = await env.DB.prepare(
      "UPDATE live_broadcasts SET status='expired',updated_at=? WHERE id=? AND account_id=? " +
      "AND status IN ('draft','awaiting_payment') AND draft_expires_at<=?"
    ).bind(nowIso, item.id, item.account_id, nowIso).run();
    if (changed?.meta?.changes === 1) {
      await releaseLivestreamStorageReservation({
        env, accountId: item.account_id, broadcastId: item.id, nowIso
      });
    }
  }
  const due = await env.DB.prepare(
    "SELECT b.id,b.account_id,b.initial_payment_ref,b.initial_payment_status,b.provider_customer_ref," +
    "b.initial_payment_cents,a.email_normalized AS account_email," +
    "COALESCE((SELECT COUNT(*) FROM live_broadcast_payment_events e WHERE e.broadcast_id=b.id " +
    "AND e.event_type='refund.unstarted' AND e.status='failed'),0) AS failed_refund_attempts " +
    "FROM live_broadcasts b JOIN media_accounts a ON a.id=b.account_id " +
    "WHERE b.status IN ('failed','expired') AND b.started_at IS NULL " +
    "AND initial_payment_status IN ('succeeded','pending','failed') AND initial_payment_ref IS NOT NULL AND provider_shutdown_status IN ('not_required','succeeded') " +
    "AND b.updated_at<=? ORDER BY b.updated_at ASC LIMIT 1"
  ).bind(retryBefore).first();
  if (!due) return { due: false };

  const claimed = await env.DB.prepare(
    "UPDATE live_broadcasts SET updated_at=? " +
    "WHERE id=? AND account_id=? AND status IN ('failed','expired') AND started_at IS NULL " +
    "AND initial_payment_status IN ('succeeded','pending','failed') AND provider_shutdown_status IN ('not_required','succeeded') AND updated_at<=? AND initial_payment_ref=?"
  ).bind(nowIso, due.id, due.account_id, retryBefore, due.initial_payment_ref).run();
  if (claimed?.meta?.changes !== 1) return { due: true, claimed: false };

  const retryAt = new Date(nowMs + 5 * 60 * 1000).toISOString();
  const updateUnstartedPaymentState = async (status, reason) => {
    const updated = await env.DB.prepare(
      "UPDATE live_broadcasts SET initial_payment_status=?,updated_at=? " +
      "WHERE id=? AND account_id=? AND initial_payment_ref=? AND updated_at=? " +
      "AND initial_payment_status IN ('succeeded','pending','failed')"
    ).bind(status, nowIso, due.id, due.account_id, due.initial_payment_ref, nowIso).run();
    return Number(updated?.meta?.changes || 0) === 1
      ? { due: true, claimed: true, refunded: false, paymentState: status, reason }
      : { due: true, claimed: true, refunded: false, staleAttempt: true, reason: "refund_attempt_superseded" };
  };

  let paymentIntent;
  try {
    paymentIntent = await retrieveStripePaymentIntent({
      env, paymentIntentId: due.initial_payment_ref, fetchImpl
    });
  } catch (error) {
    if (error?.status === 404) {
      return updateUnstartedPaymentState("failed", "payment_intent_not_found");
    }
    const retry = await updateUnstartedPaymentState(due.initial_payment_status, "payment_intent_lookup_failed");
    if (retry.staleAttempt) return retry;
    logger?.error?.("Unstarted livestream payment state could not be confirmed.", {
      broadcastId: due.id, errorCode: error?.code || "stripe_payment_lookup_failed"
    });
    return { due: true, claimed: true, refunded: false, reason: "payment_intent_lookup_failed", retryAt };
  }

  if (paymentIntent.customerId !== due.provider_customer_ref ||
      paymentIntent.amountCents !== Number(due.initial_payment_cents) ||
      paymentIntent.currency !== "usd" ||
      paymentIntent.metadata?.broadcast_id !== due.id ||
      paymentIntent.metadata?.account_id !== due.account_id ||
      paymentIntent.metadata?.payment_stage !== "initial") {
    const retry = await updateUnstartedPaymentState(due.initial_payment_status, "payment_intent_identity_mismatch");
    if (retry.staleAttempt) return retry;
    logger?.error?.("Unstarted livestream PaymentIntent did not match its broadcast.", { broadcastId: due.id });
    return { due: true, claimed: true, refunded: false, reason: "payment_intent_identity_mismatch", retryAt };
  }

  if (paymentIntent.status !== "succeeded") {
    if (paymentIntent.status === "processing") {
      const retry = await updateUnstartedPaymentState("pending", "payment_intent_still_processing");
      return retry.staleAttempt ? retry : { ...retry, retryAt };
    }
    if (paymentIntent.status !== "canceled") {
      try {
        const canceled = await cancelLivestreamPaymentIntent({
          env,
          paymentIntentId: due.initial_payment_ref,
          idempotencyKey: "wf-live-unstarted-cancel-" + due.id + "-" + due.initial_payment_ref,
          fetchImpl
        });
        if (canceled.status !== "canceled") {
          await updateUnstartedPaymentState("pending", "payment_intent_cancellation_unconfirmed");
          return { due: true, claimed: true, refunded: false, reason: "payment_intent_cancellation_unconfirmed", retryAt };
        }
      } catch (error) {
        let latest = null;
        try {
          latest = await retrieveStripePaymentIntent({
            env, paymentIntentId: due.initial_payment_ref, fetchImpl
          });
        } catch {}
        if (latest?.status === "succeeded") {
          paymentIntent = latest;
        } else if (latest?.status === "canceled") {
          return updateUnstartedPaymentState("failed", "payment_intent_not_charged");
        } else {
          await updateUnstartedPaymentState("pending", "payment_intent_cancellation_pending");
          logger?.error?.("Unstarted livestream PaymentIntent cancellation will retry.", {
            broadcastId: due.id, errorCode: error?.code || "stripe_payment_cancel_failed"
          });
          return { due: true, claimed: true, refunded: false, reason: "payment_intent_cancellation_pending", retryAt };
        }
      }
      if (paymentIntent.status !== "succeeded") {
        return updateUnstartedPaymentState("failed", "payment_intent_not_charged");
      }
    } else {
      return updateUnstartedPaymentState("failed", "payment_intent_not_charged");
    }
  }

  await env.DB.prepare(
    "UPDATE live_broadcasts SET initial_payment_status='succeeded',updated_at=? " +
    "WHERE id=? AND account_id=? AND initial_payment_ref=? AND updated_at=? " +
    "AND initial_payment_status IN ('succeeded','pending','failed')"
  ).bind(nowIso, due.id, due.account_id, due.initial_payment_ref, nowIso).run();

  try {
    const refund = await refundLivestreamPayment({
      env,
      paymentIntentId: due.initial_payment_ref,
      amountCents: 250,
      idempotencyKey: "wf-live-unstarted-refund-" + due.id + "-attempt-" +
        (Number(due.failed_refund_attempts || 0) + 1),
      fetchImpl
    });
    const refundFailed = refund.status === "failed";
    const status = refund.status === "succeeded" ? "refunded" : "pending";
    const eventStatus = refundFailed ? "failed" : status;
    const refundRecordStatus = refundFailed ? "failed" : status === "refunded" ? "succeeded" : "pending";
    const refundCreatedAt = refund.createdAt || nowIso;
    // The refund object creation time is not the provider-confirmed success time.
    // Leave this null so the signed webhook can fill the authoritative timestamp;
    // the report falls back to updated_at if webhook delivery is delayed or missed.
    const refundSucceededAt = null;
    if (refund.amountCents !== 250) {
      throw new Error("Stripe returned an invalid unstarted-broadcast refund amount.");
    }
    // A definitive provider failure is not an ambiguous timeout. Record it and
    // use a fresh idempotency key only after a slower retry interval.
    const savedAt = refundFailed
      ? new Date(nowMs + 25 * 60 * 1000).toISOString()
      : nowIso;
    const saved = await env.DB.batch([
      env.DB.prepare(
        "UPDATE live_broadcasts SET initial_payment_status=CASE WHEN initial_payment_status='refunded' THEN 'refunded' ELSE ? END,updated_at=? " +
        "WHERE id=? AND account_id=? AND initial_payment_ref=? AND updated_at=? " +
        "AND initial_payment_status IN ('succeeded','pending','failed')"
      ).bind(status, savedAt, due.id, due.account_id, due.initial_payment_ref, nowIso),
      env.DB.prepare(
        "INSERT OR IGNORE INTO live_broadcast_payment_events " +
        "(id,broadcast_id,provider,provider_event_id,event_type,payment_reference,amount_cents,status,created_at,processed_at) " +
        "SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM live_broadcasts WHERE id=? AND account_id=? " +
        "AND initial_payment_ref=? AND updated_at=? AND initial_payment_status IN ('pending','refunded'))"
      ).bind(
        crypto.randomUUID(), due.id, "stripe", refund.refundId,
        "refund.unstarted", due.initial_payment_ref, refund.amountCents, eventStatus, nowIso, nowIso,
        due.id, due.account_id, due.initial_payment_ref, savedAt
      ),
      env.DB.prepare(
        "INSERT INTO live_broadcast_refunds " +
        "(stripe_refund_id,broadcast_id,payment_reference,payment_stage,amount_cents,currency,status,failure_reason,created_at,updated_at,provider_succeeded_at) " +
        "VALUES (?,?,?,'initial',?,'usd',?,?,?,?,?) ON CONFLICT(stripe_refund_id) DO UPDATE SET " +
        "status=CASE WHEN live_broadcast_refunds.status='succeeded' THEN 'succeeded' " +
        "WHEN excluded.status='succeeded' THEN 'succeeded' WHEN excluded.status='failed' THEN 'failed' " +
        "ELSE live_broadcast_refunds.status END," +
        "failure_reason=CASE WHEN excluded.status='failed' AND live_broadcast_refunds.status<>'succeeded' " +
        "THEN excluded.failure_reason ELSE live_broadcast_refunds.failure_reason END," +
        "provider_succeeded_at=CASE WHEN excluded.status='succeeded' THEN COALESCE(live_broadcast_refunds.provider_succeeded_at,excluded.provider_succeeded_at) " +
        "ELSE live_broadcast_refunds.provider_succeeded_at END,updated_at=excluded.updated_at"
      ).bind(
        refund.refundId, due.id, due.initial_payment_ref, refund.amountCents,
        refundRecordStatus, refund.failureReason, refundCreatedAt, nowIso, refundSucceededAt
      )
    ]);
    if (saved?.[0]?.meta?.changes !== 1) {
      return { due: true, claimed: true, refunded: false, staleAttempt: true, reason: "refund_attempt_superseded" };
    }
    const currentPayment = await env.DB.prepare(
      "SELECT initial_payment_status FROM live_broadcasts WHERE id=? AND account_id=?"
    ).bind(due.id, due.account_id).first();
    if (saved?.[1]?.meta?.changes === 1 && due.account_email) {
      if (refundFailed) {
        await enqueueLivestreamEmail(env, {
          broadcastId: due.id,
          dedupeKey: "unstarted-refund-failed:" + due.id + ":" + refund.refundId,
          recipient: due.account_email,
          subject: "Your Weekday Farbrengen livestream refund needs review",
          body: "Your livestream could not start, but Stripe did not complete the automatic refund of the initial $2.50 payment. Your account is temporarily blocked from starting another livestream so you are not charged again while this is unresolved. Please contact Weekday Farbrengen support; do not submit another payment or refund request. We will retry the refund automatically after a delay.\n\nWeekday Farbrengen",
          nowIso
        });
      } else if (status !== "refunded" && currentPayment?.initial_payment_status === "pending") {
        await enqueueLivestreamEmail(env, {
          broadcastId: due.id,
          dedupeKey: "unstarted-refund-pending:" + due.id + ":" + refund.refundId,
          recipient: due.account_email,
          subject: "Your Weekday Farbrengen livestream refund is in progress",
          body: "Your livestream could not start, so the initial $2.50 payment is being refunded to your original payment method. Stripe has received the refund request and is still processing it. You do not need to submit another payment or refund request. We will send another email when Stripe confirms the refund.\n\nWeekday Farbrengen",
          nowIso
        });
      }
    }
    return {
      due: true, claimed: true, refunded: status === "refunded", status,
      ...(refundFailed ? { refundFailed: true, retryAt: new Date(nowMs + 30 * 60 * 1000).toISOString() } : {})
    };
  } catch (error) {
    const retryMarker = await env.DB.prepare(
      "UPDATE live_broadcasts SET initial_payment_status='succeeded',updated_at=? " +
      "WHERE id=? AND account_id=? AND initial_payment_ref=? AND initial_payment_status IN ('succeeded','pending','failed') AND updated_at=?"
    ).bind(nowIso, due.id, due.account_id, due.initial_payment_ref, nowIso).run();
    if (retryMarker?.meta?.changes !== 1) {
      return { due: true, claimed: true, refunded: false, staleAttempt: true, reason: "refund_attempt_superseded" };
    }
    logger?.error?.("Unstarted livestream refund will retry after Stripe payment state was confirmed successful.", {
      broadcastId: due.id,
      errorCode: error?.code || "stripe_refund_failed"
    });
    return { due: true, claimed: true, refunded: false, reason: "refund_request_failed", retryAt };
  }
}