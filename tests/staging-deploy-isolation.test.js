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
  assert.match(workflow, /args=\(--env staging --keep-vars --secrets-file/);
  assert.match(workflow, /npx wrangler deploy "\$\{args\[@\]\}"/);
  assert.doesNotMatch(workflow, /weekday-farbrengen-db/);
  assert.doesNotMatch(workflow, /npx wrangler deploy --env=""/);
  assert.doesNotMatch(workflow, /secrets\.CLOUDFLARE_API_TOKEN/);
});

test("Staging Worker secrets are deployed atomically and only as secret bindings", () => {
  assert.match(workflow, /--secrets-file \/tmp\/weekday-farbrengen-staging-secrets\.json/);
  assert.match(workflow, /STAGING_TURNSTILE_SECRET is required/);
  assert.match(workflow, /GOOGLE_MAPS_API_KEY: 'STAGING_GOOGLE_MAPS_API_KEY'/);
  assert.match(workflow, /STRIPE_SECRET_KEY: 'STAGING_STRIPE_SECRET_KEY'/);
  assert.match(workflow, /MUX_TOKEN_SECRET: 'STAGING_MUX_TOKEN_SECRET'/);
  assert.match(workflow, /REALTIMEKIT_API_TOKEN: 'STAGING_REALTIMEKIT_API_TOKEN'/);
  assert.doesNotMatch(workflow, /wrangler secret put/);
  assert.doesNotMatch(workflow, /put_secret STRIPE_PUBLISHABLE_KEY/);
  assert.doesNotMatch(workflow, /put_secret STRIPE_HOSTED_STORAGE_PRICE_ID/);
  assert.doesNotMatch(workflow, /put_secret REALTIMEKIT_ACCOUNT_ID/);
});

test("Staging deployment requires its own admin token and Google Maps key before migrations", () => {
  const adminGuard = workflow.indexOf("STAGING_ADMIN_TOKEN is required");
  const mapsGuard = workflow.indexOf("STAGING_GOOGLE_MAPS_API_KEY is required");
  const migrations = workflow.indexOf("Apply remote Staging D1 migrations");
  assert.ok(adminGuard > 0 && adminGuard < migrations);
  assert.ok(mapsGuard > 0 && mapsGuard < migrations);
  assert.ok(workflow.includes("STAGING_ADMIN_TOKEN: ${{ secrets.STAGING_ADMIN_TOKEN }}"));
  assert.ok(workflow.includes("STAGING_GOOGLE_MAPS_API_KEY: ${{ secrets.STAGING_GOOGLE_MAPS_API_KEY }}"));
});

test("Staging Stripe credentials are rejected unless they are test-mode", () => {
  assert.match(workflow, /Staging publishable key must be a Stripe test-mode pk_test_/);
  assert.match(workflow, /Staging Stripe secret must be a test-mode sk_test_ or rk_test_/);
});

test("Staging automatic deployment preserves dashboard-injected non-secret variables", () => {
  assert.ok(packageJson.scripts["deploy:staging"].includes("--keep-vars"));
  assert.match(workflow, /args=\(--env staging --keep-vars --secrets-file/);
});

test("Staging-only non-secret provider settings are passed as Worker variables", () => {
  for (const name of [
    "REALTIMEKIT_ACCOUNT_ID",
    "REALTIMEKIT_APP_ID",
    "REALTIMEKIT_HOST_PRESET",
    "STRIPE_PUBLISHABLE_KEY",
    "STRIPE_HOSTED_STORAGE_PRICE_ID",
    "STRIPE_HOSTED_STORAGE_PORTAL_CONFIGURATION_ID"
  ]) {
    assert.match(workflow, new RegExp(`add_var ${name} \\"`));
  }
  assert.match(workflow, /STAGING_STRIPE_PUBLISHABLE_KEY/);
  assert.match(workflow, /STAGING_REALTIMEKIT_ACCOUNT_ID/);
});

test("Staging workflow does not enable external livestream RTMP or YouTube publishing", () => {
  assert.doesNotMatch(workflow, /REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED/);
  assert.doesNotMatch(workflow, /YOUTUBE_PUBLISHING_ENABLED: true/);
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
