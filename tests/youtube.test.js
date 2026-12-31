import test from "node:test";
import assert from "node:assert/strict";
import { handleYouTubeRoute, processYouTubePublications } from "../src/youtube.js";

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } });

function request(path, method = "GET", headers = {}, body) {
  return new Request("https://farbrengen.test" + path, {
    method, headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

test("YouTube admin endpoints require the admin bearer authorization", async () => {
  const response = await handleYouTubeRoute({
    request: request("/api/admin/youtube/status"),
    env: { DB: {} }, json, admin: async () => false
  });
  assert.equal(response.status, 401);
});

async function encryptedTestRefreshToken(secret, keyHex) {
  const keyBytes = Uint8Array.from(keyHex.match(/.{2}/g), pair => parseInt(pair, 16));
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(secret));
  const toBase64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
  return { ciphertext: toBase64(encrypted), iv: toBase64(iv) };
}

function youtubeConnectionTestEnv(connection, encrypted, keyHex) {
  const updates = [];
  const env = {
    YOUTUBE_OAUTH_CLIENT_ID: "client-id",
    YOUTUBE_OAUTH_CLIENT_SECRET: "client-secret",
    YOUTUBE_TOKEN_ENCRYPTION_KEY: keyHex,
    DB: {
      prepare(sql) {
        return {
          async first() {
            if (sql.includes("SELECT channel_id,channel_title")) return connection;
            if (sql.includes("refresh_token_ciphertext")) return {
              refresh_token_ciphertext: encrypted.ciphertext, refresh_token_iv: encrypted.iv,
              access_token_ciphertext: null, access_token_iv: null, access_token_expires_at: "1970-01-01T00:00:00.000Z"
            };
            return null;
          },
          bind(...args) {
            return { async run() { updates.push({ sql, args }); return { meta: { changes: 1 } }; } };
          }
        };
      }
    }
  };
  return { env, updates };
}

test("admin can force-refresh the saved YouTube token and verify the official channel without publishing", async () => {
  const keyHex = "f".repeat(64);
  const encrypted = await encryptedTestRefreshToken("saved-refresh-token", keyHex);
  const { env, updates } = youtubeConnectionTestEnv(
    { channel_id: "UCofficial", channel_title: "Weekday Farbrengen" }, encrypted, keyHex
  );
  const calls = [];
  const response = await handleYouTubeRoute({
    request: request("/api/admin/youtube/test-connection", "POST", { authorization: "Bearer admin" }, {}),
    env, json, admin: async () => true,
    fetchImpl: async (url, options = {}) => {
      calls.push({ url: String(url), authorization: options.headers?.authorization });
      if (String(url).includes("oauth2.googleapis.com/token")) {
        const body = new URLSearchParams(options.body);
        assert.equal(body.get("grant_type"), "refresh_token");
        assert.equal(body.get("refresh_token"), "saved-refresh-token");
        return json({ access_token: "fresh-access-token", expires_in: 3600 });
      }
      assert.equal(options.headers?.authorization, "Bearer fresh-access-token");
      return json({ items: [{ id: "UCofficial", snippet: { title: "Weekday Farbrengen" } }] });
    }
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ok, true);
  assert.equal(data.channelTitle, "Weekday Farbrengen");
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => !/videos\?|playlists|playlistItems/.test(call.url)));
  assert.equal(updates.length, 1);
  assert.match(updates[0].sql, /access_token_ciphertext/);
  assert.doesNotMatch(JSON.stringify(data), /access-token|refresh-token|UCofficial/);
});

test("YouTube connection check refuses a different channel and does not mutate channel content", async () => {
  const keyHex = "e".repeat(64);
  const encrypted = await encryptedTestRefreshToken("saved-refresh-token", keyHex);
  const { env } = youtubeConnectionTestEnv(
    { channel_id: "UCofficial", channel_title: "Weekday Farbrengen" }, encrypted, keyHex
  );
  const response = await handleYouTubeRoute({
    request: request("/api/admin/youtube/test-connection", "POST", { authorization: "Bearer admin" }, {}),
    env, json, admin: async () => true,
    fetchImpl: async url => String(url).includes("oauth2.googleapis.com/token")
      ? json({ access_token: "fresh-access-token", expires_in: 3600 })
      : json({ items: [{ id: "UCanother", snippet: { title: "Different channel" } }] })
  });
  assert.equal(response.status, 409);
  const data = await response.json();
  assert.equal(data.code, "youtube_channel_mismatch");
  assert.match(data.error, /No channel settings were changed/);
});

test("YouTube routing does not intercept unrelated admin endpoints", async () => {
  const result = await handleYouTubeRoute({
    request: request("/api/admin/overview"),
    env: {}, json, admin: async () => false
  });
  assert.equal(result, null);
});

test("YouTube OAuth start remains disabled until all required secrets exist", async () => {
  const response = await handleYouTubeRoute({
    request: request("/api/admin/youtube/oauth/start", "POST", { authorization: "Bearer admin" }, {}),
    env: { YOUTUBE_OAUTH_CLIENT_ID: "client", YOUTUBE_OAUTH_CLIENT_SECRET: "secret" },
    json, admin: async () => true
  });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /not configured/i);
});

