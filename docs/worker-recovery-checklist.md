# Weekday Farbrengen — Worker Reconstruction & Secret Recovery Checklist

**Purpose:** recover the Production Worker configuration after a provider/Cloudflare outage or loss of the Worker, without exposing secret values or accidentally enabling customer-facing features.

**Status:** documented recovery procedure; not yet rehearsed. This document is an inventory and safe procedure, not proof that any secret value is backed up or recoverable.

## 1. Recovery safety rules

- Never copy secret values into Git, GitHub issues/PRs, D1, logs, screenshots, or ChatGPT.
- Cloudflare Worker secret values are write-only. Do not plan to export or read them back from the existing Worker.
- Recover credentials from the relevant provider account or the owner's approved password/secret manager. If a value cannot be recovered, rotate/reissue it at the provider and update the affected integration deliberately.
- Preserve the existing YouTube token-encryption key. Do not rotate it without a planned migration of the encrypted Production refresh token. If it is lost, the encrypted token may no longer be decryptable and the channel must be re-authorized.
- Preserve the owner-approved `MEDIA_UPLOADS_ENABLED=true` Production setting when reconstructing the current approved configuration. Do not set `YOUTUBE_PUBLISHING_ENABLED=true` or `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED=true` as part of reconstruction. Keep livestream checkout fail-closed.
- A fresh Worker must be isolated: no Production custom domain, no Production D1/R2 bindings, no customer traffic, and no destructive operations. Owner confirmation is required before any Production cutover or destructive restore.

## 2. Source-controlled configuration

Rebuild from the exact approved application commit and its `wrangler.jsonc`. Verify, without changing Production:

- Worker entry point, compatibility date, observability and cron triggers.
- D1 binding `DB` to the intended database.
- R2 binding `MEDIA_BUCKET` to the intended bucket.
- Static assets binding `ASSETS`.
- Rate-limit binding `API_RATE_LIMITER` and its environment-specific namespace.
- Production and Staging remain isolated; never substitute Staging database/bucket IDs for Production or vice versa.
- Production variables are restored from the committed configuration. Hosted uploads are owner-approved and enabled; YouTube publishing and external RTMP/livestream startup remain gated.

Current source configuration includes these non-secret variables (confirm against the selected recovery commit before use):
- `R2_BUCKET_NAME`
- `REALTIMEKIT_ACCOUNT_ID`, `REALTIMEKIT_APP_ID`, `REALTIMEKIT_HOST_PRESET`
- `STRIPE_PUBLISHABLE_KEY`
- `STRIPE_HOSTED_STORAGE_PRICE_ID`, `STRIPE_HOSTED_STORAGE_PORTAL_CONFIGURATION_ID`
- `MEDIA_UPLOADS_ENABLED=true` (owner-approved hosted-upload gate)
- `YOUTUBE_PUBLISHING_ENABLED=false`

`MEDIA_UPLOADS_ENABLED=true` is the approved Production setting and must be preserved by deployments. `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` must remain unset until its separate post-soft-launch interoperability acceptance passes.

## 3. Production Worker runtime secret-name inventory

The following names are required by the application or recorded as Production provider configuration. The inventory contains names only, never values.

| Area | Worker secret names | Recovery source |
|---|---|---|
| Admin and protection | `ADMIN_TOKEN`, `TURNSTILE_SECRET` | Owner-approved secret manager; rotate/reissue the Turnstile secret from Cloudflare if necessary |
| Maps | `GOOGLE_MAPS_API_KEY` | Google Cloud credentials; verify Geocoding and Places API restrictions |
| Email | `RESEND_API_KEY` | Resend; sender verification and real delivery remain a separate final acceptance task |
| Notifications | `ADMIN_EMAIL`, `NOTIFICATION_FROM` | Owner-approved configuration; these are currently passed as Worker secrets by the Production deployment workflow |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_HOSTED_STORAGE_WEBHOOK_SECRET` | Stripe Dashboard; preserve the separation between livestream and hosted-storage webhook signing secrets |
| Mux | `MUX_TOKEN_ID`, `MUX_TOKEN_SECRET`, `MUX_SIGNING_KEY_ID`, `MUX_SIGNING_PRIVATE_KEY`, `MUX_WEBHOOK_SECRET` | Mux Dashboard; reissue API token/signing key/webhook secret if the original values are unavailable |
| RealtimeKit | `REALTIMEKIT_API_TOKEN` | Cloudflare RealtimeKit account |
| YouTube | `YOUTUBE_OAUTH_CLIENT_ID`, `YOUTUBE_OAUTH_CLIENT_SECRET`, `YOUTUBE_TOKEN_ENCRYPTION_KEY` | Google Cloud OAuth credentials and approved secret manager; preserve the existing encryption key or plan re-authorization |

GitHub Actions deployment credentials are separate from Worker runtime secrets:
- `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are used by the application deployment workflow.
- The private backup repository separately uses R2 source/backup access credentials and Cloudflare credentials for backup, restore, and scheduled-job reporting. See that repository's workflow secret references; never copy their values into this document.

## 3A. Staging-only recovery inventory

Staging has a separate GitHub Actions `staging` environment and must be reconstructed with Staging credentials only. Do not substitute Production credentials or resources.

The manual Staging workflow references these GitHub environment secrets (names only):

