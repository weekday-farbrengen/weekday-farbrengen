import { SESSION_COOKIE_NAME, hashOpaqueToken } from "./media/foundation.js";

const STATE_COOKIE = "__Host-wf_youtube_oauth_state";
const CONSENT_VERSION = "2026-12-23-v1";
const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.force-ssl"
];

function readCookie(request, name) {
  for (const part of String(request.headers.get("cookie") || "").split(";")) {
    const index = part.indexOf("=");
    if (index >= 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return "";
}

function randomHex(bytes = 32) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), value =>
    value.toString(16).padStart(2, "0")
  ).join("");
}

function decodeEncryptionKey(value) {
  const key = String(value || "").trim();
  if (/^[a-f0-9]{64}$/i.test(key)) {
    return Uint8Array.from(key.match(/.{2}/g), pair => parseInt(pair, 16));
  }
  throw new Error("YOUTUBE_TOKEN_ENCRYPTION_KEY must be 64 hexadecimal characters.");
}

function toBase64(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function encryptSecret(value, env) {
  const keyBytes = decodeEncryptionKey(env.YOUTUBE_TOKEN_ENCRYPTION_KEY);
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value));
  return { ciphertext: toBase64(ciphertext), iv: toBase64(iv) };
}

function fromBase64(value) {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

async function decryptSecret(ciphertext, iv, env) {
  const keyBytes = decodeEncryptionKey(env.YOUTUBE_TOKEN_ENCRYPTION_KEY);
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["decrypt"]);
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(iv) }, key, fromBase64(ciphertext));
  return new TextDecoder().decode(plaintext);
}

async function authenticatedAccount(request, env, nowIso) {
  const token = readCookie(request, SESSION_COOKIE_NAME);
  if (!/^[a-f0-9]{64,128}$/i.test(token)) return null;
  const tokenHash = await hashOpaqueToken(token);
  return env.DB.prepare(
    "SELECT a.id,a.email_normalized FROM media_sessions s JOIN media_accounts a ON a.id=s.account_id " +
    "WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND a.status='active'"
  ).bind(tokenHash, nowIso).first();
}

function featureEnabled(env) {
  return env.MEDIA_UPLOADS_ENABLED === "true" && env.YOUTUBE_PUBLISHING_ENABLED === "true";
}

