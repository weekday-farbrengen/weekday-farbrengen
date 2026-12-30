import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const config = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));

test("Production hosted uploads are owner-approved while unverified livestream provisioning remains closed", () => {
  assert.equal(config.vars?.MEDIA_UPLOADS_ENABLED, "true");
  assert.notEqual(config.vars?.REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED, "true");
});

test("hosted uploads are enabled in Production and non-Production test environments", () => {
  assert.equal(config.env?.staging?.vars?.MEDIA_UPLOADS_ENABLED, "true");
  assert.equal(config.previews?.vars?.MEDIA_UPLOADS_ENABLED, "true");
  assert.equal(config.vars?.MEDIA_UPLOADS_ENABLED, "true");
});
