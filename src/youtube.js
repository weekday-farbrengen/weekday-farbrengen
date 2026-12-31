import { SESSION_COOKIE_NAME, hashOpaqueToken } from "./media/foundation.js";

const STATE_COOKIE = "__Host-wf_youtube_oauth_state";
const CONSENT_VERSION = "2026-12-23-v2";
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

async function encryptSecret(value, env, onStage = () => {}) {
  onStage("validating the credential encryption key");
  const keyBytes = decodeEncryptionKey(env.YOUTUBE_TOKEN_ENCRYPTION_KEY);
  onStage("importing the credential encryption key");
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  onStage("encrypting the credential value");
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
  const clearCookie = STATE_COOKIE + "=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax";
  let stage = "validating the authorization response";
  try {
  const url = new URL(request.url);
  const state = url.searchParams.get("state") || "";
  const cookieState = readCookie(request, STATE_COOKIE);
  if (!state || !cookieState || state !== cookieState || !/^[a-f0-9]{64}$/i.test(state)) {
    return new Response(callbackPage("The one-time authorization check failed. Start the connection again." ).body, {
      status: 400, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "set-cookie": clearCookie }
    });
  }
  stage = "checking the one-time authorization state";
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
  stage = "exchanging the Google authorization code";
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
  stage = "verifying the YouTube channel with Google";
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
  stage = "checking the existing channel connection";
  const existing = await env.DB.prepare("SELECT channel_id,refresh_token_ciphertext,refresh_token_iv FROM youtube_channel_connection WHERE id='primary'").first();
  if (existing && existing.channel_id !== channel.id) {
    const response = callbackPage("A different YouTube channel is already connected. The existing channel was left unchanged; contact the administrator before changing the official channel.");
    response.headers.set("set-cookie", clearCookie);
    return response;
  }
  const grantedScopes = new Set(String(tokens.scope || "").split(/\s+/).filter(Boolean));
  if (tokens.scope && YOUTUBE_SCOPES.some(scope => !grantedScopes.has(scope))) {
    const response = callbackPage("Google did not grant every required YouTube permission. No channel was connected.");
    response.headers.set("set-cookie", clearCookie);
    return response;
  }
  const refreshToken = tokens.refresh_token || (existing
    ? await decryptSecret(existing.refresh_token_ciphertext, existing.refresh_token_iv, env)
    : "");
  if (!refreshToken) {
    const response = callbackPage("Google did not return an offline refresh token. Revoke the app's access in Google Account settings and connect again.");
    response.headers.set("set-cookie", clearCookie);
    return response;
  }
  stage = "preparing to encrypt the YouTube refresh token";
  const encryptedRefresh = await encryptSecret(refreshToken, env, detail => { stage = "refresh token: " + detail; });
  const encryptedAccess = await encryptSecret(tokens.access_token, env, detail => { stage = "access token: " + detail; });
  const expiresAt = new Date(Date.now() + Math.max(60, Number(tokens.expires_in || 3600)) * 1000).toISOString();
  stage = "saving the encrypted channel connection";
  await env.DB.prepare(
    "INSERT INTO youtube_channel_connection(id,channel_id,channel_title,refresh_token_ciphertext,refresh_token_iv,access_token_ciphertext,access_token_iv,access_token_expires_at,connected_at,updated_at) " +
    "VALUES('primary',?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET channel_id=excluded.channel_id,channel_title=excluded.channel_title," +
    "refresh_token_ciphertext=excluded.refresh_token_ciphertext,refresh_token_iv=excluded.refresh_token_iv," +
    "access_token_ciphertext=excluded.access_token_ciphertext,access_token_iv=excluded.access_token_iv," +
    "access_token_expires_at=excluded.access_token_expires_at,updated_at=excluded.updated_at"
  ).bind(channel.id, channel.snippet.title, encryptedRefresh.ciphertext, encryptedRefresh.iv,
    encryptedAccess.ciphertext, encryptedAccess.iv, expiresAt, nowIso, nowIso).run();
  const response = callbackPage("The official channel \"" + channel.snippet.title + "\" is now connected.", true);
  response.headers.set("set-cookie", clearCookie);
  return response;
  } catch (error) {
    console.error("YouTube OAuth callback failed while " + stage, { name: error?.name || "Error" });
    const response = callbackPage("The connection could not be completed while " + stage + ". No publishing was enabled. Please share this message with the administrator.");
    response.headers.set("set-cookie", clearCookie);
    return response;
  }
}

