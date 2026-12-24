# Weekday Farbrengen — Mandatory Post-Soft-Launch Issues & Live Acceptance

**Purpose:** A single holding document for anything that cannot be resolved through a reasonable, focused pre-launch attempt, plus the mandatory live acceptance work that begins only after the full-scope soft launch.

## Operating rules

- **No live testing before soft launch.** Do not perform live provider, browser/device, payment, media, or integrated end-to-end acceptance tests before the soft launch.
- Before launch, create/configure every required provider account, provision resources, configure secrets/webhooks/OAuth, and complete code/configuration integration.
- Automated CI, unit tests, static checks, and non-live configuration/code review may be performed before launch.
- Do not enter endless troubleshooting loops. Make a focused attempt; if blocked, record the blocker here with evidence, impact, owner action, and next step, then continue with other workstreams.
- A recorded issue is not silently considered resolved or accepted. After launch, triage it and pause only the affected feature when necessary.
- Security/privacy exposure, incorrect charges, lost media, unsafe deletion/archive behavior, and other material financial/data-loss risks remain stop-launch concerns.

## A. Mandatory live acceptance after soft launch

| Workstream | Required live verification | Status |
|---|---|---|
| Community & circles | Submit → review → approve → public listing → creator edit/cancel; confirm private address and management-link isolation | Pending |
| Calendar & discovery | Weekly/monthly, one-off, series, overnight end, Motzaei Shabbos, excluded dates, Hebrew dates, timezone, filters, feeds | Pending |
| Hachlotos / Sources / Resources | Suggestion → pending queue → draft → moderation → publish; Turnstile and no auto-publish | Pending |
| Blog / Nigunim / Duch / Contact | Submission moderation, links/embeds, contact delivery and admin routing | Pending |
| Browser-only recording | Permissions, audio/video recording, automatic download, no server upload, failure recovery | Pending |
| Hosted media | R2 multipart/resumable upload, cancellation, quota, checksums, download, delete, public view count, account isolation | Pending |
| Storage subscriptions | Stripe checkout, recurring invoices, first 2 GB included only for non-paying accounts, paid capacity billing, consent, failure, cancellation, portal, webhook retries | Pending |
| Livestreaming | Stripe checkout/refunds, RealtimeKit host, Mux ingest/playback, private/public viewing, shutdown/reconnect, notices, recording import | Pending |
| Admin & financial tools | Admin vs ordinary-user access, moderation permissions, durable inbox, actuals-only financial reconciliation | Pending |
| YouTube publishing | OAuth, official channel, user-specific playlists, publish/privacy/unpublish/retry | Pending |
| Email & abuse protection | Resend delivery, retries/outbox, preferences/unsubscribe, Turnstile, rate limits | Pending |
| Operations/security/recovery | Backup/restore, migrations, cron, rollback, monitoring, account isolation, privacy, accessibility, supported devices | Pending |

## B. Blockers deferred from pre-launch

Add entries only when a focused attempt cannot resolve an issue. Do not wait on one entry before progressing elsewhere.

| Date | Workstream | Blocker / exact symptom | Attempt made | Risk / affected feature | Required owner action | Next step / status |
|---|---|---|---|---|---|---|
| — | — | No blockers recorded yet | — | — | — | — |

## C. Post-launch defect log

| Date | Environment/device | Workstream | Reproduction steps | Expected vs actual | Severity | Evidence (no secrets/private data) | Fix / status |
|---|---|---|---|---|---|---|---|
| — | — | — | — | — | — | — | — |

## D. Owner reminder — long-term archive retention

**Reminder after soft launch:** decide and document the long-term retention period, retrieval process, deletion process, and user-facing disclosure for verified archive copies. Until this is decided, do not silently delete verified archive copies. The existing Day 88 copy / Day 89 checksum / Day 90 active-copy deletion process must not be interpreted as permission to delete the verified archive.

## E. Live-test evidence standard

For every completed live test, record date/time, environment, provider/account mode (test or production), browser/device, safe reproduction steps, expected result, actual result, and evidence. Never paste API keys, tokens, webhook secrets, private addresses, or private user data into this document.


## F. Pre-launch owner setup items (configuration, not live tests)

These are known account/configuration dependencies from the operations inventory. Complete the account creation, resource provisioning, credential/secret entry, webhook/OAuth setup, and code integration before soft launch. Do **not** perform live acceptance tests as part of this checklist.

