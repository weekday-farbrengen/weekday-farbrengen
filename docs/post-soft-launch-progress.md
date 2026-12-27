# Weekday Farbrengen — Post-Soft-Launch Progress

**Last reconciled:** 2026-12-27 02:05 UTC  
**Current Production:** https://weekday-farbrengen.farbrengen.workers.dev  
**Main commit at reconciliation:** `d0660b4cb6349a60a60bae2396bdd5625e17b1dc`

This tracker is the current post-soft-launch execution snapshot. It supplements (and does not replace) the detailed acceptance steps in [Mandatory Post-Soft-Launch Issues](mandatory-post-soft-launch-issues.md), the [Full-Scope Launch Map](full-scope-launch-map.md), and the provider-specific release checklists.

## Current overall state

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
| 6 | Hosted media | Pending live acceptance; gated | R2 upload/import/playback/quota/checksum/isolation/delete tests remain; Production uploads stay disabled. |
| 7 | Storage subscriptions | Pending live acceptance; gated | Stripe checkout, invoices, failures, consent, cancellation, portal, refunds, and retries remain; billing stays disabled. |
| 8 | Livestreaming | Pending live acceptance; gated | Stripe, RealtimeKit/Mux interoperability, ingest/playback, reconnect/shutdown, refunds, and recording import remain; checkout stays fail-closed and external RTMP confirmation stays unset. |
| 9 | Admin & financial actuals | Pending live acceptance | Admin/ordinary-user boundaries, durable inbox, moderation, and actuals reconciliation against real transactions/costs remain. Actuals must not include estimates. |
| 10 | YouTube publishing | Pending owner authorization and live acceptance; gated | Official channel is not connected; review scopes and authorize channel/playlists, then test privacy/publish/unpublish/retry. Publishing remains false in all environments. |
| 11 | Email / notifications / abuse | Pending live acceptance; Resend last | Turnstile/rate limits and durable inbox require live checks. Resend sender/domain and delivery testing remain intentionally last. |
| 12 | Operations / security / recovery | In progress | CI/deployment are green and the separate private D1/source backup pipeline is running. A prior isolated D1 restore passed, but it predates the latest backup; fresh restore and broader recovery coverage remain outstanding. |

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

1. Strengthen restore verification to compare row contents and schema objects (or document an explicit accepted assurance level). The fresh `backup-20261226` remote import-and-count test has now passed.
2. Confirm the fresh restore compares all current application tables and the temporary D1 database is deleted even if a verification step fails.
3. Record a recovery procedure for restoring source, D1, Worker configuration/bindings, and secrets without exposing secret values.
4. Confirm a separate R2 object recovery/versioning strategy before enabling hosted uploads. The current backup bundle contains source and D1 SQL; it does **not** include R2 media objects or Cloudflare Worker secret values.
5. Document recovery ownership, recovery-point objective, recovery-time objective, and the process for validating the restored application before any traffic cutover.
6. Preserve verified archive copies until the owner decides the long-term archive retention/retrieval/deletion policy.

**Important boundary:** The private backup pipeline and fresh remote D1 import/count restore are healthy. Backup/restore readiness is not fully signed off until row/schema verification coverage is strengthened or explicitly accepted, R2/configuration/secrets recovery gaps are documented and addressed, and a recovery runbook with RPO/RTO is recorded. Do not enable Production hosted uploads or billing as a side effect of this work.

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
