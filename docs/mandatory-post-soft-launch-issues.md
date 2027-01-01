# Weekday Farbrengen — Mandatory Post-Soft-Launch Issues & Live Acceptance

**Purpose:** A single holding document for anything that cannot be resolved through a reasonable, focused pre-launch attempt, plus the mandatory live acceptance work that begins only after the full-scope soft launch.

## Operating rules

**Current rules — December 30, 2026; these supersede historical pre-launch timing language in this document:**

- The controlled soft launch is active. Until the full project reaches 100%, all development/configuration/testing is Production-only; do not use Staging.
- Complete implementation and automated checks before asking the owner for combined manual acceptance; do not request incremental acceptance during implementation.
- Never send synthetic payment events to Production Live webhook destinations. Do not create live charges/refunds or perform destructive/irreversible tests.
- Hosted uploads are enabled in Production, but hosted-media runtime acceptance is not complete. Hosted-storage billing lifecycle acceptance remains pending.
- Livestream checkout/provider startup remain fail-closed until actual RealtimeKit-to-Mux interoperability is verified and the explicit confirmation gate is deliberately approved.
- Automated CI, unit tests, static checks, and non-live code/configuration review may proceed throughout implementation. A successful CI/deployment or webhook ping is not proof of provider, payment, media, or device acceptance.
- Once the full project reaches 100%, back up Production and restore it to Staging before using Staging for future feature work.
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
| Operations/security/recovery | Backup/restore, migrations, cron, rollback, monitoring, account isolation, privacy, accessibility, supported devices | In progress — latest remote D1 restore passed 2026-12-28 (53 tables and 133 schema objects matched by row-content SHA-256; temporary D1 cleanup passed); R2 source-fixture backup/restore passed, while full hosted-media pointer reconciliation, Worker configuration/secrets recovery, and approved RPO/RTO remain open |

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
| Stripe hosted storage | Active USD monthly recurring Price at exactly $0.76 per decimal 2 GB block; dedicated `STRIPE_HOSTED_STORAGE_WEBHOOK_SECRET`; restricted `STRIPE_HOSTED_STORAGE_PORTAL_CONFIGURATION_ID`; Price ID; invoice payment, refund lifecycle, subscription lifecycle, and checkout completion/expiration event subscriptions | Price ID, dedicated webhook secret, portal configuration, and exact webhook event subscriptions are recorded as not configured in the operations inventory | Create/configure these in the intended Stripe account; enter values only in the correct Worker secrets/configuration |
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
| Hosted-storage Stripe | `STRIPE_SECRET_KEY`, `STRIPE_HOSTED_STORAGE_PRICE_ID`, `STRIPE_HOSTED_STORAGE_WEBHOOK_SECRET`, `STRIPE_HOSTED_STORAGE_PORTAL_CONFIGURATION_ID` | Create the recurring USD $0.76 monthly Price per decimal 2 GB block and the dedicated hosted-storage webhook and restricted portal configuration. Do not reuse the livestream webhook secret. |
| Mux | `MUX_TOKEN_ID`, `MUX_TOKEN_SECRET`, `MUX_SIGNING_KEY_ID`, `MUX_SIGNING_PRIVATE_KEY`, `MUX_WEBHOOK_SECRET` | Create the Mux project, API token, signing key pair, and webhook signing secret; configure the playback/signing policy and webhook endpoint. |
| Cloudflare RealtimeKit | `REALTIMEKIT_ACCOUNT_ID`, `REALTIMEKIT_APP_ID`, `REALTIMEKIT_API_TOKEN`, `REALTIMEKIT_HOST_PRESET`, `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` | Create the account/app, API token and host preset; configure external RTMP output. Keep the confirmation flag unset until the post-soft-launch live RealtimeKit-to-Mux interoperability test passes. |
| Resend | `RESEND_API_KEY`, `NOTIFICATION_FROM`, `ADMIN_EMAIL` | Verify the sending domain/address and configure sender/admin notification values in each intended environment. |
| Google / YouTube | `YOUTUBE_OAUTH_CLIENT_ID`, `YOUTUBE_OAUTH_CLIENT_SECRET`, `YOUTUBE_TOKEN_ENCRYPTION_KEY`, `YOUTUBE_PUBLISHING_ENABLED` | Create OAuth credentials and callback, authorize the official channel, prepare playlist permissions, and configure token encryption. Keep publishing disabled until post-launch live acceptance and explicit release approval. |
| Hosted media / R2 | `MEDIA_UPLOADS_ENABLED`, Worker binding `MEDIA_BUCKET` | Provision separate private Staging/Production R2 buckets, bind each environment correctly, configure exact-origin CORS and archive paths. Keep customer uploads disabled until post-launch acceptance and explicit approval. |
| Platform security and maps | `ADMIN_TOKEN`, `TURNSTILE_SECRET`, `GOOGLE_MAPS_API_KEY` | Ensure the admin token and Turnstile secret are set in the intended environments. Configure the approved geocoding key and quota. |
| Core Cloudflare | Worker bindings `DB`, `ASSETS`, `API_RATE_LIMITER` | Confirm environment-specific D1, static asset, and rate-limiter bindings are declared and attached. Do not infer remote Staging readiness from `wrangler.jsonc` alone. |