async function youtubeStatus({ env, json }) {
  const row = await env.DB.prepare("SELECT channel_id,channel_title,connected_at,updated_at FROM youtube_channel_connection WHERE id='primary'").first();
  return json({ configured: !!(env.YOUTUBE_OAUTH_CLIENT_ID && env.YOUTUBE_OAUTH_CLIENT_SECRET && env.YOUTUBE_TOKEN_ENCRYPTION_KEY),
    enabled: featureEnabled(env), connected: !!row,
    channel: row ? { id: row.channel_id, title: row.channel_title, connectedAt: row.connected_at } : null });
}

async function testYouTubeConnection({ env, json, fetchImpl = fetch }) {
  const connection = await env.DB.prepare(
    "SELECT channel_id,channel_title FROM youtube_channel_connection WHERE id='primary'"
  ).first();
  if (!connection) return json({ ok: false, error: "The official YouTube channel is not connected." }, 409);
  try {
    const accessToken = await getYouTubeAccessToken(env, true, fetchImpl);
    const response = await fetchImpl("https://www.googleapis.com/youtube/v3/channels?part=id%2Csnippet&mine=true", {
      headers: { authorization: "Bearer " + accessToken }
    });
    const data = await youtubeJson(response);
    const channel = data.items?.[0];
    if (!channel?.id) throw youtubeError("youtube_channel_unavailable", "Google did not return the connected channel.");
    if (channel.id !== connection.channel_id) {
      return json({ ok: false, code: "youtube_channel_mismatch",
        error: "Google returned a different channel than the saved official channel. No channel settings were changed." }, 409);
    }
    return json({ ok: true, channelTitle: connection.channel_title, checkedAt: new Date().toISOString() });
  } catch (error) {
    return json({ ok: false, code: String(error?.code || "youtube_connection_check_failed").slice(0, 100),
      error: "Google could not verify the saved YouTube connection. No videos or playlists were changed." }, 502);
  }
}

