# Admin refunds and cumulative account review

The private Admin Portal includes **Refunds & account review**.

## Issuing a refund

- Search for a hosted-media account by email address or account ID.
- Select one of that account's successful Stripe payments: livestream initial payment, livestream final balance, or hosted-storage subscription invoice payment.
- Issue a full or partial USD refund to the original Stripe PaymentIntent.
- The amount cannot exceed the remaining refundable balance of that payment.
- Every refund requires a reason and supporting notes. Reasons include **Unqualified dispute**, service issue, duplicate charge, billing error, goodwill, and other.
- An unqualified-dispute refund requires a substantive explanation (at least 20 characters) of the review and why the dispute was considered unqualified.

## Durable records

Each admin-issued refund retains:
- Account ID and email snapshot at the time of the refund.
- Stripe refund ID and original payment reference.
- Payment source and source record (broadcast or invoice).
- Original payment amount, refund amount and currency.
- Selected reason and supporting review notes.
- Admin actor, provider status, provider failure detail, and created/updated/provider-success timestamps.

The audit table intentionally has no foreign key to the live account row, so the refund record remains available if an account is later deleted. The Stripe refund also receives the internal audit-record ID and reason code as metadata.

## Cumulative review threshold

- The review total includes confirmed successful refunds across livestream and hosted-storage payments, including admin-issued and automatically processed refunds.
- Refunds are deduplicated by Stripe refund ID when the admin audit record and native webhook ledger both contain the same refund.
- An account is placed in the red **REVIEW REQUIRED** queue only when its cumulative confirmed refunds are strictly greater than $20.00. Exactly $20.00 does not trigger the flag.
- The queue displays the account, cumulative amount, refund history, reasons, notes, payment references, statuses, and timestamps.
- This flag is informational for administrator review only. It does not suspend, limit, or otherwise change account functionality.

## Safety and reconciliation

- Pending and action-required refunds reserve the remaining payment balance to prevent concurrent over-refunds. Failed or canceled refunds do not count as completed refunds.
- Refund requests use a stable Stripe idempotency key. If the result is ambiguous, the request remains pending and can be retried using the same key.
- Signed Stripe refund webhooks reconcile the durable admin record by its metadata ID. A later webhook does not create a second admin refund record.
- Monthly actuals include successful admin refunds even if a webhook is delayed or missing, and deduplicate them against native webhook ledgers.
- No live Stripe refunds or provider acceptance tests were performed during implementation. Live acceptance testing remains behind the full-scope soft-launch gate.
