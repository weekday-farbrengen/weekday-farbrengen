# Livestream Stripe webhook configuration

The livestream Worker receives Stripe events at the deployed environment's
`/api/webhooks/stripe` route. Configure a separate webhook endpoint and signing
secret for each Stripe mode/environment; do not reuse a test-mode signing secret
for live mode.

## Required event subscriptions

- `payment_intent.succeeded` — confirm the initial or final livestream payment.
- `payment_intent.processing` — tell the host the payment is still processing.
- `payment_intent.requires_action` — notify the host that bank authentication is needed.
- `payment_intent.payment_failed` and `payment_intent.canceled` — reconcile unsuccessful payment attempts.
- `refund.created`, `refund.updated`, `refund.failed`, and `refund.canceled` — track the refund's pending and terminal states.
- `charge.refunded` — reconcile a completed full refund and provide a compatibility confirmation path.

The Worker validates the Stripe signature against the raw request body. Store the
endpoint signing secret as the Worker secret `STRIPE_WEBHOOK_SECRET`; never put
the value in source control, application variables, logs, or this document.

## Delivery and verification

Payment and refund status emails are first written to the D1
`live_broadcast_email_outbox` table. The scheduled Worker retries delivery and
creates an admin notification if the retry limit is exhausted. The dead-letter state and admin-alert marker are committed atomically, so an interrupted scheduled run cannot silently strand an exhausted notice. Stripe webhook
events are idempotently recorded, and each outbox notice has a unique dedupe key.

Before enabling live payments, verify in Stripe Dashboard that the endpoint is
enabled and every event above is selected for the intended mode. Then send test
events for an initial payment, a final payment requiring authentication, a
pending refund, a successful refund, and a failed refund. Confirm the matching
broadcast state, outbox delivery state, and host email. Repository tests validate
the handler and schema, but do not prove that the Dashboard endpoint is configured
or that live provider credentials work.
