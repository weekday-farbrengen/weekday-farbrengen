# Weekday Farbrengen — Operations & Environment Inventory

**Last reconciled:** 2026-12-30 (current Production code/configuration and deployment evidence)  
**Source of truth:** repository `wrangler.jsonc`, GitHub Actions deployment records, and explicitly verified project decisions.  
**Safety:** Never place secret values, signed URLs, API tokens, OAuth tokens, or user media paths in this document. Unknown values remain marked unknown.

> **Authority note (2026-12-30):** Sections below contain historical inventory snapshots and may be stale. The current verified state is in Section 19 and supersedes conflicting older rows. In particular, Production hosted uploads are enabled (`MEDIA_UPLOADS_ENABLED=true`); do not rely on older statements that they are disabled. Production-only work is required until the full project reaches 100%; no Staging.

## 1. Cloudflare environments

| Environment | Worker name | Worker URL / custom domain | D1 database | R2 bucket | Hosted uploads flag | Status |
|---|---|---|---|---|---|---|
| Production | `weekday-farbrengen` | `https://weekday-farbrengen.farbrengen.workers.dev` | `weekday-farbrengen-db` (`5202b441-2f62-4473-8cac-35f931192b41`) | `weekday-farbrengen-media` | Not enabled in production `wrangler.jsonc` vars | Main `98799e77fe61c0af7d31f264a404684149a8ff80`; deployment run `51498843272` completed successfully, including remote D1 migrations and Worker/assets deployment |
| Staging | `weekday-farbrengen-staging` | `workers_dev: true`; exact URL not verified | `weekday-farbrengen-staging-db` (`3e27032b-f605-4318-be79-0272de54c19a`) | `weekday-farbrengen-media-test` | `MEDIA_UPLOADS_ENABLED=true` | Configuration verified; live feature tests not performed |
| Preview | Per-PR preview Worker name/URL not recorded | Not verified | Uses staging D1 `weekday-farbrengen-staging-db` | Uses test bucket `weekday-farbrengen-media-test` | `MEDIA_UPLOADS_ENABLED=true` | Configuration verified; live feature tests not performed |

### Scheduled triggers

Production and Staging configurations both declare:

- `* * * * *` — every minute.
- `17 4 * * *` — daily at 04:17 UTC.

Preview configuration inherits the staging D1/R2 bindings and has its own rate-limit namespace. Actual Preview cron execution has not been verified.

### Rate-limit namespaces

| Environment | Namespace ID | Limit |
|---|---:|---:|
| Production | `2612192026` | 180 requests / 60 seconds |
| Staging | `2612192028` | 180 requests / 60 seconds |
| Preview | `2612192027` | 180 requests / 60 seconds |

## 2. Production deployment record

| Item | Verified value |
|---|---|
| Main commit | `98799e77fe61c0af7d31f264a404684149a8ff80` |
| Merged PR | #100 — Clarify canceled refund outcomes in admin audit records (main also includes PRs #94, #97, and #99) |
| Deployment workflow | Run `51498843272` |
| Deployment result | Success |
| Remote D1 migration | Deployment workflow's remote migration step completed successfully with main migration files through `0044_admin_refund_review_records.sql` |
| Worker/assets deployment | Success |
| Production hosted uploads | Still disabled; no `MEDIA_UPLOADS_ENABLED=true` in production `wrangler.jsonc` vars |
| Live Stripe billing | Not activated or tested |
| Cloudflare feature/device tests | Not performed |

Earlier merged changes:
- PR #48 — decimal GB storage correction; Production deployment succeeded.
- PR #47 — hosted-media architecture documentation reconciliation; Production deployment succeeded.

## 3. Stripe hosted-storage configuration

The hosted-storage implementation uses its own D1 billing tables, consent records, event-idempotency records, and webhook route. It does not reuse livestream billing records.

| Configuration | State |
|---|---|
| Existing `STRIPE_SECRET_KEY` | Used by the existing Stripe integration; secret value intentionally omitted |
| `STRIPE_HOSTED_STORAGE_PRICE_ID` | Not configured; code now requires an active USD monthly Price of exactly $0.76 per 2 GB block |
| `STRIPE_HOSTED_STORAGE_WEBHOOK_SECRET` | Not configured in this work |
| `STRIPE_HOSTED_STORAGE_PORTAL_CONFIGURATION_ID` | Not configured; dedicated restricted Billing Portal configuration required |
| Hosted-storage checkout / recurring charges | Not enabled or tested; code price rule is $0.76 per 2 GB block/month |
| Customer card data | Remains with Stripe; never stored in D1 |

Approved customer price rule: $0.76 per 2 GB block per month, including the first 2 GB once subscribed. One Stripe subscription line item uses quantity equal to the total approved 2 GB blocks, producing one combined monthly invoice/payment. Code enforces exactly 76 cents per unit and a $0.47 minimum guard using the $0.10 Cloudflare planning allocation plus the $0.30 fixed Stripe fee and 3.6% variable Stripe fees for a 10% gross margin. The Stripe Price object/ID is not created/configured; hosted-storage checkout and Production billing remain disabled.

## 4. R2 and media storage

| Environment | Bucket | Binding |
|---|---|---|
| Production | `weekday-farbrengen-media` | `MEDIA_BUCKET` |
| Staging / Preview | `weekday-farbrengen-media-test` | `MEDIA_BUCKET` |

- `R2_BUCKET_NAME` matches the environment's bucket.
- Production bucket privacy, lifecycle rules, versioning, and archive retention settings were not re-verified by this inventory update.
- Hosted-media archive retention after Day 90 remains a launch decision. The current archive lifecycle keeps the verified archive copy; it does not yet impose an eventual archive-expiry date.
- Do not infer per-customer R2 free allowances: the R2 free tier is shared at the account level.

## 5. D1 migrations and feature state

