import { SESSION_COOKIE_NAME, hashOpaqueToken } from "./foundation.js";

const STORAGE_INCREMENT_BYTES = 2_000_000_000;
const encoder = new TextEncoder();

function readCookie(request, name) {
  for (const part of String(request.headers.get("cookie") || "").split(";")) {
    const index = part.indexOf("=");
    if (index >= 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return "";
}

async function authenticatedAccount(request, env, nowIso) {
  const token = readCookie(request, SESSION_COOKIE_NAME);
  if (!/^[a-f0-9]{64}$/i.test(token)) return null;
  const tokenHash = await hashOpaqueToken(token);
  return env.DB.prepare(
    "SELECT a.id,a.email_normalized FROM media_sessions s JOIN media_accounts a ON a.id=s.account_id " +
    "WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND a.status='active'"
  ).bind(tokenHash, nowIso).first();
}

async function readJson(request) {
  const type = String(request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return { error: 415 };
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > 2048) return { error: 413 };
  const raw = await request.text();
  if (encoder.encode(raw).byteLength > 2048) return { error: 413 };
  try { return { data: JSON.parse(raw) }; } catch { return { error: 400 }; }
}

export async function handleMediaStorageRequestRoute({ request, env, json, notifyAdmin = async () => {} }) {
  const url = new URL(request.url);
  if (!["GET", "POST"].includes(request.method) || url.pathname !== "/api/media/storage-requests") return null;

  const nowIso = new Date().toISOString();
  const account = await authenticatedAccount(request, env, nowIso);
  if (!account) return json({ error: "Sign in to your hosted media account first." }, 401);
  if (env.MEDIA_UPLOADS_ENABLED !== "true") {
    return json({ error: "Hosted media storage requests are not enabled on this environment yet." }, 503);
  }

  if (request.method === "GET") {
    const latest = await env.DB.prepare(
      "SELECT id,requested_bytes,reason,status,created_at,reviewed_at FROM media_storage_requests " +
      "WHERE account_id=? ORDER BY created_at DESC LIMIT 1"
    ).bind(account.id).first();
    return json({ request: latest || null, incrementBytes: STORAGE_INCREMENT_BYTES });
  }

  const parsed = await readJson(request);
  if (parsed.error) {
    const status = parsed.error;
    return json({ error: status === 415 ? "Send this request as JSON." : status === 413 ? "Request too large." : "Invalid JSON." }, status);
  }
  const reason = typeof parsed.data?.reason === "string" ? parsed.data.reason.trim() : "";
  if (reason.length < 10 || reason.length > 500) {
    return json({ error: "Briefly explain why you need more storage (10–500 characters)." }, 400);
  }

  const id = crypto.randomUUID();
  const result = await env.DB.prepare(
    "INSERT OR IGNORE INTO media_storage_requests(id,account_id,requested_bytes,reason,status,created_at) " +
    "VALUES(?,?,? ,?,'pending',?)"
  ).bind(id, account.id, STORAGE_INCREMENT_BYTES, reason, nowIso).run();
  if (!result.meta?.changes) {
    return json({ error: "You already have a storage request awaiting review." }, 409);
  }

  await env.DB.prepare(
    "INSERT INTO media_audit_log(id,account_id,actor_type,actor_id,action,target_type,target_id,outcome,metadata_json,created_at) " +
    "VALUES(?,?,'account',?,'storage.request.created','storage_request',?,'success',?,?)"
  ).bind(crypto.randomUUID(), account.id, account.id, id, JSON.stringify({ requestedBytes: STORAGE_INCREMENT_BYTES }), nowIso).run();

  try {
    await notifyAdmin(env, "media_storage_request", "Additional hosted storage requested",
      "Account: " + account.email_normalized + "\nRequested increment: 2 GB\nReason: " + reason + "\nRequest ID: " + id);
  } catch {
    // The durable request remains visible in the admin queue even if notification delivery fails.
  }
  return json({ ok: true, request: { id, requested_bytes: STORAGE_INCREMENT_BYTES, reason, status: "pending", created_at: nowIso } }, 201);
}

export async function handleMediaStorageAdminRoute({ request, env, json, body, sendEmail }) {
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/api\/admin\/media\/storage-requests\/([0-9a-f-]{36})$/i);
  if (!match || request.method !== "POST") return null;

  const data = await body(request);
  if (!["approved", "rejected"].includes(data?.status)) {
    return json({ error: "Choose approved or rejected." }, 400);
  }
  const id = match[1];
  const pending = await env.DB.prepare(
    "SELECT r.id,r.account_id,r.reason,a.email_normalized FROM media_storage_requests r " +
    "JOIN media_accounts a ON a.id=r.account_id WHERE r.id=? AND r.status='pending'"
  ).bind(id).first();
  if (!pending) return json({ error: "Pending storage request not found or already reviewed." }, 404);

  const nowIso = new Date().toISOString();
  const reviewMarker = "admin:" + crypto.randomUUID();
  const statements = [
    env.DB.prepare(
      "UPDATE media_storage_requests SET status=?,reviewed_at=?,reviewed_by=? WHERE id=? AND status='pending'"
    ).bind(data.status, nowIso, reviewMarker, id)
  ];
  if (data.status === "approved") {
    statements.push(env.DB.prepare(
      "INSERT INTO media_storage_grants(id,account_id,bytes,reason,granted_by,granted_at) " +
      "SELECT ?,account_id,?,'Admin-approved additional 2 GB','admin',? FROM media_storage_requests " +
      "WHERE id=? AND status='approved' AND reviewed_by=?"
    ).bind(crypto.randomUUID(), STORAGE_INCREMENT_BYTES, nowIso, id, reviewMarker));
  }
  const results = await env.DB.batch(statements);
  if (!results[0]?.meta?.changes) return json({ error: "Pending storage request not found or already reviewed." }, 404);
  if (data.status === "approved" && !results[1]?.meta?.changes) {
    return json({ error: "The request was reviewed, but the storage grant could not be confirmed. Contact the administrator." }, 500);
  }

  await env.DB.prepare(
    "INSERT INTO media_audit_log(id,account_id,actor_type,actor_id,action,target_type,target_id,outcome,metadata_json,created_at) " +
    "VALUES(?,?,'admin','admin',?,'storage_request',?,'success','{}',?)"
  ).bind(crypto.randomUUID(), pending.account_id, "storage.request." + data.status, id, nowIso).run();

  let emailSent = false;
  if (typeof sendEmail === "function") {
    const latestSubscription = data.status === "approved"
      ? await env.DB.prepare(
          "SELECT status FROM media_storage_subscriptions WHERE account_id=? ORDER BY created_at DESC LIMIT 1"
        ).bind(pending.account_id).first()
      : null;
    const paidOrPending = latestSubscription &&
      ["active","trialing","past_due","unpaid","paused","cancel_pending","checkout_pending","incomplete"].includes(latestSubscription.status);
    const approvedMessage = paidOrPending
      ? "Your request was approved. Because your account has a paid or pending hosted-storage subscription, the additional 2 GB will not be activated automatically. Sign in to your hosted media account, review the updated monthly price, and explicitly accept it before the additional capacity is added."
      : latestSubscription?.status === "canceled"
        ? "Your request was approved. The additional 2 GB will be included in a future hosted-storage subscription quote. Cancellation does not reopen uploads during the archive grace period."
        : "Your request was approved. An additional 2 GB has been added to your hosted media account.";
    emailSent = await sendEmail(env, pending.email_normalized,
      data.status === "approved" ? "Your Weekday Farbrengen storage request was approved" : "Your Weekday Farbrengen storage request was reviewed",
      data.status === "approved"
        ? approvedMessage + "\n\nWeekday Farbrengen"
        : "Your request for additional hosted media storage was not approved. Your current files remain available. You may contact the site administrator if you have questions.\n\nWeekday Farbrengen");
  }
  return json({ ok: true, status: data.status, grantBytes: data.status === "approved" ? STORAGE_INCREMENT_BYTES : 0, emailSent });
}