| Provider / area | Required pre-launch setup | Current evidence/status | Owner action |
|---|---|---|---|
| Stripe hosted storage | Active USD monthly recurring Price at exactly $0.76 per decimal 2 GB block; dedicated `STRIPE_HOSTED_STORAGE_WEBHOOK_SECRET`; restricted `STRIPE_HOSTED_STORAGE_PORTAL_CONFIGURATION_ID`; Price ID; invoice payment, refund lifecycle, subscription lifecycle, and checkout completion/expiration event subscriptions | Sandbox setup completed: product/Price created, dedicated v2 thin-event destination enabled with all 14 required events, signing secret saved in GitHub Staging environment, and restricted Billing Portal created/configured. PR #103 merged and deployed thin-event retrieval support to Production. No delivery/payment tests run. Sandbox IDs are documented in operations inventory; Production equivalents remain unconfigured | Keep Production billing gated. After soft launch, run the required Stripe Sandbox checkout/invoice/failure/cancel/portal/webhook retry acceptance matrix; do not send test events before soft launch |
| Stripe livestream | Intended account, separated test/live credentials, Staging and Production webhook endpoints/secrets/events, product/price setup, refund event configuration | Payment/provider live acceptance remains pending; do not infer account readiness from code or CI | Confirm intended Stripe account and configure both environments without performing live test transactions |
| Mux | Project, API credentials, webhook signing secret, signing key pair, playback policy | Provider account/credentials and interoperability are not verified | Create/confirm project and add required Worker secrets/configuration |
| Cloudflare RealtimeKit | App, API token, host preset, external RTMP output settings | App credentials and RTMP interoperability are not verified; `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` must remain unset | Create/configure app and preset; integrate credentials; leave confirmation flag unset until post-launch live check |
| Resend | Verified sender/domain, API key, notification sender configuration | Real sender authorization and delivery are not verified | Verify sender/domain and configure `RESEND_API_KEY` and `NOTIFICATION_FROM` in the correct environments |
| Google / YouTube | OAuth client ID/secret, callback URL, token-encryption key, official channel authorization, playlist permissions | OAuth/channel authorization and publishing setup are not verified; publishing remains gated | Create OAuth client, authorize the official channel, prepare playlist access, and store secrets securely |
| Cloudflare Staging | Staging Worker, D1, R2 bindings, dedicated `STAGING_CLOUDFLARE_API_TOKEN`, isolated `STAGING_*` provider secrets, CORS, migration deployment and backup/restore procedure | A manual Staging-only workflow is added; Worker/D1/R2 bindings are declared, but GitHub Staging secrets, remote migration state, and backup/restore readiness are not verified | Create the GitHub `staging` environment secrets, then run the manual workflow to deploy/apply migrations. Do not perform live restore or acceptance drills before launch |
| Cloudflare Production | Production Worker/D1/R2 bindings, provider secrets, feature release controls, backup/rollback and monitoring | Production Worker/D1/R2 identifiers are recorded; hosted uploads/billing remain disabled | Confirm all required production secrets/configuration and release controls are present without enabling customer-impacting features prematurely |

If a setup item cannot be completed after one focused attempt because it requires an account owner login, billing decision, provider approval, or unavailable credential, move it to Section B with the exact reason and continue with the remaining setup workstreams.


## G. Exact pre-launch provider integration map

This section records the Worker bindings and configuration names found in the current source. Create the provider accounts/resources and configure these values in the correct Cloudflare environment before soft launch. Use Cloudflare secrets for credentials/private keys and plain variables only for non-secret IDs/flags as appropriate. Never paste values into GitHub source, documentation, or chat. Keep Staging and Production credentials isolated.

| Integration | Source configuration names / bindings | Pre-launch setup requirement |
|---|---|---|
| Livestream Stripe | `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` | Configure the intended Stripe account, separate Staging test and Production live credentials/endpoints, livestream prices/products, and the livestream webhook signing secret. |
| Hosted-storage Stripe | `STRIPE_SECRET_KEY`, `STRIPE_HOSTED_STORAGE_PRICE_ID`, `STRIPE_HOSTED_STORAGE_WEBHOOK_SECRET`, `STRIPE_HOSTED_STORAGE_PORTAL_CONFIGURATION_ID` | Sandbox product/Price, dedicated v2 thin-event webhook, 14-event subscription, signing secret, and restricted portal configuration are created and saved in the Staging environment. PR #103 provides thin-event retrieval support. Production Live resources/credentials are not configured; do not reuse the livestream webhook secret. |
| Mux | `MUX_TOKEN_ID`, `MUX_TOKEN_SECRET`, `MUX_SIGNING_KEY_ID`, `MUX_SIGNING_PRIVATE_KEY`, `MUX_WEBHOOK_SECRET` | Create the Mux project, API token, signing key pair, and webhook signing secret; configure the playback/signing policy and webhook endpoint. |
| Cloudflare RealtimeKit | `REALTIMEKIT_ACCOUNT_ID`, `REALTIMEKIT_APP_ID`, `REALTIMEKIT_API_TOKEN`, `REALTIMEKIT_HOST_PRESET`, `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` | Create the account/app, API token and host preset; configure external RTMP output. Keep the confirmation flag unset until the post-soft-launch live RealtimeKit-to-Mux interoperability test passes. |
| Resend | `RESEND_API_KEY`, `NOTIFICATION_FROM`, `ADMIN_EMAIL` | Verify the sending domain/address and configure sender/admin notification values in each intended environment. |
| Google / YouTube | `YOUTUBE_OAUTH_CLIENT_ID`, `YOUTUBE_OAUTH_CLIENT_SECRET`, `YOUTUBE_TOKEN_ENCRYPTION_KEY`, `YOUTUBE_PUBLISHING_ENABLED` | Create OAuth credentials and callback, authorize the official channel, prepare playlist permissions, and configure token encryption. Keep publishing disabled until post-launch live acceptance and explicit release approval. |
| Hosted media / R2 | `MEDIA_UPLOADS_ENABLED`, Worker binding `MEDIA_BUCKET` | Provision separate private Staging/Production R2 buckets, bind each environment correctly, configure exact-origin CORS and archive paths. Keep customer uploads disabled until post-launch acceptance and explicit approval. |
| Platform security and maps | `ADMIN_TOKEN`, `TURNSTILE_SECRET`, `GOOGLE_MAPS_API_KEY` | Ensure the admin token and Turnstile secret are set in the intended environments. Configure the approved geocoding key and quota. |
| Core Cloudflare | Worker bindings `DB`, `ASSETS`, `API_RATE_LIMITER` | Confirm environment-specific D1, static asset, and rate-limiter bindings are declared and attached. Do not infer remote Staging readiness from `wrangler.jsonc` alone. |

**Live-test boundary:** Account creation, billing setup, product/price creation, resource provisioning, OAuth app configuration, credential entry, webhook endpoint creation, and code/configuration integration are pre-launch preparation. Sending test transactions, verifying webhook delivery, testing real emails, uploading/playing media, running external RTMP, device/browser acceptance, and YouTube publish/unpublish are post-soft-launch live tests only.