async function requestPublication({ request, env, json, notifyAdmin = async () => {}, body }) {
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
  try { data = await body(request); } catch { return json({ error: "Send a valid JSON request." }, 400); }
  const title = String(data.title || item.display_name).trim();
  const description = String(data.description || "").trim();
  const playlistTitleInput = String(data.playlistTitle || "").trim();
  if (!title || title.length > 100 || /[\u0000-\u001f\u007f]/.test(title)) return json({ error: "Video title must be 1–100 characters." }, 400);
  if (description.length > 5000) return json({ error: "Description must be 5,000 characters or fewer." }, 400);
  if (data.confirmPublicCopy !== true || data.confirmRights !== true) {
    return json({ error: "Confirm that you have the rights or permission to publish this recording publicly and understand the YouTube copy is separate from the hosted recording." }, 400);
  }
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

async function removeOwnerYouTubeCopy({ request, env, json, body, fetchImpl = fetch }) {
  const match = new URL(request.url).pathname.match(/^\/api\/media\/items\/([0-9a-f-]{36})\/youtube-publication\/remove$/i);
  if (!match || request.method !== "POST") return null;
  const account = await authenticatedAccount(request, env, new Date().toISOString());
  if (!account) return json({ error: "Sign in to your hosted media account first." }, 401);
  let data = {};
  try { data = await body(request); } catch { return json({ error: "Send a valid JSON request." }, 400); }
  if (data.confirmDelete !== true) return json({ error: "Explicit owner confirmation is required before deleting a YouTube video." }, 400);
  const publication = await env.DB.prepare(
    "SELECT id,media_item_id,status,youtube_video_id FROM youtube_publications WHERE media_item_id=? AND account_id=?"
  ).bind(match[1], account.id).first();
  if (!publication) return json({ error: "No YouTube publication exists for this recording." }, 404);
  if (publication.status === "cancelled" && publication.last_error_code === "owner_deleted_on_youtube") {
    return json({ ok: true, status: "removed", message: "The YouTube copy was already removed." });
  }
  if (publication.status !== "published" || !publication.youtube_video_id) {
    return json({ error: "There is no confirmed published YouTube video to remove. Pending uploads are canceled when the hosted recording is made private." }, 409);
  }
  if (data.videoId !== publication.youtube_video_id) {
    return json({ error: "The YouTube video changed. Refresh the library and review the video link before confirming deletion." }, 409);
  }
  try {
    const accessToken = await getYouTubeAccessToken(env, false, fetchImpl);
    let response;
    try {
      response = await fetchImpl(YOUTUBE_API + "/videos?id=" + encodeURIComponent(publication.youtube_video_id), {
        method: "DELETE", headers: { authorization: "Bearer " + accessToken }
      });
    } catch {
      throw youtubeError("youtube_delete_network_error", "The deletion request could not reach YouTube. The video was not confirmed deleted.", true);
    }
    if (!response.ok) await youtubeJson(response);
    const nowIso = new Date().toISOString();
    await env.DB.prepare(
      "UPDATE youtube_publications SET status='cancelled',last_error_code='owner_deleted_on_youtube',updated_at=? WHERE id=? AND account_id=? AND status='published' AND youtube_video_id=?"
    ).bind(nowIso, publication.id, account.id, publication.youtube_video_id).run();
    await env.DB.prepare(
      "INSERT INTO media_audit_log(id,account_id,actor_type,actor_id,action,target_type,target_id,outcome,metadata_json,created_at) VALUES(?,?,'account',?,'youtube.publication.owner_deleted','media_item',?,'success',?,?)"
    ).bind(crypto.randomUUID(), account.id, account.id, publication.media_item_id,
      JSON.stringify({ youtubeVideoId: publication.youtube_video_id, ownerConfirmed: true }), nowIso).run();
    return json({ ok: true, status: "removed", message: "YouTube accepted the permanent deletion request for the separate video copy." });
  } catch (error) {
    const code = String(error?.code || "youtube_delete_failed").slice(0, 100);
    await env.DB.prepare("UPDATE youtube_publications SET last_error_code=?,updated_at=? WHERE id=? AND account_id=?")
      .bind(code, new Date().toISOString(), publication.id, account.id).run();
    return json({ error: "YouTube did not confirm deletion. The hosted recording is unchanged. " + (error?.message || "Try again or remove the video in YouTube Studio."), code }, 502);
  }
}

async function getOwnerPublication({ request, env, json }) {
  const path = new URL(request.url).pathname;
  const prefix = "/api/media/items/";
  const suffix = "/youtube-publication";
  if (!path.startsWith(prefix) || !path.endsWith(suffix)) return null;
  const itemId = path.slice(prefix.length, -suffix.length);
  if (!/^[0-9a-f-]{36}$/i.test(itemId)) return null;
  const account = await authenticatedAccount(request, env, new Date().toISOString());
  if (!account) return json({ error: "Sign in to your hosted media account first." }, 401);
  const item = await env.DB.prepare("SELECT id FROM media_items WHERE id=? AND account_id=?")
    .bind(itemId, account.id).first();
  if (!item) return json({ error: "Recording not found." }, 404);
  const publication = await env.DB.prepare(
    "SELECT status,title,playlist_title,youtube_video_id,last_error_code,requested_at,published_at " +
    "FROM youtube_publications WHERE media_item_id=? AND account_id=?"
  ).bind(item.id, account.id).first();
  const playlist = await env.DB.prepare("SELECT title FROM youtube_user_playlists WHERE account_id=?")
    .bind(account.id).first();
  return json({
    publication: publication ? {
      status: publication.status,
      title: publication.title,
      playlistTitle: publication.playlist_title,
      videoUrl: publication.youtube_video_id ? "https://www.youtube.com/watch?v=" + publication.youtube_video_id : null,
      lastErrorCode: publication.last_error_code,
      requestedAt: publication.requested_at,
      publishedAt: publication.published_at
    } : null,
    playlistTitle: playlist?.title || null
  });
}

async function listAdminPublications({ env, json }) {
  const { results = [] } = await env.DB.prepare(
    "SELECT p.id,p.title,p.description,p.playlist_title,p.status,p.youtube_video_id,p.last_error_code,p.requested_at,p.reviewed_at," +
    "mi.display_name,mi.size_bytes,mi.content_type,a.email_normalized " +
    "FROM youtube_publications p JOIN media_items mi ON mi.id=p.media_item_id " +
    "JOIN media_accounts a ON a.id=p.account_id " +
    "WHERE p.status IN ('pending_review','approved','uploading','adding_to_playlist','published','failed') " +
    "ORDER BY CASE p.status WHEN 'pending_review' THEN 0 ELSE 1 END,p.requested_at"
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
  if (data.status === "approved" && !featureEnabled(env)) {
    return json({ error: "Enable YouTube publishing on this environment before approving uploads." }, 503);
  }
  if (data.status === "approved" && !await env.DB.prepare("SELECT id FROM youtube_channel_connection WHERE id='primary'").first()) {
    return json({ error: "Connect the official YouTube channel before approving publication requests." }, 503);
  }
  if (data.status === "approved" && (row.visibility !== "public" || row.media_status !== "ready")) {
    return json({ error: "The source recording must still be public and ready before approval." }, 409);
  }
  const result = await env.DB.prepare(
    "UPDATE youtube_publications SET status=?,reviewed_at=?,updated_at=? WHERE id=? AND status='pending_review' " +
    (data.status === "approved" ? "AND EXISTS (SELECT 1 FROM media_items mi WHERE mi.id=youtube_publications.media_item_id AND mi.visibility='public' AND mi.status='ready')" : "")
  ).bind(data.status, nowIso, nowIso, row.id).run();
  if (result.meta?.changes !== 1) return json({ error: "The request changed before it could be reviewed." }, 409);
  await env.DB.prepare(
    "INSERT INTO media_audit_log(id,account_id,actor_type,actor_id,action,target_type,target_id,outcome,metadata_json,created_at) " +
    "VALUES(?,?,'admin','admin',?,'media_item',?,'success','{}',?)"
  ).bind(crypto.randomUUID(), row.account_id, "youtube.publication." + data.status, row.media_item_id, nowIso).run();
  if (typeof sendEmail === "function") {
    try {
      await sendEmail(env, row.email_normalized, "Your Weekday Farbrengen YouTube request was " + data.status,
        data.status === "approved"
          ? "Your public recording was approved for publication to the official Weekday Farbrengen YouTube channel. Uploading will begin automatically."
          : "Your YouTube publication request was not approved. Your hosted recording has not been changed.");
    } catch { /* The durable review decision must not be reversed by an email failure. */ }
  }
  return json({ ok: true, status: data.status });
}


const YOUTUBE_CHUNK_BYTES = 32 * 1024 * 1024;
const YOUTUBE_API = "https://www.googleapis.com/youtube/v3";

function youtubeError(code, message, retryable = false) {
  const error = new Error(message);
  error.code = code;
  error.retryable = retryable;
  return error;
}

async function youtubeJson(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = data.error?.errors?.[0]?.reason || data.error?.status || "youtube_http_" + response.status;
    const error = youtubeError(String(code).slice(0, 100), "YouTube API request failed (" + response.status + ").",
      response.status === 401 || response.status === 408 || response.status === 429 || response.status >= 500 || ["quotaExceeded","dailyLimitExceeded","rateLimitExceeded"].includes(code));
    error.httpStatus = response.status;
    throw error;
  }
  return data;
}

async function getYouTubeAccessToken(env, forceRefresh = false, fetchImpl = fetch) {
  const connection = await env.DB.prepare(
    "SELECT refresh_token_ciphertext,refresh_token_iv,access_token_ciphertext,access_token_iv,access_token_expires_at " +
    "FROM youtube_channel_connection WHERE id='primary'"
  ).first();
  if (!connection) throw youtubeError("youtube_not_connected", "The official YouTube channel is not connected.");
  const now = Date.now();
  if (!forceRefresh && connection.access_token_ciphertext && Date.parse(connection.access_token_expires_at || "") > now + 60_000) {
    return decryptSecret(connection.access_token_ciphertext, connection.access_token_iv, env);
  }
  const refreshToken = await decryptSecret(connection.refresh_token_ciphertext, connection.refresh_token_iv, env);
  let response;
  try {
    response = await fetchImpl("https://oauth2.googleapis.com/token", {
      method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.YOUTUBE_OAUTH_CLIENT_ID,
      client_secret: env.YOUTUBE_OAUTH_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token"
    })
    });
  } catch {
    throw youtubeError("youtube_token_network_error", "Could not reach Google's token service.", true);
  }
  const tokens = await response.json().catch(() => ({}));
  if (!response.ok || !tokens.access_token) {
    throw youtubeError(tokens.error || "youtube_token_refresh_failed", "Could not refresh the official YouTube channel authorization.",
      response.status === 429 || response.status >= 500);
  }
  const encrypted = await encryptSecret(tokens.access_token, env);
  const expiresAt = new Date(Date.now() + Math.max(60, Number(tokens.expires_in || 3600)) * 1000).toISOString();
  await env.DB.prepare(
    "UPDATE youtube_channel_connection SET access_token_ciphertext=?,access_token_iv=?,access_token_expires_at=?,updated_at=? WHERE id='primary'"
  ).bind(encrypted.ciphertext, encrypted.iv, expiresAt, new Date().toISOString()).run();
  return tokens.access_token;
}

