# Admin refunds and cumulative account review

The Admin Portal's **Refunds & account review** section lets an authorized administrator find a hosted-media account, review its payment and refund history, and issue a refund to the original Stripe payment method.

## Reasons and supporting record

Every manually issued refund requires a reason and supporting notes:

- `unqualified_dispute` — Unqualified dispute
- `service_issue` — Service issue
- `duplicate_charge` — Duplicate charge
- `billing_error` — Billing error
- `goodwill` — Goodwill
- `other` — Other

For an **Unqualified dispute**, the administrator must enter at least 20 characters explaining the review and why the dispute was considered unqualified. The reason is an internal Weekday Farbrengen classification; Stripe's supported refund reason values are separate, so the classification is retained in the durable audit record and Stripe refund metadata.

Each manual refund record stores the account ID and email snapshot, payment reference and source, original payment amount, refund amount and currency, reason and supporting notes, administrator identity, idempotency key, Stripe refund ID, provider status/failure detail, and timestamps. Records are retained independently of the live account row so closing/deleting an account does not erase the refund audit trail.

## Account review threshold

The dashboard totals confirmed successful refunds across livestream and hosted-storage payments, including automatic/provider refunds and admin-issued refunds. Refunds are deduplicated by Stripe refund ID across the source refund tables and the admin audit table.

An account is flagged when its cumulative confirmed refunds are **strictly greater than $20.00**. Exactly $20.00 does not trigger the flag. Pending or failed refund requests do not count toward the confirmed-refund threshold. The red **Accounts Requiring Review** queue is visible in the Admin Portal and opens the full account history, including reason, supporting notes, payment source/reference, amount, status, provider failure details, and administrator/timestamps.

The flag is informational only. It does not suspend the account, cancel a subscription, disable uploads, restrict recordings, interrupt livestreams, or otherwise change account functionality. Only an administrator may decide whether a separate action is warranted.

## Refund safety and reconciliation

- A refund can be issued only against a successful payment reference recorded for the selected account.
- The refund amount cannot exceed the remaining refundable payment balance.
- Pending and action-required refunds reserve the corresponding balance to prevent a second refund from over-refunding the same payment.
- A stable Stripe idempotency key is saved with the request and reused for uncertain retries.
- Stripe webhook updates reconcile the admin audit record only when the refund ID, payment reference, amount, and USD currency match.
- The native livestream and hosted-storage refund ledgers remain the source records for their respective payment workflows. The admin ledger preserves the administrator's reason and supporting notes; monthly financial actuals deduplicate the same Stripe refund ID across ledgers.
- A failed refund remains in the account history with its provider failure detail. It does not count as a successful refund toward the $20 review threshold.

## Release timing

Automated unit tests, schema validation, and non-live code checks may run before soft launch. Do not issue a real refund or perform live Stripe acceptance tests before the full-scope soft launch. Live Stripe test-mode and webhook acceptance checks remain post-soft-launch tasks under the project release policy.
