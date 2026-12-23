const MAX_ATTEMPTS = 12;
const LEASE_MS = 2 * 60 * 1000;

export async function enqueueLivestreamEmail(env, {
  broadcastId, dedupeKey, recipient, subject, body, nowIso = new Date().toISOString()
}) {
  const to = String(recipient || "").trim().toLowerCase();
  const key = String(dedupeKey || "").trim();
  if (!broadcastId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) ||
      !key || key.length > 220 || !String(subject || "").trim() ||
      !String(body || "").trim()) return { queued: false, reason: "invalid_notification" };
  const saved = await env.DB.prepare(
    "INSERT OR IGNORE INTO live_broadcast_email_outbox " +
    "(id,broadcast_id,dedupe_key,recipient,subject,body,status,attempts,available_at,created_at,updated_at) " +
    "VALUES (?,?,?,?,?,?,'queued',0,?,?,?)"
  ).bind(crypto.randomUUID(), broadcastId, key, to,
    String(subject).replace(/[\r\n]+/g, " ").slice(0, 200),
    String(body).slice(0, 20000), nowIso, nowIso, nowIso).run();
  return { queued: saved?.meta?.changes === 1, duplicate: saved?.meta?.changes !== 1 };
}

export async function processLivestreamEmailOutbox(env, {
  sendEmail, nowMs = Date.now(), logger = console, limit = 10
} = {}) {
  if (typeof sendEmail !== "function") return { processed: 0, skipped: true };
  const nowIso = new Date(nowMs).toISOString();
  const due = await env.DB.prepare(
    "SELECT id,broadcast_id,recipient,subject,body,attempts FROM live_broadcast_email_outbox " +
    "WHERE (status='queued' AND available_at<=?) OR (status='sending' AND lease_until<=?) " +
    "ORDER BY available_at,created_at LIMIT ?"
  ).bind(nowIso, nowIso, Math.max(1, Math.min(25, Number(limit) || 10))).all();
  let sent = 0, retried = 0, dead = 0;
  for (const item of due?.results || []) {
    const leaseUntil = new Date(nowMs + LEASE_MS).toISOString();
    const claim = await env.DB.prepare(
      "UPDATE live_broadcast_email_outbox SET status='sending',lease_until=?,attempts=attempts+1,updated_at=? " +
      "WHERE id=? AND ((status='queued' AND available_at<=?) OR (status='sending' AND lease_until<=?))"
    ).bind(leaseUntil, nowIso, item.id, nowIso, nowIso).run();
    if (claim?.meta?.changes !== 1) continue;
    try {
      const delivered = await sendEmail(env, item.recipient, item.subject, item.body, { suppressFailureLog: true, returnFailureReason: true });
      if (delivered === true) {
        await env.DB.prepare(
          "UPDATE live_broadcast_email_outbox SET status='sent',sent_at=?,lease_until=NULL,last_error=NULL,updated_at=? " +
          "WHERE id=? AND status='sending' AND lease_until=?"
        ).bind(nowIso, nowIso, item.id, leaseUntil).run();
        sent++;
        continue;
      }
      throw new Error(delivered?.error || "email_provider_rejected");
    } catch (error) {
      const attempts = Number(item.attempts || 0) + 1;
      const terminal = attempts >= MAX_ATTEMPTS;
      const delayMs = Math.min(24 * 60 * 60 * 1000, 60 * 1000 * (2 ** Math.min(attempts - 1, 10)));
      const nextAt = new Date(nowMs + delayMs).toISOString();
      const reason = String(error?.code || error?.message || "notification_failed").slice(0, 240);
      if (terminal) {
        // Commit the terminal state and admin alert together so an interrupted
        // scheduled invocation cannot strand an exhausted email without alerting.
        const details = "Broadcast: " + item.broadcast_id + "\nRecipient: " + item.recipient +
          "\nSubject: " + item.subject + "\nAttempts: " + attempts +
          "\nLast error: " + reason;
        await env.DB.batch([
          env.DB.prepare(
            "UPDATE live_broadcast_email_outbox SET status='dead',available_at=?,lease_until=NULL,last_error=?,updated_at=? " +
            "WHERE id=? AND status='sending' AND lease_until=?"
          ).bind(nextAt, reason, nowIso, item.id, leaseUntil),
          env.DB.prepare(
            "INSERT INTO admin_notifications(id,type,title,details,created_at) " +
            "SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM live_broadcast_email_outbox WHERE id=? AND status='dead' AND admin_alerted_at IS NULL)"
          ).bind(crypto.randomUUID(), "livestream_email_delivery_exhausted",
            "Livestream payment email delivery exhausted", details, nowIso, item.id),
          env.DB.prepare(
            "UPDATE live_broadcast_email_outbox SET admin_alerted_at=? WHERE id=? AND status='dead' AND admin_alerted_at IS NULL"
          ).bind(nowIso, item.id)
        ]);
        dead++;
      } else {
        await env.DB.prepare(
          "UPDATE live_broadcast_email_outbox SET status='queued',available_at=?,lease_until=NULL,last_error=?,updated_at=? " +
          "WHERE id=? AND status='sending' AND lease_until=?"
        ).bind(nextAt, reason, nowIso, item.id, leaseUntil).run();
        retried++;
      }
      logger?.error?.("Livestream email delivery will retry.", {
        broadcastId: item.broadcast_id, attempts, terminal, errorCode: reason
      });
    }
  }
  return { processed: sent + retried + dead, sent, retried, dead };
}