- Cloudflare access: `STAGING_CLOUDFLARE_API_TOKEN`, plus `CLOUDFLARE_ACCOUNT_ID`.
- Core access/protection: `STAGING_ADMIN_TOKEN`, `STAGING_TURNSTILE_SECRET`, `STAGING_GOOGLE_MAPS_API_KEY`.
- Email: `STAGING_RESEND_API_KEY`, `STAGING_ADMIN_EMAIL`, `STAGING_NOTIFICATION_FROM`.
- Stripe test mode: `STAGING_STRIPE_PUBLISHABLE_KEY`, `STAGING_STRIPE_SECRET_KEY`, `STAGING_STRIPE_WEBHOOK_SECRET`, `STAGING_STRIPE_HOSTED_STORAGE_WEBHOOK_SECRET`.
- Mux: `STAGING_MUX_TOKEN_ID`, `STAGING_MUX_TOKEN_SECRET`, `STAGING_MUX_SIGNING_KEY_ID`, `STAGING_MUX_SIGNING_PRIVATE_KEY`, `STAGING_MUX_WEBHOOK_SECRET`.
- RealtimeKit: `STAGING_REALTIMEKIT_ACCOUNT_ID`, `STAGING_REALTIMEKIT_APP_ID`, `STAGING_REALTIMEKIT_HOST_PRESET`, `STAGING_REALTIMEKIT_API_TOKEN`.
- YouTube: `STAGING_YOUTUBE_OAUTH_CLIENT_ID`, `STAGING_YOUTUBE_OAUTH_CLIENT_SECRET`, `STAGING_YOUTUBE_TOKEN_ENCRYPTION_KEY`.

The Staging workflow maps these to Worker runtime secret names and non-secret variables. It requires the Staging admin token, Turnstile secret, and Google Maps key before migrations/deployment; optional Stripe values must be test-mode. Confirm actual presence from the GitHub Staging environment and provider accounts without exposing values. Staging uses its own D1 database, test R2 bucket, and rate-limit namespace. Keep YouTube publishing disabled; do not enable Production gates as part of Staging recovery.

## 4. Important deployment-workflow limitation

The current Production `.github/workflows/deploy.yml` explicitly prepares only four Worker secret names: `ADMIN_TOKEN`, `RESEND_API_KEY`, `ADMIN_EMAIL`, and `NOTIFICATION_FROM`. Other provider secrets are not included in that workflow's secret bundle, even though the Production Worker has separately configured provider credentials.

Therefore:
- A successful normal deployment is not proof that a brand-new Worker can be reconstructed from GitHub Actions secrets alone.
- Do not assume the deployment workflow is a complete disaster-recovery secret escrow.
- Do not expand the Production deploy workflow to overwrite/reprovision secrets until each GitHub secret's existence, environment, and source has been verified. Missing values must fail closed, not silently create a partially configured Worker.
- A recovery rehearsal must explicitly account for every name in Section 3 and distinguish available, provider-reissuable, and owner-action-required values. No secret value may be printed as evidence.

## 5. Non-destructive reconstruction rehearsal

1. Select and record the exact application commit and matching `wrangler.jsonc`.
2. Create a temporary recovery Worker with a clearly separate name, isolated D1 database, isolated test R2 bucket, and separate rate-limit namespace. Do not attach the Production domain.
3. Validate source-controlled configuration and binding names. Apply only migrations to the temporary D1.
4. Populate the temporary Worker using disposable/test credentials where available. For Production-only credentials, record the recovery source and required owner action without copying or testing the live value.
5. Check secret-name presence and basic format only. Do not log values, hash values, key fragments, or environment dumps.
6. Confirm only the approved hosted-upload gate is enabled; Stripe billing/checkout, livestream startup/external RTMP, and YouTube publishing remain closed. Do not initiate uploads, payments, email, broadcasts, YouTube publication, or customer notifications during a reconstruction rehearsal.
7. Run application tests and isolated D1 restore/equivalence checks. Keep R2 object recovery and pointer reconciliation as separate acceptance items.
8. Record elapsed time and the latest recoverable snapshot timestamp. These are inputs to measured RTO/RPO; do not claim the 8-hour/24-hour targets until a timed drill demonstrates them.
9. Destroy only the temporary recovery resources after evidence is retained. Production remains untouched.

## 6. Production cutover gate

Production reconstruction, secret changes, database restore, R2 pointer changes, domain attachment, traffic cutover, or destructive cleanup require explicit owner confirmation. Before that confirmation, the rehearsal is limited to isolated resources and read-only inspection.

## 7. Current evidence boundary

- D1 backup and isolated remote restore have previously matched all 53 application tables and 133 application-owned schema objects.
- R2 backup and local restore have been verified against a harmless 137,468-byte Production source-bucket fixture. This is not full hosted-recording acceptance.
- Read-only hosted-media reconciliation is merged in private backup repository PRs #17 and #18. PR #18 adds independent checks for retained archive-object pointers as well as current ready-media pointers. The first post-merge scheduled reconciliation against a fresh D1/R2 snapshot has not run yet, so no Production reconciliation result is claimed.
- No full Worker reconstruction rehearsal has yet been completed.
- Approved targets are RPO no more than 24 hours and RTO no more than 8 hours. These remain unproven planning targets.


- Scheduled-run history treats retry-pending provider shutdowns, failed visibility reconciliation, incomplete Mux cleanup, and retried/dead-lettered email outbox work as failed outcomes rather than successful runs.
- Owner-requested media deletion is retried from the scheduled worker until the R2 source and any archived copies are removed.