function callbackPage(message, success = false) {
  const safe = String(message).replace(/[&<>"']/g, character =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]
  );
  return new Response(
    "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>YouTube connection</title><body style=\"font:16px system-ui;max-width:34rem;margin:3rem auto;padding:1rem\"><h1>" +
    (success ? "YouTube connected" : "YouTube connection") + "</h1><p>" + safe +
    "</p><p>You may close this window and return to the admin portal.</p></body></html>",
    { status: success ? 200 : 400, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" } }
  );
}

async function startOAuth({ request, env, json }) {
  if (!env.YOUTUBE_OAUTH_CLIENT_ID || !env.YOUTUBE_OAUTH_CLIENT_SECRET || !env.YOUTUBE_TOKEN_ENCRYPTION_KEY) {
    return json({ error: "YouTube publishing is not configured. Add the required Google OAuth and encryption secrets first." }, 503);
  }
  const state = randomHex();
  const now = new Date();
  const expires = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
  await env.DB.prepare("INSERT INTO youtube_oauth_states(state_hash,expires_at,created_at) VALUES(?,?,?)")
    .bind(await hashOpaqueToken(state), expires, now.toISOString()).run();
  const redirectUri = new URL("/api/admin/youtube/oauth/callback", request.url).toString();
  const authorize = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorize.searchParams.set("client_id", env.YOUTUBE_OAUTH_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", redirectUri);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", YOUTUBE_SCOPES.join(" "));
  authorize.searchParams.set("access_type", "offline");
  authorize.searchParams.set("prompt", "consent");
  authorize.searchParams.set("include_granted_scopes", "true");
  authorize.searchParams.set("state", state);
  return json({ authorizationUrl: authorize.toString(), redirectUri }, 200, {
    "set-cookie": STATE_COOKIE + "=" + state + "; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Lax"
  });
}

async function completeOAuth({ request, env, fetchImpl = fetch }) {
  const url = new URL(request.url);
  const state = url.searchParams.get("state") || "";
  const cookieState = readCookie(request, STATE_COOKIE);
  const clearCookie = STATE_COOKIE + "=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax";
  if (!state || !cookieState || state !== cookieState || !/^[a-f0-9]{64}$/i.test(state)) {
    return new Response(callbackPage("The one-time authorization check failed. Start the connection again." ).body, {
      status: 400, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "set-cookie": clearCookie }
    });
  }
  const stateHash = await hashOpaqueToken(state);
  const nowIso = new Date().toISOString();
  const stored = await env.DB.prepare(
    "SELECT state_hash FROM youtube_oauth_states WHERE state_hash=? AND expires_at>?"
  ).bind(stateHash, nowIso).first();
  await env.DB.prepare("DELETE FROM youtube_oauth_states WHERE state_hash=?").bind(stateHash).run();
  if (!stored) {
    const response = callbackPage("The authorization link expired or was already used. Start again from the admin portal.");
    response.headers.set("set-cookie", clearCookie);
    return response;
  }
  if (url.searchParams.get("error")) {
    const response = callbackPage("Google authorization was not completed. No channel was connected.");
    response.headers.set("set-cookie", clearCookie);
    return response;
  }
  const code = url.searchParams.get("code") || "";
  if (!code || !env.YOUTUBE_OAUTH_CLIENT_ID || !env.YOUTUBE_OAUTH_CLIENT_SECRET || !env.YOUTUBE_TOKEN_ENCRYPTION_KEY) {
    const response = callbackPage("The authorization response or server configuration is incomplete.");
    response.headers.set("set-cookie", clearCookie);
    return response;
  }
  const redirectUri = new URL("/api/admin/youtube/oauth/callback", request.url).toString();
  const tokenResponse = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.YOUTUBE_OAUTH_CLIENT_ID,
      client_secret: env.YOUTUBE_OAUTH_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: "authorization_code"
    })
  });
  const tokens = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok || !tokens.access_token) {
    const response = callbackPage("Google could not complete the channel connection. Review the OAuth configuration and try again.");
    response.headers.set("set-cookie", clearCookie);
    return response;
  }
  const channelResponse = await fetchImpl("https://www.googleapis.com/youtube/v3/channels?part=id%2Csnippet&mine=true", {
    headers: { authorization: "Bearer " + tokens.access_token }
  });
  const channelData = await channelResponse.json().catch(() => ({}));
  const channel = channelData.items?.[0];
  if (!channel?.id || !channel?.snippet?.title) {
    const response = callbackPage("Google authorized the account, but no YouTube channel could be verified. No connection was saved.");
    response.headers.set("set-cookie", clearCookie);
    return response;
  }
  const existing = await env.DB.prepare("SELECT refresh_token_ciphertext,refresh_token_iv FROM youtube_channel_connection WHERE id='primary'").first();
  const refreshToken = tokens.refresh_token || (existing
    ? await decryptSecret(existing.refresh_token_ciphertext, existing.refresh_token_iv, env)
    : "");
  if (!refreshToken) {
    const response = callbackPage("Google did not return an offline refresh token. Revoke the app's access in Google Account settings and connect again.");
    response.headers.set("set-cookie", clearCookie);
    return response;
  }
  const encryptedRefresh = await encryptSecret(refreshToken, env);
  const encryptedAccess = await encryptSecret(tokens.access_token, env);
  const expiresAt = new Date(Date.now() + Math.max(60, Number(tokens.expires_in || 3600)) * 1000).toISOString();
  await env.DB.prepare(
    "INSERT INTO youtube_channel_connection(id,channel_id,channel_title,refresh_token_ciphertext,refresh_token_iv,access_token_ciphertext,access_token_iv,access_token_expires_at,connected_at,updated_at) " +
    "VALUES('primary',?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET channel_id=excluded.channel_id,channel_title=excluded.channel_title," +
    "refresh_token_ciphertext=excluded.refresh_token_ciphertext,refresh_token_iv=excluded.refresh_token_iv," +
    "access_token_ciphertext=excluded.access_token_ciphertext,access_token_iv=excluded.access_token_iv," +
    "access_token_expires_at=excluded.access_token_expires_at,updated_at=excluded.updated_at"
  ).bind(channel.id, channel.snippet.title, encryptedRefresh.ciphertext, encryptedRefresh.iv,
    encryptedAccess.ciphertext, encryptedAccess.iv, expiresAt, nowIso, nowIso).run();
  const response = callbackPage("The official channel \"" + channel.snippet.title + "\" is now connected.");
  response.headers.set("set-cookie", clearCookie);
  return response;
}