async function youtubeApi(accessToken, path, options = {}) {
  let response;
  try {
    response = await fetch(YOUTUBE_API + path, {
      ...options,
      headers: { authorization: "Bearer " + accessToken, ...(options.headers || {}) }
    });
  } catch {
    throw youtubeError("youtube_api_network_error", "The YouTube API connection was interrupted.", true);
  }
  return youtubeJson(response);
}

async function ensureUserPlaylist(env, job, accessToken) {
  let playlist = await env.DB.prepare("SELECT playlist_id,title FROM youtube_user_playlists WHERE account_id=?")
    .bind(job.account_id).first();
  if (!playlist) throw youtubeError("youtube_playlist_missing", "The user's playlist record is missing.");
  if (playlist.playlist_id) return playlist;
  const created = await youtubeApi(accessToken, "/playlists?part=snippet%2Cstatus", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      snippet: { title: playlist.title, description: "Public farbrengen recordings shared through Weekday Farbrengen." },
      status: { privacyStatus: "public" }
    })
  });
  if (!created.id) throw youtubeError("youtube_playlist_create_failed", "YouTube did not return a playlist ID.");
  await env.DB.prepare(
    "UPDATE youtube_user_playlists SET playlist_id=?,updated_at=? WHERE account_id=? AND playlist_id IS NULL"
  ).bind(created.id, new Date().toISOString(), job.account_id).run();
  playlist = await env.DB.prepare("SELECT playlist_id,title FROM youtube_user_playlists WHERE account_id=?")
    .bind(job.account_id).first();
  return playlist;
}