- Production D1 migrations through `0044_admin_refund_review_records.sql` were applied by deployment workflow `51498843272` (PR #100). PR #101 adds migration `0045_media_account_issues.sql` to main; its Production application is pending confirmation from the post-merge deployment workflow.
- Staging D1 migration state is not verified; no Staging migration or live feature test was performed as part of this change.
- Hosted uploads remain disabled in Production.
- Stripe hosted-storage billing is not configured or active.
- The 90-day archive code is deployed but has not been exercised against real R2 objects.
- YouTube publishing remains separately configured/disabled pending Google OAuth and channel setup.

## 6. Secrets and notification configuration

Only configuration names and status may be recorded here; never values.

- `RESEND_API_KEY`: previously confirmed configured for Preview and Production; values omitted.
- Admin token: deployment workflow includes the secret-setting step; value omitted.
- Cloudflare API token/account ID: supplied to deployment workflow through GitHub secrets; values omitted.
- No new hosted-storage Stripe Price ID, webhook secret, or portal configuration was created in this work.

## 7. Pre-launch account and integration setup checklist

| # | Acceptance item | Current status |
|---:|---|---|
| 1 | Reconcile current code, migrations, CI and release documentation | PR #101 is merged into main at `51224327488cc6b6d7dd7ec3d6733fc9ef33942f`; confirm post-merge deployment and migration `0045` workflow result |
| 2 | Configure isolated Staging Worker/D1/R2 and GitHub `staging` environment secrets | Configuration/workflow exists; owner-side secret readiness and remote Staging migration state remain unverified |
| 3 | Prepare backups, restore capability, monitoring and rollback for Staging/Production | Readiness requires owner-side confirmation; live restore/rollback drills remain post-soft-launch |
| 4 | Configure Stripe livestream test/live credentials, products/prices, webhook endpoints/secrets and event subscriptions | Code is present; intended account configuration and credentials are not verified; live event/payment tests remain post-soft-launch |
| 5 | Create hosted-storage recurring Price at exactly $0.76 USD/month per decimal 2 GB block, dedicated webhook and restricted Billing Portal | Price ID, dedicated webhook secret and portal configuration are not configured/verified |
| 6 | Configure Mux project, API credentials, signing keys and webhook secret | Account/resource readiness not verified; live interoperability remains post-soft-launch |
| 7 | Configure RealtimeKit app, API credentials, host preset and external RTMP settings | Account/resource readiness not verified; keep `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` unset until post-launch live verification |
| 8 | Configure private Staging/Production R2 buckets, bindings and exact-origin CORS | Bucket names/bindings are in source; remote bucket/CORS readiness and backup/restore readiness are not verified |
| 9 | Configure Resend sender/domain and environment-specific notification settings | Secret was previously reported configured for Preview/Production; sender authorization and actual delivery are not verified |
| 10 | Configure Google OAuth and official YouTube channel/playlists | OAuth/channel authorization and publishing setup are not verified; publishing remains gated |
| 11 | Integrate all required provider credentials/secrets and configuration before soft launch | Source/workflow names are documented in `docs/mandatory-post-soft-launch-issues.md` Sections F and G; actual account values and resource readiness require owner-side setup |
| 12 | Keep hosted uploads, billing and YouTube publishing behind release controls until acceptance and explicit approval | Production hosted uploads are disabled in `wrangler.jsonc`; billing and YouTube publishing remain gated |

## 8. Post-soft-launch live acceptance status

**Timing rule:** all live provider, browser/device, payment, media, signed-in security, and integrated acceptance tests below begin only after the full-scope soft launch. Before launch, complete account creation, provider resource provisioning, credentials/secrets, webhooks/OAuth, and code/configuration integration. Automated CI/unit tests and non-live checks may run before launch.

Not yet completed (post-soft-launch live tests):

1. Staging migration and end-to-end verification.
2. Stripe test checkout, recurring invoice, payment failure, cancellation, and webhook retry tests.
3. Dedicated Stripe Billing Portal configuration.
4. R2 multipart, archive copy, checksum, restore, and deletion drills using real test objects.
5. RealtimeKit/Mux interoperability and recording import tests.
6. Android, iPhone/iOS Safari, and desktop browser testing.
7. Final archive retention duration, disclosure, and eventual deletion policy.
8. Explicit approval to enable Production hosted uploads and billing.

**Operational rule:** a successful GitHub deployment is not proof that Cloudflare feature behavior, Stripe billing, media playback, or device compatibility has been tested. Update this inventory after every environment, resource, migration, secret-name, deployment, or release-gate change.

## 9. Admin financial cost guard

- Dedicated authenticated Admin Portal page: **Financial cost guard & monthly actuals**.
- Migration `0039_admin_financial_cost_guard.sql` adds the monthly expense/revenue ledger, month-end reconciliation status, and initially seeded provider pricing assumptions. Pricing assumptions are not used in the actuals dashboard.
- **Default reporting is actuals only** for the selected current or past month: successful livestream payment events and hosted-storage subscription receipts less successfully recorded refunds, manually entered actual receipts, actual invoice/statement expenses, and actual adjustments. Future months are rejected.
- Actuals-only net result = recorded actual revenue + actual adjustments − recorded actual expenses. No provider estimates, assumed Stripe fees, future usage projections, theoretical session cushion, or budget allocations enter the bottom line or actuals CSV.
- Actual Stripe processing fees and Mux, RealtimeKit, R2, Workers, D1, email, taxes, refunds, support and other charges must be entered from actual statements/invoices until verified automatic feeds exist. Missing actual cost categories appear as reconciliation warnings and are excluded from recorded net rather than estimated.
- Historical-data-based forecasting may be built later as a separate clearly labelled feature; forecast calculations must never feed actuals totals or actuals exports.
- Month-end confirmation is an admin attestation, not an audit. Production billing and hosted uploads are unaffected and remain gated by existing release requirements.


## 10. Full-scope soft-launch readiness — December 24, 2026

- Intended soft-launch scope remains the entire Weekday Farbrengen product, including community/circles, calendar, Hachlotos/Sources/Resources, Blog, Nigunim, Duch, Contact, browser recording, hosted media/storage subscriptions, livestreaming, admin/financial tools, notifications, and YouTube publishing. See `docs/full-scope-launch-map.md`.
- Production Worker URL: `https://weekday-farbrengen.farbrengen.workers.dev`.
- Current main commit: `51224327488cc6b6d7dd7ec3d6733fc9ef33942f`, containing PR #101 (squash merge). The last confirmed Production deployment is run `51498843272` at the prior main commit `98799e77fe61c0af7d31f264a404684149a8ff80`, with migrations through `0044_admin_refund_review_records.sql`. PR #101 adds `0045_media_account_issues.sql`; post-merge deployment and remote migration status must be confirmed separately.
- PR #94 reconciles successful admin-issued refunds into monthly actuals and deduplicates them against native Stripe refund records by Stripe refund ID.
- PR #97 records partial livestream refunds, keeps a payment in `succeeded` until confirmed successful partial refunds cumulatively cover the original payment, and preserves per-refund audit/notification behavior.
- PR #99 handles `refund.canceled` for hosted-storage refunds and reconciles the admin audit record to a terminal failed state.
- PR #100 preserves the explicit reason `Stripe canceled the refund.` in admin audit history for both livestream and hosted-storage webhook paths and direct Stripe results.
- Admin monthly financial reporting remains actuals-only: successful livestream and hosted-storage receipts less successful refunds, manually recorded actual receipts/expenses/adjustments; modeled provider costs and forecasts are excluded from actual totals.
- Hosted-storage pricing remains $0.76 per decimal 2 GB block/month. The non-paying account receives the included 2 GB; a paid subscription charges for the full approved allocation including the first 2 GB.
- PR #101 adds authenticated hosted-media account issue submissions/history and an admin queue. It was squash-merged into main as `51224327488cc6b6d7dd7ec3d6733fc9ef33942f`; migration `0045_media_account_issues.sql` is now in main. Its Production application is not confirmed until the post-merge deployment workflow succeeds.
- No live provider, payment, upload, email-delivery, browser/device, or end-to-end acceptance tests were performed as part of these code changes. Provider account setup and code/configuration integration remain pre-launch tasks; live acceptance remains post-launch only.
- Staging D1 migration state, remote Staging secrets, backup/restore readiness, and end-to-end browser/provider verification remain unverified. Do not label them complete based on CI or Production deployment success.
- Production hosted uploads remain disabled. Stripe hosted-storage Price ID, dedicated webhook secret, and Billing Portal configuration remain unconfigured/unverified. YouTube publishing remains gated pending Google OAuth and channel setup.
- Mux/RealtimeKit interoperability, real recording import/playback, Stripe payment/webhook scenarios, mobile device compatibility, R2 archive/restore/delete drills, YouTube publishing, and final archive-retention policy remain unverified or gated.
- The actuals-only Admin Financial Cost Guard and admin refund/account-review features through migration 0044 are deployed. Missing actual provider/invoice costs remain flagged rather than estimated.
- Full-scope launch workstreams and readiness definition: see [`docs/full-scope-launch-map.md`](full-scope-launch-map.md).
- Integrated acceptance tests and pause/rollback criteria: see [`docs/soft-launch-runbook.md`](soft-launch-runbook.md).

## 11. Documentation reconciliation — December 24, 2026

- README correctly describes the entire product as the full-scope soft-launch target; hosted media, storage subscriptions, livestreaming, admin/financial tools, notifications, and YouTube are not deferred product phases.
- PR #60's fail-closed livestream checkout readiness safeguard and PR #61's Nigunim content correction remain included in main.
- PRs #94, #97, #99 and #100 add refund reconciliation, partial livestream refund accounting, hosted-storage refund cancellation handling, and explicit canceled-refund audit explanations. PR #101 adds hosted-media account issue requests and migration `0045`. Their automated tests passed in CI; live Stripe/provider acceptance remains outstanding.
- The livestream and hosted-storage release checklists must follow the PR #65 timing rule: provider account setup and code/configuration integration before soft launch; all live staging/provider/payment/device acceptance tests after soft launch.


## 12. Verified Production status addendum — December 27, 2026

This addendum is the current status record and supersedes any conflicting older snapshots above. It distinguishes provider configuration from live acceptance: configured credentials/endpoints do **not** mean a provider has been tested.

### Deployment and repository

- Current main commit before this documentation change: `ae173fdc83dc131eeb727a6ef084553607b8d2d4` (PR #113; YouTube publishing explicitly disabled in all environments).
- Production deployment workflow #311 (`52038345296`) completed successfully after PR #28. Application verification, dependency audit, tests, remote D1 migrations, Worker/assets deployment, admin-token step, and notification-secret configuration step all completed successfully.
- PR #112's Production configuration deployment #310 also completed successfully before PR #28.
- PR #113 has now merged, explicitly setting `YOUTUBE_PUBLISHING_ENABLED=false` in Production, Staging, and Preview.
- PR #107 was closed as superseded. PRs #104 and #114 are historical documentation attempts and must not be merged; their provider records are superseded by this addendum.

### Production provider configuration

| Provider / feature | Current verified configuration | Release boundary |
|---|---|---|
| Stripe livestream | Farbrengen Live destination `Weekday Farbrengen Livestream – Production` is enabled at `https://weekday-farbrengen.farbrengen.workers.dev/api/webhooks/stripe`; 10 Thin event types are subscribed. Dedicated Live secret and separate signing secret remain configured. | Destination configuration and Production route deployment are verified. Actual Stripe ping delivery and payment/refund acceptance are not yet verified; checkout remains fail-closed. |
| Stripe hosted storage | Live product `prod_VspLdSDvJXCSMT` (active); monthly Price `price_1Ur3h5Il5zzXQNuoMNPIgMHy` (active, USD $0.76/month per decimal 2 GB block); restricted Billing Portal configuration `bpc_1Ur3ojIl5zzXQNuomXs92Dmn` (active); Farbrengen Live destination `Weekday Farbrengen Hosted Storage – Production` is enabled at `https://weekday-farbrengen.farbrengen.workers.dev/api/webhooks/stripe/hosted-storage` with 14 Thin event types and its separate signing secret. | Hosted uploads and billing remain disabled. Destination configuration and Production route deployment are verified; actual Stripe ping delivery and checkout/invoice/portal acceptance are not yet verified. |
| Mux | Production API token, signing key, webhook signing secret, and Worker secrets are configured. Webhook endpoint is `/api/webhooks/mux`. | No webhook delivery, ingest, playback, recording-import, or device tests. |
| Cloudflare RealtimeKit | Production app and API token are configured; host preset is `group_call_host`. | `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` remains unset until post-soft-launch RealtimeKit-to-Mux interoperability testing. |
| YouTube | Production OAuth client credentials and token-encryption key are configured; callback is `/api/admin/youtube/oauth/callback`. | Official channel is not connected; publishing is explicitly disabled in Production, Staging, and Preview. |
| Resend | Domain verification and final sender setup are intentionally postponed until last, per owner instruction. | No real email-delivery tests before soft launch. |

### Feature gates and outstanding environment evidence

- Production `MEDIA_UPLOADS_ENABLED` remains unset/disabled. Hosted-storage billing remains gated.
- Livestream checkout remains fail-closed until the RealtimeKit-to-Mux confirmation flag is deliberately set after the post-soft-launch test.
- Staging and Preview are isolated from Production in their D1/R2 bindings. Staging remote migration state, R2 CORS, backup/restore readiness, and live feature behavior remain unverified; do not infer readiness from source configuration alone.
- No live payment, refund, upload, streaming, email-delivery, OAuth authorization, browser/device, or end-to-end acceptance tests have been performed. The Stripe Live destination configuration and code-level webhook health-check handling are verified, but actual Stripe ping delivery is still unconfirmed.
- Automated CI/security checks and non-live code/configuration verification are permitted before soft launch; live acceptance remains post-soft-launch only.

### Remaining owner actions

1. **Last pre-launch provider setup item:** verify the Resend sending domain and finalize the Production sender/admin configuration when the rest of setup is complete.
2. **After soft launch:** authorize the official YouTube channel and complete the agreed permission review before enabling publishing.
3. **After soft launch:** choose the long-term retention, retrieval, deletion, and user-disclosure policy for verified archive copies.
4. **After soft launch:** authorize and participate in the mandatory live acceptance matrix. Do not activate billing, hosted uploads, publishing, or streaming before their release gates pass.

No numeric completion percentage is asserted. Provider configuration, code completion, and acceptance evidence are tracked separately.


## 13. Owner-action timing and latest deployment — December 27, 2026

This section supersedes the “last pre-launch provider setup item” wording in Section 12 and any older pre-launch owner-action lists. Per the owner's current direction, **all remaining owner participation is post-soft-launch**.

- Current main commit: `0128c0b1d0165e9640951b091fdd4706a28ced1c` (PR #118; explicit top-level Production Wrangler targeting, following PR #115 launch-sequencing reconciliation).
- Production deployment #315 (`52040076993`) completed successfully. Application verification, dependency audit, 460 automated tests, remote D1 migration check (no pending migrations), Worker/assets deployment, admin-token provisioning, and notification-secret provisioning all completed successfully.
- PR #118's Security, Livestream, and CodeQL checks passed (runs #690, #1273, and #584). Wrangler deployment, D1 migration, and secret commands now explicitly select the top-level Production environment; the previous multi-environment warnings are gone.
- PR #115 Security checks and CodeQL run #576 both completed successfully.
- Production Stripe livestream and hosted-storage resources/secrets, Mux credentials/webhook, and RealtimeKit app/token/host preset are configured. Hosted-storage Live product, monthly Price, restricted Billing Portal configuration, dedicated webhook endpoint, and separate webhook secret are configured. Live acceptance remains pending.
- YouTube OAuth client credentials and token-encryption key are configured; the official channel remains unconnected and publishing remains explicitly disabled in Production, Staging, and Preview.
- Resend domain verification and final sender setup remain intentionally last and are deferred until after soft launch and after the other post-launch acceptance workstreams.
- Production hosted uploads and hosted-storage billing remain disabled; both Stripe Live event destinations are now enabled for their configured webhook routes; livestream checkout remains fail-closed; `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` remains unset; YouTube publishing remains false in all environments.
- No live payment, refund, upload, streaming, email delivery, OAuth authorization, browser/device, or integrated acceptance test has been performed. The two Stripe Live destinations are enabled, but actual ping delivery is not yet confirmed.

### Owner actions after soft launch

1. Participate in the mandatory live acceptance matrix.
2. Review YouTube scopes and authorize the official channel; complete playlist and publishing acceptance before enabling publishing.
3. Verify Resend domain/sender **last**, then test real delivery and failure/retry behavior.
4. Decide and document long-term archive retention, retrieval, deletion, and user disclosure.
5. Approve release-gate changes only after the affected feature's acceptance evidence is recorded.

There is no remaining owner-side pre-launch setup task in the current plan. Continue code/static readiness work and correct any stale documentation; do not block the soft launch on the post-launch actions above. Live acceptance remains mandatory immediately after launch, and customer-impacting features stay safely gated until their checks pass.


## 13. Post-soft-launch operational status — 2026-12-27

This addendum supersedes older deployment and backup/restore status snapshots above. It records evidence, not live feature acceptance.

### Production and CI

- Current main commit at reconciliation: `679f2e11bf86845076ab258de61d2604ace9cf62`.
- Production deployment #316 (workflow run `52040327518`) completed successfully. The workflow completed application verification, remote D1 migration check, Worker/assets deployment, and Production secret provisioning.
- Security checks #693 (run `52040327558`) passed.
- CodeQL #587 (run `52040327529`) passed.
- These results do not prove live provider delivery, user flows, billing, media upload/playback, streaming, OAuth, email delivery, or browser/device compatibility. All such acceptance remains tracked in `docs/mandatory-post-soft-launch-issues.md`.

### Private source and D1 recovery pipeline

The recovery automation is maintained in the separate private repository `ysero28/weekday-farbrengen-backup`.

- Latest daily backup run `51919510277` succeeded on 2026-12-26 at 08:06–08:07 UTC. It exported the Production D1 database, captured the source snapshot, restored the SQL dump into local SQLite, and passed `PRAGMA integrity_check` with 52 application tables.
- The run published `backup-20261226`, updated the latest-backup pointer, and retained a 476,746-byte Actions artifact for 30 days (through 2027-01-25 08:07 UTC).
- Retention cleanup reported 9 releases kept and 0 removed. Configured policy: daily 30 days, Sunday weekly restore points 12 months, and first-of-month monthly restore points 5 years.
- Prior remote restore run `50574879000` succeeded on 2026-12-20. It verified checksums, imported the SQL into an isolated temporary D1 database, compared every table's row count across all 9 tables in that older snapshot, and deleted the temporary database successfully.
- Verification limitation: the remote restore workflow compares per-table row counts, not every row's contents or all schema objects/indexes/triggers. Treat the prior run as an import-and-count drill rather than byte-for-byte database equivalence.
- Fresh remote restore run [#52041151269](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52041151269) succeeded on 2026-12-27 against `backup-20261226`: SHA-256 checksums passed, the SQL dump passed local SQLite integrity validation, all 52 tables imported into an isolated temporary D1, every table's row count matched, and the temporary database was deleted. Production was not modified.

### Recovery coverage gaps and release controls

- The current private recovery bundle contains application source and D1 SQL. It does not contain R2 media objects or Cloudflare Worker secret values.
- Before Production hosted uploads are enabled, document and verify R2 object recovery/versioning and archive restoration. Document Worker bindings/configuration reconstruction and secure secret restoration separately; never put secret values in source control or this inventory.
- Record recovery ownership, RPO, RTO, and the validation/cutover process.
- Production hosted uploads and hosted-storage billing remain disabled; livestream checkout remains fail-closed; `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` remains unset; YouTube publishing remains false in all environments.
- Preserve verified archive copies until the owner decides long-term archive retention, retrieval, deletion, and user disclosure.
- Overall backup/restore readiness is **in progress**, not complete: the latest snapshot has passed remote import and per-table row-count verification, but row/schema equivalence and R2/configuration/secrets recovery remain open. The historical tag-format failure on commit `f59d649` was fixed; subsequent scheduled backups have succeeded.


## 14. Fresh remote D1 restore verification — 2026-12-27

- Run [#52041151269](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52041151269) restored the latest `backup-20261226` release into an isolated temporary Cloudflare D1 database.
- SHA-256 checksums passed for the SQL and source archives. Local SQLite integrity passed. The dump contained 52 application tables.
- Remote import completed: 387 SQL queries, 52 tables, 1,101 rows written. All 52 table row counts matched the source dump.
- Temporary D1 deletion succeeded. No Production D1 or Worker mutation occurred.
- Remaining limits: no row-by-row content or complete schema-object equivalence comparison; no R2 media-object recovery, Worker configuration/binding reconstruction, or secret restoration drill.
- Staging remains a separate post-launch workstream. Its manual-only deployment workflow has a previous successful run at commit `6be04fca74b81dafc4c63ea3c50c636fead24f8e`; no newer Staging deployment was found after soft launch. The next Staging step is to deploy the current main commit to the isolated Staging Worker/D1/R2, confirm migrations and secrets, then execute Staging acceptance without touching Production.


## Current verified status superseding older inventory snapshots — 2026-12-27 02:05 UTC

- Application main includes documentation-only PR #121 at `d0660b4cb6349a60a60bae2396bdd5625e17b1dc`. No Production Worker deployment was triggered by that docs-only merge. Latest verified Production deployment remains run `52040327518` / deployment #316 for app commit `679f2e11bf86845076ab258de61d2604ace9cf62`.
- The current production hosted-storage product, monthly Price, dedicated webhook endpoint/signing secret, and restricted Billing Portal configuration are configured as recorded in the current project setup. This supersedes older inventory rows claiming those objects were not created. Hosted uploads and billing remain gated pending live acceptance and release approval.
- Production livestream Stripe credentials/webhook, Mux credentials/webhook, and RealtimeKit app/token/preset are configured. The live RealtimeKit-to-Mux acceptance test is still outstanding; `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` remains unset and livestream checkout remains fail-closed.
- Production YouTube OAuth client credentials and token-encryption key are configured, but the official channel is not connected and publishing remains false in Production, Staging, and Preview.
- Production `RESEND_API_KEY`, `ADMIN_EMAIL`, and `NOTIFICATION_FROM` were provisioned during deployment #316. Domain/sender verification and real delivery testing remain intentionally last.
- Fresh isolated D1 restore run `52041151269` passed against `backup-20261226`; all 52 table row counts matched and temporary D1 cleanup succeeded. Private recovery runbook PR #2 is merged. R2 object recovery, Worker reconstruction, secret recovery exercise, and approved RPO/RTO remain open.
- Current-main Staging deployment and verification remain outstanding. The workflow is manual-only; the latest verified Staging deployment is still the earlier run at commit `6be04fca74b81dafc4c63ea3c50c636fead24f8e`. Historical missing-secret log entries are not proof of current secret absence; current readiness must be checked during the next Staging run.
- No Production uploads/billing, livestream checkout, external RTMP confirmation, or YouTube publishing gate was enabled by these documentation changes.

## Current Staging deployment evidence — 2026-12-27 11:35 UTC

- Manual Staging workflow run [#52102400425](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52102400425) succeeded on main commit `4ace92e3fabfc06d2b1e5d1c6d4b42576b11afc2`.
- Staging D1 migrations applied; Worker/assets deployed as version `58a82892-3bab-4e39-8e60-b445bc4c1b2d`.
- Verified deployment bindings: `weekday-farbrengen-staging-db`, `weekday-farbrengen-media-test`, and Staging rate-limit namespace. Staging Turnstile secret was present. Staging `MEDIA_UPLOADS_ENABLED=true` is isolated to the test R2 bucket; Production is not affected. YouTube publishing remains false.
- `STAGING_GOOGLE_MAPS_API_KEY` was empty in the workflow run, so `GOOGLE_MAPS_API_KEY` was omitted from the atomic secret bundle. Add the correct Staging-only key to the GitHub Actions `staging` environment and redeploy if not already provisioned directly in Cloudflare. Do not copy the Production key.
- Wrangler reported that the pre-existing remote Staging D1 dashboard config lacked `migrations_dir`; repository config includes it and the migration step completed. Review this remote config drift.
- This is deployment evidence only. Live feature acceptance remains pending. A successful deploy does not verify browser flows, provider delivery, billing, uploads, or device compatibility.

### Daily recovery backup — 2026-12-27

Private backup workflow run [#52079100587](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52079100587) succeeded. Production D1 export, source snapshot, file validation, release/retention, manifest update, and recovery bundle retention all passed. R2 media-object backup and Worker secret recovery remain outside this pipeline.

### Staging preflight guard — PR #145

PR #145 merged as `c40c4301185e710b7bf9f33b00575b36a3cb4efd`. The Staging workflow now fails before remote D1 migrations unless `STAGING_ADMIN_TOKEN` and `STAGING_GOOGLE_MAPS_API_KEY` are both present in the GitHub Actions `staging` environment. The last successful Staging run omitted both from its secret bundle. Configure the Staging-only GitHub environment values and rerun before relying on Staging admin moderation or Google Places/intersection lookup.


## Current deployment and dependency reconciliation — 2026-12-27 12:08 UTC

This addendum supersedes older deployment and Staging-secret snapshots above.

### Production

- Main commit: `9cac3322ae8159a81422e52f9d8402a5cb072055`.
- Production deployment run [#52105972170](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52105972170) succeeded using Wrangler 4.177.0. Worker version: `50ff9a8f-93a3-490a-8916-135e0cfe032b`.
- The deployment ran 470 automated tests (0 failures), `npm audit --audit-level=high` found 0 vulnerabilities, no remote D1 migrations were pending, and the Worker/assets plus four GitHub-managed Production secrets deployed atomically.
- Production continues to use the Production D1 database, Production R2 bucket, and Production rate-limit namespace. YouTube publishing remains false. Hosted uploads/billing and livestream checkout remain gated; no feature release flag was opened.
- `@hebcal/core` is now 6.17.2 and Wrangler is now 4.177.0. Both dependency PRs passed all five required checks before merge; post-merge Security checks and CodeQL passed.

### Staging

- Latest owner-triggered Staging run [#52104792825](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52104792825) succeeded on commit `2d6648d706761114fcaa5e755d6adc77cfc992da`. Worker version: `09ca21f2-2089-4bd2-8fc8-06619130131d`.
- Preflight confirmed Staging-only `STAGING_ADMIN_TOKEN`, `STAGING_GOOGLE_MAPS_API_KEY`, and `STAGING_TURNSTILE_SECRET`. The deployment log confirms the isolated Staging D1 database, test R2 bucket, and Staging rate-limit namespace.
- Staging RealtimeKit account/app/preset and hosted-storage price/portal identifiers were supplied from Staging-specific configuration. No Staging Stripe secret or publishable key was supplied; checkout/billing acceptance remains unavailable and must use Stripe test-mode credentials only.
- Staging media uploads remain enabled only against `weekday-farbrengen-media-test`; YouTube publishing remains false. This is configuration/deployment evidence, not live upload or provider acceptance.
- Wrangler warned that top-level `vars` are not inherited by `env.staging.vars`. The Staging workflow explicitly passes configured Staging variables. Continue to keep optional Staging Stripe values separate and review the remote D1 dashboard `migrations_dir` drift when convenient.

### Recovery and release boundary

- Daily source + Production D1 backup run [#52079100587](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52079100587) succeeded. Enhanced isolated D1 restore run [#52042402719](https://github.com/weekday-farbrengen/weekday-farbrengen-backup/actions/runs/52042402719) verified all 52 tables by row-content SHA-256, all 130 application schema objects, and temporary database cleanup.
- Neither backup pipeline covers R2 media objects or Worker secret values. Keep Production hosted uploads/billing disabled until independent R2 recovery is implemented and verified. Worker configuration/secrets recovery rehearsal and approved RPO/RTO/cutover procedures remain open.
- Preserve verified archives until the owner decides long-term retention/retrieval/deletion policy. Defer API token/key cleanup until the site is fully in production.

## 12. Current operational state reconciliation — December 28, 2026

This section supersedes any older status statements above that conflict with the current verified state. Historical deployment identifiers and earlier setup notes are retained as history, not as the current state.

### Production and admin portal
- Production main commit: `bd2cfbe31946c9044c9c651f7b356539d0db6b3b` (PR #156).
- Production deployment workflow run [#52228250266](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52228250266) completed successfully.
- The redesigned admin navigation is deployed: Dashboard, Review queue, Circles, Inbox & support, Media & YouTube, Content, and Finance. Desktop uses a sticky side navigation; mobile navigation groups can expand/collapse.
- Owner's quick mobile usability review is still pending. This is feedback, not a deployment blocker.
- Soft launch is active. Live acceptance tests are now permitted, but customer-facing feature gates remain closed until each relevant acceptance check passes and the owner authorizes release.

### D1 and source backups
- Daily Production D1 export and source snapshot workflow run [#52079100587](https://github.com/weekday-farbrengen-backup/actions/runs/52079100587) succeeded.
- The isolated D1 restore verification run [#52042402719](https://github.com/weekday-farbrengen-backup/actions/runs/52042402719) passed, including schema and row-content comparisons.
- These backups do not include Worker secret values.

### R2 media backups and restore readiness
- Production source bucket: `weekday-farbrengen-media`.
- Private backup bucket: `weekday-farbrengen-media-backups`.
- The automated daily R2 backup workflow is configured and its latest verified run [#52190552549](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52190552549) succeeded. Its source bucket listing contained zero media objects, so that run did not demonstrate recovery of an actual recording.
- The restore-drill implementation was merged in [backup repository PR #11](https://github.com/ysero28/weekday-farbrengen-backup/pull/11) at `3b8f6ebd48e78940857d0c4b1e71501a707910cd`. Its compile and unit-test workflow passed. The first live R2 run with the new drill, [#52232211701](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52232211701), completed successfully: the Production source bucket listing was empty; the new temporary destination-bucket write/read/local-restore self-test passed for one 72-byte fixture; the latest empty snapshot was restored and verified; and the fixture was deleted. The backup destination credentials and restore path are therefore verified. Actual source-media recovery remains unproven until a real safe media object exists in the Production source bucket.
- Even after PR #11 merges and its self-test passes, a real source-object backup and recovery check remains outstanding until a safe test media object exists in the Production source bucket.
- Approved retention remains daily 30 days, weekly 12 months, monthly 5 years.

### YouTube
- The official Production YouTube channel **Weekday Farbrengen** is connected through Google OAuth. The refresh token is encrypted in Production D1 using the configured encryption key.
- Publishing remains disabled in Production, Staging, and Preview. No video has been uploaded or changed.
- Owner-authorized per-recording consent, admin review, resumable upload, playlist creation, and retry flows are implemented in code. The end-to-end publish/privacy/unpublish/retry path has not been accepted.
- Google OAuth consent app remains in Testing according to the latest setup record; refresh tokens in Testing expire after seven days. Moving the OAuth app to Production and completing Google's verification requirements remains an owner/provider task before unattended long-term publishing can be relied upon.
- Do not rotate the token-encryption key without a planned migration of the encrypted refresh token.

### Hosted recording, storage billing, livestream, and email
- Hosted recording/storage and livestream code/provider integrations are present, but Production hosted uploads/storage billing and livestream checkout/broadcast remain gated off.
- Real R2 upload/playback/restore, Stripe billing/webhook/refund, Mux/RealtimeKit interoperability, livestream RTMP, and mobile/desktop acceptance are still outstanding.
- `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` must remain unset until the real RTMP interoperability test passes.
- Resend sender/domain verification remains intentionally last; do not claim email delivery is verified before an actual delivery and failure/retry test.

### Deferred operational cleanup
- API-token/key/credential audit and revocation of obsolete or duplicate credentials remains a post-full-production cleanup item, not a launch blocker.
- Long-term retention policy for verified archive copies still requires the owner's decision. Until then, preserve verified archive copies rather than silently deleting them.

### Current owner-dependent items
1. Review the redesigned admin navigation on a phone and report any confusing labels or sections.
2. Provide or authorize a safe test media object so the actual Production R2 source-to-backup-to-restore path can be verified.
3. Participate in the real hosted recording/storage, livestream/RTMP, and YouTube publish/privacy/retry acceptance checks when ready.
4. Move the Google OAuth app out of Testing and complete Google's verification process before relying on long-lived unattended publishing.
5. Complete Resend sender verification last and decide archive retention policy.

**Release rule:** Successful code checks and deployment are not substitutes for the live acceptance evidence above. Keep every unaccepted customer-impacting feature fail-closed.


## 13. Verified post-soft-launch evidence — December 28, 2026

This addendum supersedes conflicting earlier status statements in this inventory, including the December 27 OAuth Testing assumption and the earlier empty-source-bucket R2 restore status.

### Production deployment and YouTube connection
- PR #161, “Add a safe YouTube connection health check,” merged as `90dceaf12924981edbf010d05371f73353e21e92`.
- Production deployment run [#52288913279](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52288913279), Security checks [#52288913418](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52288913418), and CodeQL [#52288913341](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52288913341) all completed successfully.
- The owner ran the deployed **Test connection** control. Result: “Connection verified: Weekday Farbrengen. Google successfully refreshed the saved authorization. No videos or playlists were changed.”
- This proves the saved Production refresh authorization is usable and the connected channel identity matches the official Weekday Farbrengen channel. The owner separately confirmed Google's OAuth publishing status is **In production** (user type External); Google's Data Access page says verification is not required for the requested scopes. The branding page still says branding is not being shown; branding/domain verification is deferred until after hard launch.
- The earlier statement that the OAuth app remains in Testing is stale and incorrect; do not use the seven-day Testing-token expiry assumption for this app.
- YouTube publishing remains explicitly disabled in Production, Staging, and Preview. No video or playlist was created, uploaded, edited, or deleted. The publishing lifecycle (per-recording consent, admin review, upload, playlist, privacy, retry/recovery) still needs separate acceptance before any release-gate change.
- Do not rotate `YOUTUBE_TOKEN_ENCRYPTION_KEY` without a planned migration of the encrypted Production refresh token.

### Actual Production R2 source-object recovery
- The owner placed a harmless plain-text test object, `weekday-farbrengen-restore-test.txt`, at the root of the Production source bucket `weekday-farbrengen-media`.
- Backup workflow run [#52232211701](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52232211701) completed successfully against the actual source object: it found one object, backed up 137,468 bytes, verified the backup, and passed the restore self-test.
- This closes the previous gap that only an empty source bucket had been backed up. It verifies the source-object backup and restore path for this test object; it is not yet a full production recording upload/playback/archive acceptance test.
- Keep the test object until cleanup is intentionally scheduled. Do not remove customer media. The approved backup retention remains daily 30 days, weekly 12 months, and monthly 5 years.

### Remaining release boundary
- Hosted uploads/storage billing, livestream checkout/broadcast, external RTMP confirmation, and YouTube publishing remain gated pending their own live acceptance evidence and explicit owner release approval.
- Still outstanding: hosted-media upload/playback/quota/billing acceptance; Stripe test-mode webhook/payment/refund/cancel/retry checks; RealtimeKit-to-Mux RTMP and recording-import acceptance; Android/iOS/desktop checks; YouTube per-recording publish/privacy/retry acceptance; Resend sender verification and real delivery (last); archive-retention decision; Worker configuration/secrets recovery rehearsal and approved RPO/RTO.


## 14. Current verified post-soft-launch state — December 28, 2026 (latest)

This addendum supersedes conflicting status snapshots above. Historical records are retained for audit context; use this section and the progress tracker for the current state.

### Hosted-storage lifecycle regression coverage
- PR [#164](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/164) merged as `bf45f1065ad132298900aed4a90d1c3014a0a889` and Production deployment [#52306629673](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52306629673) succeeded.
- Its Security checks [#52306629681](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52306629681) and CodeQL [#52306629763](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52306629763) passed; PR CodeQL [#52298777944](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52298777944), Security [#52298777947](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52298777947), and Livestream feature checks [#52298778202](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52298778202) also passed.
- Five automated cases now cover matching checkout completion/consent linkage, mismatched-customer rejection, expired checkout/consent revocation, cancellation and 90-day archive grace, and subscription reactivation superseding archive work.
- This is automated regression coverage only. It does not establish live Stripe checkout, invoice, portal, refund, retry, or archive acceptance. Production hosted uploads, billing, and the dedicated webhook remain disabled pending the relevant acceptance and explicit release approval.

### Documentation reconciliation PR #165
- PR [#165](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/165) merged as `349975f900977d9e61315d81ad60c287f58d4810`. It records PR #164's test evidence and deployment state in the progress tracker.
- Its Production deployment [#52307260423](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52307260423) and Security checks [#52307260431](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52307260431) succeeded. Post-merge CodeQL [#52307260531](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52307260531) was still in progress at the time of this addendum. No application behavior, secrets, configuration, migrations, or feature gates changed.

### Other confirmed current evidence
- YouTube OAuth Production refresh and official channel identity were confirmed by the owner through the deployed read-only Test connection action. No videos or playlists changed. Publishing remains disabled.
- The Production R2 backup/restore workflow successfully backed up and verified the owner's harmless source object `weekday-farbrengen-restore-test.txt` (137,468 bytes) in `weekday-farbrengen-media`, including the restore self-test. This verifies the source-object backup path for that fixture, not hosted recording upload/playback acceptance.
- The approved R2 backup retention remains daily 30 days, weekly 12 months, monthly 5 years. Preserve the test object until cleanup is deliberately scheduled; do not delete customer media.
- Google OAuth publishing status is In production / External; Data Access verification is not required according to the owner's Google Console. Branding/domain verification is deferred until after hard launch. Do not describe the OAuth app as Testing.
- Production hosted uploads/storage billing, livestream checkout/broadcast, external RTMP confirmation, and YouTube publishing remain gated. Resend sender verification/delivery remains last. Archive retention decision, Worker configuration/secret recovery rehearsal, approved RPO/RTO, and post-full-production credential audit remain outstanding.
- Staging deployment and end-to-end acceptance remain a separate workstream. Do not infer Staging readiness from Production deployment success. Staging Stripe checkout acceptance requires isolated Stripe test-mode credentials; never use Production Live credentials in Staging.


## 15. Recurring R2 source-object backup verified — December 28, 2026

- The scheduled/private R2 media backup run [#52259824525](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52259824525) completed successfully after the owner-provided Production source test object had been backed up once.
- It found and backed up one object totaling 137,468 bytes in the Production source bucket, wrote a new snapshot, verified the snapshot, passed the restore self-test, and reported the snapshot as restore-tested. Five snapshots were retained; no expired snapshots or unreferenced blobs were removed.
- This confirms the recurring backup path continued to include the real source-bucket fixture after the initial drill. It does not establish full hosted-recording upload/playback/archive acceptance, Worker configuration reconstruction, or secret restoration.
- Keep the test object until cleanup is deliberately scheduled. Continue the approved daily 30-day / weekly 12-month / monthly 5-year retention policy.


### Daily Production D1/source recovery snapshot — December 28, 2026

- Private recovery workflow run [#52258237803](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52258237803) succeeded. It exported Production D1 and the source archive, validated the SQL export, restored the dump into local SQLite, and passed `PRAGMA integrity_check` with **53 application tables**.
- The daily release `backup-20261228` was published, with 11 recovery releases retained and none removed. The 567,517-byte workflow artifact is retained for 30 days. The workflow also reported success to the Production D1 scheduled-job record.
- The latest previously completed isolated remote-D1 restore comparison covered the earlier 52-table snapshot. A fresh remote isolated restore/equivalence drill against the new 53-table snapshot is still required before claiming that the newest snapshot has passed remote restore verification.
- The D1/source backup bundle does not contain R2 media objects or Worker secret values. R2 backup is a separate workflow; Worker configuration/secrets recovery and approved RPO/RTO remain open.


## 16. Latest 53-table remote D1 restore passed — December 28, 2026

- The private recovery repository's automatic isolated restore run [#52308313280](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52308313280) completed successfully against the latest Production D1/source release `backup-20261228`.
- The source SQL passed local integrity validation; the isolated temporary D1 import succeeded; all **53 application tables** matched by row count and row-content SHA-256; all **133 application-owned schema objects** matched; and temporary database deletion succeeded. The run reported success to the Production scheduled-job record. Production D1 and Worker were not modified.
- Private backup repository PR [#13](https://github.com/ysero28/weekday-farbrengen-backup/pull/13) now automatically triggers this remote restore workflow whenever `LATEST_BACKUP.txt` changes on `main` after a daily release. Manual dispatch remains available. The first automatic run on merge passed.
- This closes the latest-snapshot remote D1 restore gap. Overall recovery readiness remains in progress because Worker configuration/bindings reconstruction, secure secret restoration, approved recovery owner/RPO/RTO, and a full hosted-media library/pointer-reconciliation drill remain open.
- The separate R2 backup continues to verify the actual harmless 137,468-byte Production source fixture; this does not substitute for hosted recording upload/playback or full media-library restore acceptance.

## 17. Current Staging deployment and acceptance boundary — December 28, 2026

- The current-main manual Staging deployment [#52317800149](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52317800149) completed successfully on December 28, 2026. The isolated Staging application preflight, required Staging credential checks, secret/configuration preparation, remote D1 migration step, and Staging Worker/assets deployment all passed.
- The workflow confirmed isolated Staging deployment only. The Staging Worker remains bound to the Staging D1 database and test R2 bucket; this deployment did not modify Production.
- Staging Turnstile, Google Maps, admin, Mux, RealtimeKit, and YouTube credentials were supplied to the deployment. `YOUTUBE_PUBLISHING_ENABLED` remains `false`.
- Staging Stripe test-mode publishable/secret keys and both billing webhook signing secrets were absent from this run. Hosted-storage price and portal configuration identifiers were supplied, but that is not sufficient for checkout/webhook acceptance. Add only Staging Stripe test-mode credentials before billing acceptance; never copy Production Live credentials into Staging.
- No live feature acceptance is implied by a successful deployment. Community, calendar, map, content, notifications, media, livestream, billing, YouTube publishing, device, and signed-in security acceptance remain separately tracked. Do not open customer-facing gates on deployment evidence alone.
- Production main commit at the time of this reconciliation is `5e9d4efbfc651cd8d1f9f012698ec608708de5b7`. Production deployment [#52309003375](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52309003375), Security [#52309003298](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52309003298), and CodeQL [#52309003320](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52309003320) all completed successfully.
- Latest isolated remote D1 restore [#52308313280](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52308313280) remains passed for all 53 application tables and 133 application-owned schema objects. Full hosted-media library/pointer reconciliation, Worker reconstruction, secret recovery rehearsal, and approved RPO/RTO remain open.


## 18. Recovery automation and owner-approved targets — December 29, 2026

- Daily Production D1/source backup [#52480830682](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52480830682) succeeded. Production R2 media backup [#52482983518](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52482983518) backed up one 137,468-byte source object, verified its SHA-256, and passed both local restore tests. This remains a harmless source-bucket fixture, not proof of full hosted-recording library acceptance.
- Private backup repository PR [#15](https://github.com/ysero28/weekday-farbrengen-backup/pull/15) merged as `995fa1a50b0e8c9531c77efb03012afbd2cfe19e`. The daily D1 backup now explicitly dispatches the isolated remote D1 restore workflow after publishing the latest recovery manifest. Its PR checks passed; the first post-merge daily backup/dispatch/restore cycle is still pending and must be verified before marking the automation end-to-end proven.
- Owner-approved recovery targets are now recorded in the private recovery runbook: target RPO no more than 24 hours and target RTO no more than 8 hours. These are targets, not measured recovery performance. The site owner is the recovery decision-maker/escalation owner; no Production traffic cutover or destructive restore is authorized without owner confirmation.
- Remaining recovery work: verify the first post-merge automatic remote restore; rehearse Worker configuration reconstruction and secure secret restoration; complete full hosted-media library/object-pointer reconciliation; measure actual RPO/RTO in a controlled drill. Keep Production hosted uploads and billing disabled until the separate acceptance gates pass.

## 19. Current Production reconciliation — December 30, 2026

### Repository and deployment

- Canonical repository: `weekday-farbrengen/weekday-farbrengen`; production branch: `main`.
- Current reviewed Production deployment sequence includes PR #189 (scheduler SQL correction, deployment #379), PR #191 (Production hosted uploads enabled, deployment #381), PR #201 (Workers-compatible password hashing, deployment #389), and PR #202 (username sign-in SQL correction, deployment #390). The owner confirmed username/password sign-in works after #390.
- Do not infer the current deployed commit from the older commit/deployment snapshots in Sections 1–18. Verify the latest successful Production workflow before recording a new deployment.

### Production feature configuration and gates

| Area | Current verified state | What this proves / does not prove |
|---|---|---|
| Hosted uploads | `MEDIA_UPLOADS_ENABLED=true` in Production `wrangler.jsonc`; `MEDIA_BUCKET` is bound to `weekday-farbrengen-media`; Production deployment #381 succeeded | Upload routes are enabled. It does not prove multipart upload, resume, cancellation, checksum, quota, cross-account isolation, download, playback, or archive acceptance. |
| Hosted-storage Stripe | Production Price ID and restricted Billing Portal configuration are present in `wrangler.jsonc`; `HOSTED_STORAGE_BILLING_ENABLED=false` is an explicit Production release gate; the dedicated webhook destination is enabled and signed ping returned `200 OK` | Configuration and webhook transport are verified. New checkout/upgrades are server-blocked unless the dedicated flag is explicitly true. Existing subscription management/cancellation remains available. Invoice, payment failure, cancellation, refund, and subscription/account lifecycle acceptance remain outstanding. Never record actual IDs or key values in public docs. |
| Livestream Stripe | Production Live livestream webhook destination is enabled; signed ping returned `200 OK` | Webhook transport is verified. No live charge, checkout, final settlement, or refund lifecycle has been accepted. |
| Mux | Production provider configuration is recorded as present in the owner-verified environment inventory | Configuration presence is not proof of live ingest, HLS playback, shutdown, reconnect, or recording-master availability. |
| RealtimeKit | Production account/app/host preset configuration is recorded; `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` remains unset | The application intentionally fails closed for paid checkout/provider startup until actual RealtimeKit-to-Mux RTMP interoperability is confirmed. Never set the flag by assumption. |
| Scheduler | PR #189 qualified `b.updated_at` in the joined unstarted-refund query; Production deployment #379 succeeded; the 02:00:01 UTC scheduled batch reported the task succeeded | The recurring SQL ambiguity is resolved. This is not proof that a real refund was issued or accepted. |
| Account authentication | PR #201 and #202 deployed in Production (#389 and #390); owner confirmed sign-in works | Credential enrollment/sign-in regression is resolved; this is separate from hosted media and livestream acceptance. |
| YouTube | `YOUTUBE_PUBLISHING_ENABLED=false` | Publishing remains disabled. |

### Outstanding acceptance — hosted media and livestream

- Hosted media: private upload, resume, cancel, quota boundary, checksum verification, cross-account isolation, listing, download/playback, and archive/pointer reconciliation.
- Billing: hosted-storage subscription checkout/invoices/failure/cancellation/refunds; livestream initial payment, final duration settlement, action-required recovery, failed/canceled payments, unstarted refund, duplicate/out-of-order webhook reconciliation. No synthetic events to Live and no real customer charges/refunds as tests.
- Broadcast: actual RealtimeKit host join, RealtimeKit-to-Mux RTMP output, Mux ingest/playback, signed/private viewer access, reconnect, deadline shutdown, provider cleanup, and R2 recording import/visibility/cleanup.
- Devices: Android Chrome, iOS Safari, and desktop browser acceptance after implementation is complete.

### Operating constraints

- Until the full project reaches 100%, all development/configuration/testing is Production-only. Do not deploy or test Staging.
- Do not create synthetic payment events for Production Live webhook destinations; do not create live charges/refunds or destructive/irreversible test data.
- Complete implementation and automated checks before asking the owner for the combined manual acceptance.
- Once the project reaches 100%, back up Production and restore it to Staging before using Staging for future feature work.

## 20. Current Production reconciliation — December 31, 2026

This section supersedes older commit/deployment and feature-state rows in Sections 1–19 where they conflict.

### Repository and deployment

- Canonical repository: `weekday-farbrengen/weekday-farbrengen`; Production branch: `main`.
- PR #246 is merged and deployed as `d8519c676c92396cc6ad2bf6c1669a4ccf565bea`.
- Production deployment, remote D1 migration step, Worker/assets/secrets deployment, Security checks, and CodeQL all completed successfully.
- No Staging deployment was initiated for PR #246 or the subsequent multipart recovery implementation.

### Feature state and release gates

| Area | Current state | Acceptance still required |
|---|---|---|
| Hosted uploads | Enabled in Production with private R2 binding | Private upload, resume, cancellation/cleanup, quota boundaries, account isolation, checksum, listing, download/playback, and archive-pointer reconciliation |
| Hosted-storage billing | Explicitly disabled by `HOSTED_STORAGE_BILLING_ENABLED=false` | Checkout, invoices, payment failures, cancellation/resubscription, refunds, retries and reconciliation |
| Livestream | Checkout/provider startup fail-closed; `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` remains unset | Actual RealtimeKit-to-Mux RTMP, host lifecycle, shutdown, signed playback, recording import and cleanup |
| YouTube | Official channel authorization was confirmed by owner; publishing remains disabled | Per-recording consent, admin review, publish/privacy/unpublish/retry acceptance and separate approval |
| Browser recording | Recovery safeguards implemented | Android Chrome, iOS Safari and desktop recording/download/recovery checks |
| Backup/recovery | D1 restore and a Production R2 source-fixture backup/restore have passed | Full media/pointer reconciliation, Worker/binding reconstruction, secure secret recovery, approved RPO/RTO and cutover/rollback rehearsal |

### PR #246 implementation

- Owner media rename, visibility, revocation and deletion controls; R2 deletion retry and archive coordination; private no-store responses; cursor pagination.
- Paid 30-minute livestream extensions with a hard selected-duration ceiling, payment idempotency and settlement/refund reconciliation.
- Hosted-storage checkout recovery and subscription event-order safeguards.
- Scheduled-job reporting that distinguishes pending/retrying/blocked child work from successful completion.
- These are source/automated-test/deployment results, not live provider or customer acceptance.

### Multipart recovery limitation and repair

- The follow-up source change retries D1 persistence of newly created hosted-upload and archive multipart IDs up to three times after transient failures.
- If all D1 checkpoint attempts and R2 abort both fail, the multipart ID cannot be rediscovered through the currently used R2 Worker binding API. The reservation/source/archive is retained fail-closed; no quota release or source deletion is allowed. This is an explicit cross-service recovery boundary, not a claim of guaranteed orphan multipart cleanup.
- Production-only policy remains in force until the full project reaches 100%; do not use Staging.
- Do not create live charges/refunds, synthetic Production Live webhook events, or destructive/irreversible acceptance fixtures. Keep hosted-storage billing disabled and livestream startup fail-closed until their acceptance evidence and owner approvals are complete.