**Live-test boundary:** Account creation, billing setup, product/price creation, resource provisioning, OAuth app configuration, credential entry, webhook endpoint creation, and code/configuration integration are pre-launch preparation. Sending test transactions, verifying webhook delivery, testing real emails, uploading/playing media, running external RTMP, device/browser acceptance, and YouTube publish/unpublish are post-soft-launch live tests only.


## H. Current provider setup reconciliation — December 27, 2026

This section supersedes conflicting older provider-setup statements in Section F and the configuration notes in Section G. It records configuration only; it does not mark live acceptance as complete.

| Provider / area | Current pre-launch configuration | Still gated / owner action |
|---|---|---|
| Stripe livestream | Production Live credentials and a dedicated Live webhook destination/secret are configured. | Keep the webhook disabled and checkout fail-closed. After soft launch, test payment intents, authentication, extensions, refunds, duplicate/out-of-order events, and retries. |
| Stripe hosted storage | Production Live product, monthly Price, restricted Billing Portal configuration, dedicated webhook endpoint, and separate signing secret are configured. | Keep hosted uploads and billing disabled and the webhook disabled. After soft launch, test checkout, recurring invoices, payment failure/action required, cancellation, portal, refunds, and webhook retries. |
| Mux | Production API credentials, signing key, webhook secret, and webhook endpoint are configured. | After soft launch, test webhook delivery, ingest, playback, recording completion/import, and failure/retry behavior. |
| Cloudflare RealtimeKit | Production app, API token, and host preset are configured. | Keep `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` unset until the post-soft-launch live interoperability test proves the RealtimeKit-to-Mux path. |
| Google / YouTube | Production OAuth client ID/secret and token-encryption key are configured; callback is in source/configuration. | Official channel is not connected and publishing is explicitly disabled in Production, Staging, and Preview. After soft launch, review the requested YouTube scopes, authorize the channel, set up playlists, and test publish/privacy/unpublish/retry before enabling publishing. |
| Resend | Final domain verification and sender setup are intentionally postponed until last. | Do not verify the domain or run email-delivery tests early. Complete the owner-side domain/sender step after other setup and testing workstreams are ready, consistent with the owner's instruction. |
| Cloudflare Staging | Isolated Staging Worker/D1/R2 bindings and a manual Staging-only deployment workflow are present; provider secrets have been configured in the Staging environment where recorded. | Remote Staging migration state, R2 CORS, backup/restore readiness, and Staging feature behavior remain unverified. Static/configuration review is allowed; no live acceptance before soft launch. |

### Current deployment evidence

- Production deployment workflow #311 (`52038345296`) completed successfully on main commit `17c4452b2e54cf754a8c27b5a47a4f241d01f5a8`, including remote D1 migrations and Worker/assets deployment.
- This successful deployment is not evidence of provider delivery, payment acceptance, media behavior, OAuth authorization, email delivery, or device compatibility.
- PR #113 merged as commit `ae173fdc83dc131eeb727a6ef084553607b8d2d4`, explicitly keeping YouTube publishing disabled in all environments.
- PR #104 and PR #114 are held/closed as historical documentation attempts; the latest provider setup status is maintained in the Operations & Environment Inventory.
 