async function beginYouTubeUpload(env, job, accessToken) {
  let response;
  try {
    response = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet%2Cstatus", {
      method: "POST",
    headers: {
      authorization: "Bearer " + accessToken,
      "content-type": "application/json; charset=UTF-8",
      "x-upload-content-length": String(job.size_bytes),
      "x-upload-content-type": job.content_type
    },
    body: JSON.stringify({
      snippet: { title: job.title, description: job.description, categoryId: "22" },
      status: { privacyStatus: "public" }
    })
    });
  } catch {
    throw youtubeError("youtube_upload_init_network_error", "The YouTube upload session could not be started.", true);
  }
  if (!response.ok) await youtubeJson(response);
  const location = response.headers.get("location");
  if (!location || !location.startsWith("https://")) {
    throw youtubeError("youtube_upload_session_missing", "YouTube did not return a valid resumable upload session.");
  }
  const encrypted = await encryptSecret(location, env);
  await env.DB.prepare(
    "UPDATE youtube_publications SET status='uploading',upload_session_ciphertext=?,upload_session_iv=?,bytes_uploaded=0,updated_at=? WHERE id=?"
  ).bind(encrypted.ciphertext, encrypted.iv, new Date().toISOString(), job.id).run();
  return location;
}

async function uploadYouTubeChunk(env, job, accessToken, uploadUrl) {
  const offset = Number(job.bytes_uploaded || 0);
  if (offset >= job.size_bytes) {
    await env.DB.prepare("UPDATE youtube_publications SET status='adding_to_playlist',updated_at=? WHERE id=?")
      .bind(new Date().toISOString(), job.id).run();
    return;
  }
  const length = Math.min(YOUTUBE_CHUNK_BYTES, job.size_bytes - offset);
  const object = await env.MEDIA_BUCKET.get(job.object_key, { range: { offset, length } });
  if (!object) throw youtubeError("youtube_source_missing", "The source recording is no longer in hosted storage.");
  const bytes = await object.arrayBuffer();
  if (bytes.byteLength !== length) throw youtubeError("youtube_source_range_mismatch", "The source recording returned an unexpected byte range.");
  const end = offset + bytes.byteLength - 1;
  let response;
  try {
    response = await fetch(uploadUrl, {
      method: "PUT",
      redirect: "manual",
      headers: {
        authorization: "Bearer " + accessToken,
        "content-type": job.content_type,
        "content-length": String(bytes.byteLength),
        "content-range": "bytes " + offset + "-" + end + "/" + job.size_bytes
      },
      body: bytes
    });
  } catch {
    throw youtubeError("youtube_upload_network_error", "The YouTube upload connection was interrupted.", true);
  }
  if (response.status === 308) {
    const range = response.headers.get("range") || "";
    const match = range.match(/bytes=0-(\d+)/i);
    const confirmed = match ? Number(match[1]) + 1 : end + 1;
    await env.DB.prepare(
      "UPDATE youtube_publications SET bytes_uploaded=?,updated_at=? WHERE id=?"
    ).bind(confirmed, new Date().toISOString(), job.id).run();
    return;
  }
  if (response.status === 404 || response.status === 410) {
    throw youtubeError("youtube_upload_session_expired", "The resumable upload session expired or closed unexpectedly. Admin review is required before restarting to avoid duplicate public videos.");
  }
  const result = await youtubeJson(response);
  if (!result.id) throw youtubeError("youtube_upload_video_id_missing", "YouTube completed the upload without returning a video ID.");
  await env.DB.prepare(
    "UPDATE youtube_publications SET status='adding_to_playlist',youtube_video_id=?,bytes_uploaded=?,upload_session_ciphertext=NULL,upload_session_iv=NULL,updated_at=? WHERE id=?"
  ).bind(result.id, job.size_bytes, new Date().toISOString(), job.id).run();
}

