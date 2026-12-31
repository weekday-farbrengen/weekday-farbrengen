# Hosted Storage Subscriptions — Implementation and Cost Model

**Status:** Hosted-storage billing and archive implementation is merged and deployed. This change sets the recurring unit price to exactly **$0.76 per 2 GB block per month** in code. The Stripe Price object/ID, hosted-storage webhook secret, and dedicated portal configuration remain external setup items. Production hosted uploads and billing remain disabled.

## Billing separation

Hosted-storage billing uses its own D1 records and webhook route. It does not reuse livestream payment tables or livestream payment events.

- Stripe customer mapping: `media_storage_billing_customers`.
- Hosted-storage subscription state and full allocated quota: `media_storage_subscriptions`.
- Immutable, amount-specific recurring consent snapshots: `media_storage_billing_consents`.
- Stripe event idempotency and recoverable processing claims: `media_storage_billing_events`.
- Actual recurring invoice receipts and individual refund states: `media_storage_receipts` and `media_storage_refunds`; these feed the actuals-only admin financial report.
- 90-day grace and archive state: `media_archive_jobs` and `media_archive_objects`.
- Stripe webhook route: `POST /api/webhooks/stripe/hosted-storage`.
- Account endpoints: `GET /api/media/billing/status`, `GET /api/media/billing/quote`, `POST /api/media/billing/checkout`, `POST /api/media/billing/upgrade`, `POST /api/media/billing/portal`, and `POST /api/media/billing/cancel`.

The hosted-storage endpoint requires a separate Stripe webhook signing secret named `STRIPE_HOSTED_STORAGE_WEBHOOK_SECRET`. The recurring monthly Stripe Price is configured through `STRIPE_HOSTED_STORAGE_PRICE_ID`; it must be an active fixed USD monthly Price of exactly **$0.76 per 2 GB block**. The code rejects a Price with any other unit amount. The Price object/ID and webhook secret have not been configured here.

Checkout and upgrades are rejected unless `MEDIA_UPLOADS_ENABLED=true` in that environment. Production hosted uploads remain disabled. No customer can be charged by this implementation until the required configuration and release gates are separately completed.

## Allocation and consent rules

- One block is exactly 2,000,000,000 bytes (decimal 2 GB).
- Non-paying accounts retain the included 2 GB plus any separately approved grants.
- A paid subscription quantity is the entire approved allocation divided into 2 GB blocks. The first 2 GB is billed too, at **$0.76/month**, just like every additional 2 GB block.
- The recurring unit price is **$0.76 per 2 GB block per month**. The subscription uses one Stripe Price line item with quantity equal to the total number of approved 2 GB blocks. The customer receives one combined monthly invoice/payment for the full allocation, not a separate charge for each block.
- Initial checkout requires explicit affirmative consent to the displayed full monthly total.
- An admin-approved increment for a paid subscriber does not silently increase their bill or paid quota. The user must consent to the new full monthly amount. The Stripe quantity update uses no immediate proration; the larger paid allocation is applied only after the next monthly invoice is confirmed paid.
- New uploads are blocked when an existing subscription is past due, unpaid, paused, or canceled. Existing recordings remain downloadable during the grace period.
- Payment recovery uses a dedicated Stripe Billing Portal configuration for payment-method updates and cancellation only. It requires `STRIPE_HOSTED_STORAGE_PORTAL_CONFIGURATION_ID`; subscription price/quantity changes must be disabled there so all storage increases continue through the Weekday Farbrengen consent flow. Cancellation first enters a fail-closed `cancel_pending` state, pausing new uploads before calling Stripe. The same idempotency key permits a safe retry if the response is uncertain. Only Stripe-confirmed cancellation starts the 90-day grace period and customer notice; delayed webhooks cannot reopen uploads.

## Webhook and lifecycle safety

