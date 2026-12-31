# Weekday Farbrengen — Full-Scope Launch Map

**Objective:** one coordinated full-scope controlled soft launch. Every major product area below is in scope; hosted media, subscriptions, livestreaming, financial tools, and YouTube are not being moved to a later phase.

**Production:** https://weekday-farbrengen.farbrengen.workers.dev  
**Repository:** weekday-farbrengen/weekday-farbrengen

## Workstream map

| # | Workstream | Product scope | What remains to prove |
|---:|---|---|---|
| 1 | Community & circles | Why/Structure/Find/Start/About pages; men-only circles, eight formats (seven core paths plus Mixed), Chabad.ai prompt-copy packet generator; public discovery/maps, circle submission/review, creator private management, edits, suspension/cancellation, join requests and host/admin notices | Full submission → approval → edit → join → cancellation lifecycle; privacy of private address and creator link |
| 2 | Calendar & discovery | Weekly/monthly, one-off, series with optional end date, overnight end times, Motzaei Shabbos toggle, excluded dates, Hebrew calendar, local timezone, English/Hebrew dates, filters and calendar feeds | Live date matrix and timezone/device checks |
| 3 | Hachlotos, Sources & Resources | Seeded public libraries, linked references, visitor suggestions, admin review and draft conversion | Suggestion → pending queue → draft → edit/publish; only approved content public; Turnstile protection |
| 4 | Blog, Nigunim, Duch & Contact | Blog moderation; Chabad.org melodies excluding Nichoach; one combined Heichal Haneginah box with one main-site link; Igrot/Ohel duch; contact/feedback | Verify forms, admin queues, embeds and external links |
| 5 | Browser-only recording | Local audio/video recording, required warning, automatic download, no server storage | Android/iOS Safari/desktop permissions, record/download and failure recovery |
| 6 | Hosted media library | Accounts, private-by-default library, multipart/resumable uploads, cancellation, checksums, quota, public sharing/view counts, download/delete | Staging R2 CORS and credentials; upload/resume/cancel/download/delete/public view tests; 10 GB file and quota reconciliation |
| 7 | Hosted storage subscriptions | $0.76/month per decimal 2 GB block; non-paying base 2 GB included; paid plan charges full approved allocation including first 2 GB; 10% gross-margin pricing rule; consent, payment failure/cancel, 90-day grace/archive | Exact Stripe Price, dedicated webhook secret, restricted Billing Portal; checkout/invoice/failure/cancel/retry tests; real R2 archive/checksum/restore/delete drills; archive-retention disclosure |
| 8 | Livestreaming | Scheduling, Stripe checkout/payment/refunds, RealtimeKit host meeting, Mux ingest/playback, private/public viewing, notifications, scheduler, recording import | Stripe test-mode events; Mux + RealtimeKit real Staging broadcast/shutdown; RTMP confirmation; signed playback; emails; R2 recording import; device tests |
| 9 | Admin & financial tools | Protected admin portal, durable inbox, moderation/content/circle/media/livestream controls, New York calendar-month actuals and reconciliation | Live ordinary-user vs admin access; permissions/queues; actual livestream and hosted-storage receipts/refunds plus recorded expenses; no estimates in actuals totals |
| 10 | YouTube publishing | Publish eligible public media to official channel with user-specific playlists | Google OAuth, official channel authorization, playlist and permission setup; test publish/privacy/unpublish/retry |
| 11 | Email, notifications & abuse protection | Resend delivery, durable inbox, host/requester notices, nearby signup/preferences/unsubscribe, Turnstile, rate limiting | Real sender/mailbox delivery, failure/retry/outbox, preferences/unsubscribe |
| 12 | Operations, security & recovery | Production/Staging separation with a manual Staging deploy workflow, D1 migrations/backups, private R2, scheduled jobs, monitoring, rollback, privacy, account isolation, accessibility | Staging restore/deploy, cron, backups, signed-in access boundaries, privacy scan, rollback rehearsal, supported devices |

## Known external dependencies / owner actions

