# Livestream release checklist

This checklist separates repository/CI validation from tests that require the real provider accounts. A passing GitHub Actions run is not proof that Stripe, Resend, Mux, or RealtimeKit is configured correctly.

## 1. Before any staging deployment

- [ ] Confirm the hosted-media base branch runs the full security and livestream validation workflow for pull requests targeting `feature/hosted-media-library`; the livestream branch's push workflow is an additional check, not a substitute for the dependent PR check.

- [ ] Review PR #35 (hosted-media foundation) and merge it into `main` first, after approval.
- [ ] Rebase or otherwise reconcile PR #36 against the merged hosted-media base. Review why GitHub currently reports an unusually large commit count before choosing a merge strategy; do not blindly merge or rewrite history.
- [ ] Confirm the final PR diff contains the expected hosted-media and livestream files only.
- [ ] Back up the staging D1 database and confirm the restore procedure.
- [ ] Confirm staging Worker bindings, R2 bucket, D1 database, and required secret names. Never copy secret values into GitHub or logs.
- [ ] Configure each provider's credentials separately in Staging (secret names only in this checklist): Stripe `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`; Mux `MUX_TOKEN_ID`, `MUX_TOKEN_SECRET`, `MUX_WEBHOOK_SECRET`, `MUX_SIGNING_KEY_ID`, `MUX_SIGNING_PRIVATE_KEY`; RealtimeKit `REALTIMEKIT_ACCOUNT_ID`, `REALTIMEKIT_APP_ID`, `REALTIMEKIT_API_TOKEN`, optional `REALTIMEKIT_HOST_PRESET`, and keep `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` unset until interoperability is proven; Resend `RESEND_API_KEY`, `NOTIFICATION_FROM`, and `ADMIN_EMAIL`; R2 uploads `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, with `MEDIA_UPLOADS_ENABLED` enabled only in the intended non-production environment.
- [ ] Configure the private R2 bucket's CORS policy for the exact Staging/Preview origins before browser upload testing: allow `PUT` and the request headers `Content-Type`, `If-None-Match`, and `x-amz-checksum-sha256`. Do not use wildcard origins for production. The browser uploads directly to the signed R2 URL; without this CORS rule the browser will block the upload even when the signature is valid.
- [ ] Apply migrations 0025–0028 to staging only after the final migration review.
- [ ] Deploy the staging Worker only after explicit release approval.

## 2. Provider account signup — the next human step

The repository-side implementation is ready for provider onboarding, but no external provider accounts or credentials have been connected. Create/configure these accounts in this order, beginning with test/development access:

1. **Stripe** — create or use a Stripe account and start in test mode. We need API keys and a webhook endpoint secret for the Staging Worker. Do not enable live payments yet.
2. **Mux** — create a Mux account/project with live-stream API access, a server API token, webhook signing secret, and signing key pair for signed playback.
3. **Cloudflare RealtimeKit** — use the existing Cloudflare account if the product is available there; create a RealtimeKit app and API token. Configure a host preset that permits camera/microphone and live streaming while keeping recording disabled. The RTMP-to-Mux behavior must be proven before its confirmation flag is enabled.
4. **Resend** — create an email-sending account/API key. To email arbitrary hosts, a sender domain must be verified. If Weekday Farbrengen does not yet have a domain it controls, treat broad host email delivery as blocked; do not substitute an unrelated business domain without an explicit decision. A provider onboarding sender is not a reliable production sender.
5. **Cloudflare R2** — this is a Cloudflare storage resource, not a separate provider signup. Create/confirm a dedicated private Staging bucket and credentials in the existing Cloudflare account; configure exact-origin CORS as described below.

After each account is created, add credentials only to the Staging Worker through the approved secret/configuration mechanism. Never paste secret values into chat, GitHub, source files, or logs. We can then perform provider-specific tests before considering production credentials.

## 3. Stripe test-mode verification

Configure the staging Worker endpoint at `/api/webhooks/stripe` with its own Stripe test-mode signing secret. Subscribe the endpoint to:

- `payment_intent.succeeded`
- `payment_intent.processing`
- `payment_intent.requires_action`
- `payment_intent.payment_failed`
- `payment_intent.canceled`
- `refund.created`
- `refund.updated`
- `refund.failed`
- `refund.canceled` (if offered for the account/API version)
- `charge.refunded`

Run test-mode scenarios and confirm the D1 state, payment/refund records, outbox row, and host email:

