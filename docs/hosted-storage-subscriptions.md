# Hosted Storage Subscriptions — Implementation and Cost Model

**Status:** Implementation in progress on `feat/hosted-storage-subscriptions`. No Production billing, Stripe Price, webhook endpoint, hosted upload setting, secret, or R2 configuration has been enabled or changed by this work.

## Billing separation

Hosted-storage billing uses its own D1 records and webhook route. It does not reuse livestream payment tables or livestream payment events.

- Stripe customer mapping: `media_storage_billing_customers`.
- Hosted-storage subscription state and full allocated quota: `media_storage_subscriptions`.
- Immutable, amount-specific recurring consent snapshots: `media_storage_billing_consents`.
- Stripe event idempotency and recoverable processing claims: `media_storage_billing_events`.
- 90-day grace and archive state: `media_archive_jobs` and `media_archive_objects`.
- Stripe webhook route: `POST /api/webhooks/stripe/hosted-storage`.
- Account endpoints: `GET /api/media/billing/status`, `GET /api/media/billing/quote`, `POST /api/media/billing/checkout`, `POST /api/media/billing/upgrade`, `POST /api/media/billing/portal`, and `POST /api/media/billing/cancel`.

The hosted-storage endpoint requires a separate Stripe webhook signing secret named `STRIPE_HOSTED_STORAGE_WEBHOOK_SECRET`. The recurring monthly Stripe Price is configured through `STRIPE_HOSTED_STORAGE_PRICE_ID`; it must be an active fixed USD monthly Price. Neither value has been configured here.

Checkout and upgrades are rejected unless `MEDIA_UPLOADS_ENABLED=true` in that environment. Production hosted uploads remain disabled. No customer can be charged by this implementation until the required configuration and release gates are separately completed.

## Allocation and consent rules

- One block is exactly 2,000,000,000 bytes (decimal 2 GB).
- Non-paying accounts retain the included 2 GB plus any separately approved grants.
- A paid subscription quantity is the entire approved allocation divided into 2 GB blocks. The first 2 GB is billed too.
- Initial checkout requires explicit affirmative consent to the displayed full monthly total.
- An admin-approved increment for a paid subscriber does not silently increase their bill or paid quota. The user must consent to the new full monthly amount. The Stripe quantity update uses no immediate proration; the larger paid allocation is applied only after the next monthly invoice is confirmed paid.
- New uploads are blocked when an existing subscription is past due, unpaid, paused, or canceled. Existing recordings remain downloadable during the grace period.
- Payment recovery uses a dedicated Stripe Billing Portal configuration for payment-method updates and cancellation only. It requires `STRIPE_HOSTED_STORAGE_PORTAL_CONFIGURATION_ID`; subscription price/quantity changes must be disabled there so all storage increases continue through the Weekday Farbrengen consent flow. Cancellation first enters a fail-closed `cancel_pending` state, pausing new uploads before calling Stripe. The same idempotency key permits a safe retry if the response is uncertain. Only Stripe-confirmed cancellation starts the 90-day grace period and customer notice; delayed webhooks cannot reopen uploads.

## Webhook and lifecycle safety

- The hosted-storage webhook has its own signing secret, signature verification, event table, unique Stripe event ID, processing claim, stale-claim recovery, and retry behavior.
- Invoice-paid events activate the subscription and apply any pending storage increase. Failed or action-required invoices pause new uploads.
- A canceled subscription creates a 90-day archive job.
- Day 88 copies hosted objects to the private archive prefix using resumable 32 MiB R2 multipart parts. Copy progress is persisted between scheduled invocations; work is bounded to avoid buffering whole recordings in Worker memory. If copying is still incomplete at Day 90, the job is blocked, the active files are retained, and an administrator is alerted.
- Day 89 verifies archive copies against the original SHA-256 evidence. For multipart uploads, it re-hashes each archived part and recomputes the stored part-manifest digest. For full-file SHA-256 objects, the Worker uses resumable streaming SHA-256 in bounded 32 MiB chunks, persisting verification state between scheduled invocations.
- Day 90 first switches each media-library record to its verified archive key, then deletes the active source object. Downloads therefore remain pointed at a verified copy throughout the transition. Deletion occurs only after every archive object for the account has passed verification and the grace deadline has passed. Any copy, checksum, pointer-switch, or delete uncertainty blocks deletion and raises an admin notification.
- A pending replacement checkout pauses the old archive job; successful activation supersedes and safely cleans it, while an expired checkout lets the original job resume. A later cancellation creates a new 90-day archive job. The archive process never treats a copy or size-only check as proof of SHA-256 integrity.

## Direct cost model per 2 GB block

### Cloudflare R2

R2 Standard published rates reviewed December 23, 2026:

- Current storage: $0.015 per GB-month.
- New pay-as-you-go subscriptions starting January 1, 2027: $0.0185 per GB-month.
- Standard Class A: $4.50 per million requests.
- Standard Class B: $0.36 per million requests.
- Free monthly allowance: 10 GB-month storage, 1 million Class A requests, 10 million Class B requests.
- Internet egress: free.