test("YouTube OAuth start creates a short-lived state cookie and least-privilege authorization URL", async () => {
  let inserted = null;
  const response = await handleYouTubeRoute({
    request: request("/api/admin/youtube/oauth/start", "POST", { authorization: "Bearer admin" }, {}),
    env: {
      YOUTUBE_OAUTH_CLIENT_ID: "client-id",
      YOUTUBE_OAUTH_CLIENT_SECRET: "client-secret",
      YOUTUBE_TOKEN_ENCRYPTION_KEY: "a".repeat(64),
      DB: { prepare(sql) { return { bind(...args) { return { async run() { inserted = { sql, args }; return { meta: { changes: 1 } }; } }; } }; } }
    },
    json, admin: async () => true
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  const auth = new URL(data.authorizationUrl);
  assert.equal(auth.origin, "https://accounts.google.com");
  assert.equal(auth.searchParams.get("client_id"), "client-id");
  assert.equal(auth.searchParams.get("redirect_uri"), "https://farbrengen.test/api/admin/youtube/oauth/callback");
  assert.equal(auth.searchParams.get("access_type"), "offline");
  assert.ok(auth.searchParams.get("scope").includes("youtube.upload"));
  assert.ok(auth.searchParams.get("scope").includes("youtube.force-ssl"));
  assert.match(response.headers.get("set-cookie") || "", /HttpOnly/);
  assert.match(response.headers.get("set-cookie") || "", /SameSite=Lax/);
  assert.match(inserted.sql, /youtube_oauth_states/);
  assert.match(inserted.args[0], /^[a-f0-9]{64}$/);
});

test("public media owners cannot request YouTube publishing while the feature is disabled", async () => {
  const response = await handleYouTubeRoute({
    request: request("/api/media/items/12345678-1234-4234-8234-123456789abc/youtube-publication", "POST", {}, {
      title: "A public recording", confirmPublicCopy: true
    }),
    env: { MEDIA_UPLOADS_ENABLED: "false", YOUTUBE_PUBLISHING_ENABLED: "false" },
    json
  });
  assert.equal(response.status, 503);
});

test("YouTube publication requests require explicit consent before creating a queue item", async () => {
  const token = "a".repeat(64);
  const calls = [];
  const env = {
    MEDIA_UPLOADS_ENABLED: "true",
    YOUTUBE_PUBLISHING_ENABLED: "true",
    DB: {
      prepare(sql) {
        return {
          async first() {
            calls.push({ sql, args: [] });
            if (sql.includes("youtube_channel_connection")) return { id: "primary" };
            return null;
          },
          bind(...args) {
            return {
              async first() {
                calls.push({ sql, args });
                if (sql.includes("media_sessions")) return { id: "account-1", email_normalized: "person@example.com" };
                if (sql.includes("FROM media_items")) return {
                  id: "12345678-1234-4234-8234-123456789abc",
                  display_name: "Public farbrengen.mp4", content_type: "video/mp4", visibility: "public", status: "ready"
                };
                if (sql.includes("youtube_user_playlists")) return null;
                return null;
              },
              async run() { return { meta: { changes: 1 } }; }
            };
          }
        };
      },
      async batch(statements) { calls.push({ batch: statements }); return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }]; }
    }
  };
  const response = await handleYouTubeRoute({
    request: request("/api/media/items/12345678-1234-4234-8234-123456789abc/youtube-publication", "POST",
      { Cookie: "__Host-wf_media_session=" + token },
      { title: "Public farbrengen", playlistTitle: "My Farbrengen Recordings", confirmPublicCopy: false }),
    env, json, body: async req => req.json()
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /confirm/i);
  assert.equal(calls.some(call => call.batch), false);
});

test("a rights-confirmed owner request is queued for admin review without uploading", async () => {
  const token = "d".repeat(64);
  const calls = { batches: [], bindArgs: [], audit: 0, notifications: 0 };
  const env = {
    MEDIA_UPLOADS_ENABLED: "true", YOUTUBE_PUBLISHING_ENABLED: "true",
    DB: {
      prepare(sql) {
        return {
          async first() {
            if (sql.includes("youtube_channel_connection")) return { id: "primary" };
            return null;
          },
          bind(...args) {
            calls.bindArgs.push({ sql, args });
            return {
              async first() {
                if (sql.includes("media_sessions")) return { id: "account-1", email_normalized: "person@example.com" };
                if (sql.includes("FROM media_items")) return {
                  id: "12345678-1234-4234-8234-123456789abc",
                  display_name: "Public farbrengen.mp4", content_type: "video/mp4", visibility: "public", status: "ready"
                };
                if (sql.includes("youtube_user_playlists")) return null;
                return null;
              },
              async run() { if (sql.includes("media_audit_log")) calls.audit++; return { meta: { changes: 1 } }; }
            };
          }
        };
      },
      async batch(statements) { calls.batches.push(statements); return [{ meta: { changes: 1 } }, { meta: { changes: 1 } }]; }
    }
  };
  const response = await handleYouTubeRoute({
    request: request("/api/media/items/12345678-1234-4234-8234-123456789abc/youtube-publication", "POST",
      { Cookie: "__Host-wf_media_session=" + token },
      { title: "Public farbrengen", description: "A learning farbrengen", playlistTitle: "My Farbrengen Recordings", confirmPublicCopy: true, confirmRights: true }),
    env, json, body: async req => req.json(),
    notifyAdmin: async () => { calls.notifications++; }
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).status, "pending_review");
  assert.equal(calls.batches.length, 1);
  assert.equal(calls.batches[0].length, 2);
  const playlistInsert = calls.bindArgs.find(x => x.sql.includes("INSERT OR IGNORE INTO youtube_user_playlists"));
  const publicationInsert = calls.bindArgs.find(x => x.sql.includes("INSERT INTO youtube_publications"));
  assert.equal(playlistInsert.args.length, 4);
  assert.equal(publicationInsert.args.length, 12);
  assert.equal(calls.audit, 1);
  assert.equal(calls.notifications, 1);
});

test("owners can see only their own YouTube publication status and published link", async () => {
  const token = "c".repeat(64);
  const response = await handleYouTubeRoute({
    request: request("/api/media/items/12345678-1234-4234-8234-123456789abc/youtube-publication", "GET",
      { Cookie: "__Host-wf_media_session=" + token }),
    env: {
      DB: {
        prepare(sql) {
          return { bind() { return { async first() {
            if (sql.includes("media_sessions")) return { id: "account-1", email_normalized: "person@example.com" };
            if (sql.includes("SELECT id FROM media_items")) return { id: "12345678-1234-4234-8234-123456789abc" };
            if (sql.includes("FROM youtube_publications")) return {
              status: "published", title: "Public farbrengen", playlist_title: "My recordings",
              youtube_video_id: "video123", last_error_code: null, requested_at: "2026-12-23T12:00:00.000Z",
              published_at: "2026-12-23T13:00:00.000Z"
            };
            if (sql.includes("FROM youtube_user_playlists")) return { title: "My recordings" };
            return null;
          } }; } };
        }
      }
    },
    json
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.publication.status, "published");
  assert.equal(data.publication.videoUrl, "https://www.youtube.com/watch?v=video123");
  assert.equal(data.playlistTitle, "My recordings");
});

test("YouTube publication is not accepted until the official channel is connected", async () => {
  const response = await handleYouTubeRoute({
    request: request("/api/media/items/12345678-1234-4234-8234-123456789abc/youtube-publication", "POST"),
    env: {
      MEDIA_UPLOADS_ENABLED: "true", YOUTUBE_PUBLISHING_ENABLED: "true",
      DB: { prepare(sql) { return { async first() { return null; }, bind() { return { async first() { return null; } }; } }; } }
    },
    json
  });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /not connected/i);
});

test("YouTube OAuth callback rejects a state value that does not match the host-only cookie", async () => {
  const response = await handleYouTubeRoute({
    request: request("/api/admin/youtube/oauth/callback?code=abc&state=" + "a".repeat(64), "GET",
      { Cookie: "__Host-wf_youtube_oauth_state=" + "b".repeat(64) }),
    env: { DB: {} }, json
  });
  assert.equal(response.status, 400);
  assert.match(response.headers.get("set-cookie") || "", /Max-Age=0/);
  assert.match(await response.text(), /one-time authorization check failed/i);
});

test("YouTube publication worker does nothing unless publishing is explicitly enabled", async () => {
  assert.equal(await processYouTubePublications({ MEDIA_UPLOADS_ENABLED: "false" }), 0);
  assert.equal(await processYouTubePublications({ MEDIA_UPLOADS_ENABLED: "true", YOUTUBE_PUBLISHING_ENABLED: "false" }), 0);
});

test("Worker routes YouTube publishing and schedules the resumable worker", async () => {
  const { readFile } = await import("node:fs/promises");
  const worker = await readFile(new URL("../src/worker.js", import.meta.url), "utf8");
  assert.match(worker, /handleYouTubeRoute/);
  assert.match(worker, /processYouTubePublications/);
  assert.match(worker, /processYouTubePublications\(env\)/);
});


test("YouTube OAuth callback accepts the space-delimited scopes returned by Google", async () => {
  const state = "a".repeat(64);
  const scopes = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.force-ssl"
  ];
  const env = {
    YOUTUBE_OAUTH_CLIENT_ID: "client-id",
    YOUTUBE_OAUTH_CLIENT_SECRET: "client-secret",
    YOUTUBE_TOKEN_ENCRYPTION_KEY: "b".repeat(64),
    DB: {
      prepare(sql) {
        return {
          async first() { return null; },
          bind(...args) {
            return {
              async first() {
                if (sql.includes("youtube_oauth_states")) return { state_hash: args[0] };
                if (sql.includes("youtube_channel_connection")) return null;
                return null;
              },
              async run() { return { meta: { changes: 1 } }; }
            };
          }
        };
      }
    }
  };
  let fetchCount = 0;
  const fetchImpl = async url => {
    fetchCount++;
    if (String(url).includes("oauth2.googleapis.com/token")) {
      return json({ access_token: "access-token", refresh_token: "refresh-token", expires_in: 3600, scope: scopes.join(" ") });
    }
    return json({ items: [{ id: "UCofficial", snippet: { title: "Weekday Farbrengen" } }] });
  };
  const response = await handleYouTubeRoute({
    request: request("/api/admin/youtube/oauth/callback?code=auth-code&state=" + state, "GET", {
      Cookie: "__Host-wf_youtube_oauth_state=" + state
    }),
    env, json, fetchImpl
  });
  const callbackHtml = await response.text();
  assert.equal(response.status, 200, callbackHtml);
  assert.match(callbackHtml, /Weekday Farbrengen/);
  assert.equal(fetchCount, 2);
});


