import {
  DEFAULT_SESSION_TTL_SECONDS,
  SESSION_COOKIE_NAME,
  buildSessionCookie,
  clearSessionCookie,
  createOpaqueToken,
  hashOpaqueToken,
  normalizeAccountEmail
} from "./foundation.js";

const TOKEN_TTL_SECONDS = 10 * 60;

export function buildMediaSignInUrl(origin, token) {
  const url = new URL("/media-account.html", origin);
  url.hash = "token=" + encodeURIComponent(token);
  return url.toString();
}

function readCookie(request, name) {
  const raw = String(request.headers.get("cookie") || "");
  for (const part of raw.split(";")) {
    const index = part.indexOf("=");
    if (index >= 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return "";
}

function validOpaqueToken(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
}

export async function handleMediaAuthRoute({ request, env, json, sendEmail }) {
  const url = new URL(request.url);
  const now = new Date();
  const nowIso = now.toISOString();

  if (url.pathname === "/api/media/auth/request" && request.method === "POST") {
    const contentType = String(request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (contentType !== "application/json") return json({ error: "Send this request as JSON." }, 415);
    if (declaredLength > 4096) return json({ error: "Request body is too large." }, 413);
    let raw, data;
    try { raw = await request.text(); } catch { return json({ error: "Invalid request." }, 400); }
    if (new TextEncoder().encode(raw).byteLength > 4096) return json({ error: "Request body is too large." }, 413);
    try { data = JSON.parse(raw); } catch { return json({ error: "Invalid request." }, 400); }
    if (data?.consent !== true) return json({ error: "Please confirm the hosted-media account disclosure." }, 400);

    // An authenticated site account can activate hosted media without an email address.
    const cookieToken = readCookie(request, SESSION_COOKIE_NAME);
    if (validOpaqueToken(cookieToken)) {
      const cookieHash = await hashOpaqueToken(cookieToken);
      const user = await env.DB.prepare("SELECT a.id,a.email_normalized,s.expires_at FROM user_sessions s JOIN user_accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND a.status='active'").bind(cookieHash, nowIso).first();
      if (user) {
        let linked = await env.DB.prepare("SELECT id FROM media_accounts WHERE user_account_id=? AND status='active'").bind(user.id).first();
        if (!linked) {
          const existing = await env.DB.prepare("SELECT id,status,user_account_id FROM media_accounts WHERE email_normalized=?").bind(user.email_normalized).first();
          if (existing?.status === "active" && !existing.user_account_id) {
            await env.DB.prepare("UPDATE media_accounts SET user_account_id=?,updated_at=? WHERE id=? AND user_account_id IS NULL").bind(user.id, nowIso, existing.id).run();
            linked = await env.DB.prepare("SELECT id FROM media_accounts WHERE user_account_id=? AND status='active'").bind(user.id).first();
          } else if (existing && existing.status !== "active") {
            return json({ error: "The existing hosted-media account is not active. Please contact support." }, 403);
          } else if (existing?.user_account_id && existing.user_account_id !== user.id) {
            return json({ error: "This hosted-media account is already linked to another site account." }, 409);
          } else if (!existing) {
            const mediaId = crypto.randomUUID();
            await env.DB.prepare("INSERT OR IGNORE INTO media_accounts(id,email_normalized,user_account_id,status,created_at,updated_at) VALUES(?,?,?,'active',?,?)").bind(mediaId, user.email_normalized, user.id, nowIso, nowIso).run();
            linked = await env.DB.prepare("SELECT id FROM media_accounts WHERE user_account_id=? AND status='active'").bind(user.id).first();
          }
        }
        if (!linked) return json({ error: "Hosted-media access could not be activated. Please try again." }, 503);
        await env.DB.prepare("INSERT OR IGNORE INTO media_sessions(token_hash,account_id,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?)").bind(cookieHash, linked.id, nowIso, user.expires_at, nowIso).run();
        return json({ ok: true, authenticated: true, message: "Hosted media is now connected to your account." }, 200);
      }
    }

    const email = normalizeAccountEmail(data?.email);
    if (!email) return json({ error: "Sign in to your Weekday Farbrengen account first." }, 401);

    // The response is intentionally identical for existing, suspended, and new accounts.
    let account = await env.DB.prepare("SELECT id,status FROM media_accounts WHERE email_normalized=?").bind(email).first();
    if (!account) {
      const id = crypto.randomUUID();
      await env.DB.prepare("INSERT OR IGNORE INTO media_accounts(id,email_normalized,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
        .bind(id, email, nowIso, nowIso).run();
      account = await env.DB.prepare("SELECT id,status FROM media_accounts WHERE email_normalized=?").bind(email).first();
    }
    if (account?.status === "active") {
      const token = createOpaqueToken();
      const tokenHash = await hashOpaqueToken(token);
      const expiresAt = new Date(now.getTime() + TOKEN_TTL_SECONDS * 1000).toISOString();
      await env.DB.batch([
        env.DB.prepare("DELETE FROM media_auth_tokens WHERE email_normalized=? AND consumed_at IS NULL").bind(email),
        env.DB.prepare("INSERT INTO media_auth_tokens(token_hash,email_normalized,purpose,created_at,expires_at) VALUES(?,?,'sign_in',?,?)")
          .bind(tokenHash, email, nowIso, expiresAt)
      ]);
      const signInUrl = buildMediaSignInUrl(url.origin, token);
      const sent = await sendEmail(env, email, "Your Weekday Farbrengen sign-in link",
        "Use this one-time link to sign in to your hosted media account. It expires in 10 minutes and can only be used once:\n\n" +
        signInUrl + "\n\nIf you did not request this link, you can ignore this email.\n\nWeekday Farbrengen");
      if (!sent) {
        await env.DB.prepare("DELETE FROM media_auth_tokens WHERE token_hash=? AND consumed_at IS NULL").bind(tokenHash).run();
      }
    }
    return json({ ok: true, message: "If this address can receive a sign-in link, an email will arrive shortly. Check your inbox." }, 200);
  }

  if (url.pathname === "/api/media/auth/complete" && request.method === "POST") {
    const contentType = String(request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (contentType !== "application/json") return json({ error: "Send this request as JSON." }, 415);
    if (declaredLength > 4096) return json({ error: "Request body is too large." }, 413);
    let raw, data;
    try { raw = await request.text(); } catch { return json({ error: "Invalid sign-in link." }, 400); }
    if (new TextEncoder().encode(raw).byteLength > 4096) return json({ error: "Request body is too large." }, 413);
    try { data = JSON.parse(raw); } catch { return json({ error: "Invalid sign-in link." }, 400); }
    const token = data?.token;
    if (!validOpaqueToken(token)) return json({ error: "This sign-in link is invalid or expired. Request a new one." }, 400);
    const tokenHash = await hashOpaqueToken(token);
    const auth = await env.DB.prepare("SELECT email_normalized FROM media_auth_tokens WHERE token_hash=? AND purpose='sign_in' AND consumed_at IS NULL AND expires_at>?")
      .bind(tokenHash, nowIso).first();
    if (!auth) return json({ error: "This sign-in link is invalid, expired, or already used. Request a new one." }, 401);
    const account = await env.DB.prepare("SELECT id,status FROM media_accounts WHERE email_normalized=?").bind(auth.email_normalized).first();
    if (!account || account.status !== "active") {
      await env.DB.prepare("UPDATE media_auth_tokens SET consumed_at=? WHERE token_hash=? AND consumed_at IS NULL").bind(nowIso, tokenHash).run();
      return json({ error: "This account is unavailable. Contact the site administrator if you need help." }, 403);
    }
    const sessionToken = createOpaqueToken();
    const sessionHash = await hashOpaqueToken(sessionToken);
    const sessionExpires = new Date(now.getTime() + DEFAULT_SESSION_TTL_SECONDS * 1000).toISOString();
    const results = await env.DB.batch([
      env.DB.prepare("UPDATE media_auth_tokens SET consumed_at=? WHERE token_hash=? AND consumed_at IS NULL AND expires_at>?")
        .bind(nowIso, tokenHash, nowIso),
      env.DB.prepare("INSERT INTO media_sessions(token_hash,account_id,created_at,expires_at,last_seen_at) SELECT ?,id,?,?,? FROM media_accounts WHERE id=? AND status='active' AND changes()=1")
        .bind(sessionHash, nowIso, sessionExpires, nowIso, account.id),
      env.DB.prepare("UPDATE media_accounts SET email_verified_at=COALESCE(email_verified_at,?),updated_at=? WHERE id=? AND status='active'")
        .bind(nowIso, nowIso, account.id),
      env.DB.prepare("INSERT OR IGNORE INTO user_accounts(id,email_normalized,status,created_at,updated_at) VALUES(?,?,'active',?,?)")
        .bind(crypto.randomUUID(),auth.email_normalized,nowIso,nowIso),
      env.DB.prepare("UPDATE media_accounts SET user_account_id=(SELECT id FROM user_accounts WHERE email_normalized=?) WHERE id=? AND user_account_id IS NULL")
        .bind(auth.email_normalized,account.id),
      env.DB.prepare("INSERT INTO user_sessions(token_hash,account_id,created_at,expires_at,last_seen_at) SELECT ?,id,?,?,? FROM user_accounts WHERE email_normalized=? AND status='active'")
        .bind(sessionHash,nowIso,sessionExpires,nowIso,auth.email_normalized)
    ]);
    if (!results[0]?.meta?.changes || !results[1]?.meta?.changes) {
      return json({ error: "This sign-in link has already been used or is no longer valid. Request a new one." }, 401);
    }
    return json({ ok: true, account: { email: auth.email_normalized, expires_at: sessionExpires } }, 200,
      { "set-cookie": buildSessionCookie(sessionToken) });
  }

  if (url.pathname === "/api/media/session" && request.method === "GET") {
    const token = readCookie(request, SESSION_COOKIE_NAME);
    if (!validOpaqueToken(token)) return json({ authenticated: false }, 200);
    const tokenHash = await hashOpaqueToken(token);
    const session = await env.DB.prepare("SELECT a.id,a.email_normalized,s.expires_at FROM media_sessions s JOIN media_accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND a.status='active'")
      .bind(tokenHash, nowIso).first();
    if (!session) {
      // The user-account and hosted-media systems share this cookie name.
      // A password-only account can have a valid user session before it has
      // linked/activated a hosted-media account. Never clear that shared
      // cookie merely because the media session row is absent.
      const userSession = await env.DB.prepare("SELECT a.id FROM user_sessions s JOIN user_accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND a.status='active'")
        .bind(tokenHash, nowIso).first();
      if (userSession) return json({ authenticated: false }, 200);
      return json({ authenticated: false }, 200, { "set-cookie": clearSessionCookie() });
    }
    await env.DB.prepare("UPDATE media_sessions SET last_seen_at=? WHERE token_hash=? AND revoked_at IS NULL").bind(nowIso, tokenHash).run();
    return json({ authenticated: true, account: { email: session.email_normalized, expires_at: session.expires_at } }, 200);
  }

  if (url.pathname === "/api/media/auth/logout" && request.method === "POST") {
    const token = readCookie(request, SESSION_COOKIE_NAME);
    if (validOpaqueToken(token)) {
      const tokenHash = await hashOpaqueToken(token);
      await env.DB.batch([
        env.DB.prepare("UPDATE media_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL").bind(nowIso, tokenHash),
        env.DB.prepare("UPDATE user_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL").bind(nowIso, tokenHash)
      ]);
    }
    return json({ ok: true }, 200, { "set-cookie": clearSessionCookie() });
  }
  return null;
}

export const MEDIA_AUTH_TOKEN_TTL_SECONDS = TOKEN_TTL_SECONDS;
