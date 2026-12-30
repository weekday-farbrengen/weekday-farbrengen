import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
const runbook = readFileSync(new URL('../docs/worker-recovery-checklist.md', import.meta.url), 'utf8');
const deploy = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');

test('Production and Staging recovery bindings are distinct', () => {
  const prodD1 = config.d1_databases?.find((item) => item.binding === 'DB');
  const stageD1 = config.env?.staging?.d1_databases?.find((item) => item.binding === 'DB');
  const prodR2 = config.r2_buckets?.find((item) => item.binding === 'MEDIA_BUCKET');
  const stageR2 = config.env?.staging?.r2_buckets?.find((item) => item.binding === 'MEDIA_BUCKET');
  const prodLimiter = config.ratelimits?.find((item) => item.name === 'API_RATE_LIMITER');
  const stageLimiter = config.env?.staging?.ratelimits?.find((item) => item.name === 'API_RATE_LIMITER');

  assert.ok(prodD1?.database_id);
  assert.ok(stageD1?.database_id);
  assert.notEqual(prodD1.database_id, stageD1.database_id);
  assert.ok(prodR2?.bucket_name);
  assert.ok(stageR2?.bucket_name);
  assert.notEqual(prodR2.bucket_name, stageR2.bucket_name);
  assert.ok(prodLimiter?.namespace_id);
  assert.ok(stageLimiter?.namespace_id);
  assert.notEqual(prodLimiter.namespace_id, stageLimiter.namespace_id);
});

test('Production reconstruction preserves the approved hosted-upload gate and keeps other release gates closed', () => {
  assert.equal(String(config.vars?.MEDIA_UPLOADS_ENABLED).toLowerCase(), 'true');
  assert.equal(String(config.vars?.YOUTUBE_PUBLISHING_ENABLED).toLowerCase(), 'false');
  assert.notEqual(String(config.vars?.REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED).toLowerCase(), 'true');
  assert.notEqual(String(config.env?.staging?.vars?.R2_BUCKET_NAME), String(config.vars?.R2_BUCKET_NAME));
});

test('Worker recovery runbook inventories source-controlled Production provider variables', () => {
  const requiredVariables = [
    'MEDIA_UPLOADS_ENABLED',
    'R2_BUCKET_NAME',
    'REALTIMEKIT_ACCOUNT_ID',
    'REALTIMEKIT_APP_ID',
    'REALTIMEKIT_HOST_PRESET',
    'STRIPE_PUBLISHABLE_KEY',
    'STRIPE_HOSTED_STORAGE_PRICE_ID',
    'STRIPE_HOSTED_STORAGE_PORTAL_CONFIGURATION_ID',
    'YOUTUBE_PUBLISHING_ENABLED',
  ];
  for (const name of requiredVariables) {
    assert.ok(config.vars?.[name] !== undefined && config.vars[name] !== '', `Production config is missing ${name}`);
    assert.ok(runbook.includes(name), `runbook is missing Production variable ${name}`);
  }
  assert.notEqual(String(config.vars?.REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED).toLowerCase(), 'true');
});

test('Worker recovery runbook inventories all deployment-managed and provider secret names', () => {
  const requiredNames = [
    'ADMIN_TOKEN',
    'TURNSTILE_SECRET',
    'GOOGLE_MAPS_API_KEY',
    'RESEND_API_KEY',
    'ADMIN_EMAIL',
    'NOTIFICATION_FROM',
    'STRIPE_SECRET_KEY',
    'STRIPE_WEBHOOK_SECRET',
    'STRIPE_HOSTED_STORAGE_WEBHOOK_SECRET',
    'MUX_TOKEN_ID',
    'MUX_TOKEN_SECRET',
    'MUX_SIGNING_KEY_ID',
    'MUX_SIGNING_PRIVATE_KEY',
    'MUX_WEBHOOK_SECRET',
    'REALTIMEKIT_API_TOKEN',
    'YOUTUBE_OAUTH_CLIENT_ID',
    'YOUTUBE_OAUTH_CLIENT_SECRET',
    'YOUTUBE_TOKEN_ENCRYPTION_KEY',
  ];
  for (const name of requiredNames) assert.ok(runbook.includes(name), `runbook is missing ${name}`);
});

test('Staging recovery inventory matches the isolated deployment workflow', () => {
  const stagingWorkflow = readFileSync(new URL('../.github/workflows/deploy-staging.yml', import.meta.url), 'utf8');
  const requiredNames = [
    'STAGING_CLOUDFLARE_API_TOKEN', 'STAGING_ADMIN_TOKEN', 'STAGING_TURNSTILE_SECRET',
    'STAGING_GOOGLE_MAPS_API_KEY', 'STAGING_RESEND_API_KEY', 'STAGING_ADMIN_EMAIL',
    'STAGING_NOTIFICATION_FROM', 'STAGING_STRIPE_PUBLISHABLE_KEY', 'STAGING_STRIPE_SECRET_KEY',
    'STAGING_STRIPE_WEBHOOK_SECRET', 'STAGING_STRIPE_HOSTED_STORAGE_WEBHOOK_SECRET',
    'STAGING_MUX_TOKEN_ID', 'STAGING_MUX_TOKEN_SECRET', 'STAGING_MUX_SIGNING_KEY_ID',
    'STAGING_MUX_SIGNING_PRIVATE_KEY', 'STAGING_MUX_WEBHOOK_SECRET',
    'STAGING_REALTIMEKIT_ACCOUNT_ID', 'STAGING_REALTIMEKIT_APP_ID',
    'STAGING_REALTIMEKIT_HOST_PRESET', 'STAGING_REALTIMEKIT_API_TOKEN',
    'STAGING_YOUTUBE_OAUTH_CLIENT_ID', 'STAGING_YOUTUBE_OAUTH_CLIENT_SECRET',
    'STAGING_YOUTUBE_TOKEN_ENCRYPTION_KEY',
  ];
  for (const name of requiredNames) {
    assert.ok(stagingWorkflow.includes(name), `Staging workflow is missing ${name}`);
    assert.ok(runbook.includes(name), `recovery runbook is missing ${name}`);
  }
});

test('Production deploy workflow secret bundle limitation remains explicit', () => {
  for (const name of ['ADMIN_TOKEN', 'RESEND_API_KEY', 'ADMIN_EMAIL', 'NOTIFICATION_FROM']) {
    assert.ok(deploy.includes(name), `deploy workflow no longer includes expected managed name ${name}`);
  }
  for (const name of ['STRIPE_SECRET_KEY', 'MUX_TOKEN_SECRET', 'YOUTUBE_TOKEN_ENCRYPTION_KEY']) {
    assert.ok(!deploy.includes(name), `unexpectedly adding ${name} to automatic Production secret provisioning requires a separately reviewed recovery plan`);
  }
  assert.match(runbook, /Do not assume the deployment workflow is a complete disaster-recovery secret escrow/i);
});
