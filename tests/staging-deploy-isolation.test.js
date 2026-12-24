import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workflow = readFileSync(new URL("../.github/workflows/deploy-staging.yml", import.meta.url), "utf8");

test("Staging deployment is manual, explicitly confirmed, and isolated from Production", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /confirm_staging_only:/);
  assert.match(workflow, /if: \$\{\{ inputs\.confirm_staging_only \}\}/);
  assert.match(workflow, /STAGING_CLOUDFLARE_API_TOKEN/);
  assert.match(workflow, /weekday-farbrengen-staging-db --remote --env staging/);
  assert.match(workflow, /wrangler deploy --env staging/);
  assert.doesNotMatch(workflow, /weekday-farbrengen-db/);
  assert.doesNotMatch(workflow, /wrangler deploy(?! --env staging)/);
  assert.doesNotMatch(workflow, /secrets\.CLOUDFLARE_API_TOKEN/);
});

test("Staging workflow does not enable external livestream RTMP or YouTube publishing", () => {
  assert.doesNotMatch(workflow, /REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED/);
  assert.doesNotMatch(workflow, /YOUTUBE_PUBLISHING_ENABLED/);
});
