# Weekday Farbrengen — Operations & Environment Inventory

**Last reconciled:** 2026-12-23  
**Source of truth:** repository `wrangler.jsonc`, GitHub Actions deployment records, and explicitly verified project decisions.  
**Safety:** Never place secret values, signed URLs, API tokens, OAuth tokens, or user media paths in this document. Unknown values remain marked unknown.

## 1. Cloudflare environments

| Environment | Worker name | Worker URL / custom domain | D1 database | R2 bucket | Hosted uploads flag | Status |
|---|---|---|---|---|---|---|
| Production | `weekday-farbrengen` | Not verified in this reconciliation | `weekday-farbrengen-db` (`5202b441-2f62-4473-8cac-35f931192b41`) | `weekday-farbrengen-media` | Not enabled in production `wrangler.jsonc` vars | Worker deployment verified successful 2026-12-23 |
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
| Main commit | `7be93ef0b49abfd2cf1fe6ea427aa345bda54506` |
| Merged PR | #49 — hosted-storage subscriptions and protected archive lifecycle |
| Deployment workflow | Run `51434563420` |
| Deployment result | Success |
| Remote D1 migration | `0038_hosted_storage_subscriptions.sql` — applied successfully |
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

- Production D1 migration `0038_hosted_storage_subscriptions.sql` was applied by the successful deployment workflow above.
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

## 7. Mandatory Release Acceptance Checklist

| # | Acceptance item | Current status |
|---:|---|---|
| 1 | Finish required checks and merge PR #36 | Complete |
| 2 | Review/reconcile PR #37 and obtain approval before merging | Complete |
| 3 | Deploy and verify Staging, including required migrations | Not complete; Staging migration and live verification remain pending |
| 4 | Complete Stripe test payments and webhook delivery | Not complete; hosted-storage Price, webhook secret, and portal configuration are not set up |
| 5 | Verify Mux and RealtimeKit streaming together | Not complete |
| 6 | Verify recording imports, R2 storage, and playback | Not complete |
| 7 | Test Android, iPhone/iOS Safari, and desktop browsers | Not complete |
| 8 | Replace the old 100 MiB direct-upload cap with tested 10 GB capability | Code merged in PR #38; real Cloudflare and browser verification remains pending |
| 9 | Keep account quota separate from per-file size; use decimal 2 GB base/increments | Decimal GB correction merged in PR #48; live quota reconciliation remains pending |
| 10 | Complete public view counts and YouTube publishing | Public view counts deployed in PR #45; YouTube publishing code merged in PR #46 but remains disabled pending Google setup and real testing |
| 11 | Only enable Production hosted mode after all release gates pass | Production code is deployed, but hosted uploads remain disabled; explicit approval is still required |
| 12 | Verify hosted-storage subscriptions, payment failure/cancellation, and protected archive lifecycle | Code merged/deployed in PR #49; Stripe test flows, real R2 archive/restore/delete drills, and archive-retention policy remain pending |

## 8. Release acceptance status



Not completed by this deployment:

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

- Dedicated authenticated Admin Portal page: **Financial cost guard**.
- Migration `0039_admin_financial_cost_guard.sql` adds the monthly expense/revenue ledger, month-end reconciliation status, and editable guard assumptions.
- Monthly report includes livestream payment-event receipts, manual revenue/expense/adjustment entries, estimated Mux input + RealtimeKit export/host-participant usage, estimated Stripe processing fees, net result, net margin, and a 30-minute livestream cushion estimate.
- Default livestream unit assumptions: $2.50 per 30 minutes; Mux input 2.5 cents/minute; RealtimeKit export 1 cent/minute; host participant 0.2 cents/minute; Mux delivery 0.08 cents/viewer-minute; Stripe 2.9% + $0.30 per successful charge. The unit cushion includes one viewer. Estimated provider subtotal in monthly reports excludes actual audience delivery because viewer-minutes are not captured in the broadcast database.
- Manual ledger categories cover Mux, RealtimeKit, R2, Workers, D1, email, Stripe, taxes, refunds, support and other items. Non-livestream revenue (including hosted-storage receipts) must be entered from reconciled Stripe reports.
- **Not a verified live financial feed:** external provider invoices, shared Cloudflare account costs, audience delivery, hosted-storage invoice revenue, tax/refund/dispute costs and other unmeasured costs require monthly reconciliation entries. A month is marked provisional until an admin confirms external invoice reconciliation; confirmation is an attestation, not an audit.
- Production billing and hosted uploads are unaffected and remain gated by existing release requirements.
