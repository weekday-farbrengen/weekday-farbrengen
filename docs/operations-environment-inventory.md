# Weekday Farbrengen — Operations & Environment Inventory

**Last reconciled:** 2026-12-24 (after PR #67 merge and successful Production deployment run `51482605600`)  
**Source of truth:** repository `wrangler.jsonc`, GitHub Actions deployment records, and explicitly verified project decisions.  
**Safety:** Never place secret values, signed URLs, API tokens, OAuth tokens, or user media paths in this document. Unknown values remain marked unknown.

## 1. Cloudflare environments

| Environment | Worker name | Worker URL / custom domain | D1 database | R2 bucket | Hosted uploads flag | Status |
|---|---|---|---|---|---|---|
| Production | `weekday-farbrengen` | `https://weekday-farbrengen.farbrengen.workers.dev` | `weekday-farbrengen-db` (`5202b441-2f62-4473-8cac-35f931192b41`) | `weekday-farbrengen-media` | Not enabled in production `wrangler.jsonc` vars | PR #64 documentation merge deployment verified successful (run `51480852741`); PR #63 Turnstile protection, PR #61 Nigunim correction and PR #60 livestream checkout safeguard are included in main |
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
| Main commit | `0d0b9c60b6c655dfd3f3bf97945eba06c5150b97` |
| Merged PR | #63 — Protect public content suggestions with Turnstile (includes PR #61 Nigunim correction and PR #60 livestream checkout safeguard) |
| Deployment workflow | Run `51479943203` |
| Deployment result | Success |
| Remote D1 migration | All pending migrations through `0039_admin_financial_cost_guard.sql` applied successfully; PR #61 added no new migration |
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

- Production D1 migrations through `0039_admin_financial_cost_guard.sql` were applied successfully by the PR #61 deployment workflow `51478548092`; PR #61 added no migration.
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
| 1 | Finish required checks and merge PR #36 | Complete |
| 2 | Review/reconcile PR #37 and obtain approval before merging | Complete |
| 3 | Configure Staging Worker/D1/R2, apply migrations, backups and restore capability | Configuration/restore readiness still needs owner-side setup confirmation; do not perform live acceptance tests before soft launch |
| 4 | Create Stripe products/prices, configure test/live credentials, webhook endpoints/secrets and restricted portal | Hosted-storage Price, webhook secret, and portal configuration are not set up; live payment/webhook tests happen only after soft launch |
| 5 | Create/configure Mux and RealtimeKit accounts, credentials, webhook secrets, host preset and integration | Account/configuration readiness not yet verified; live interoperability test happens only after soft launch |
| 6 | Provision private R2 buckets, bindings, CORS and credentials; integrate upload/archive/playback code | Configuration is present in inventory; live upload/import/playback/archive tests happen only after soft launch |
| 7 | Prepare browser/device test coverage and release checklist | Live Android, iPhone/iOS Safari and desktop tests happen only after soft launch |
| 8 | Replace the old 100 MiB direct-upload cap with tested 10 GB capability | Code merged in PR #38; real Cloudflare and browser verification remains pending |
| 9 | Keep account quota separate from per-file size; use decimal 2 GB base/increments | Decimal GB correction merged in PR #48; live quota reconciliation remains pending |
| 10 | Configure Google OAuth app/client, official YouTube channel authorization, playlists and required secrets | YouTube publishing code merged in PR #46; account authorization/setup not verified; live publishing test happens only after soft launch |
| 11 | Only enable Production hosted mode after all release gates pass | Production code is deployed, but hosted uploads remain disabled; explicit approval is still required |
| 12 | Verify hosted-storage subscriptions, payment failure/cancellation, and protected archive lifecycle | Code merged/deployed in PR #49; Stripe test flows, real R2 archive/restore/delete drills, and archive-retention policy remain pending |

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
- **Default reporting is actuals only** for the selected current or past month: successful livestream payment events less recorded refunds, manually entered actual receipts, actual invoice/statement expenses, and actual adjustments. Future months are rejected.
- Actuals-only net result = recorded actual revenue + actual adjustments − recorded actual expenses. No provider estimates, assumed Stripe fees, future usage projections, theoretical session cushion, or budget allocations enter the bottom line or actuals CSV.
- Actual Stripe processing fees and Mux, RealtimeKit, R2, Workers, D1, email, taxes, refunds, support and other charges must be entered from actual statements/invoices until verified automatic feeds exist. Missing actual cost categories appear as reconciliation warnings and are excluded from recorded net rather than estimated.
- Historical-data-based forecasting may be built later as a separate clearly labelled feature; forecast calculations must never feed actuals totals or actuals exports.
- Month-end confirmation is an admin attestation, not an audit. Production billing and hosted uploads are unaffected and remain gated by existing release requirements.


## 10. Full-scope soft-launch readiness — December 24, 2026

- Intended soft-launch scope: the entire Weekday Farbrengen product, including community/circles, calendar, Hachlotos/Sources/Resources, Blog, Nigunim, Duch, Contact, browser recording, hosted media/storage subscriptions, livestreaming, admin/financial tools, notifications, and YouTube publishing. See `docs/full-scope-launch-map.md`.
- Latest Production Worker URL is verified from deployment logs: `https://weekday-farbrengen.farbrengen.workers.dev`.
- PR #52 is deployed successfully (workflow run `51468296587`); Production D1 migration `0039_admin_financial_cost_guard.sql` was applied in that deployment.
- PR #53 is merged at `721c0c703e4d7574258d835964812c785870d9a8`; it adds tests only and was not deployed. PR #60 livestream checkout-readiness guard is included in the current deployed mainline.
- PR #61 removed Nichoach from the Nigunim page/search and removed the unfinished lyrics placeholder while retaining the requested Heichal Haneginah collection layout.
- PR #63 merged at `0d0b9c60b6c655dfd3f3bf97945eba06c5150b97`; Production deployment run `51479943203` completed successfully. It adds Turnstile protection to Hachlota/Source/Resource suggestions and applies no new D1 migration.
- Live unauthenticated request to `GET /api/admin/overview` returned HTTP 401 with `Admin authorization required.`; no admin data was exposed.
- PR #64 merged and its documentation-only Production deployment run `51480852741` completed successfully.
- PR #65 merged at `812a0ac287a2e6dc2f9643d29169aa7a242f4dc`; Security, Livestream feature checks, and CodeQL passed.
- PR #66 merged at `e3220035f8d195ad699e51dfadc8c56a4ca4e163`; its Production deployment run `51482485096` completed successfully. It aligns provider checklists with the post-soft-launch live-testing policy and records owner setup dependencies.
- PR #68 merged at `d0276766d5898cc8f60cf64ef4fbb96dc78b07be`; Production deployment run `51483223217` completed successfully. It reconciles the release inventory.
- PR #69 merged at `f6951709a61cbc0ce751a2d71ca809ef9de1a812`; Production deployment run `51483853375` is pending at the time of this update. It restores `Mixed` as a supported format and corrects creator-edit time validation. Pre-merge Security, Livestream feature checks, and CodeQL passed.
- PR #67 merged at `9de44965240b1170f724cfcce33c2ef7383ad107`; Production deployment run `51482605600` completed successfully. It temporarily removed `Mixed` in error; PR #69 restores it across all public/creator forms, filters, and both API validation paths. PR #69 also fixes creator-edit time validation so valid 24-hour times are accepted. Its Security, Livestream feature checks, and CodeQL passed.
- No live provider, payment, upload, email-delivery, browser/device, or end-to-end acceptance tests were performed before soft launch. Provider account setup and code/configuration integration remain separate pre-launch tasks; live acceptance remains post-launch only.
- PR #65 merged at `812a0ac287a2e6dc2f9643d29169aa7a242f4dc` after Security, Livestream feature checks, and CodeQL passed. It establishes: all provider accounts/configuration/integration are prepared before soft launch; all live provider/browser/device/payment/media/security/acceptance testing happens only after soft launch; unresolved blockers go into `docs/mandatory-post-soft-launch-issues.md`.
- Mandatory post-soft-launch archive-retention decision: after launch, decide retention duration, retrieval and deletion process, and user-facing disclosure. Until then, preserve verified archive copies. Automated regression tests also verify an ordinary hosted-media session cookie and the same value presented as a Bearer token both receive HTTP 401. A live signed-in regular-account browser test is deliberately deferred until after implementation, per owner decision.
- Staging D1 migration state and end-to-end browser/provider verification remain unverified. Do not label these as complete based on CI or Production deployment success.
- Production hosted uploads and hosted-storage billing remain disabled. Stripe hosted-storage Price ID, webhook secret, and dedicated Billing Portal configuration remain unconfigured. These are full-scope launch dependencies; do not enable them until their test-mode, archive, backup, and explicit-approval gates pass.
- Mux/RealtimeKit interoperability, real recording import/playback, Stripe test-mode payment/webhook scenarios, mobile device compatibility, R2 archive/restore/delete drills, YouTube publishing, and final archive-retention policy remain unverified or gated. Do not mark these launch workstreams ready or activate them until the relevant release gates pass.
- The actuals-only Admin Financial Cost Guard is deployed; missing actual provider/invoice costs remain flagged rather than estimated.
- Full-scope launch workstreams and readiness definition: see [`docs/full-scope-launch-map.md`](full-scope-launch-map.md).
- Integrated acceptance tests and pause/rollback criteria: see [`docs/soft-launch-runbook.md`](soft-launch-runbook.md).


## 11. Documentation reconciliation — December 24, 2026

- README correctly describes the entire product as the full-scope soft-launch target; hosted media, storage subscriptions, livestreaming, admin/financial tools, notifications, and YouTube are not deferred product phases.
- PR #60's fail-closed livestream checkout readiness safeguard and PR #61's Nigunim content correction are merged into main.
- Historical livestream implementation notes are chronological; older TODOs about storage reservation, payment-gated provisioning, and recording import are superseded by later implementation sections/current source. Live provider/browser acceptance remains outstanding.
- The livestream release checklist must follow the PR #65 timing rule: provider account setup and code/configuration integration before soft launch; all live staging/provider/payment/device acceptance tests after soft launch.