async function youtubeStatus({ env, json }) {
  const row = await env.DB.prepare("SELECT channel_id,channel_title,connected_at,updated_at FROM youtube_channel_connection WHERE id='primary'").first();
  return json({ configured: !!(env.YOUTUBE_OAUTH_CLIENT_ID && env.YOUTUBE_OAUTH_CLIENT_SECRET && env.YOUTUBE_TOKEN_ENCRYPTION_KEY),
    enabled: env.YOUTUBE_PUBLISHING_ENABLED === "true", connected: !!row,
    channel: row ? { id: row.channel_id, title: row.channel_title, connectedAt: row.connected_at } : null });
}

async function requestPublication({ request, env, json, notifyAdmin = async () => {} }) {
  if (!featureEnabled(env)) return json({ error: "YouTube publishing is not enabled on this environment." }, 503);
  if (!await env.DB.prepare("SELECT id FROM youtube_channel_connection WHERE id='primary'").first()) {
    return json({ error: "The official YouTube channel is not connected yet." }, 503);
  }
  const nowIso = new Date().toISOString();
  const account = await authenticatedAccount(request, env, nowIso);
  if (!account) return json({ error: "Sign in to your hosted media account first." }, 401);
  const match = new URL(request.url).pathname.match(/^\/api\/media\/items\/([0-9a-f-]{36})\/youtube-publication$/i);
  if (!match) return null;
  const item = await env.DB.prepare(
    "SELECT id,display_name,content_type,visibility,status FROM media_items WHERE id=? AND account_id=?"
  ).bind(match[1], account.id).first();
  if (!item || item.visibility !== "public" || item.status !== "ready" || !String(item.content_type).startsWith("video/")) {
    return json({ error: "Only your completed public video recordings can be submitted." }, 404);
  }
  let data = {};
  try { data = await request.json(); } catch { return json({ error: "Send a valid JSON request." }, 400); }
  const title = String(data.title || item.display_name).trim();
  const description = String(data.description || "").trim();
  const playlistTitleInput = String(data.playlistTitle || "").trim();
  if (!title || title.length > 100 || /[\u0000-\u001f\u007f]/.test(title)) return json({ error: "Video title must be 1–100 characters." }, 400);
  if (description.length > 5000) return json({ error: "Description must be 5,000 characters or fewer." }, 400);
  if (data.confirmPublicCopy !== true) return json({ error: "Confirm that the YouTube copy will be public and remains separate from the hosted recording." }, 400);
  const existingPlaylist = await env.DB.prepare("SELECT title FROM youtube_user_playlists WHERE account_id=?").bind(account.id).first();
  const playlistTitle = existingPlaylist?.title || playlistTitleInput;
  if (!playlistTitle || playlistTitle.length < 3 || playlistTitle.length > 100) {
    return json({ error: "Choose a playlist title (3–100 characters) for your recordings." }, 400);
  }
  const id = crypto.randomUUID();
  try {
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO youtube_user_playlists(account_id,playlist_id,title,created_at,updated_at) VALUES(?,NULL,?,?,?)")
        .bind(account.id, playlistTitle, nowIso, nowIso),
      env.DB.prepare(
        "INSERT INTO youtube_publications(id,account_id,media_item_id,status,title,description,playlist_title,consent_version,consented_at,requested_at,created_at,updated_at) " +
        "SELECT ?,?,id,'pending_review',?,?,?,?,?,?,?,? FROM media_items WHERE id=? AND account_id=? AND visibility='public' AND status='ready' AND content_type LIKE 'video/%'"
      ).bind(id, account.id, title, description, playlistTitle, CONSENT_VERSION, nowIso, nowIso, nowIso, nowIso, item.id, account.id)
    ]);
  } catch {
    return json({ error: "A publication request already exists for this recording, or the request could not be saved." }, 409);
  }
  await env.DB.prepare(
    "INSERT INTO media_audit_log(id,account_id,actor_type,actor_id,action,target_type,target_id,outcome,metadata_json,created_at) " +
    "VALUES(?,?,'account',?,'youtube.publication.requested','media_item',?,'success',?,?)"
  ).bind(crypto.randomUUID(), account.id, account.id, item.id,
    JSON.stringify({ publicationId: id, consentVersion: CONSENT_VERSION }), nowIso).run();
  try {
    await notifyAdmin(env, "youtube_publication", "Public recording submitted for YouTube",
      "Account: " + account.email_normalized + "\nRecording: " + item.display_name + "\nRequest ID: " + id);
  } catch { /* The pending request remains in the admin queue. */ }
  return json({ ok: true, status: "pending_review", id }, 201);
}