**Non-negotiable timing:** no live provider acceptance, payment transactions, webhook test events, OAuth channel authorization, email delivery tests, media uploads/playback, external RTMP, or browser/device acceptance before the full-scope soft launch.


## I. Post-soft-launch execution snapshot — 2026-12-27

The current progress tracker is [Post-Soft-Launch Progress](post-soft-launch-progress.md). It records the latest Production deployment and CI results, the status of all 12 workstreams, and the exact backup/restore evidence.

### Backup/restore status correction

The backup workflow is in the separate private repository `ysero28/weekday-farbrengen-backup`, not in this application repository.

- Daily Production source + D1 backup run `51919510277` succeeded on 2026-12-26. The SQL dump passed local SQLite restore/integrity validation with 52 application tables; the dated recovery release is `backup-20261226`.
- The backup workflow's retention step reported 9 recovery releases kept and 0 removed. Its configured retention is daily 30 days, weekly 12 months, and monthly 5 years. The latest Actions artifact is retained for 30 days.
- The separate temporary D1 restore workflow run `50574879000` succeeded on 2026-12-20: checksums passed, the SQL was imported into an isolated temporary Cloudflare D1 database, every table's row count matched for that older 9-table snapshot, and the temporary database was deleted successfully.
- Scope limitation: the workflow verifies import success and per-table row counts, not full row-by-row content equality or complete schema-object equivalence. Strengthen or explicitly accept this limitation before declaring recovery fully signed off.
- Fresh remote restore run [#52041151269](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52041151269) succeeded on 2026-12-27 against `backup-20261226`: checksums passed, the local SQL integrity check passed, all 52 tables imported into an isolated temporary D1, all 52 table row counts matched, and the temporary database was deleted successfully. Production was not modified.
- The current backup bundle contains source and D1 SQL; it does not include R2 media objects or Worker secret values. Document and verify R2 object recovery, Worker configuration/bindings recovery, and secure secret restoration before hosted uploads are enabled.
- Backup/restore readiness remains **in progress**, not complete. Preserve verified archive copies pending the owner's long-term retention decision.

The prior failure on commit `f59d649` was repaired; subsequent daily backup runs are succeeding. The fresh remote restore drill is now complete; remaining recovery work is deeper data/schema verification and full R2/configuration/secrets coverage, not reopening that fixed tag-format defect.


## Current post-soft-launch status correction — 2026-12-27

This addendum supersedes earlier pre-launch timing language and stale provider-setup rows above. The controlled soft launch has begun; live acceptance is now permitted. The fresh isolated remote D1 restore against `backup-20261226` passed in run `52041151269` (52 tables imported and all row counts matched; temporary database deleted). The recovery runbook is merged in the private backup repository. Remaining recovery gaps are R2 object backup/restore, row/schema equivalence assurance, Worker configuration reconstruction, secret recovery verification, and owner-approved recovery owner/RPO/RTO. Current-main Staging deployment and verification are the next operational milestone. Keep hosted uploads/billing, livestream checkout, external RTMP confirmation, and YouTube publishing gated until their respective acceptance and release approvals. Resend sender/domain verification and delivery testing remain last.


## G. Post-soft-launch verification updates — 2026-12-27

### Completed: enhanced D1 restore drill

- Backup workflow run [#52042402719](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52042402719) passed after merging the reserved-metadata comparison fix.
- Verified all 52 application tables by row count and row-content SHA-256; all 130 application-owned schema objects matched.
- The temporary D1 database was deleted successfully. Production D1/Worker were not modified.
- This closes the enhanced D1 row-content/schema-comparison gap for this restore drill, but does not close the broader recovery workstream.

### Staging deployment findings

- Staging-only workflow run [#52042159283](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52042159283) succeeded, including application verification, Staging D1 migrations, Worker/assets deployment, and secret-configuration step.
- `TURNSTILE_SECRET` and `GOOGLE_MAPS_API_KEY` were not supplied by the workflow and were left unchanged; confirm whether each is intentionally absent or configure the correct Staging secret.
- Wrangler warned that top-level values are not inherited into `env.staging.vars`: `REALTIMEKIT_ACCOUNT_ID`, `REALTIMEKIT_APP_ID`, `REALTIMEKIT_HOST_PRESET`, `STRIPE_HOSTED_STORAGE_PORTAL_CONFIGURATION_ID`, `STRIPE_HOSTED_STORAGE_PRICE_ID`, and `STRIPE_PUBLISHABLE_KEY`.
- Do not reuse Production Stripe or RealtimeKit configuration in Staging. Populate only correct Staging-specific non-secret vars/secrets, with Stripe test-mode credentials where applicable. Keep YouTube publishing disabled and all Staging tests isolated from Production resources.
- No live provider/device acceptance is implied by this successful deployment.

### Remaining recovery acceptance

- R2 media-object backup and restore test.
- Worker configuration/binding reconstruction procedure.
- Secret recovery/rotation procedure using secure vault/provider consoles.
- Named recovery owner, RPO/RTO, escalation, validation, and cutover/rollback procedure.
- Owner decision on long-term verified-archive retention.

### Staging Turnstile configuration guard — 2026-12-27

- The latest Staging workflow log showed the Staging Turnstile secret was not supplied. Since public submission endpoints return HTTP 503 when TURNSTILE_SECRET is absent, this would leave circle submissions unusable even if deployment succeeds.
- PR #125 merged. Future Staging deployments now fail before remote D1 migrations or Worker deployment unless the GitHub Actions staging environment provides STAGING_TURNSTILE_SECRET.
- Owner action: add the Staging-specific Turnstile secret to the GitHub Actions staging environment and rerun the manual Staging deployment. Never substitute the Production secret.
- The prior missing Google Maps key remains a follow-up; intersection lookup has alternative providers, but Google remains preferred. No geocoder or public-submission live acceptance is claimed.


### Community & Circles automated regression coverage — 2026-12-27

- PR #124 added creator join-request inbox token/scope regression coverage.
- PR #127 added public-directory privacy regression coverage, including the SQL projection and removal of internal location metadata.
- CI passed 463 tests with zero failures, alongside Worker build, CodeQL, JavaScript analysis, and livestream checks.
- These checks do not replace live Staging acceptance of submission, moderation, approval, creator management, join requests, applicant email, and private-address isolation. Keep the workstream Pending until that evidence is recorded.


### Calendar & Discovery regression coverage — 2026-12-27

- PR #130 added direct regression tests for the admin excluded-date list and Motzaei Shabbos toggle/nightfall rules using the existing circle-date validator.
- Automated security tests passed 465 tests with zero failures; CodeQL, JavaScript analysis, and livestream checks passed.
- Calendar & Discovery remains Pending until Staging acceptance covers weekly/monthly recurrence, one-off/series boundaries, overnight end times, Hebrew dates, timezone behavior, filters, feeds, and admin settings.


### Google-only public intersection verification

- Decision: Google Maps Geocoding is the sole provider for confirming public intersections. TomTom Orbis, HERE, and public OpenStreetMap Overpass geocoding fallbacks are removed. The existing Leaflet/OpenStreetMap map tiles are unchanged.
- The lookup fails closed when the Google key is missing, Google denies the request, quota is exceeded, or no verified intersection is returned. No alternate provider may silently create a pin.
- Configure and restrict `GOOGLE_MAPS_API_KEY` for both the Geocoding API and Places API (New) in Staging and Production. The application code path is shared; only environment-specific secret values differ.
- Google Places (New) powers address, street, and neighborhood suggestions through Worker endpoints; selected place coordinates and public intersections are resolved with Google Geocoding. Photon is removed from the circle form.
- Staging acceptance blocker remains open until the Google key is configured in Staging and a real intersection selection, time-zone lookup, calendar preview, and submission flow are verified. Repeat the same acceptance against Production before opening customer-facing gates.

## Staging deployment evidence update — 2026-12-27

- Owner-triggered manual Staging workflow run [#52102400425](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52102400425) succeeded on main commit `4ace92e3fabfc06d2b1e5d1c6d4b42576b11afc2`; Staging D1 migrations and Worker/assets deployment succeeded. Worker version: `58a82892-3bab-4e39-8e60-b445bc4c1b2d`.
- The workflow confirmed the Staging-specific Turnstile secret and isolated Cloudflare credentials. Bindings point to `weekday-farbrengen-staging-db` and `weekday-farbrengen-media-test`; YouTube publishing is false.
- **Google Maps key not included:** `STAGING_GOOGLE_MAPS_API_KEY` was empty in the workflow run, so the atomic deployment did not provision `GOOGLE_MAPS_API_KEY`. Add the Staging-only key to the GitHub Actions `staging` environment and rerun the Staging workflow if it is not already provisioned directly in Cloudflare. Do not use the Production key. This remains an owner-dependent configuration item.
- Wrangler warned that the remote Staging D1 dashboard configuration lacked `migrations_dir`; the migration step and deployment nevertheless succeeded with the repository configuration. Reconcile dashboard drift before future changes.
- No live browser/device/provider acceptance is claimed by this deployment. The 12-workstream acceptance matrix remains pending. In particular, Staging intersection selection, timezone/calendar preview, and protected submission still need interactive verification.

### Staging admin and Maps secret preflight — 2026-12-27

PR #145 merged as `c40c4301185e710b7bf9f33b00575b36a3cb4efd`. The Staging workflow now requires the GitHub Actions `staging` environment to supply both `STAGING_ADMIN_TOKEN` and `STAGING_GOOGLE_MAPS_API_KEY` before remote D1 migrations or Worker deployment. The previous run #52102400425 omitted both. Owner action: ensure both Staging-only secrets are present in GitHub Actions, then rerun the Staging workflow. Do not use Production credentials. If the Google key was previously configured only in Cloudflare, copy the same Staging-specific key into the GitHub staging environment (not the Production key); the admin token must also be Staging-specific.


## H. December 28, 2026 — verified progress and corrected status

### Closed: YouTube saved-authorization health check
- PR #161 merged as `90dceaf12924981edbf010d05371f73353e21e92`; Production deployment [#52288913279](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52288913279), Security [#52288913418](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52288913418), and CodeQL [#52288913341](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52288913341) passed.
- Owner completed the read-only Test connection check. Google refreshed the saved authorization and verified the official channel identity **Weekday Farbrengen**; the UI confirmed no videos or playlists were changed.
- The owner confirmed Google's OAuth publishing status is **In production**, External user type. Data Access verification is not required per the current Google Console. Branding verification remains deferred until after hard launch.
- This closes only OAuth refresh/channel-identity health. Per-recording consent, admin review, test upload, playlist, privacy, and retry/recovery acceptance remain open. Publishing remains disabled.

### Closed: actual Production R2 source-object backup and restore check
- Backup workflow [#52232211701](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52232211701) found one real test object in `weekday-farbrengen-media`, backed up 137,468 bytes, verified the backup, and passed the restore self-test.
- This supersedes earlier empty-source-bucket-only notes. It validates the backup/restore path for the safe text fixture, but does not replace a hosted recording upload/playback/archive acceptance test.

### Still mandatory
- Hosted-media upload/playback/quota/sharing/download and Stripe hosted-storage checkout, invoice, failure, cancellation, refund, and webhook retry/reconciliation.
- RealtimeKit-to-Mux external RTMP interoperability, provider reconnect/shutdown, recording import, signed playback and device acceptance.
- YouTube publish lifecycle acceptance (keep publishing disabled until separately accepted and explicitly approved).
- Android/iOS Safari/desktop acceptance; Resend sender verification and real delivery/failure/retry (last); Worker configuration/secret recovery rehearsal; approved RPO/RTO; archive retention/retrieval/deletion decision.


## J. Automated hosted-storage lifecycle coverage — December 28, 2026

PR [#164](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/164) is merged and Production deployed. Its five automated webhook lifecycle cases cover checkout activation and consent linkage, customer mismatch rejection, expired checkout and consent revocation, cancellation starting the 90-day archive grace period, and subscription reactivation superseding pending archive work. PR CodeQL, Security, and Livestream checks passed; post-merge Production deployment, Security, and CodeQL passed for the PR #164 commit.

**Acceptance status remains Pending.** These unit/regression cases do not replace live Staging Stripe test-mode checkout, invoice paid/failed/action-required, duplicate/out-of-order/retry webhook, Billing Portal, refund, cancellation/resubscription, quota, or archive-copy/checksum/restore tests. Keep Production hosted uploads, billing, and the dedicated webhook disabled until the full relevant acceptance evidence passes and the owner explicitly approves release.


## K. Latest full remote D1 recovery verification — December 28, 2026

- The latest daily Production D1/source snapshot `backup-20261228` passed the automatic isolated remote restore [#52308313280](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52308313280): all 53 application tables matched by row count and row-content SHA-256, all 133 application-owned schema objects matched, and the temporary D1 was deleted. Production was not modified.
- The private recovery workflow now runs this comparison automatically whenever `LATEST_BACKUP.txt` changes after a new daily backup. Manual dispatch remains available.
- Operations/security/recovery remains **In progress**, not complete: Worker configuration/bindings reconstruction, secure secret restoration, approved RPO/RTO and recovery ownership, and full hosted-media library/pointer-reconciliation acceptance remain outstanding.

## H. Current hosted-media and livestream evidence — December 30, 2026

- Production hosted uploads are enabled by PR #191 / deployment #381 (`MEDIA_UPLOADS_ENABLED=true`, private `MEDIA_BUCKET` binding). Real upload, resume, cancel, quota, checksum, account-isolation, download/playback, and archive/pointer acceptance remain pending.
- Production Stripe webhook destinations for livestream and hosted storage are enabled; signed pings returned `200 OK` on December 29. This verifies webhook transport only. It does not verify checkout, recurring billing, refunds, or customer lifecycle behavior.
- PR #189 fixed the recurring `unstarted_livestream_refunds` SQL ambiguity. The subsequent Production scheduled batch succeeded; no refund was triggered. Real refund lifecycle acceptance remains pending.
- Livestream checkout/provider startup remain fail-closed because `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` is unset. Do not enable it without real RealtimeKit-to-Mux interoperability evidence.
- PR #201/#202 Production deployments fixed credential hashing compatibility and the user-account login query. The owner confirmed username/password sign-in works.

## K. Current hosted-media and livestream gate reconciliation — December 30, 2026

This section supersedes earlier conflicting status rows and setup notes in Sections F, G, and H. Historical entries remain for audit context; do not use their old gate values as current state.

- **Production hosted uploads are enabled** by PR #191 / Production deployment #381 (MEDIA_UPLOADS_ENABLED=true) with the private Production MEDIA_BUCKET binding. This does not mean runtime acceptance is complete. Private upload, resume, cancel/cleanup, quota, checksum, account isolation, download/playback, and archive/pointer reconciliation still require evidence.
- **Hosted-storage billing is separately disabled** in Production by HOSTED_STORAGE_BILLING_ENABLED=false (PR #203). New checkout and capacity upgrades are server-blocked unless explicitly enabled. Existing subscription status, portal, and cancellation paths remain available. Do not describe uploads as disabled merely because billing is disabled.
- **Livestream checkout and provider startup remain fail-closed** because REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED is unset. Keep it unset until real RealtimeKit-to-Mux interoperability, shutdown, playback, and recording-import acceptance passes and the owner explicitly approves the gate.
- **Stripe webhook transport is verified:** both Production webhook destinations returned 200 OK for signed destination pings on December 29. This is transport-only evidence, not checkout, invoice, refund, or subscription lifecycle acceptance.
- **Host close warning is implemented:** PR #205 added a browser beforeunload warning while the host studio is ready/live. Browsers control the wording and may suppress it. It cannot guarantee capture continues after the page/browser/device closes.
- **Current code-level audit:** livestream provider, lifecycle, scheduler, webhook, payment, private playback, and recording-import paths and their regression tests were reviewed. No additional confirmed defect was found in those paths. This does not replace external provider, R2, payment, or device acceptance.
- **Hosted media & livestream progress remains approximately 65%.** Do not increase the estimate based on code review or deployments alone.

The live acceptance rows in Section A remain Pending until their evidence is recorded. Continue Production-only implementation/configuration/testing until the entire project reaches 100%; do not use Staging. Do not send synthetic Live payment events, create live charges/refunds, or run destructive/irreversible tests.


## L. Hosted media and livestream implementation reconciliation — December 31, 2026

- PR #246 is merged and Production deployed as `d8519c676c92396cc6ad2bf6c1669a4ccf565bea`; deployment, remote D1 migrations, Security, and CodeQL passed.
- Implemented in PR #246: owner media management (rename, visibility, revocation, deletion), retryable R2 cleanup coordinated with archive state, private no-store media responses, cursor-paginated library, paid livestream extensions and idempotent settlement, hosted-storage billing recovery/order guards, and scheduled-job outcome classification.
- These changes do not close live acceptance rows in Section A. Keep those rows Pending until their specific evidence is recorded.
- The source-level multipart follow-up adds bounded retries for persisting newly created R2 multipart upload IDs after transient D1 errors. If all D1 checkpoint attempts and R2 abort both fail, the upload remains conservatively held; there is no supported R2 Worker-binding API to enumerate and rediscover an unknown multipart upload ID. Do not release its quota or delete its source/archive object based on an unconfirmed cleanup.
- Current release gates remain unchanged: Production hosted uploads are enabled; hosted-storage billing remains disabled; livestream checkout/provider startup remain fail-closed until actual RealtimeKit-to-Mux interoperability is verified and the owner approves the gate.
- No Staging, live payment/refund, synthetic Live webhook event, destructive R2 operation, or real-customer data mutation was used.

## PR #247 multipart recovery deployment — December 31, 2026

- PR [#247](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/247) merged as `16afc60b6f615842ea4075f5987d537175cd0c9d`; Production deployment [#52983916476](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52983916476) succeeded, including remote D1 migrations and atomic Worker/assets/secrets deployment.
- Post-merge Security checks [#52983916415](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52983916415) and CodeQL [#52983916735](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52983916735) succeeded. PR checks included 596 passing security regression tests.
- D1 multipart checkpoint writes now retry up to three times for newly created hosted-upload and archive multipart IDs. If all checkpoint attempts and R2 abort fail, the ID cannot be rediscovered using the current Worker binding API. The reservation/source/archive remains held fail-closed; do not claim automatic cleanup or release quota without confirmed cleanup.
- This is implementation/CI/deployment evidence only. All runtime acceptance rows remain pending. Hosted-storage billing remains disabled and livestream checkout/provider startup remain fail-closed pending external interoperability and owner approval. Production-only policy remains in force; no Staging, live payment/refund, synthetic Live webhook, destructive R2, or real-customer data mutation was used.



## G. Previously owner-confirmed hosted-media checks — December 31, 2026

Carry forward this evidence; do not request these same checks again:

- **Environment:** Production hosted-media account.
- **Account access:** owner successfully signed in with the account password.
- **Recording:** existing test recording **“WF Hosted Media Test – Renamed”** was confirmed private and ready.
- **Confirmed interactions:** rename, download, privacy controls, and the issue-reporting page.
- **Storage display:** 2 GB included; approximately 495 KB of recording usage.

This partial evidence does not close the full Hosted media row in Section A. Still outstanding are upload/resume/cancel recovery, checksum verification, quota-boundary enforcement, cross-account isolation, deletion, public sharing/view counts, archive/pointer reconciliation, and device-specific coverage. It also does not close Storage subscriptions or Livestreaming. Browser/device details and exact timestamps were not recorded in the prior confirmation, so do not invent them; capture those details only for new tests that are actually needed.