async function addYouTubeVideoToPlaylist(env, job, accessToken) {
  const playlist = await env.DB.prepare("SELECT playlist_id FROM youtube_user_playlists WHERE account_id=?")
    .bind(job.account_id).first();
  if (!playlist?.playlist_id || !job.youtube_video_id) throw youtubeError("youtube_playlist_link_missing", "The video or its personal playlist is not ready.");
  const query = new URLSearchParams({ part: "id", playlistId: playlist.playlist_id, videoId: job.youtube_video_id, maxResults: "1" });
  const existing = await youtubeApi(accessToken, "/playlistItems?" + query.toString());
  if (!existing.items?.length) {
    await youtubeApi(accessToken, "/playlistItems?part=snippet", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ snippet: { playlistId: playlist.playlist_id, resourceId: { kind: "youtube#video", videoId: job.youtube_video_id } } })
    });
  }
  const nowIso = new Date().toISOString();
  await env.DB.prepare(
    "UPDATE youtube_publications SET status='published',published_at=?,last_error_code=NULL,next_attempt_at=NULL,updated_at=? WHERE id=?"
  ).bind(nowIso, nowIso, job.id).run();
  await env.DB.prepare(
    "INSERT INTO media_audit_log(id,account_id,actor_type,actor_id,action,target_type,target_id,outcome,metadata_json,created_at) " +
    "VALUES(?,?,'system','youtube-publisher','youtube.publication.published','media_item',?,'success',?,?)"
  ).bind(crypto.randomUUID(), job.account_id, job.media_item_id,
    JSON.stringify({ videoId: job.youtube_video_id }), nowIso).run();
}