test("YouTube OAuth callback returns a safe stage diagnostic when channel persistence fails", async () => {
  const state = "e".repeat(64);
  let lookupCount = 0;
  const env = {
    YOUTUBE_OAUTH_CLIENT_ID: "client-id",
    YOUTUBE_OAUTH_CLIENT_SECRET: "client-secret",
    YOUTUBE_TOKEN_ENCRYPTION_KEY: "c".repeat(64),
    DB: {
      prepare(sql) {
        if (sql.includes("SELECT state_hash")) return { bind() { return { async first() { return { state_hash: "hash" }; } }; } };
        if (sql.includes("DELETE FROM youtube_oauth_states")) return { bind() { return { async run() { return { meta: { changes: 1 } }; } }; } };
        if (sql.includes("youtube_channel_connection")) return { async first() { lookupCount++; throw new Error("database unavailable"); } };
        throw new Error("Unexpected SQL: " + sql);
      }
    }
  };
  const response = await handleYouTubeRoute({
    request: request("/api/admin/youtube/oauth/callback?code=oauth-code&state=" + state, "GET",
      { Cookie: "__Host-wf_youtube_oauth_state=" + state }),
    env, json,
    fetchImpl: async url => String(url).includes("oauth2.googleapis.com/token")
      ? json({ access_token: "access-token", refresh_token: "refresh-token", expires_in: 3600,
        scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.force-ssl" })
      : json({ items: [{ id: "channel-1", snippet: { title: "Weekday Farbrengen" } }] })
  });
  assert.equal(response.status, 400);
  assert.match(await response.text(), /checking the existing channel connection/i);
  assert.match(response.headers.get("set-cookie") || "", /Max-Age=0/);
  assert.equal(lookupCount, 1);
});


test("hosted account owner must explicitly confirm and match the published YouTube video before permanent removal", async () => {
  const keyHex = "c".repeat(64);
  const encryptedAccess = await encryptedTestRefreshToken("saved-access-token", keyHex);
  const statements = [];
  const publication = {
    id: "pub-1", media_item_id: "11111111-1111-4111-8111-111111111111",
    status: "published", youtube_video_id: "video-123"
  };
  const env = {
    YOUTUBE_OAUTH_CLIENT_ID: "client-id", YOUTUBE_OAUTH_CLIENT_SECRET: "client-secret",
    YOUTUBE_TOKEN_ENCRYPTION_KEY: keyHex,
    DB: { prepare(sql) {
      const statement = {
        async first() {
          if (sql.includes("FROM media_sessions")) return { id: "account-1", email_normalized: "owner@example.test" };
          if (sql.includes("FROM youtube_publications WHERE media_item_id")) return publication;
          if (sql.includes("FROM youtube_channel_connection")) return {
            access_token_ciphertext: encryptedAccess.ciphertext, access_token_iv: encryptedAccess.iv,
            access_token_expires_at: new Date(Date.now() + 3600000).toISOString()
          };
          return null;
        },
        bind(...args) { this.args = args; return this; },
        async run() { statements.push({ sql, args: this.args || [] }); return { meta: { changes: 1 } }; }
      };
      return statement;
    } }
  };
  const token = "a".repeat(64);
  const calls = [];
  const route = "/api/media/items/" + publication.media_item_id + "/youtube-publication/remove";
  const invoke = body => handleYouTubeRoute({
    request: request(route, "POST", { cookie: "__Host-wf_media_session=" + token }, body),
    env, json, admin: async () => false,
    body: async req => req.json(),
    fetchImpl: async (url, options = {}) => {
      calls.push({ url: String(url), method: options.method, authorization: options.headers?.authorization });
      return new Response(null, { status: 204 });
    }
  });
  const unconfirmed = await invoke({ videoId: "video-123" });
  assert.equal(unconfirmed.status, 400);
  assert.equal(calls.length, 0);
  const mismatched = await invoke({ confirmDelete: true, videoId: "different-video" });
  assert.equal(mismatched.status, 409);
  assert.equal(calls.length, 0);
  const removed = await invoke({ confirmDelete: true, videoId: "video-123" });
  const removedBody = await removed.json();
  assert.equal(removed.status, 200, JSON.stringify(removedBody));
  assert.equal(removedBody.status, "removed");
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /videos\\?id=video-123/);
  assert.equal(calls[0].method, "DELETE");
  assert.ok(statements.some(x => x.sql.includes("youtube.publication.owner_deleted")));
});
