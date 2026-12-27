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

const productionWorkflow = readFileSync(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8");
const securityWorkflow = readFileSync(new URL("../.github/workflows/security-checks.yml", import.meta.url), "utf8");
const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

test("Production Wrangler operations explicitly target the top-level environment", () => {
  assert.match(productionWorkflow, /weekday-farbrengen-db --remote --env=""/);
  assert.match(productionWorkflow, /run: npx wrangler deploy --env=""/);
  assert.match(productionWorkflow, /Prepare production secrets/);
  assert.match(productionWorkflow, /--secrets-file \/tmp\/weekday-farbrengen-secrets\.json/);
  for (const secret of ["ADMIN_TOKEN", "RESEND_API_KEY", "ADMIN_EMAIL", "NOTIFICATION_FROM"]) {
    assert.ok(productionWorkflow.includes(`'${secret}'`));
    assert.ok(productionWorkflow.includes(`${secret}: \${{ secrets.${secret} }}`));
  }
  assert.doesNotMatch(productionWorkflow, /wrangler secret put/);
  assert.match(securityWorkflow, /wrangler deploy --dry-run --env=""/);
  assert.ok(packageJson.scripts.deploy.includes('wrangler deploy --env=""'));
  assert.ok(packageJson.scripts["db:migrate:remote"].includes('--env=""'));
});