- **Staging:** prepare the dedicated GitHub `staging` environment secrets, Worker/D1/R2 bindings and exact-origin CORS configuration. Apply migrations through 0044 only through the manual Staging workflow and only with owner authorization. Confirm configuration statically before launch; live feature, upload, backup/restore and browser acceptance checks remain post-soft-launch.
- **Stripe hosted storage:** create active USD monthly Price exactly $0.76 per 2 GB block; configure `STRIPE_HOSTED_STORAGE_PRICE_ID`, separate `STRIPE_HOSTED_STORAGE_WEBHOOK_SECRET`, and restricted `STRIPE_HOSTED_STORAGE_PORTAL_CONFIGURATION_ID`; subscribe the dedicated webhook to invoice payment, refund lifecycle, customer subscription lifecycle, and checkout completion/expiration events listed in `docs/hosted-storage-subscriptions.md`.
- **Stripe livestream:** verify intended test account, test-mode credentials, webhook endpoint/signing secret and event subscriptions; test checkout, payment authentication, failures, refunds, duplicate/out-of-order events and retries.
- **Mux:** project credentials, webhook secret, signing keys and playback.
- **RealtimeKit:** app/API credentials and host preset; prove external RTMP reaches Mux before setting `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED`.
- **R2:** private Staging bucket, exact-origin CORS, multipart upload and archive/verification/restore.
- **Resend:** verified sender identity and real recipient delivery; a configured key is not proof of delivery.
- **Google/YouTube:** OAuth app/client, official channel authorization, playlists, publishing permissions and test lifecycle.
- **Archive policy:** decide and disclose retention duration and retrieval/deletion process for verified archive copies.
- **Devices:** Android Chrome, iOS Safari, desktop Chrome/Edge/Safari for the complete product.

## Execution order

1. Close source-level implementation gaps; merge focused fixes with green automated CI.
2. Set up every required external account and provider configuration before soft launch: Stripe products/prices/webhooks and restricted portal, Mux, RealtimeKit, R2 buckets/CORS/bindings, Resend sender/domain, Google OAuth/YouTube channel/playlists, and all required secrets. Complete code/configuration integration, but do not run live provider acceptance tests.
3. Prepare Staging and Production infrastructure: migrations, backups, restore capability, isolated credentials, bindings, monitoring, rollback, and release guards. Automated CI/unit tests are allowed; no live browser/device/provider acceptance testing before soft launch.
4. Resolve source-level security, privacy, billing-logic, and data-loss risks. If a non-critical integration/setup issue remains stuck after a focused attempt, record it in `docs/mandatory-post-soft-launch-issues.md` and continue with other workstreams.
5. Prepare the complete full-scope release, including all 12 workstreams, with external accounts configured and integrated. Keep dangerous customer-facing actions behind release controls until the owner authorizes activation.
6. Launch the full approved scope together as one controlled soft launch. Only after launch, begin all live provider, browser, device, payment, media, security, and integrated acceptance testing.
7. Fix ordinary usability defects after launch. Pause only the affected feature for security/privacy leaks, incorrect charges, lost media, unsafe deletion/archive behavior, or other material safety failures.

## Definition of READY

Pre-launch setup is READY only when all 12 workstreams are implemented; every required external account is created and configured; provider resources, credentials/secrets, webhooks, OAuth, and code/configuration integrations are in place; Staging and Production infrastructure, migrations, backups, rollback, and monitoring are prepared; automated CI/unit/static checks pass; release controls prevent unverified customer-impacting actions; and no known critical security, privacy, financial, or irreversible-data-loss defect remains. All live provider, browser/device, payment, media, signed-in security, and integrated acceptance testing is mandatory after the soft launch and is tracked in `docs/mandatory-post-soft-launch-issues.md`.

CI green or a successful Worker deployment alone is not READY. When a required step needs owner login, authorization, or a business decision, identify the exact action at that point.

## Current snapshot — 2026-12-24