async function listAdminPublications({ env, json }) {
  const { results = [] } = await env.DB.prepare(
    "SELECT p.id,p.title,p.description,p.playlist_title,p.status,p.requested_at,p.reviewed_at," +
    "mi.display_name,mi.size_bytes,mi.content_type,a.email_normalized " +
    "FROM youtube_publications p JOIN media_items mi ON mi.id=p.media_item_id " +
    "JOIN media_accounts a ON a.id=p.account_id " +
    "WHERE p.status IN ('pending_review','approved','uploading','adding_to_playlist','failed') " +
    "ORDER BY CASE p.status WHEN 'pending_review' THEN 0 ELSE 1 END,p.requested_at LIMIT 200"
  ).all();
  return json({ publications: results });
}

async function reviewPublication({ request, env, json, body, sendEmail }) {
  const match = new URL(request.url).pathname.match(/^\/api\/admin\/youtube\/publications\/([0-9a-f-]{36})$/i);
  if (!match || request.method !== "POST") return null;
  const data = await body(request);
  if (!["approved", "rejected"].includes(data?.status)) return json({ error: "Choose approved or rejected." }, 400);
  const nowIso = new Date().toISOString();
  const row = await env.DB.prepare(
    "SELECT p.id,p.account_id,p.media_item_id,p.status,p.title,a.email_normalized,mi.visibility,mi.status AS media_status " +
    "FROM youtube_publications p JOIN media_accounts a ON a.id=p.account_id " +
    "JOIN media_items mi ON mi.id=p.media_item_id AND mi.account_id=p.account_id WHERE p.id=?"
  ).bind(match[1]).first();
  if (!row || row.status !== "pending_review") return json({ error: "Pending YouTube publication request not found." }, 404);
  if (data.status === "approved" && !await env.DB.prepare("SELECT id FROM youtube_channel_connection WHERE id='primary'").first()) {
    return json({ error: "Connect the official YouTube channel before approving publication requests." }, 503);
  }
  if (data.status === "approved" && (row.visibility !== "public" || row.media_status !== "ready")) {
    return json({ error: "The source recording must still be public and ready before approval." }, 409);
  }
  const result = await env.DB.prepare(
    "UPDATE youtube_publications SET status=?,reviewed_at=?,updated_at=? WHERE id=? AND status='pending_review' " +
    (data.status === "approved" ? "AND EXISTS (SELECT 1 FROM media_items WHERE id=media_item_id AND visibility='public' AND status='ready')" : "")
  ).bind(data.status, nowIso, nowIso, row.id).run();
  if (result.meta?.changes !== 1) return json({ error: "The request changed before it could be reviewed." }, 409);
  await env.DB.prepare(
    "INSERT INTO media_audit_log(id,account_id,actor_type,actor_id,action,target_type,target_id,outcome,metadata_json,created_at) " +
    "VALUES(?,?,'admin','admin',?,'media_item',?,'success','{}',?)"
  ).bind(crypto.randomUUID(), row.account_id, "youtube.publication." + data.status, row.media_item_id, nowIso).run();
  if (typeof sendEmail === "function") {
    await sendEmail(env, row.email_normalized, "Your Weekday Farbrengen YouTube request was " + data.status,
      data.status === "approved"
        ? "Your public recording was approved for publication to the official Weekday Farbrengen YouTube channel. Uploading will begin automatically."
        : "Your YouTube publication request was not approved. Your hosted recording has not been changed.");
  }
  return json({ ok: true, status: data.status });
}

export async function handleYouTubeRoute(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  if (url.pathname === "/api/admin/youtube/oauth/callback" && request.method === "GET") {
    return completeOAuth({ request, env, fetchImpl: context.fetchImpl || fetch });
  }
  if (url.pathname.startsWith("/api/admin/") && !await context.admin?.(request, env)) {
    return context.json({ error: "Admin authorization required." }, 401);
  }
  if (url.pathname === "/api/admin/youtube/oauth/start" && request.method === "POST") return startOAuth(context);
  if (url.pathname === "/api/admin/youtube/status" && request.method === "GET") return youtubeStatus(context);
  if (url.pathname === "/api/media/youtube/status" && request.method === "GET") {
    const connected = !!await env.DB.prepare("SELECT id FROM youtube_channel_connection WHERE id='primary'").first();
    return context.json({ enabled: featureEnabled(env) && connected });
  }
  if (url.pathname === "/api/admin/youtube/publications" && request.method === "GET") return listAdminPublications(context);
  if (/^\/api\/admin\/youtube\/publications\/[0-9a-f-]{36}$/i.test(url.pathname)) return reviewPublication(context);
  if (/^\/api\/media\/items\/[0-9a-f-]{36}\/youtube-publication$/i.test(url.pathname) && request.method === "POST") {
    return requestPublication(context);
  }
  return null;
}