async function processOneYouTubePublication(env) {
  const nowIso = new Date().toISOString();
  const job = await env.DB.prepare(
    "SELECT p.*,mi.object_key,mi.content_type,mi.size_bytes,mi.visibility,mi.status AS media_status,mi.display_name " +
    "FROM youtube_publications p JOIN media_items mi ON mi.id=p.media_item_id AND mi.account_id=p.account_id " +
    "WHERE p.status IN ('approved','uploading','adding_to_playlist') AND (p.next_attempt_at IS NULL OR p.next_attempt_at<=?) " +
    "AND (p.lease_until IS NULL OR p.lease_until<=?) ORDER BY p.requested_at LIMIT 1"
  ).bind(nowIso, nowIso).first();
  if (!job) return false;
  const leaseToken = randomHex();
  const leaseUntil = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const claimed = await env.DB.prepare(
    "UPDATE youtube_publications SET lease_token=?,lease_until=?,updated_at=? WHERE id=? " +
    "AND (lease_until IS NULL OR lease_until<=?) AND status IN ('approved','uploading','adding_to_playlist')"
  ).bind(leaseToken, leaseUntil, nowIso, job.id, nowIso).run();
  if (claimed.meta?.changes !== 1) return false;
  try {
    if (job.status !== "adding_to_playlist") {
      const current = await env.DB.prepare(
        "SELECT visibility,status FROM media_items WHERE id=? AND account_id=?"
      ).bind(job.media_item_id, job.account_id).first();
      if (!current || current.visibility !== "public" || current.status !== "ready") {
        await env.DB.prepare(
          "UPDATE youtube_publications SET status='cancelled',last_error_code='source_no_longer_public',lease_token=NULL,lease_until=NULL,updated_at=? WHERE id=? AND lease_token=?"
        ).bind(new Date().toISOString(), job.id, leaseToken).run();
        return true;
      }
    }
    const accessToken = await getYouTubeAccessToken(env);
    if (job.status === "adding_to_playlist") {
      await addYouTubeVideoToPlaylist(env, job, accessToken);
      return true;
    }
    await ensureUserPlaylist(env, job, accessToken);
    let uploadUrl = job.upload_session_ciphertext
      ? await decryptSecret(job.upload_session_ciphertext, job.upload_session_iv, env)
      : await beginYouTubeUpload(env, job, accessToken);
    const fresh = await env.DB.prepare("SELECT bytes_uploaded FROM youtube_publications WHERE id=?").bind(job.id).first();
    await uploadYouTubeChunk(env, { ...job, bytes_uploaded: fresh?.bytes_uploaded || 0 }, accessToken, uploadUrl);
    return true;
  } catch (error) {
    if (error.httpStatus === 401) {
      await env.DB.prepare("UPDATE youtube_channel_connection SET access_token_expires_at='1970-01-01T00:00:00.000Z',updated_at=? WHERE id='primary'")
        .bind(new Date().toISOString()).run();
    }
    const retryable = error.retryable === true;
    const attempts = Number(job.attempt_count || 0) + 1;
    const delay = Math.min(6 * 60 * 60 * 1000, 60_000 * (2 ** Math.min(attempts, 8)));
    const nextAttempt = retryable ? new Date(Date.now() + delay).toISOString() : null;
    const status = retryable ? job.status : "failed";
    await env.DB.prepare(
      "UPDATE youtube_publications SET status=?,attempt_count=attempt_count+1,last_error_code=?,next_attempt_at=?,lease_token=NULL,lease_until=NULL,updated_at=? WHERE id=? AND lease_token=?"
    ).bind(status, String(error.code || "youtube_publish_failed").slice(0, 100), nextAttempt, new Date().toISOString(), job.id, leaseToken).run();
    return true;
  } finally {
    await env.DB.prepare(
      "UPDATE youtube_publications SET lease_token=NULL,lease_until=NULL WHERE id=? AND lease_token=?"
    ).bind(job.id, leaseToken).run();
  }
}

async function retryFailedPublication({ request, env, json }) {
  const match = new URL(request.url).pathname.match(/^\/api\/admin\/youtube\/publications\/([0-9a-f-]{36})\/retry$/i);
  if (!match || request.method !== "POST") return null;
  if (!featureEnabled(env)) return json({ error: "Enable YouTube publishing on this environment before retrying uploads." }, 503);
  if (!await env.DB.prepare("SELECT id FROM youtube_channel_connection WHERE id='primary'").first()) {
    return json({ error: "Connect the official YouTube channel before retrying uploads." }, 503);
  }
  const row = await env.DB.prepare(
    "SELECT p.id,p.account_id,p.media_item_id,p.status,p.youtube_video_id,mi.visibility,mi.status AS media_status " +
    "FROM youtube_publications p JOIN media_items mi ON mi.id=p.media_item_id AND mi.account_id=p.account_id WHERE p.id=?"
  ).bind(match[1]).first();
  if (!row || row.status !== "failed") return json({ error: "Failed YouTube publication not found." }, 404);
  if (row.visibility !== "public" || row.media_status !== "ready") {
    return json({ error: "The source recording must still be public and ready before retrying." }, 409);
  }
  const nowIso = new Date().toISOString();
  const nextStatus = row.youtube_video_id ? "adding_to_playlist" : "approved";
  const result = await env.DB.prepare(
    "UPDATE youtube_publications SET status=?,upload_session_ciphertext=NULL,upload_session_iv=NULL," +
    "bytes_uploaded=CASE WHEN youtube_video_id IS NULL THEN 0 ELSE bytes_uploaded END," +
    "attempt_count=0,last_error_code=NULL,next_attempt_at=NULL,lease_token=NULL,lease_until=NULL,updated_at=? " +
    "WHERE id=? AND status='failed'"
  ).bind(nextStatus, nowIso, row.id).run();
  if (result.meta?.changes !== 1) return json({ error: "The publication changed before retry could be started." }, 409);
  await env.DB.prepare(
    "INSERT INTO media_audit_log(id,account_id,actor_type,actor_id,action,target_type,target_id,outcome,metadata_json,created_at) " +
    "VALUES(?,?,'admin','admin','youtube.publication.retry','media_item',?,'success',?,?)"
  ).bind(crypto.randomUUID(), row.account_id, row.media_item_id,
    JSON.stringify({ resumedPlaylistOnly: !!row.youtube_video_id }), nowIso).run();
  return json({ ok: true, status: nextStatus,
    warning: row.youtube_video_id ? null : "Check the official channel for a video that may already have completed before restarting this upload." });
}