- [ ] Initial $2.50 payment succeeds and host receives confirmation.
- [ ] Payment remains processing; host receives a progress email and cannot be charged twice.
- [ ] Final duration balance succeeds and host receives confirmation.
- [ ] Final balance requires bank authentication; host receives an action-required email and can finish the payment without another PaymentIntent.
- [ ] Failed/canceled payment remains recoverable and does not clear an unpaid balance.
- [ ] Unstarted broadcast refund is pending, then succeeds; host receives progress and confirmation notices.
- [ ] Refund fails; host receives a failure notice, the account remains protected, and the scheduler retries only when safe.
- [ ] Duplicate and out-of-order webhook delivery cannot downgrade a succeeded/refunded state or duplicate the same email.
- [ ] Full `charge.refunded` reconciliation agrees with the per-refund lifecycle record.
- [ ] Invalid signatures, unrelated PaymentIntents, partial refunds, wrong customer, wrong currency, and wrong amounts are rejected/ignored safely.

## 4. Email delivery

- [ ] Configure a sender identity that Resend authorizes for the actual recipient addresses. The default `onboarding@resend.dev` sender must not be assumed to work for arbitrary hosts.
- [ ] Confirm `RESEND_API_KEY` and `NOTIFICATION_FROM` exist in the staging Worker secret/variable configuration.
- [ ] Confirm a real host mailbox receives initial payment, processing, final payment, and refund lifecycle emails.
- [ ] Force a provider rejection and confirm the outbox records the actual HTTP/error reason, retries with backoff, and creates exactly one Admin alert after the retry limit.
- [ ] Confirm an Admin can find the exhausted-delivery alert in the existing Admin notification inbox.

## 5. Mux and Cloudflare RealtimeKit

- [ ] Verify Mux live-stream creation, RTMP ingest, first-frame/active webhooks, reconnect/disconnect timestamps, and HLS playback.
- [ ] Verify RealtimeKit meeting creation, host join, participant token refresh, meeting deactivation, and participant revocation.
- [ ] Verify the configured Mux and RealtimeKit resources work together in one broadcast.
- [ ] Verify the safety rule: explicit confirmation that either provider has stopped the stream is sufficient for stream-stop/refund eligibility; the other provider's cleanup continues retrying.
- [ ] Verify lost-response reconciliation against actual provider GET status.
- [ ] Verify Mux recording master readiness, R2 archive import, byte count, SHA-256, media visibility, and cleanup after successful finalization.
- [ ] Do not set `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` until external RTMP interoperability is demonstrated against the actual RealtimeKit app and ingest endpoint.

## 6. Browser and user acceptance

- [ ] Android Chrome: create, pay, start, stop, recover payment, view public/private stream, and download recording.
- [ ] iOS Safari: camera/microphone permissions, host studio, playback, payment authentication, and reconnect behavior.
- [ ] Desktop Chrome/Edge/Safari: same critical flows.
- [ ] Verify the host sees payment status updates promptly after Stripe confirms the webhook.
- [ ] Verify scheduled broadcasts at 15 minutes and 30 days, timezone display, host countdown, early-start rejection, manual studio join, public upcoming listing only after confirmed payment, private schedule non-disclosure, and automatic unstarted-draft expiry/refund after the two-hour grace period.
- [ ] Verify private viewer links do not leak tokens through referrers, browser history, or public pages.
- [ ] Verify no attendee is charged; only the host pays the upfront and final duration amounts.

## 7. Production release

- [ ] Staging test report is complete and signed off.
- [ ] Production D1 backup and rollback plan are confirmed.
- [ ] Production Stripe webhook endpoint and signing secret are configured separately from staging.
- [ ] Production sender identity and provider credentials are verified.
- [ ] Apply migrations and deploy in the approved sequence.
- [ ] Run post-deploy smoke tests and confirm scheduler/cron execution.
- [ ] Monitor payment, refund, provider-shutdown, recording-import, and email-outbox Admin alerts.

## Latest repository verification — 2026-12-22

- The circle directory now shows confirmed-paid public scheduled livestreams on the associated circle cards, including their scheduled time and a clear manual-start note. It does not create a watch link until the event is live.
- The regression test file now checks the existing Stripe final-payment authentication behavior and the upcoming-circle-card behavior.
- Livestream branch CI [#51129027383](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/51129027383) passed: **338 tests passed, 0 failed**, dependency audit found 0 vulnerabilities, syntax checks passed, migrations through 0028 validated, and the Wrangler Staging dry-run passed.
- Dependent PR security CI [#51129041738](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/51129041738) passed the same **338 tests, 0 failures**, dependency audit, syntax checks, hosted-media/livestream schema validation, and non-deploying Worker dry-run.
- The previous CI attempt exposed two incorrect regression assertions; those assertions were corrected and both latest runs are green.

**Current state:** repository-side implementation and automated validation are at the provider-onboarding stage. Real provider tests, sender authorization, remote D1 migration application, and staging/production deployments remain release gates. No production operation is authorized by this checklist.