A 2,000,000,000-byte upload using 32 MiB parts needs 60 parts, plus one multipart-create and one multipart-complete request: approximately 62 Class A operations. At the paid rate, that is $0.000279 per upload before the shared free allowance. The archive copy also uses a resumable R2 multipart upload (60 parts plus create and complete): another 62 Class A operations, plus about 60 Class B source-range reads. Day 89 verification reads the 60 archived parts again. Including four HEAD checks, the full upload/copy/verify lifecycle is approximately 124 Class A and 124 Class B operations, or $0.00060264 if all requests are above their shared free allowances. A 2-day overlap while both active and archive copies exist adds approximately $0.002 at the current rate, or $0.00247 at the new rate. After active deletion, the archive is the single retained copy, so there is no permanent second-copy storage charge.

| R2 line item | Current | New rate |
|---|---:|---:|
| 2 GB stored for a full month, after shared free tier | $0.030 | $0.037 |
| Initial upload + archive multipart copy (124 Class A), if above free tier | $0.000558 | $0.000558 |
| Copy + SHA-256 verification reads (124 Class B), if above free tier | $0.00004464 | $0.00004464 |
| Two-day extra archive-copy overlap | $0.002 | $0.00247 |
| Egress | $0 | $0 |

The first 10 GB-month and operation allowances are shared across the Cloudflare account, not granted separately to each Weekday Farbrengen account. Actual R2 invoice allocation depends on total account usage.

### Stripe at the proposed $2.99 monthly price

Stripe's published U.S. domestic-card Payments fee is 2.9% + $0.30 per successful card charge. Stripe Billing pay-as-you-go adds 0.7% of subscription billing volume.

For one 2 GB block billed at $2.99:

| Line item | Calculation | Cost |
|---|---:|---:|
| Stripe Payments percentage | $2.99 × 2.9% | $0.08671 |
| Stripe Payments fixed charge | Per successful card charge | $0.30000 |
| Stripe Billing | $2.99 × 0.7% | $0.02093 |
| R2 storage after free tier, current | 2 GB × $0.015 | $0.03000 |
| **Known direct monthly cost** |  | **$0.43764** |
| Revenue |  | $2.99000 |
| **Remaining before shared overhead** | $2.99 − $0.43764 | **$2.55236** |

At the new R2 rate, the known direct monthly cost becomes $0.44464 and the remaining amount is $2.54536.

This means the known direct-cost gross margin at $2.99 is approximately 85.36% at the current R2 rate, or 85.13% at the new rate. These figures are not a final all-in margin: Worker/D1 plan allocation, email, monitoring, taxes, support, refunds, disputes, and any other shared service costs still need actual usage data.

Using only these known direct costs, the mathematical floor for a 10% gross margin on a one-block $2 GB subscription is about $0.39/month at the current R2 rate and $0.40/month at the new rate. These are not recommended prices: they exclude shared Worker/D1, email, monitoring, support, taxes, refunds, and disputes. The proposed $2.99 price provides substantially more headroom.

For additional 2 GB blocks on the same subscription, the $0.30 fixed card fee is not repeated for every block. At $2.99 per block, the marginal known cost of each additional block is approximately $0.13764 at the current R2 rate ($0.03 storage + 3.6% variable Stripe fees), or $0.14464 at the new rate.

### Shared Worker and D1 overhead

Cloudflare's published Workers Paid plan has a $5/month account minimum and includes 10 million Worker requests and 30 million CPU milliseconds monthly. Additional requests are $0.30 per million and additional CPU is $0.02 per million CPU milliseconds. D1 on Workers Paid includes 25 billion rows read, 50 million rows written, and 5 GB of database storage monthly; overages are $0.001 per million rows read, $1.00 per million rows written, and $0.75 per GB-month above the included storage. These are shared account allowances, not per-customer allowances. No defensible per-2-GB Worker/D1 allocation is available until actual customer request volume, CPU use, row reads/writes, and database storage are measured.

## Proposed public price (not yet configured)

The implementation rejects a configured Stripe Price below **$0.40 per 2 GB per month**, a conservative floor calculated from 4 cents of R2 storage, the 30-cent card fee, 3.6% combined Stripe percentage fees, and a 10% gross margin. This guard covers known direct costs only; shared overhead is additional. The proposed starting rate remains **$2.99 per 2 GB per month**. It is a proposal, not an activated Stripe Price. The recurring amount must be disclosed and affirmatively accepted before Checkout. The 10% requirement is a minimum gross margin after attributable costs, not a 10% markup; use:

`customer price = attributable cost / 0.90`

For Stripe card subscriptions, include both the 2.9% + $0.30 Payments fee and the 0.7% Billing fee in attributable costs. Do not finalize the price until shared Worker/D1/email/archive usage and the actual R2 account free-tier balance are measured.

## Release gates still required

- Run automated CI and review the full diff/migrations.
- Apply migration 0038 only in an authorized non-production environment.
- Configure a Stripe test Price and a separate hosted-storage webhook endpoint/secret in test only.
- Test checkout, recurring invoice paid/failed/action-required events, duplicate and out-of-order webhooks, portal recovery, consent snapshots, cancellation, and resubscription.
- Test quota caps before and after an approved increment and only activate the increment after invoice-paid confirmation.
- Test archive copy, SHA-256 verification, retries, restoration, and deletion safeguards with test objects. Verify resumable streaming SHA-256 progress and restoration on large test objects.
- No Production enablement, customer charges, or data deletion without a separate release approval.