- Current main commit: `51224327488cc6b6d7dd7ec3d6733fc9ef33942f` (PR #101 squash merge). The last confirmed Production deployment is run `51498843272` at prior main commit `98799e77fe61c0af7d31f264a404684149a8ff80`; its remote D1 migration and Worker/assets deployment succeeded through `0044_admin_refund_review_records.sql`. PR #101 adds migration `0045_media_account_issues.sql` to main; post-merge Production deployment and migration status require workflow confirmation.
- PR #94: successful admin-issued refunds are included in monthly actuals and deduplicated against native webhook refund rows by Stripe refund ID.
- PR #97: partial livestream refunds are recorded individually; the original payment remains succeeded until successful refunds cumulatively cover the original charge.
- PR #99: hosted-storage `refund.canceled` events are processed and reconcile the admin refund audit record.
- PR #100: Stripe-canceled refund outcomes retain an explicit cancellation explanation in the admin audit record.
- PR #101 has been squash-merged into main as `51224327488cc6b6d7dd7ec3d6733fc9ef33942f`. It adds authenticated hosted-media account issue submissions/history, an admin issue queue, and migration `0045_media_account_issues.sql`. The feature is in main; its Production deployment/migration remains unconfirmed until the post-merge workflow result is checked.
- Production hosted uploads remain disabled; hosted-storage billing and YouTube publishing remain gated pending owner/provider setup and release approval.
- Staging remote migration state and backup/restore readiness remain unverified. The manual Staging workflow exists and is explicitly Staging-scoped; do not run it or apply remote migrations without authorization.
- No live provider, payment, media, browser/device, email-delivery, or integrated acceptance tests have been performed. All such acceptance testing remains post-soft-launch only.
- Archive-retention duration, retrieval/deletion process, and user-facing disclosure remain a mandatory owner decision after launch. Preserve verified archive copies until that decision is made.


## Current snapshot addendum — 2026-12-27

The older December 24 snapshot below is historical and is superseded by the current Operations & Environment Inventory, Section 12.

- Current main commit: `ae173fdc83dc131eeb727a6ef084553607b8d2d4` (PR #113; YouTube publishing explicitly disabled in all environments).
- Production deployment workflow #311 (`52038345296`) completed successfully, including application checks, remote D1 migrations, and Worker/assets deployment.
- Production Stripe livestream and hosted-storage resources/secrets, Mux credentials/webhook, and RealtimeKit app/token/host preset are configured. Their live acceptance tests remain deliberately pending.
- Production hosted uploads and hosted-storage billing remain disabled; livestream external RTMP confirmation remains unset; YouTube publishing is explicitly disabled in all environments and the official channel is not connected.
- Resend domain verification remains intentionally last.
- PR #113 merged the configuration-only safeguard for YouTube publishing. PR #107 was closed as superseded.
- PR #104 and PR #114 are held/closed as historical documentation attempts; the current provider setup record is in the Operations & Environment Inventory addendum.
- No live provider, payment, webhook, media, OAuth, email-delivery, browser/device, or integrated acceptance tests have been performed. All remain post-soft-launch work.


## Current launch sequencing addendum — 2026-12-27 (supersedes pre-launch owner-action wording above)

The older dependency list and December 24 snapshot are historical. Use the current Operations & Environment Inventory, Section 12, the Mandatory Post-Soft-Launch Issues document, Section H, and this addendum as the current record.

- Current main commit is `0128c0b1d0165e9640951b091fdd4706a28ced1c`, including PR #115 (post-soft-launch owner-action sequencing) and PR #118 (explicit top-level Production Wrangler targeting). Production deployment #315 (`52040076993`) completed successfully: application verification, dependency audit, 460 automated tests, remote D1 migration check (no pending migrations), Worker/assets deployment, and Production secret provisioning all passed. Wrangler commands now explicitly target the top-level Production environment.
- PR #115's Security checks and CodeQL run #576 both completed successfully. PR #118's required Security, Livestream, and CodeQL checks also passed (runs #690, #1273, and #584).
- Production Stripe livestream and hosted-storage resources/secrets, Mux credentials/webhook, and RealtimeKit app/token/host preset are configured. No live acceptance has been performed.
- The hosted-storage product, $0.76 monthly Price per decimal 2 GB block, restricted Billing Portal configuration, dedicated webhook endpoint, and separate webhook secret are configured. Production hosted uploads and hosted-storage billing remain disabled; the dedicated webhook remains disabled pending post-launch acceptance.
- Livestream checkout remains fail-closed until the RealtimeKit-to-Mux live interoperability check passes. Keep `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` unset until then.
- Production Google OAuth client credentials and token-encryption key are configured, but the official channel is not connected. YouTube publishing is explicitly false in Production, Staging, and Preview.
- Resend domain verification and final sender setup are intentionally postponed until last and are not a pre-launch owner task.
- **No owner login, provider setup, authorization, business decision, live test, or other owner action is required before the soft launch.** All remaining owner participation is scheduled after soft launch and must be handled in the post-launch acceptance sequence.
- After soft launch: complete live provider, browser/device, payment, media, email, OAuth/channel, security, and integrated acceptance; complete the agreed YouTube scope/permission review before channel authorization; verify Resend last after the other acceptance workstreams; decide archive retention/disclosure; and explicitly approve any release-gate changes only after their acceptance evidence is satisfactory.
- Until those checks pass, preserve fail-closed controls: hosted uploads/billing off, Stripe webhooks disabled where recorded, livestream checkout fail-closed, RealtimeKit confirmation unset, YouTube publishing false. The durable in-app/admin inbox remains the notification source of truth until Resend is verified.
- No live provider, payment, webhook-delivery, upload, streaming, email-delivery, OAuth authorization, browser/device, or integrated acceptance tests have been performed.

The full-scope soft launch is the next milestone once the remaining automated/static checks are green and the source-level readiness review identifies no critical security, privacy, billing, or irreversible-data-loss defect. Do not convert post-launch owner tasks into pre-launch blockers.

## Current deployment and release-gate status — 2026-12-27

- Production deployment after PR #143 completed successfully; Production code, assets, D1 migrations, and configured secrets were deployed atomically.
- The owner-triggered Staging deployment [#52102400425](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52102400425) succeeded. It uses the isolated Staging D1 and test R2 bucket; Staging Turnstile is configured. The run did not receive `STAGING_GOOGLE_MAPS_API_KEY` or `STAGING_ADMIN_TOKEN`; PR #145 adds fail-before-migration guards so future Staging deployments cannot silently proceed without them.
- Production hosted uploads/billing remain disabled, livestream checkout remains fail-closed, RealtimeKit external RTMP confirmation remains unset, and YouTube publishing remains disabled in all environments.
- Daily Production source + D1 backup run [#52079100587](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52079100587) succeeded. Enhanced isolated D1 restore passed separately. Independent R2 media backup and restore remains unimplemented pending destination/cost/retention decisions.
- Deployment and automated CI do not constitute live acceptance. All 12 workstreams still require evidence from the post-soft-launch acceptance matrix. Browser/device and provider acceptance cannot be completed by repository-only automation.


## Verified state correction — December 28, 2026

This addendum supersedes stale status statements in this document that say the official YouTube channel is not connected, that Production R2 has no source objects, or that remote deployment/migrations require separate owner authorization.

- **YouTube OAuth:** Production connection health passed. The owner ran the read-only test and confirmed Google refreshed the saved authorization and verified the official **Weekday Farbrengen** channel. No videos or playlists were changed. This is not publishing acceptance; publishing remains disabled.
- **Google OAuth Console:** the owner confirmed the app's publishing status is **In production** (External). Google says Data Access verification is not required for the current scopes. Branding verification is separate and deferred until after hard launch.
- **R2 backup:** workflow [#52232211701](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52232211701) successfully backed up, verified, and restored the actual Production source-bucket test object (137,468 bytes). This supersedes the earlier empty-source-bucket note. It does not replace hosted recording upload/playback/archive acceptance.
- **Deployments/migrations:** separate explicit authorization is no longer required for normal Production deployments, remote D1 migrations, or Staging deployments. Continue the existing deployment safeguards and environment separation.
- **Feature releases:** hosted uploads/storage billing, livestream charging/broadcast, and YouTube publishing remain gated until their own live acceptance evidence is recorded and the owner explicitly approves the relevant release.
- **Remaining acceptance:** community/calendar/map/privacy, hosted-media/Stripe, livestream/RTMP/Mux, YouTube publish lifecycle, supported-device checks, Resend delivery (last), Worker configuration/secret recovery, RPO/RTO, and archive-retention decision remain tracked in the post-soft-launch progress and mandatory-issues documents.


## Current hosted-media and livestream status — December 30, 2026

This addendum supersedes older contradictory status statements in this roadmap.

- Production hosted uploads are enabled (MEDIA_UPLOADS_ENABLED=true) with the private R2 binding. Live upload/resume/cancel/quota/checksum/account-isolation/download/playback/archive acceptance remains outstanding.
- Hosted-storage billing is independently disabled (HOSTED_STORAGE_BILLING_ENABLED=false). Upload enablement does not enable subscription checkout or capacity upgrades.
- Livestream checkout/provider startup remain fail-closed until actual RealtimeKit-to-Mux interoperability is verified; REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED remains unset.
- Both Production Stripe webhook destinations have acknowledged signed pings. This confirms transport only, not billing lifecycle behavior.
- PR #205 added a best-effort browser navigation warning while the host studio is ready/live. It does not guarantee that recording continues after closing the browser or device.
- Livestream lifecycle/provider/recording-import code and regression tests have been reviewed; real provider, R2, payment, and supported-device acceptance remain open.
- Hosted media & livestream remains approximately 65%. No percentage increase is warranted until acceptance evidence is completed.
- Operating boundary: Production only until the full project reaches 100%; no Staging. Keep hosted-storage billing and livestream provider startup gates closed until the relevant evidence passes and the owner approves.