export async function processYouTubePublications(env) {
  if (!featureEnabled(env) || !env.MEDIA_BUCKET || !env.YOUTUBE_OAUTH_CLIENT_ID ||
      !env.YOUTUBE_OAUTH_CLIENT_SECRET || !env.YOUTUBE_TOKEN_ENCRYPTION_KEY) return 0;
  const nowIso = new Date().toISOString();
  const leaseToken = randomHex();
  const leaseUntil = new Date(Date.now() + 4 * 60 * 1000).toISOString();
  await env.DB.prepare(
    "INSERT INTO youtube_worker_lock(id,lease_token,lease_until) VALUES('primary',?,?) " +
    "ON CONFLICT(id) DO UPDATE SET lease_token=excluded.lease_token,lease_until=excluded.lease_until " +
    "WHERE youtube_worker_lock.lease_until<=?"
  ).bind(leaseToken, leaseUntil, nowIso).run();
  const lock = await env.DB.prepare("SELECT lease_token FROM youtube_worker_lock WHERE id='primary'").first();
  if (!lock || lock.lease_token !== leaseToken) return 0;
  try {
    return await processOneYouTubePublication(env) ? 1 : 0;
  } finally {
    await env.DB.prepare("DELETE FROM youtube_worker_lock WHERE id='primary' AND lease_token=?").bind(leaseToken).run();
  }
}

export async function handleYouTubeRoute(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  if (url.pathname === "/api/admin/youtube/oauth/callback" && request.method === "GET") {
    return completeOAuth({ request, env, fetchImpl: context.fetchImpl || fetch });
  }
  if (url.pathname.startsWith("/api/admin/youtube/") && !await context.admin?.(request, env)) {
    return context.json({ error: "Admin authorization required." }, 401);
  }
  if (url.pathname === "/api/admin/youtube/oauth/start" && request.method === "POST") return startOAuth(context);
  if (url.pathname === "/api/admin/youtube/status" && request.method === "GET") return youtubeStatus(context);
  if (url.pathname === "/api/admin/youtube/test-connection" && request.method === "POST") {
    return testYouTubeConnection({ ...context, fetchImpl: context.fetchImpl || fetch });
  }
  if (url.pathname === "/api/media/youtube/status" && request.method === "GET") {
    const connected = !!await env.DB.prepare("SELECT id FROM youtube_channel_connection WHERE id='primary'").first();
    return context.json({ enabled: featureEnabled(env) && connected });
  }
  if (url.pathname === "/api/admin/youtube/publications" && request.method === "GET") return listAdminPublications(context);
  if (/^\/api\/admin\/youtube\/publications\/[0-9a-f-]{36}$/i.test(url.pathname)) return reviewPublication(context);
  if (/^\/api\/admin\/youtube\/publications\/[0-9a-f-]{36}\/retry$/i.test(url.pathname)) return retryFailedPublication(context);
  if (/^\/api\/media\/items\/[0-9a-f-]{36}\/youtube-publication\/remove$/i.test(url.pathname) && request.method === "POST") return removeOwnerYouTubeCopy(context);
  if (/^\/api\/media\/items\/[0-9a-f-]{36}\/youtube-publication\/remove$/i.test(url.pathname) && request.method === "POST") return removeOwnerYouTubeCopy(context);
  if (/^\/api\/media\/items\/[0-9a-f-]{36}\/youtube-publication\/remove$/i.test(url.pathname) && request.method === "POST") return removeOwnerYouTubeCopy(context);
  if (request.method === "POST" && url.pathname.startsWith("/api/media/items/") && url.pathname.endsWith("/youtube-publication/remove")) return removeOwnerYouTubeCopy(context);
  if (url.pathname.startsWith("/api/media/items/") && url.pathname.endsWith("/youtube-publication") && request.method === "GET") return getOwnerPublication(context);
  if (/^\/api\/media\/items\/[0-9a-f-]{36}\/youtube-publication$/i.test(url.pathname) && request.method === "POST") {
    return requestPublication(context);
  }
  return null;
}