- The hosted-storage webhook has its own signing secret, signature verification, event table, unique Stripe event ID, processing claim, stale-claim recovery, and retry behavior.
- Invoice-paid events activate the subscription, apply any pending storage increase, and record the actual USD amount paid against the Stripe invoice. `refund.created`, `refund.updated`, `refund.failed`, and `refund.canceled` events record individual refund status changes against that invoice; only succeeded refunds reduce actual revenue. Failed or action-required invoices pause new uploads.
- Configure the dedicated hosted-storage Stripe webhook to send `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`, `refund.created`, `refund.updated`, `refund.failed`, `refund.canceled`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`, `checkout.session.completed`, and `checkout.session.expired`. No live webhook delivery test is performed before soft launch.
- A canceled subscription creates a 90-day archive job.
- Day 88 begins copying hosted objects to the private archive prefix using resumable 32 MiB R2 multipart parts. Copy progress is persisted between scheduled invocations; work is bounded to avoid buffering whole recordings in Worker memory. If uploads, copying, or verification are still in progress at Day 90, the system sends a separate delay notice and continues the archive job. Active files remain available and are not deleted until every archive object passes verification. Jobs previously blocked only because the Day 90 deadline was reached are automatically resumed.
- Day 89 verifies archive copies against the original SHA-256 evidence. For multipart uploads, it re-hashes each archived part and recomputes the stored part-manifest digest. For full-file SHA-256 objects, the Worker uses resumable streaming SHA-256 in bounded 32 MiB chunks, persisting verification state between scheduled invocations.
- Day 90 re-checks each archive object's existence, exact byte size, and stored R2 ETag immediately before switching the media-library record and deleting its active source object. If the archive changed or disappeared after Day 89 verification, the active source is retained, any pointer switched by an earlier partial attempt is restored when the source still exists, the job is blocked, and an admin notification is raised. Deletion occurs only after every archive object for the account has passed verification and the grace deadline has passed. Any copy, checksum, pointer-switch, or delete uncertainty blocks deletion.
- A pending replacement checkout pauses the old archive job; successful activation supersedes and safely cleans it, while an expired checkout lets the original job resume. When a customer starts a replacement checkout during the 90-day grace period, the quote preserves the previous approved allocation and charges for every 2 GB block, including the first. A later cancellation creates a new 90-day archive job. The archive process never treats a copy or size-only check as proof of SHA-256 integrity.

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

### Stripe at the approved $0.76 monthly price per 2 GB block

Stripe's published U.S. domestic-card Payments fee is 2.9% + $0.30 per successful card charge. Stripe Billing pay-as-you-go adds 0.7% of subscription billing volume. The $0.30 fixed fee is charged once per successful monthly payment, not once per 2 GB block.

The internal Cloudflare planning allocation is **$0.10 per 2 GB block per month**, including the shared Workers Paid/D1/R2 allowance. This is a budgeting assumption, not a measured per-customer invoice amount.

For one 2 GB block billed at $0.76:

| Line item | Calculation | Cost |
|---|---:|---:|
| Cloudflare planning allocation | Working estimate | $0.10000 |
| Stripe Payments percentage | $0.76 × 2.9% | $0.02204 |
| Stripe Payments fixed charge | One per monthly payment | $0.30000 |
| Stripe Billing | $0.76 × 0.7% | $0.00532 |
| **Total modeled cost** |  | **$0.42736** |
| Revenue |  | $0.76000 |
| **Remaining before other unknown costs** | $0.76 − $0.42736 | **$0.33264** |

For multiple blocks in one subscription, Stripe's fixed $0.30 fee is charged once for the combined monthly payment:

| Paid allocation | One monthly payment | Stripe Payments + Billing | Cloudflare estimate | Total modeled cost | Remaining |
|---|---:|---:|---:|---:|---:|
| 2 GB (1 block) | $0.76 | $0.32736 | $0.10 | $0.42736 | $0.33264 |
| 4 GB (2 blocks) | $1.52 | $0.35472 | $0.20 | $0.55472 | $0.96528 |
| 6 GB (3 blocks) | $2.28 | $0.38208 | $0.30 | $0.68208 | $1.59792 |
| 8 GB (4 blocks) | $3.04 | $0.40944 | $0.40 | $0.80944 | $2.23056 |

Each additional 2 GB block on an existing subscription adds $0.76 revenue, approximately $0.02736 in variable Stripe percentage fees, and $0.10 in modeled Cloudflare cost. The fixed $0.30 card fee is not repeated for each added block.

These are modeled amounts, not final all-in margins. Taxes, email beyond the free allowance, monitoring, support, refunds, disputes, archive retention, and shared service overages remain additional or unmeasured.

### Shared Worker and D1 overhead

Cloudflare's published Workers Paid plan has a $5/month account minimum and includes 10 million Worker requests and 30 million CPU milliseconds monthly. Additional requests are $0.30 per million and additional CPU is $0.02 per million CPU milliseconds. D1 on Workers Paid includes 25 billion rows read, 50 million rows written, and 5 GB of database storage monthly; overages are $0.001 per million rows read, $1.00 per million rows written, and $0.75 per GB-month above the included storage. These are shared account allowances, not per-customer allowances. No defensible per-2-GB Worker/D1 allocation is available until actual customer request volume, CPU use, row reads/writes, and database storage are measured.

## Approved price rule and external Stripe setup

The approved recurring customer price is **$0.76 per 2 GB block per month**, including the first 2 GB once an account moves from the free allowance to a paid subscription. The non-paying account retains its included 2 GB free allowance.

The application requires the configured Stripe Price to be an active fixed USD monthly Price with a unit amount of exactly **76 cents**. A different unit amount is rejected. The application calculates the full monthly total as:

`$0.76 × number of approved 2 GB blocks`

Checkout creates one subscription line item whose quantity is the full block count. An increase updates that quantity only after the customer explicitly consents to the new total; the added allocation becomes usable only after the next monthly invoice is confirmed paid. The $0.30 fixed Stripe card fee applies once to the combined monthly payment, not once per block.

The code's minimum-price guard now uses the working $0.10 Cloudflare allocation plus the $0.30 fixed card fee, with 3.6% combined variable Stripe fees and a 10% minimum gross margin. This produces a $0.47 per-block minimum. The configured $0.76 price is above that guard. The $0.10 Cloudflare amount is an internal planning estimate and must be reconciled against actual account usage.

**Not yet configured:** Create an active Stripe recurring Price for $0.76 USD/month per unit, then set `STRIPE_HOSTED_STORAGE_PRICE_ID` to its Price ID in the appropriate environment. The dedicated hosted-storage webhook secret and Billing Portal configuration must also be set up and tested. This code change does not create a Stripe Price, configure Stripe, enable Production billing, or charge customers.

## Release gates still required

- Run automated CI and review the full diff/migrations.
- Apply migration 0038 only in an authorized non-production environment.
- Configure a Stripe test Price and a separate hosted-storage webhook endpoint/secret in test only.
- Test checkout, recurring invoice paid/failed/action-required events, duplicate and out-of-order webhooks, portal recovery, consent snapshots, cancellation, and resubscription.
- Test quota caps before and after an approved increment and only activate the increment after invoice-paid confirmation.
- Test archive copy, SHA-256 verification, retries, restoration, and deletion safeguards with test objects. Verify resumable streaming SHA-256 progress and restoration on large test objects.
- No Production enablement, customer charges, or data deletion without a separate release approval.

## Current configuration and release status — 2026-12-27

The older paragraph above beginning **Not yet configured** is historical and is superseded by the current operations inventory:

- The Production Live hosted-storage product, active $0.76/month per decimal 2 GB block Price, restricted Billing Portal configuration, dedicated hosted-storage webhook endpoint, and separate signing secret are configured.
- This does **not** mean the feature is released. Production hosted uploads, hosted-storage checkout/billing, and the dedicated webhook remain disabled until post-soft-launch acceptance passes and the owner approves activation.
- Required acceptance includes Stripe checkout and recurring invoices, failure/action-required, cancellation/resubscription, consent, portal, duplicate/out-of-order/retry webhooks, quota enforcement, and the Day 88/89/90 archive lifecycle using isolated test objects.
- Staging's 2026-12-27 deployment used the isolated test R2 bucket. Staging Stripe credentials were not supplied in that run; do not use Production Live credentials for Staging testing.
- The independent R2 disaster-recovery backup is not implemented. Do not enable Production hosted uploads until R2 backup and isolated restore have passed.


## Production gate reconciliation — December 30, 2026

This section supersedes earlier statements in this document that Production hosted uploads are disabled or that checkout is gated only by `MEDIA_UPLOADS_ENABLED`.

- Production hosted uploads are enabled (`MEDIA_UPLOADS_ENABLED=true`) with the private R2 binding. Runtime upload, recovery, cancellation, quota, account-isolation, download, and archive acceptance are still pending.
- Hosted-storage billing is independently disabled (`HOSTED_STORAGE_BILLING_ENABLED=false`). New checkout and capacity upgrades are server-blocked unless this separate flag is explicitly enabled. Enabling uploads does not enable billing.
- The Production hosted-storage Stripe product, Price, Billing Portal configuration, and webhook destination are configured. Signed webhook destination pings verify transport only, not checkout, invoice, subscription, cancellation, refund, or retry lifecycle behavior.
- Existing subscription status, portal, and cancellation paths remain available while new checkout/upgrades are gated.
- Do not enable billing or conduct Live payment/refund tests without the relevant acceptance evidence and explicit owner approval. Do not use Staging under the current Production-only project policy.

## Owner media-library controls

The hosted media account library supports paginated browsing, renaming recordings, switching hosted visibility between public and private, and requesting deletion. Deletion first hides the recording with a tombstone, then removes its R2 source and any archived copies; transient storage failures remain queued for scheduled retry. Deletion is refused while a cancellation archive job is actively processing the recording. Making a recording private cancels unstarted YouTube publication requests, but cannot make an already-published YouTube copy private or delete it.


Subscription lifecycle webhook updates also persist the Stripe event creation timestamp and reject older lifecycle events, separately from invoice/payment-event ordering. Stranded checkout records without a Stripe session are expired after a 24-hour recovery window; pending storage upgrades are reconciled against Stripe's actual item quantity before a stale local claim is cleared.
