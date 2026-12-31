import test from "node:test";
import assert from "node:assert/strict";
import { handleHostedStorageSubscriptionRoute } from "../src/media/subscription-routes.js";
import { SESSION_COOKIE_NAME } from "../src/media/foundation.js";

const token = "a".repeat(64);
const account = { id: "account-a", email_normalized: "owner@example.test" };

function setup() {
  const queries = [];
  const env = {
    MEDIA_UPLOADS_ENABLED: "true",
    HOSTED_STORAGE_BILLING_ENABLED: "false",
    STRIPE_SECRET_KEY: "sk_live_not_used",
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            return {
              async first() {
                queries.push({ sql, args });
                if (sql.includes("FROM media_sessions")) return account;
                return null;
              }
            };
          }
        };
      }
    }
  };
  return { env, queries };
}

function request(path, method = "POST") {
  return new Request("https://weekday-farbrengen.farbrengen.workers.dev" + path, {
    method,
    headers: {
      cookie: SESSION_COOKIE_NAME + "=" + token,
      ...(method === "POST" ? { "content-type": "application/json" } : {})
    },
    ...(method === "POST" ? { body: JSON.stringify({ consent: true }) } : {})
  });
}

async function invoke(req, env, fetchImpl = async () => {
  throw new Error("Stripe must not be called while billing is disabled.");
}) {
  return handleHostedStorageSubscriptionRoute({
    request: req,
    env,
    json: (body, status = 200) => new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" }
    }),
    sendEmail: async () => false,
    fetchImpl,
    nowMs: Date.parse("2026-12-30T12:00:00.000Z")
  });
}

for (const path of ["/api/media/billing/checkout", "/api/media/billing/upgrade"]) {
  test(path + " remains closed when uploads are enabled but paid billing is not explicitly enabled", async () => {
    const { env, queries } = setup();
    const response = await invoke(request(path), env);
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.match(body.error, /not open yet/i);
    assert.match(body.error, /no new payment/i);
    assert.equal(queries.filter(q => q.sql.includes("FROM media_sessions")).length, 1);
    assert.equal(queries.length, 1, "must stop before billing records or Stripe are touched");
  });
}

test("billing status explicitly reports the release gate without enabling checkout", async () => {
  const { env } = setup();
  const response = await invoke(request("/api/media/billing/status", "GET"), env);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.billingEnabled, false);
  assert.equal(body.subscription, null);
});
