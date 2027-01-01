# Weekday Farbrengen — Post-Soft-Launch Progress

**Last reconciled:** 2026-12-31 (PR #246 Production deployment and hosted-media recovery audit)  
**Current Production:** https://weekday-farbrengen.farbrengen.workers.dev  
**Main commit at reconciliation:** `d8519c676c92396cc6ad2bf6c1669a4ccf565bea`

This tracker is the current post-soft-launch execution snapshot. It supplements (and does not replace) the detailed acceptance steps in [Mandatory Post-Soft-Launch Issues](mandatory-post-soft-launch-issues.md), the [Full-Scope Launch Map](full-scope-launch-map.md), and the provider-specific release checklists.

## Current overall state

- **Current operating rule:** Production-only development/configuration/testing until the full project reaches 100%; no Staging. Complete implementation and automated checks before combined owner acceptance. No synthetic events to Production Live webhooks, live charges/refunds, or destructive/irreversible tests.
- Production hosted uploads are enabled by PR #191 / deployment #381. New hosted-storage subscriptions/upgrades are independently blocked by `HOSTED_STORAGE_BILLING_ENABLED=false`; runtime upload acceptance is still pending.
- PR #189 resolved the `unstarted_livestream_refunds` joined-query SQL ambiguity; the 02:00:01 UTC Production scheduled batch succeeded. No refund was triggered and refund lifecycle acceptance remains pending.
- PR #201/#202 deployed the Workers-compatible password hashing and username-login query fixes (#389/#390); the owner confirmed sign-in works.
- Production livestream checkout/provider startup remain fail-closed while `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` is unset. Signed Stripe webhook pings were acknowledged for both destinations, but payment/refund lifecycle acceptance remains pending.

- The controlled soft launch has begun.
- Production deployment #316 (GitHub Actions run `52040327518`) completed successfully for main commit `679f2e11bf86845076ab258de61d2604ace9cf62`.
- Security checks #693 (run `52040327558`) passed.
- CodeQL #587 (run `52040327529`) passed.
- These are repository/deployment checks, not proof of live provider, user, payment, upload, broadcast, email, or device acceptance.
- No post-soft-launch live acceptance workstream is marked fully accepted yet. Customer-impacting features remain gated until their own acceptance evidence and release approval exist.

## The 12 workstreams

| # | Workstream | Status | Current note |
|---:|---|---|---|
| 1 | Community & circles | Pending live acceptance | Submit/review/approve/public listing, creator management, join requests, cancellation, and private-address/link isolation still need real-user verification. |
| 2 | Calendar & discovery | Pending live acceptance | Weekly/monthly, one-off/series, overnight end times, Motzaei Shabbos, excluded dates, Hebrew dates, timezone, filters, and feeds need a live date matrix. |
| 3 | Hachlotos / Sources / Resources | Pending live acceptance | Suggestion-to-review-to-publish path, Turnstile, and no-auto-publish behavior need verification. |
| 4 | Blog / Nigunim / Duch / Contact | Pending live acceptance | Moderation, embeds/links, contact delivery, and admin routing need verification. |
| 5 | Browser-only recording | Pending live acceptance | Permission, local recording, automatic download, no server upload, and failure recovery need device tests. |
| 6 | Hosted media | Pending live acceptance; uploads enabled | Production `MEDIA_UPLOADS_ENABLED=true` deployed in #381; upload/resume/cancel/quota/checksum/isolation/download/playback/archive acceptance remains outstanding. |
| 7 | Storage subscriptions | Pending live acceptance; gated | Stripe checkout, invoices, failures, consent, cancellation, portal, refunds, and retries remain; billing stays disabled. |
| 8 | Livestreaming | Pending live acceptance; gated | Stripe, RealtimeKit/Mux interoperability, ingest/playback, reconnect/shutdown, refunds, and recording import remain; checkout stays fail-closed and external RTMP confirmation stays unset. |
| 9 | Admin & financial actuals | Pending live acceptance | Admin/ordinary-user boundaries, durable inbox, moderation, and actuals reconciliation against real transactions/costs remain. Actuals must not include estimates. |
| 10 | YouTube publishing | Pending owner authorization and live acceptance; gated | Owner-confirmed official channel authorization is connected; publishing remains disabled. Per-recording consent, admin review, privacy/publish/unpublish/retry acceptance remain. |
| 11 | Email / notifications / abuse | Pending live acceptance; Resend last | Turnstile/rate limits and durable inbox require live checks. Resend sender/domain and delivery testing remain intentionally last. |
| 12 | Operations / security / recovery | In progress — D1 and R2 fixture restore evidence exists | Latest enhanced remote D1 restore verified 53 tables and 133 application schema objects by row-content SHA-256; temporary D1 cleanup succeeded. A Production R2 source-fixture backup/restore also passed. Full hosted-media pointer reconciliation, Worker configuration/bindings reconstruction, secure secret recovery, and approved RPO/RTO/cutover procedures remain open. |

## Backup and restore — evidence and remaining work

The recovery automation lives in the separate private repository `ysero28/weekday-farbrengen-backup`, not in the application repository.

### Verified

- The earlier failure on commit `f59d649` was corrected. The historical failure was caused by invalid timestamp-derived release tags; the workflow now uses safe date tags such as `backup-YYYYMMDD`.
- Daily backup run `51919510277` completed successfully at **2026-12-26 08:06–08:07 UTC**.
- That run exported the Production D1 database, captured the current application source, restored the SQL dump into local SQLite, and passed `PRAGMA integrity_check` with **52 application tables**.
- The run published release `backup-20261226`, updated the latest-backup manifest, and uploaded a **476,746-byte** Actions artifact with a 30-day retention period (scheduled to expire 2027-01-25 08:07 UTC).
- The backup retention step reported **9 releases kept, 0 removed** on that run. The configured policy is daily 30 days, Sunday weekly restore points 12 months, and first-of-month monthly restore points 5 years.
- Isolated Cloudflare D1 restore run `50574879000` completed successfully on **2026-12-20 03:18 UTC**. It verified bundle checksums, imported the backup into a separate temporary D1 database, compared every table's row count (**9 tables in that older snapshot**), and successfully deleted the temporary database.
- The restore workflow's cleanup step succeeded. The test did not change the Production D1 database or Worker.
- Verification limitation: the remote restore workflow compares row counts for every table; it does not yet compare every row's contents or all schema objects/indexes/triggers. Treat this as a successful import-and-count restore drill, not a complete byte-for-byte database equivalence test.

### Still required

1. **Completed 2026-12-27:** enhanced remote restore verified all 52 table row contents by SHA-256 and all 130 application schema objects; temporary D1 cleanup succeeded.
2. Continue periodic restore drills and verify failure-path cleanup on a controlled test when appropriate.
3. Record a recovery procedure for restoring source, D1, Worker configuration/bindings, and secrets without exposing secret values.
4. Confirm a separate R2 object recovery/versioning strategy before enabling hosted uploads. The current backup bundle contains source and D1 SQL; it does **not** include R2 media objects or Cloudflare Worker secret values.
5. Document recovery ownership, recovery-point objective, recovery-time objective, and the process for validating the restored application before any traffic cutover.
6. Preserve verified archive copies until the owner decides the long-term archive retention/retrieval/deletion policy.

**Important boundary:** The private backup pipeline and enhanced remote D1 content/schema restore drill are healthy. Backup/restore readiness is not fully signed off until R2/configuration/secrets recovery gaps are addressed and a recovery runbook with RPO/RTO and cutover validation is recorded. Do not enable Production hosted uploads or billing as a side effect of this work. Do not enable Production hosted uploads or billing as a side effect of this work.

## Next execution order

1. Complete the fresh isolated restore test against the latest backup.
2. Finish Staging migration/configuration and environment-isolation verification.
3. Begin the 12 live acceptance workstreams in the order recorded in the mandatory issues checklist; record evidence for each.
4. Complete the YouTube scope/permission review and channel authorization at its scheduled point.
5. Complete Resend sender/domain verification and real delivery testing last.
6. Decide archive retention and approve each customer-impacting release gate only after its acceptance evidence is recorded.


## Backup restore verification update — 2026-12-27 01:58 UTC

- Manual restore workflow run [#52041151269](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52041151269) completed successfully against the latest verified recovery release, `backup-20261226`.
- SHA-256 checksums passed for both the D1 SQL dump and source archive.
- The D1 dump passed local SQLite `PRAGMA integrity_check`; 52 application tables were discovered and prepared for comparison.
- The workflow created an isolated temporary Cloudflare D1 database, imported 387 SQL queries (52 tables; 1,101 rows written), and verified that every one of the 52 restored table row counts matched the source dump.
- The isolated temporary D1 database was deleted successfully. Production D1 and Worker were not modified.
- This is a successful fresh remote import-and-count restore drill. It does not compare every row's contents or all schema objects/indexes/triggers, and it does not test R2 object recovery, Worker configuration reconstruction, or secret restoration. Those remain open before full recovery sign-off and before enabling Production hosted uploads.


## Reconciliation update — 2026-12-27 02:05 UTC

This addendum supersedes older status statements above where they conflict with the following verified state:

- Main now includes PR #121 at merge commit `d0660b4cb6349a60a60bae2396bdd5625e17b1dc`. This was a documentation-only merge; it did not trigger a Production Worker deployment. The latest verified Production Worker deployment remains run `52040327518` (deployment #316) for application commit `679f2e11bf86845076ab258de61d2604ace9cf62`.
- PR #121 security checks, livestream checks, and CodeQL all passed before merge. The post-merge Security checks run `52041671444` was queued when checked; do not call it passed until completed.
- Fresh isolated remote D1 restore run `52041151269` is complete and successful against `backup-20261226`: checksums, local SQLite integrity, all 52 table imports and row-count comparisons, and temporary D1 cleanup passed. Do not list the fresh restore itself as outstanding.
- The private recovery runbook is merged in `ysero28/weekday-farbrengen-backup` at `94488509eca83d8db227d0431676bb337690297a`. Source/D1 restore steps and current assurance limits are documented.
- Remaining recovery work: row-content/full schema-object equivalence or explicit acceptance of current assurance; independent R2 object backup/restore; isolated Worker configuration/binding reconstruction; secret restoration/rotation verification; owner-approved recovery owner, RPO/RTO, escalation, and cutover validation. Keep hosted uploads disabled until R2 recovery is tested and approved.
- Staging remains the next concrete deployment milestone. The workflow is manual-only; latest verified Staging deployment is still the earlier run at commit `6be04fca74b81dafc4c63ea3c50c636fead24f8e`. A current-main Staging deployment and its isolated D1/R2/secrets verification have not yet been completed.
- All 12 live acceptance workstreams remain open. Automated CI is not user/provider acceptance. Production hosted uploads/billing, livestream checkout, external RTMP confirmation, and YouTube publishing remain gated; Resend stays last.


## Latest post-soft-launch verification — 2026-12-27 02:10 UTC

### Enhanced D1 restore — passed

- Backup workflow run [#52042402719](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52042402719) completed successfully against the merged restore-verification fix.
- SHA-256 bundle checks, local SQLite integrity, and isolated remote D1 import passed.
- All **52 application tables** matched the source row counts and row-content SHA-256 digests.
- All **130 application-owned schema objects** matched. Cloudflare-reserved `_cf_` metadata is excluded from the application schema comparison.
- Temporary restore D1 database deletion succeeded. Production D1 and Worker were not modified.
- The earlier failed comparison run #52042206050 also cleaned up its temporary database; its mismatch was the platform-reserved D1 metadata object, corrected by backup-repository PR #5.

### Staging deployment — passed, configuration follow-up required

- Staging-only workflow run [#52042159283](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52042159283) completed successfully. It verified the application, applied Staging D1 migrations, deployed the Staging Worker/assets, and ran the Staging secret-configuration step.
- The workflow reported `TURNSTILE_SECRET` and `GOOGLE_MAPS_API_KEY` were not supplied and left existing values unchanged. Their presence/readiness is therefore unverified.
- Wrangler warned that these top-level vars are not inherited by `env.staging.vars`: `REALTIMEKIT_ACCOUNT_ID`, `REALTIMEKIT_APP_ID`, `REALTIMEKIT_HOST_PRESET`, `STRIPE_HOSTED_STORAGE_PORTAL_CONFIGURATION_ID`, `STRIPE_HOSTED_STORAGE_PRICE_ID`, and `STRIPE_PUBLISHABLE_KEY`.
- Do not copy Production Stripe or RealtimeKit credentials/identifiers into Staging as a shortcut. Add only correct Staging-specific values and confirm the Staging publishable key is a Stripe test-mode key before any billing acceptance. Keep YouTube publishing disabled. Staging uploads are isolated to the test R2 bucket; this deployment is not live feature acceptance.
- Staging live acceptance remains pending. Resolve the missing/ambiguous configuration, then test against Staging-only accounts and resources.

### Recovery work still open

1. Design and test independent R2 media-object backup/recovery before enabling hosted uploads.
2. Document and rehearse Worker configuration/bindings reconstruction.
3. Document secure secret recovery/rotation via Bitwarden and provider consoles; never store secret values in Git.
4. Set recovery owner, RPO, RTO, escalation, validation, and cutover/rollback procedure.
5. Preserve verified archives until the owner decides long-term retention/retrieval/deletion policy.

The 12 live acceptance workstreams remain pending unless their own evidence is recorded. CI, deployment, and D1 restore success do not count as user/provider acceptance.

## Staging configuration guard update — 2026-12-27 02:24 UTC

- The latest Staging deployment log showed STAGING_TURNSTILE_SECRET was not supplied. Public submissions are deliberately fail-closed with HTTP 503 when the Worker has no Turnstile secret; a deployment can otherwise succeed while circle submissions remain unusable.
- Application PR #125 merged as b9446addc0bcc88137cda826d3b50f25142b2b9c. The Staging workflow now requires the Staging-specific STAGING_TURNSTILE_SECRET before applying remote Staging D1 migrations or deploying the Worker. It fails before infrastructure changes if the GitHub Staging environment secret is absent.
- Owner action remains: configure STAGING_TURNSTILE_SECRET in the GitHub Actions staging environment, then run the manual Staging deployment again. Do not use the Production Turnstile secret.
- GOOGLE_MAPS_API_KEY was also not supplied in the prior run. Google is the preferred intersection provider, but the code has TomTom/HERE/OSM fallbacks; keep the missing Google key recorded as a configuration follow-up rather than treating the prior deploy as geocoder acceptance.
- This workflow guard does not verify the existing deployed Worker secret. Until a new Staging deployment completes with the required Staging secret and a real submission passes Turnstile, Community & Circles live acceptance remains pending.


## Community & Circles regression coverage update — 2026-12-27 02:26 UTC

- PR #124 merged the creator join-request inbox isolation regression test: the matching circle-specific private token is required and the inbox query is scoped to pending requests for that circle.
- PR #127 merged public-directory privacy coverage: the API query and response expose the approximate public location only, stripping internal location metadata and excluding private street address, host email, and creator-token fields.
- The resulting required CI suite passed **463 tests with zero failures**; Workers build, CodeQL, JavaScript analysis, and livestream checks also passed for PR #127.
- These are automated regression checks only. Real Staging submission, moderation, approval, creator management, join request and applicant-email acceptance remain pending. Do not mark Community & Circles accepted based on CI.


## Calendar & Discovery regression coverage update — 2026-12-27 02:28 UTC

- PR #130 merged the existing circle-date validator export for direct tests and added coverage that admin-excluded dates are rejected.
- Motzaei Shabbos date tests verify the admin toggle is honored, sessions before nightfall are rejected, and a permitted post-nightfall session passes.
- Required automated security tests passed **465 tests with zero failures**; CodeQL, JavaScript analysis, and livestream checks passed.
- Calendar & Discovery remains pending live acceptance: weekly/monthly recurrence, one-off/series end dates, overnight event times, Hebrew dates, timezones, filters, calendar feeds, and excluded-date administration still need end-to-end Staging verification. Automated date-rule tests do not close the workstream.


### Google-only public intersection verification

- Decision: Google Maps Geocoding is the sole provider for confirming public intersections. TomTom Orbis, HERE, and public OpenStreetMap Overpass geocoding fallbacks are removed. The existing Leaflet/OpenStreetMap map tiles are unchanged.
- The lookup fails closed when the Google key is missing, Google denies the request, quota is exceeded, or no verified intersection is returned. No alternate provider may silently create a pin.
- Configure and restrict `GOOGLE_MAPS_API_KEY` for both the Geocoding API and Places API (New) in Staging and Production. The application code path is shared; only environment-specific secret values differ.
- Google Places (New) powers address, street, and neighborhood suggestions through Worker endpoints; selected place coordinates and public intersections are resolved with Google Geocoding. Photon is removed from the circle form.
- Staging acceptance blocker remains open until the Google key is configured in Staging and a real intersection selection, time-zone lookup, calendar preview, and submission flow are verified. Repeat the same acceptance against Production before opening customer-facing gates.


## Execution update — 2026-12-27 06:38 UTC

This addendum supersedes earlier workflow and Staging Maps status statements above.

### Production deployment workflow — repaired and deployed

- PR #142 merged as `0adc8d155478aa9e0fe36ba32d273a82c2ab0073`.
- Production workflow run [#52069443901](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52069443901) completed successfully. Remote D1 migrations, secret-file preparation, and atomic Worker/assets/secrets deployment all passed.
- Deployed Worker version: `a95f8b1e-42c0-408b-af2e-d3c411354dcf`.
- The prior sequential secret-update race is resolved. Wrangler uploaded the Worker and deployed triggers successfully; the four GitHub-managed Production secrets were included in the same version operation.
- All PR checks for #142 passed, including security tests, livestream tests, Workers build, JavaScript analysis, and CodeQL.

### Staging Maps configuration and deployment workflow

- The owner confirmed on 2026-12-27 that the Staging Google Maps key configuration had already been completed. Do not ask for it again or change Production as part of this item.
- PR #143, [Deploy Staging secrets and variables atomically](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/143), is open. It replaces sequential Staging secret updates with a single atomic deploy, keeps provider IDs/publishable keys as Worker variables rather than secrets, includes the configured Google Maps key when supplied, and rejects Live-mode Stripe credentials in Staging.
- Latest PR #143 validation: Security checks, livestream checks, and Workers build passed; CodeQL was still running at the time of this update. Do not merge until all required checks pass.
- After merge, a user-triggered manual Staging deployment is still required. The workflow requires `STAGING_TURNSTILE_SECRET` in the GitHub `staging` environment before it will apply migrations or deploy. No Production credential or resource is used by the Staging workflow.

### Recovery documentation prepared

- The private backup repository now contains [Worker configuration and secret recovery](https://github.com/ysero28/weekday-farbrengen-backup/blob/main/docs/worker-configuration-and-secret-recovery.md), documenting environment-specific Worker/D1/R2 bindings, secret-name inventory, and safe reconstruction steps. It has not yet been rehearsed end to end.
- The private backup repository now contains [R2 media recovery design](https://github.com/ysero28/weekday-farbrengen-backup/blob/main/docs/r2-media-recovery-design.md), specifying an independent append-only, checksum-verified media backup and isolated restore. Implementation remains blocked on the owner's destination/provider, recurring-cost and retention decisions, and scoped credentials.
- The enhanced D1 recovery drill remains passed: 52 application tables matched by row-content SHA-256, all 130 application-owned schema objects matched, and the temporary D1 database was deleted. Do not list this D1 drill as outstanding.

### Remaining work and boundaries

- Keep Production hosted uploads/storage billing, livestream checkout, external RTMP confirmation, and YouTube publishing gated until their own acceptance evidence and release approvals exist.
- The live acceptance matrix still requires real user/provider/browser/device participation; automated tests and successful deployments do not count as acceptance.
- Owner-dependent items remain: trigger the manual Staging workflow after PR #143 merges (and supply `STAGING_TURNSTILE_SECRET` if it is absent), choose the R2 backup destination and retention/cost policy, authorize the official YouTube channel, complete Resend sender/domain verification last, decide long-term archive retention, and participate in live acceptance.
- API token/key cleanup remains deferred until the site is fully in production, as previously requested.

## Staging deployment verification — 2026-12-27 11:35 UTC

- Owner-triggered Staging-only workflow run [#52102400425](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52102400425) completed successfully against main commit `4ace92e3fabfc06d2b1e5d1c6d4b42576b11afc2`.
- Staging D1 migrations applied successfully; the Worker and assets deployed successfully. Worker version: `58a82892-3bab-4e39-8e60-b445bc4c1b2d`.
- Confirmed bindings in deployment output: Staging D1 `weekday-farbrengen-staging-db`, test R2 bucket `weekday-farbrengen-media-test`, and Staging rate limiter namespace. Staging Turnstile secret was present. YouTube publishing remains false. Hosted uploads are enabled only in the Staging environment and point to the isolated test bucket; Production settings were not changed by this run.
- **Google Maps key was not supplied to this workflow.** The run log shows `STAGING_GOOGLE_MAPS_API_KEY` empty and the prepared Worker secret list does not include `GOOGLE_MAPS_API_KEY`. This does not prove the key is absent from Cloudflare if it was previously entered there, but the current atomic deployment workflow cannot guarantee it. For repeatable deployment, the GitHub Actions `staging` environment needs the Staging-only `STAGING_GOOGLE_MAPS_API_KEY` secret; never use the Production key.
- Wrangler reported a remote configuration difference: the existing remote Staging D1 declaration lacked the `migrations_dir` property. The workflow applied migrations successfully using the repository configuration and deployed the declared configuration. Review the dashboard-created configuration drift before the next Staging deployment.
- Live browser/API acceptance could not be performed from this execution environment. Deployment success is not acceptance evidence. All 12 live acceptance workstreams remain pending until the runbook's user/provider/device checks are recorded.
- The next independent work is static review, security/privacy regression coverage, and reconciliation of the stale operations/runbook records. Owner-dependent items are the Staging Maps secret if not already present in the GitHub staging environment, live browser/device acceptance, R2 backup destination/retention decisions, YouTube channel authorization, and final Resend sender verification.

### Daily recovery backup verification — 2026-12-27 08:06 UTC

- Private backup workflow run [#52079100587](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52079100587) completed successfully. Production D1 export, source snapshot, recovery-file validation, dated release/retention, manifest update, and short-term recovery bundle retention all passed.
- This confirms the daily source + D1 backup pipeline remains healthy. It does not cover R2 media objects, Worker secret values, or prove a full application recovery. The enhanced isolated D1 restore remains passed separately in run #52042402719.

### Staging deployment preflight hardening — 2026-12-27

- PR #145 merged as `c40c4301185e710b7bf9f33b00575b36a3cb4efd`. The manual Staging workflow now requires both `STAGING_ADMIN_TOKEN` and `STAGING_GOOGLE_MAPS_API_KEY` before it applies remote migrations or deploys.
- The previous successful Staging run #52102400425 did not include either secret in its atomic bundle. The owner must ensure both values exist in the GitHub Actions `staging` environment before the next Staging run. The Maps key previously configured directly in Cloudflare is not sufficient evidence that the GitHub environment secret is present.
- No Production secrets or settings are used by this guard. The next Staging deployment will stop before any remote change if either value is missing.

### Staging preflight guard and subsequent Production redeploy — 2026-12-27 11:40 UTC

- PR #145 merged as `c40c4301185e710b7bf9f33b00575b36a3cb4efd`. Staging deployment now fails before remote D1 migrations unless both `STAGING_ADMIN_TOKEN` and `STAGING_GOOGLE_MAPS_API_KEY` are present in the GitHub Actions `staging` environment.
- The merge triggered the normal Production deployment, run [#52102905132](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52102905132), which succeeded. No D1 migrations were pending; Worker/assets/secrets deployed atomically. Worker version: `351e2138-8d97-46e7-9f09-13a5f3c5a01f`.
- Production verification passed 470 automated tests, dependency audit (0 vulnerabilities), and the deployment workflow. Production feature gates were not changed by this Staging-only guard.


## Deployment and dependency maintenance reconciliation — 2026-12-27 12:08 UTC

This addendum supersedes earlier deployment and Staging credential status notes above.

### Current Production deployment — passed

- Dependabot PR #146 upgraded `@hebcal/core` to 6.17.2 and merged as `91cadaa2352153c6b8c3d7754e1cc94c4be71d7a`. Its five required checks passed. Production deployment run [#52105961655](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52105961655) succeeded; Worker version `6e799979-55ea-49f9-bead-f24d8c143b1f`.
- Dependabot PR #147 upgraded Wrangler to 4.177.0 and merged as `9cac3322ae8159a81422e52f9d8402a5cb072055`. Its five required checks passed. Final Production deployment run [#52105972170](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52105972170) succeeded with Wrangler 4.177.0; Worker version `50ff9a8f-93a3-490a-8916-135e0cfe032b`.
- Final deployment verified all 470 automated tests passed, dependency audit reported 0 vulnerabilities, no D1 migrations were pending, and the Worker/assets/secrets deployed atomically.
- Post-merge Security checks and CodeQL for the final commit both passed. No Production feature-release gates were changed by these dependency updates.

### Current Staging deployment — passed

- Owner-triggered Staging run [#52104792825](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52104792825) succeeded on commit `2d6648d706761114fcaa5e755d6adc77cfc992da`; Worker version `09ca21f2-2089-4bd2-8fc8-06619130131d`.
- The required Staging admin token, Google Maps key, and Turnstile secret passed preflight and were included in the atomic deployment. D1, R2, and rate-limit bindings point to the isolated Staging resources. The deployment log confirms the Staging RealtimeKit IDs/preset and hosted-storage price/portal identifiers were supplied as Staging-only variables.
- Staging media uploads are enabled only against the test R2 bucket; YouTube publishing remains false. Staging Stripe credentials and publishable key were not supplied, so Staging checkout/billing acceptance is not ready and is not claimed.
- Wrangler emitted the known warning that top-level variables are not inherited by `env.staging.vars`. The workflow supplied the available Staging-specific variables explicitly; the warning is not proof of Production values leaking into Staging. Review the optional Staging Stripe publishable key/configuration before any Stripe test-mode acceptance.
- These deployment results are not browser/device or live provider acceptance. All 12 live acceptance workstreams remain pending until their own evidence is recorded.

### Still open

- R2 media-object backup/recovery destination, cost, retention, and credentials require owner decision; do not enable Production hosted uploads before isolated recovery is implemented and verified.
- Worker configuration/binding and secret recovery rehearsal, approved RPO/RTO, and cutover validation remain open.
- YouTube channel authorization and Resend sender/domain verification (last) remain owner-dependent.
- API token/key/credential cleanup remains deferred until the site is fully in production, per owner direction.


## Staging variable-preservation fix and deployment verification — 2026-12-27 12:27 UTC

- PR #149, “Preserve Staging Worker variables during automatic builds,” merged into `main` as `8e88cd1c08ae472153442762c420632a1bde21ea`.
- The Staging deployment commands now use Wrangler `--keep-vars` in both Cloudflare Workers Builds and the manual GitHub Actions Staging workflow. This prevents deploys from silently deleting dashboard-configured non-secret Worker variables that are not represented in `wrangler.jsonc`.
- Post-merge Cloudflare Workers Builds passed for both Production (build `a18ded55-8805-42f1-a45d-354eb511db0a`) and Staging (build `98fc1209-9a58-4ac1-ac25-2838a034dc8a`).
- GitHub Production deployment run [#52108228198](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52108228198) completed successfully. Security checks [#52108228200](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52108228200) and CodeQL [#52108228327](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52108228327) also passed.
- This verifies the merged code and deployment pipelines only. It does not establish live Staging browser/provider acceptance, nor does it supply the missing Staging Stripe test credentials/publishable key. All customer-facing release gates remain unchanged.

## Operational progress update — 2026-12-28

- PR #156 redesigned the admin navigation for desktop and mobile; Production deployment [#52228250266](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52228250266) succeeded. The owner’s quick phone review remains pending.
- PR #150 recorded the Staging variable-preservation deployment history; PR #157 reconciled the operations inventory with the current Production and provider state.
- Private R2 backup repository PR #11 added a safe local restore drill and passed compile/unit tests. PR #12 makes the backup/restore workflow run automatically after changes to its implementation.
- Live R2 backup + restore drill [#52232211701](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52232211701) succeeded. The Production source bucket still contained zero media objects; a temporary 72-byte fixture was written to the private backup bucket, restored locally, SHA-256 verified, metadata checked, and deleted. The latest empty snapshot also passed restore verification. This verifies the backup destination and restore mechanism, not recovery of an actual customer recording.
- Production operations inventory now reflects these results. Hosted uploads, storage billing, livestream activation, and YouTube publishing remain gated pending their own acceptance checks and release decisions.


## Verified acceptance progress — December 28, 2026

### Completed
- **YouTube OAuth connection health:** PR #161 merged and Production deployment [#52288913279](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52288913279) succeeded. Security [#52288913418](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52288913418) and CodeQL [#52288913341](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52288913341) passed. Owner ran the read-only connection test and confirmed: “Connection verified: Weekday Farbrengen. Google successfully refreshed the saved authorization. No videos or playlists were changed.” OAuth refresh and channel identity are verified; publishing lifecycle acceptance is still pending and publishing remains disabled.
- **R2 actual source-object backup/restore:** The owner uploaded a harmless plain-text test object to the Production source bucket. Backup run [#52232211701](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52232211701) found one source object, backed up 137,468 bytes, verified it, and passed the restore self-test. This is actual source-object recovery evidence, not the earlier empty-bucket-only test.
- **Production deployment:** current application main commit is `90dceaf12924981edbf010d05371f73353e21e92`; Production deployment and its Security/CodeQL workflows passed.

### Still pending
- YouTube per-recording authorization, admin approval, actual test upload, playlist creation, public-visibility confirmation, and retry/recovery. Keep `YOUTUBE_PUBLISHING_ENABLED=false`.
- Hosted recording upload, resumable/cancel/retry, quota, download/playback, sharing/view count, storage checkout/invoice/failure/cancellation/refund and webhook reconciliation.
- Livestream Stripe test-mode checkout/webhooks/refunds, RealtimeKit-to-Mux external RTMP interoperability, recording import, signed playback and provider shutdown/reconnect.
- Android, iOS Safari, and desktop acceptance for recording and livestream.
- Resend sender verification and real delivery/failure/retry testing (last).
- Worker configuration/secret recovery rehearsal, approved RPO/RTO, and archive-retention decision.
- Admin navigation phone review remains optional owner feedback, not a deployment blocker.

### Corrections to stale historical notes
- Google's OAuth publishing status was confirmed by the owner as **In production**, not Testing. The read-only Production refresh test passed. Branding verification is separate and deferred; do not apply the seven-day Testing refresh-token expiry assumption.
- R2 backup has now successfully included and restored an actual source-bucket object. Do not continue describing the Production source bucket as empty or the real source-object recovery as unproven.


## Hosted-storage lifecycle regression coverage — December 28, 2026

- PR [#164](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/164), “Add hosted-storage subscription lifecycle event tests,” merged into `main` as `bf45f1065ad132298900aed4a90d1c3014a0a889`.
- The PR adds five focused webhook lifecycle tests: matching checkout completion activates the account subscription and records consent linkage; customer mismatch is ignored; expired checkout expires the pending subscription and revokes consent; subscription deletion starts the 90-day archive grace period; subscription reactivation supersedes pending archive work.
- PR CodeQL [#52298777944](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52298777944), Security checks [#52298777947](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52298777947), and Livestream feature checks [#52298778202](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52298778202) all completed successfully before merge.
- The PR is test-only: it does not change runtime behavior, secrets, environment configuration, database migrations, or release gates. This improves automated coverage but does not constitute Stripe live acceptance.
- Post-merge Production deployment [#52306629673](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52306629673), Security checks [#52306629681](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52306629681), and CodeQL [#52306629763](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52306629763) were triggered for the merge commit and were still in progress at the time of this update. Do not mark the merge commit deployed or its post-merge checks passed until those runs complete.
- Hosted-storage checkout, recurring invoices, failed payment/action required, cancellation/90-day archive, customer portal, refunds, webhook retries, and reconciliation remain pending live acceptance. Production billing and uploads remain gated.


## Documentation reconciliation PR #165 — December 28, 2026

- PR [#165](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/165) merged as `349975f900977d9e61315d81ad60c287f58d4810`.
- Production deployment [#52307260423](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52307260423) and Security checks [#52307260431](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52307260431) passed. Post-merge CodeQL [#52307260531](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52307260531) was in progress at the time of this record.
- Documentation-only; no runtime code, configuration, secrets, migrations, or release gates changed.
- PR #164 hosted-storage lifecycle tests are merged and Production deployed. Its five automated cases passed the PR's required CodeQL, Security, and Livestream checks. Live Stripe/storage acceptance remains pending.
- Latest verified R2 source-object backup/restore and YouTube read-only OAuth connection evidence remain as recorded above. Hosted uploads/billing, livestream activation, and YouTube publishing remain gated.


## Recurring R2 source-object backup — December 28, 2026

- Private R2 media backup run [#52259824525](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52259824525) succeeded after the initial source-object drill.
- It backed up and verified one Production source-bucket object totaling 137,468 bytes, passed the restore self-test, and marked the snapshot restore-tested. Five snapshots were retained; no expired snapshots or unreferenced blobs were removed.
- This confirms the scheduled backup continued to include the actual source fixture. It is not a full hosted-recording upload/playback/archive or Worker-secret recovery acceptance test.


## Daily Production D1/source backup — December 28, 2026

- Private recovery workflow [#52258237803](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52258237803) succeeded. The SQL export was restored locally and passed SQLite `PRAGMA integrity_check` with 53 application tables; the daily release `backup-20261228` was published and 11 releases retained.
- This verifies the latest daily snapshot's export and local integrity. The latest isolated remote D1 restore comparison is still for the prior 52-table snapshot; rerun remote restore/equivalence against this new 53-table snapshot before claiming latest-snapshot remote restore verification.


## Latest full remote D1 restore and automation — December 28, 2026

- Automatic isolated restore run [#52308313280](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52308313280) passed against the latest `backup-20261228` release: all 53 application tables matched by row count and row-content SHA-256, all 133 application-owned schema objects matched, and temporary D1 cleanup succeeded. Production D1/Worker were not modified.
- Private backup repository PR [#13](https://github.com/ysero28/weekday-farbrengen-backup/pull/13) makes the restore test run whenever `LATEST_BACKUP.txt` changes after a new daily release; manual dispatch remains available.
- Latest-snapshot remote D1 restore is now verified. Worker reconstruction, secure secret recovery, RPO/RTO/ownership, and full hosted-media library/pointer reconciliation remain open.

## Current Staging deployment — December 28, 2026

- Owner-triggered manual Staging deployment [#52317800149](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52317800149) completed successfully on the current main commit. Application preflight, required isolated Staging credential checks, configuration preparation, remote Staging D1 migration step, and Worker/assets deployment all passed.
- The workflow deployed only the isolated Staging Worker and D1, with the test R2 bucket binding. Production was not modified.
- Staging admin, Turnstile, Google Maps, Mux, RealtimeKit, and YouTube configuration was present. `YOUTUBE_PUBLISHING_ENABLED=false` remains in effect.
- Staging Stripe test-mode publishable/secret keys and billing webhook signing secrets were absent. Hosted-storage price and portal identifiers alone do not permit billing acceptance. Billing tests remain blocked until Staging-only Stripe test credentials and webhook secrets are configured.
- This is deployment/configuration evidence, not live feature acceptance. Continue the non-billing Staging acceptance matrix separately. Do not approve/publish test circles or enable customer-impacting Production gates based on this run.
- Production deployment [#52309003375](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52309003375), Security [#52309003298](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52309003298), and CodeQL [#52309003320](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52309003320) for the latest documented Production commit all passed.
- The latest 53-table/133-schema-object isolated remote D1 restore [#52308313280](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52308313280) passed. Full hosted-media library restore/pointer reconciliation, Worker configuration reconstruction, secret recovery rehearsal, and owner-approved RPO/RTO remain open.


## Recovery readiness update — December 29, 2026

- The December 29 Production D1/source backup [#52480830682](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52480830682) and R2 media backup [#52482983518](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52482983518) both passed. The R2 run verified one 137,468-byte harmless source-bucket fixture and passed local restore checks; full hosted-media library/pointer reconciliation is still outstanding.
- Private recovery repository PR [#15](https://github.com/ysero28/weekday-farbrengen-backup/pull/15) is merged. It adds an explicit remote D1 restore dispatch after each daily backup publishes its latest manifest. The PR checks passed; the first scheduled post-merge cycle has not yet run, so automatic latest-snapshot restore is pending verification.
- Owner-approved planning targets: RPO no more than 24 hours; RTO no more than 8 hours. These are not yet demonstrated results. The site owner is the recovery decision-maker/escalation owner, and Production traffic cutover/destructive recovery requires owner confirmation.
- Worker configuration reconstruction, secure secret recovery rehearsal, full hosted-media object/library-pointer reconciliation, and measured recovery drill remain open. Production hosted uploads and billing remain gated.


## Stripe Live webhook routing and ping-handler update — December 29, 2026

- Read-only Live Stripe configuration checks also confirmed the hosted-storage Product is active, its default recurring Price is active at USD $0.76 per month per decimal 2 GB block, and the restricted Billing Portal configuration is active. Portal settings permit cancellation at period end with no proration, invoice history and payment-method updates; subscription plan changes and pause are disabled.
- Both Farbrengen Live Stripe v2 event destinations are enabled and verified by direct account-specific reads: **Weekday Farbrengen Livestream – Production** at `https://weekday-farbrengen.farbrengen.workers.dev/api/webhooks/stripe` (10 Thin event types), and **Weekday Farbrengen Hosted Storage – Production** at `https://weekday-farbrengen.farbrengen.workers.dev/api/webhooks/stripe/hosted-storage` (14 Thin event types).
- PR [#185](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/185) merged as `84199273bcf46eee5afc1bbea6aa27600a84d588`. It adds signature-verified acknowledgement of `v2.core.event_destination.ping` in the hosted-storage handler and a regression test proving the ping path makes no billing database writes.
- Production deployment run [#52649096029](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52649096029) completed successfully. Post-merge Security [#52649096019](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52649096019) and CodeQL [#52649096072](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52649096072) both passed.
- No synthetic events, test payments, charges, refunds, or customer-data changes were generated. Actual Stripe ping delivery has not yet been confirmed. Hosted uploads and billing remain disabled; livestream checkout remains fail-closed; no provider/device acceptance is inferred from this deployment.



## Hosted media & livestream execution update — December 29, 2026

This addendum supersedes earlier status notes where they conflict with the current verified state.

### Production deployment and automated checks — passed

- PR [#187](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/187), merged as `cad95eb45bc0ca600079197a26187d8b7b2d9099`, adds hosted-storage lifecycle regression coverage for failed invoices, payment-action-required invoices, subscription pause, and subscription resume.
- Production deployment [#52650287578](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52650287578) (deployment #377), Security [#52650287658](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52650287658), and CodeQL [#52650287692](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52650287692) all completed successfully.
- PR #187 contains regression tests only; no customer-facing runtime behavior or release gates were changed. No live payments, charges, refunds, synthetic webhook events, or customer-data mutations were performed.

### Production Stripe configuration — enabled, delivery confirmation outstanding

- The Live hosted-storage Product, $0.76/month Price per decimal 2 GB block, and restricted Billing Portal configuration are active.
- Both Production v2 event destinations remain enabled with the intended Worker URLs and Thin event subscriptions: livestream (10 event types) and hosted storage (14 event types).
- The hosted-storage ping handler is deployed and acknowledges a signature-verified destination ping without billing database writes.
- **Actual Stripe-to-Worker ping delivery is confirmed for both Production destinations.** On December 29, 2026, Stripe Workbench showed `200 OK` for the Hosted Storage ping (`evt_65W1ZQxje3DCJouf1Le16Vz33hPJSQvGLX9vR3Sk4YCUjY`, delivered at 8:14:52 PM EST) and the Livestream ping (`evt_65W1ZQNuTZG4xO3YhP416Vz33hPJSQvGLX9vR3Sk4YCFTk`, delivered at 8:14:15 PM EST). This confirms Stripe successfully delivered each ping to its webhook endpoint and the endpoint acknowledged it. No payments or charges were created.

### Current hosted media & livestream release gates

- Hosted uploads and hosted-storage billing remain disabled in Production.
- Livestream checkout/provider start remain fail-closed; `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` remains unset.
- Remaining acceptance evidence includes real R2 hosted upload/resume/cancel/quota/download/playback/archive behavior; Stripe checkout/invoice/failure/cancellation/refund reconciliation; RealtimeKit-to-Mux RTMP, shutdown/reconnect, signed playback and recording import; and Android, iOS Safari, and desktop acceptance.
- Automated tests and successful Production deployments do not replace provider/device acceptance. No release gate is to be opened based only on CI.
- Operating boundary: until the entire project reaches 100%, development, configuration, and testing are performed against Production only; do not use Staging. Continue to avoid synthetic payment events, live charges, refunds, or destructive/irreversible tests.

### Next execution

Continue safe code and configuration review without reopening completed webhook-handler or lifecycle-test work. Resolve any concrete repository-side defects through reviewed changes and Production deployment. Webhook transport is now verified. The broader provider, billing-lifecycle, media, and device acceptance gates remain separately pending.


## Hosted media & livestream Production scheduler correction — December 30, 2026

- Production scheduled-task monitoring identified a recurring D1 SQL error in `unstarted_livestream_refunds`: the eligibility query joined tables that both contain `updated_at`, but its filter and sort used the unqualified column name.
- PR [#189](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/189) corrected both references to `b.updated_at` and added a regression test proving the joined query qualifies the filter and ordering. The test does not issue a refund or payment.
- PR #189 merged as `202a9c70a72daa617ecbbecbbdd08bf6f3ca2a06`. Production deployment #379 (run [#52658900499](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52658900499)) succeeded at 2026-12-30 01:58:57 UTC, including application verification, the remote D1 migration step, and atomic Worker/assets deployment.
- Read-only Production D1 evidence after deployment: the 01:59:01 UTC scheduled batch still ran the previous Worker version and recorded the old ambiguity error; the 02:00:01 UTC batch succeeded, with `unstarted_livestream_refunds` and every other non-daily task reporting `succeeded`. The daily-only cleanup tasks were correctly skipped on the minute cron.
- This confirms the specific recurring scheduler SQL failure is resolved in Production. It does not prove an eligible real refund was processed, nor does it close Stripe refund lifecycle acceptance. No manual refund, synthetic event, test payment, charge, or customer-data mutation was triggered.
- Hosted media & livestream remains **65%** as a rough evidence-based estimate. Hosted uploads and hosted-storage billing remain disabled; livestream checkout/provider start remain fail-closed; external RTMP confirmation remains unset. Real R2 upload/resume/cancel/quota/download/playback/archive behavior, Stripe checkout/invoice/failure/cancellation/refund reconciliation, RealtimeKit-to-Mux interoperability/shutdown/reconnect/signed playback/recording import, and Android/iOS Safari/desktop acceptance remain outstanding.
- Operating boundary remains Production-only until the entire project reaches 100%. Do not use Staging, send synthetic payment events to Live endpoints, create live charges, or run destructive/irreversible tests.


## Hosted uploads permanently enabled in Production — December 30, 2026

- PR [#191](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/191) merged as `86f99e4dc10d7be5be64f412fda59f0089fedd87`. It sets the Production Wrangler variable `MEDIA_UPLOADS_ENABLED=true` and adds release-guard/recovery-config regression coverage. Staging/Preview settings were not changed.
- Production deployment #381 (run [#52673319887](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52673319887)) succeeded. Application preflight, remote D1 migration step, Production secret preparation, and atomic Worker/assets/secrets deployment passed. Post-merge Security run [#52673319909](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52673319909) and CodeQL run [#52673319916](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52673319916) passed.
- This is a permanent Production configuration change, not a temporary test toggle. The R2 `MEDIA_BUCKET` binding and `R2_BUCKET_NAME=weekday-farbrengen-media` were previously confirmed by the owner in the Production Worker dashboard.
- Hosted upload routes are now enabled subject to their existing authentication, account isolation, quota, checksum, and lifecycle checks. **End-to-end runtime acceptance is not yet verified:** no real hosted upload, resume, cancellation, quota-boundary, cross-account isolation, download, playback, or archive test has yet been completed after enablement.
- Hosted-storage Stripe billing remains disabled/not released. Livestream checkout/provider startup remain fail-closed; `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` remains unset. Do not infer billing or livestream enablement from the upload flag.
- No test file, customer file, R2 object, payment, charge, refund, or customer-data mutation was created by PR #191 or its deployment.
- Hosted media & livestream remains **65%** pending safe live upload acceptance and the remaining billing/provider/device gates. Continue Production-only development/testing until the entire project reaches 100%; no Staging.

### Next acceptance step

Perform a small, private, non-sensitive Production upload using an authorized owner/test account, then verify completion, listing, download/playback, and cleanup. Keep it private and avoid payment, livestream, public sharing, or destructive tests. Resume/cancel/quota and account-isolation checks require their own controlled evidence; do not mark them passed based on the initial upload.

## Current implementation audit — December 30, 2026

- Reconciled the README, release checklist, mandatory issue register, and operations inventory against current `wrangler.jsonc`, livestream route/provider gates, and Production deployment evidence.
- Corrected stale claims that Production hosted uploads remain disabled. They are enabled; real hosted-media acceptance remains outstanding.
- Confirmed the livestream route and RealtimeKit adapter fail closed until `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED=true`; the flag must remain unset until real provider interoperability is verified.
- Confirmed PR #189 scheduler correction is deployed and the subsequent scheduled run succeeded. This does not prove an actual refund.
- Confirmed auth fixes #201/#202 are deployed and owner sign-in succeeds.
- Confirmed both Stripe webhook destinations acknowledged signed pings. No checkout, payment, refund, provider broadcast, R2 upload, or device acceptance is claimed by those pings.
- Remaining code/configuration audit: inspect recording/no-record path behavior, provider partial-failure recovery, scheduled broadcast deadlines, private playback authorization, and storage reservation/reconciliation against current tests. Then complete the combined non-destructive acceptance plan without opening release gates prematurely.
- Added an independent hosted-storage billing release switch: checkout and capacity upgrades are server-blocked unless `HOSTED_STORAGE_BILLING_ENABLED=true`; Production, Staging, and Preview defaults are false. Existing subscription status, portal, and cancellation routes remain available.



## Hosted media & livestream reconciliation — December 30, 2026 (PR #203–#205)

This addendum supersedes conflicting earlier statements in this tracker.

- **Current main commit:** `4815430ecde1e444328e9833acbbdd61c89f288d` (PR #205).
- **Hosted uploads:** Production uploads are enabled (`MEDIA_UPLOADS_ENABLED=true`) with the private Production R2 binding. This is not a claim of live upload acceptance. Real upload, resume, cancellation, quota-boundary, cross-account isolation, download/playback, and archive/pointer recovery evidence remains outstanding.
- **Hosted-storage billing:** PR #203 introduced the independent `HOSTED_STORAGE_BILLING_ENABLED` release switch. Production is explicitly `false`. New subscription checkout and capacity upgrades are server-blocked unless this switch is exactly `true`; the account UI also hides those purchase actions. Existing subscription status, portal, and cancellation paths remain available. Enabling uploads does not enable billing.
- **Livestream checkout and provider startup:** remain fail-closed while `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` is unset. Do not change this flag until the actual RealtimeKit-to-Mux RTMP interoperability and shutdown behavior are proven. No live payment or broadcast acceptance is claimed.
- **Host navigation warning:** PR #205 added a browser `beforeunload` warning while a broadcast is prepared or live, and clears it for terminal/ending states. Browser wording is browser-controlled and may be suppressed; this is a best-effort warning, not a guarantee that recording continues after the browser or device closes. Production deployment workflow run `52885554501` succeeded; Security and CodeQL also passed.
- **Code-level review completed:** the current livestream provider, route, scheduler, webhook, payment, private-playback, and recording-import paths were reviewed alongside their regression tests. The recording importer validates provider ownership and lifecycle/lease state, restricts the source host and redirects, verifies imported object size, computes a streaming SHA-256, and finalizes visibility transactionally. The tests cover the principal race, retry, mismatch, and cleanup paths. This is repository-level review, not real provider/R2 acceptance.
- **Upload implementation review:** the upload path enforces a 10,000,000,000-byte per-file maximum and 32 MiB multipart parts, records per-part SHA-256 values, derives a server-side part-manifest checksum, and verifies the completed R2 object's size and content type before marking it ready. This does not claim that a full-object SHA-256 was independently recomputed by reading the completed R2 object.
- **No new confirmed source-level defect** was found in the reviewed livestream lifecycle/provider/recording-import paths. The provider interoperability gate must stay closed; no real provider calls, customer payments/refunds, synthetic Live webhook events, destructive tests, or customer-data mutations were performed.

### Remaining acceptance evidence — still open

1. Private Production hosted-media upload, listing, download/playback, and cleanup using a controlled non-sensitive owner/test file.
2. Separate controlled evidence for upload resume, cancellation/cleanup, quota boundaries, account isolation, and checksum/pointer reconciliation.
3. Hosted-storage Stripe checkout, invoices, payment failures, cancellation/resubscription, refunds, and webhook retry/reconciliation in the approved acceptance sequence. Billing remains disabled.
4. RealtimeKit-to-Mux external RTMP interoperability, host join, reconnect/disconnect, shutdown, signed public/private playback, and actual recording import/cleanup. Livestream checkout remains fail-closed.
5. Android Chrome, iOS Safari, and desktop host/viewer flows, including the browser-close warning's limitations.
6. Only after the relevant evidence passes: explicit owner approval for each release-gate change.

**Progress estimate:** Hosted media & livestream remains at the prior rough estimate of **65%**. The new implementation safeguards and successful deployments do not close live acceptance items, so the percentage is intentionally not increased. Continue Production-only work until the full project reaches 100%; do not use Staging.


## Hosted media & livestream progress reconciliation — December 31, 2026

This is the latest evidence-based addendum and supersedes older status statements above where they conflict.

### Production changes and checks

- PR [#210](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/210) added explicit user-confirmed cleanup of a local browser recording recovery copy after the saved file is verified. Merged and deployed to Production.
- PR [#211](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/211) prevents starting a new local recording while a prior recovery copy remains, avoiding accidental replacement of the only browser recovery reference. Merged and deployed to Production.
- PR [#212](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/212) restored discovery of completed local recording recovery sessions after reload. Merged and deployed to Production in deployment #399 (run [#52888874645](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52888874645)).
- PR [#213](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/213) marks a stopped local recording recovery session completed only after queued checkpoints settle successfully; if any checkpoint failed, the session is deliberately not marked complete. It merged as `de45faadfa2cfc76e4443d2c092468621c0ce8b0`. Production deployment #400 (run [#52889303782](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52889303782)) completed successfully, including application preflight, remote D1 migration, secret preparation, and atomic Worker/assets deployment. Security checks passed. Post-merge CodeQL was still running at the time of this reconciliation.
- PR [#206](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/206) corrected obsolete RealtimeKit custom-storage documentation: RealtimeKit recording remains disabled; Mux supplies the temporary master for optional R2 import. The actual external-RTMP interoperability gate remains closed. Documentation-only PR merged.
- PR [#195](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/195) updated the unified-account implementation record to reflect PR #194's Production deployment and the still-pending manual end-to-end acceptance. Documentation-only PR merged.

### Recording and release-gate status

- The browser-only recorder now has explicit recovery safeguards for completed copies, cleanup, sequential recordings, and checkpoint completion. These are code/automated-test improvements, not proof of uninterrupted recording or device acceptance. Browser/device shutdown can still prevent final data or download; users must keep the page open and verify the saved file.
- Hosted uploads remain enabled in Production (`MEDIA_UPLOADS_ENABLED=true`) with private R2 storage. Hosted-storage billing remains independently gated off (`HOSTED_STORAGE_BILLING_ENABLED=false`). Real upload/resume/cancel/quota/isolation/download/playback and archive/pointer reconciliation acceptance remains outstanding.
- Livestream checkout and provider startup remain fail-closed while `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` is unset. Do not enable it until real account-level RealtimeKit-to-Mux interoperability and shutdown behavior are proven. No live payment, refund, broadcast, or provider acceptance is claimed.
- No synthetic Live webhook events, charges, refunds, destructive tests, or real-customer data mutations were performed as part of PRs #210–#213.

### Remaining acceptance evidence

1. Controlled private Production hosted-media upload, listing, download/playback, and cleanup using a non-sensitive owner/test file.
2. Separate controlled verification of upload resume, cancellation/cleanup, quota boundaries, account isolation, checksum behavior, and media/archive pointer reconciliation.
3. Approved hosted-storage billing lifecycle acceptance (checkout, invoices, failures, cancellation/resubscription, refunds, retries); billing remains disabled until separately approved.
4. Actual RealtimeKit-to-Mux RTMP interoperability, host join/reconnect/disconnect, shutdown, signed public/private playback, recording import, and no-record cleanup; livestream checkout remains fail-closed.
5. Android Chrome, iOS Safari, and desktop recording/host/viewer acceptance.
6. Explicit owner approval before any customer-impacting release-gate change.

**Progress estimate remains approximately 65%.** The additional implementation safeguards and successful Production deployments do not replace the remaining runtime/provider/device acceptance evidence. Continue Production-only development/configuration/testing until the entire project reaches 100%; do not use Staging.


## Local recording recovery audit follow-through — December 31, 2026

- PR [#215](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/215) handles a failed local recorder startup by removing its provisional IndexedDB recovery session. If cleanup cannot be confirmed, it preserves the recovery lock and tells the user to reload rather than silently permitting a retry. PR checks passed; Production deployment [#52890141886](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52890141886), post-merge Security [#52890141843](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52890141843), and CodeQL [#52890141845](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52890141845) passed.
- PR [#216](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/216) makes local recording fail closed if the page cannot inspect prior IndexedDB recovery state. It blocks starting a new recording, explains that an earlier recovery copy could not be checked, and instructs the user to reload. It also explains that IndexedDB is required for local recovery. Security, livestream, CodeQL, and Worker build checks passed. Production deployment [#52890960587](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52890960587) succeeded, including application preflight, remote D1 migration step, secret preparation, and atomic Worker/assets deployment.
- These changes protect local recovery state and improve error communication; they do not prove browser shutdown resilience, uninterrupted capture, or Android/iOS/desktop acceptance. Browser/device lifecycle acceptance remains outstanding.
- The hosted-media/livestream estimate remains **approximately 65%**. No hosted-media, Stripe billing, or livestream release gate was opened. Hosted-storage billing remains disabled; livestream checkout/provider startup remain fail-closed pending actual RealtimeKit-to-Mux interoperability and the remaining acceptance evidence.
- Production-only operating policy remains in force until the full project reaches 100%. No Staging deployment, live payment/refund, synthetic Live webhook event, destructive test, or real-customer data mutation was performed for these PRs.


## Hosted upload cancellation and multipart recovery audit — December 31, 2026

- PR [#218](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/218) made the unfinished-upload cancellation control available during active transfers, aborts the browser's active part request, and locks file selection while a transfer is running so the cancellation target cannot change. Regression coverage verifies cancellation visibility/abort and file-selection locking. It merged as `6319f0aa3d67f8ffe8b9a52dc39b5bc316ab7849`; Production deployment [#52892238070](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52892238070) succeeded, and post-merge CodeQL [#52892238026](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52892238026) passed.
- The follow-up multipart initialization audit confirmed that failed persistence of a newly created R2 multipart upload ID is handled conservatively: the initializer makes a best-effort attempt to persist the ID for later cleanup and attempts immediate abort. If both persistence and abort fail, the reservation remains held and cleanup cannot retry without the missing ID. This is an unresolved cross-service recovery edge, not a quota-release defect: the system does not release reserved quota while cleanup is unconfirmed. No R2 multipart upload listing/recovery API is available through the current Worker binding path to safely rediscover that missing upload ID.
- The archive-copy initializer has the same two-system boundary: it creates the R2 multipart upload before persisting the upload ID in D1. If that persistence fails and the immediate abort also fails, the archive job is blocked and the active source recording is retained, but the orphan multipart session cannot be retried by the scheduled archive cleanup without its ID. This is a separate cleanup limitation; it does not authorize deletion of the active source.
- No live upload, R2 object, customer data, payment, refund, or synthetic webhook was created or mutated during this audit. This is source/test review only; it does not substitute for runtime upload acceptance.
- Hosted media & livestream remains approximately **65%**. Hosted uploads remain enabled; hosted-storage billing remains disabled; livestream checkout/provider startup remain fail-closed pending actual RealtimeKit-to-Mux interoperability and owner-approved acceptance evidence. Continue Production-only work; do not use Staging.


## Hosted-storage archive and webhook ordering audit — December 31, 2026

- PR [#221](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/221) fixed superseded archive cleanup so a failed R2 multipart abort retains its upload ID and incomplete job state. The scheduled worker can retry the abort; the original active recording is retained. PR checks passed and Production deployment [#52893137400](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52893137400) succeeded.
- The follow-up Stripe event-ordering audit found that a delayed paid checkout/invoice notification could supersede archive work even when the subscription's guarded database update did not reactivate the canceled subscription. A late checkout completion could also clear a previously revoked billing consent. PR [#222](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/222) now checks the persisted subscription state before superseding archive jobs or restoring consent, requires the guarded subscription update to succeed for invoice/subscription update archive supersession, and retains receipt records for paid invoices so later refunds remain reconcilable. It also avoids sending a misleading reactivation email for an already canceled subscription.
- Regression tests cover late checkout completion after cancellation, late invoice payment after cancellation, and cancellation winning a database update race for invoice and subscription events. PR Security, Livestream feature, Worker build, and CodeQL checks passed. Production deployment [#52893968780](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52893968780) succeeded; post-merge CodeQL was still running when this note was written.
- This work used mocked database regression tests and source review only. No real Stripe event, customer payment, refund, R2 object, or customer data was created or mutated. It does not constitute live Stripe lifecycle acceptance.
- Hosted-storage billing remains disabled (`HOSTED_STORAGE_BILLING_ENABLED=false`). Livestream checkout/provider startup remain fail-closed pending real RealtimeKit-to-Mux interoperability and the remaining owner-approved acceptance evidence. Hosted uploads remain enabled. Progress remains approximately **65%**; implementation fixes do not replace outstanding runtime/device/provider acceptance. Continue Production-only work until the full project reaches 100%; do not use Staging.


## Stale hosted-storage cancellation race guard — December 31, 2026

- PR [#224](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/224) closes a race where a delayed `customer.subscription.deleted` handler could read an old subscription row, lose the conditional update to a replacement subscription, but still enqueue a 90-day archive job. The handler now creates the archive job only when its guarded subscription update changes exactly one row; otherwise it reports the stale cancellation as ignored.
- Regression coverage verifies that a late cancellation does not schedule archive work after a replacement subscription wins the row race. Security, Livestream feature, Workers build, and CodeQL checks passed. PR #224 merged as `caa08862a348a022f6f23324a80f02518927ba29`; Production deployment [#52894546628](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52894546628) succeeded.
- This is mocked regression-test and source-level evidence only. No real Stripe event, customer payment/refund, R2 object, or customer data was created or mutated. Hosted-storage billing remains disabled; livestream checkout/provider startup remain fail-closed pending actual RealtimeKit-to-Mux interoperability and owner-approved acceptance. Progress remains approximately **65%**; runtime upload/billing/provider/device acceptance remains outstanding. Production-only policy remains in force; no Staging was used.


## Hosted-storage archive worker serialization — December 31, 2026

- PR [#226](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/226) closes a race between resubscription cleanup and active-copy deletion. Archive cleanup and active-copy deletion now acquire an expiring D1 lease before touching R2; only one Worker can hold the lease at a time. A later scheduled run can resume an interrupted operation after the lease expires.
- The verified-to-deleting_active transition is now a conditional claim, and a job already in deleting_active resumes that verified pointer migration rather than being redirected into resubscription cleanup. Completed work releases the lease. Migration [0049_hosted_storage_archive_cleanup_lease.sql](https://github.com/weekday-farbrengen/weekday-farbrengen/blob/main/migrations/0049_hosted_storage_archive_cleanup_lease.sql) adds the nullable lease field.
- Regression coverage checks that a cleanup worker cannot enter while active-copy deletion is claimed, a second cleanup worker cannot enter while a cleanup lease is held, and a second deletion worker cannot enter while a deletion lease is held. All 536 automated tests, Security, Livestream feature checks, CodeQL, and Workers Builds passed before merge.
- PR #226 merged as `825004fae67048c8d71cfa307542e2b2b9c4c647`. Production deployment [#52895946918](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52895946918) succeeded; its log confirms remote D1 migration 0049 applied before the atomic Worker/assets deployment.
- No live Stripe events, payments, refunds, R2 objects, or customer data were used or mutated. This is source-level and automated-test evidence, not live hosted-storage lifecycle acceptance. Hosted-storage billing remains disabled; livestream checkout/provider startup remain fail-closed pending actual RealtimeKit-to-Mux interoperability and owner-approved acceptance. Progress remains approximately **65%**; runtime upload/billing/provider/device acceptance remains outstanding. Production-only policy remains in force; no Staging was used.


## Superseded archive retry selection correction — December 31, 2026

- PR [#228](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/228) corrects the archive scheduler's outer job-status filter so blocked cleanup jobs can be reconsidered after their D1 lease expires. The retry predicate remains restricted to a blocked job whose account has an active or trialing replacement subscription; blocked jobs are excluded from ordinary cancellation-grace notices and copy phases.
- Regression coverage asserts both that blocked jobs are included in the scheduler query and that the normal grace-phase branch excludes blocked jobs. Security, Livestream feature checks, CodeQL, and Workers Builds passed; the security suite reported 536 passing tests and zero failures.
- PR #228 merged as `b6503b07cc50e77e89bd8f2aeb01384ae5734f22`. Production deployment is running after merge; this is a small scheduler query correction on top of the already deployed D1 lease migration.
- No live Stripe events, payments, refunds, R2 objects, customer data, or Staging were used. Hosted-storage billing remains disabled; livestream checkout/provider startup remain fail-closed pending actual RealtimeKit-to-Mux interoperability and owner-approved acceptance. Progress remains approximately **65%**; runtime upload/billing/provider/device acceptance remains outstanding. Production-only policy remains in force.


## Archive copy worker serialization and bounded deletion lease release — December 31, 2026

- PR [#230](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/230) closes a concurrency gap left after the archive cleanup lease work: normal scheduled archive copy and verification phases now claim the same expiring D1 lease before sending lifecycle notices or touching R2. This serializes multipart initialization/checkpoint writes against overlapping cron invocations and resubscription cleanup.
- The verified-to-deleting_active transition now occurs under the already-held processing lease. Normal bounded active-copy deletion batches release their lease when the invocation completes, allowing the next one-minute scheduled run to continue. If a Worker is terminated before its finally/release path, the lease remains and expires for safe recovery. A graceful multipart-abort failure in superseded cleanup also releases the lease while preserving the multipart upload ID for retry.
- Regression coverage includes competing archive processing lease claims and release/reacquisition after a completed batch. PR #230 passed 537/537 security regression tests, Livestream feature checks, Workers Builds, and CodeQL before merge.
- PR #230 merged as `9febbc949521bc46031e09b8133e10f5f9a3d6c4`. Production deployment [#52901320651](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52901320651) succeeded. Post-merge CodeQL is still running at the time of this documentation update.
- No live Stripe events, payments, refunds, R2 objects, customer data, or Staging were used. Hosted-storage billing remains disabled; livestream checkout/provider startup remain fail-closed pending actual RealtimeKit-to-Mux interoperability and owner-approved acceptance. Progress remains approximately **65%**; runtime upload/billing/provider/device acceptance remains outstanding. Production-only policy remains in force.


## Implementation and recovery reconciliation — December 31, 2026

This is the latest evidence-based addendum and supersedes older status snapshots above where they conflict.

- PR [#246](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/246) is merged and deployed to Production as commit `d8519c676c92396cc6ad2bf6c1669a4ccf565bea`. Its Production deployment, remote D1 migrations, Security checks, and CodeQL completed successfully.
- PR #246 adds owner media rename/visibility/revocation/deletion controls, safer R2/archive deletion retries, private no-store media responses, owner-library pagination, paid 30-minute livestream extensions with payment idempotency and settlement reconciliation, hosted-storage checkout recovery/order safeguards, and more accurate scheduled-job failure reporting.
- These changes are implementation and automated-regression evidence only. They do not prove actual R2 upload/download/playback, Stripe billing/refunds, RealtimeKit-to-Mux interoperability, or supported-device acceptance.
- Follow-up source audit found a transient-recovery improvement: a failed D1 write for a newly created R2 multipart upload ID could receive only one retry before the request ended. The current follow-up adds bounded three-attempt D1 checkpoint retries for both hosted uploads and archive copies, with regression tests for transient failures. It retains fail-closed behavior when D1 remains unavailable; the system cannot guarantee rediscovery of an R2 multipart upload ID if both durable checkpointing and R2 abort remain unavailable.
- Hosted uploads remain enabled in Production. Hosted-storage billing remains disabled (`HOSTED_STORAGE_BILLING_ENABLED=false`). Livestream checkout/provider startup remain fail-closed while `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` is unset.
- **Hosted media & livestream remains approximately 65%.** The percentage is not increased by code/deployment alone. The remaining critical evidence is controlled private upload/resume/cancel/quota/isolation/playback/archive verification; hosted-storage Stripe lifecycle acceptance; actual RealtimeKit-to-Mux broadcast/shutdown/recording-import acceptance; and Android/iOS/desktop testing.
- No Staging, real customer payment/refund, synthetic Production Live webhook, destructive R2 test, or real-customer data mutation was used for this implementation/recovery work.

## PR #247 multipart recovery deployment reconciliation — December 31, 2026

This addendum supersedes the immediately preceding implementation snapshot where it conflicts.

- PR [#247](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/247) merged as `16afc60b6f615842ea4075f5987d537175cd0c9d`.
- Production deployment run [#52983916476](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52983916476) succeeded, including application preflight, remote D1 migrations, production secret preparation, and atomic Worker/assets/secrets deployment.
- Post-merge Security checks run [#52983916415](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52983916415) and CodeQL run [#52983916735](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52983916735) succeeded. PR checks included 596 passing security regression tests.
- The deployed follow-up retries D1 persistence of newly created R2 multipart IDs up to three times for hosted uploads and archive copies. If all D1 retries and R2 abort fail, the multipart ID remains undiscoverable through the current Worker binding API; reservations and related objects remain fail-closed. This does not guarantee orphan multipart cleanup.
- Current main is `16afc60b6f615842ea4075f5987d537175cd0c9d`. No Staging deployment or live payment/refund, synthetic Live webhook, destructive R2, or customer-data test was performed.
- Hosted media and livestream remain approximately 65% pending runtime upload/resume/cancel/quota/isolation/playback/archive acceptance, billing lifecycle acceptance, actual RealtimeKit-to-Mux interoperability and broadcast lifecycle acceptance, and supported-device testing. Do not raise the estimate based on source changes or deployment alone.



## Owner-confirmed hosted-media checks carried forward — December 31, 2026

The following checks were already completed and confirmed by the owner in the current project conversation. Do not ask the owner to repeat them as part of the next combined acceptance pass:

- Signed into the hosted-media account using the account password.
- Confirmed the existing test recording **“WF Hosted Media Test – Renamed”** is private and ready.
- Confirmed recording rename, download, privacy controls, and the issue-reporting page.
- Confirmed the storage page displayed 2 GB included and approximately 495 KB of recording usage.

This is partial owner-confirmed runtime evidence only. It does not establish upload/resume/cancel recovery, checksum verification, quota-boundary enforcement, cross-account isolation, deletion, public sharing/view counts, archive/pointer reconciliation, Stripe billing lifecycle, livestream provider interoperability, or supported-device coverage. Keep the overall hosted-media and livestream estimate at approximately 65% until the remaining evidence is completed; do not count these already completed checks twice.
