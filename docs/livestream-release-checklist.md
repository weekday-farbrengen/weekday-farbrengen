# Livestream release checklist

This checklist separates repository/CI validation from tests that require the real provider accounts. A passing GitHub Actions run is not proof that Stripe, Resend, Mux, or RealtimeKit is configured correctly.

# Livestream release checklist

This checklist separates repository/CI validation from tests that require the real provider accounts. A passing GitHub Actions run is not proof that Stripe, Resend, Mux, or RealtimeKit is configured correctly.

> **Current status — 2026-12-23:** The hosted-media foundation and livestream implementation PRs #35–#49 have been reconciled/merged into `main`; code includes Stripe checkout/final settlement/recovery, payment-gated Mux/RealtimeKit provisioning, recording import, storage reservation, and scheduler recovery. Automated CI coverage is extensive. The remaining release blockers are external: verified Staging D1 migration/backup, actual Stripe test-mode webhook/payment scenarios, actual Mux + RealtimeKit interoperability, R2 recording upload/import/playback/archive drills, and Android/iOS/desktop acceptance. Production hosted uploads and hosted-storage billing remain disabled until those gates pass. Livestreaming, hosted media, subscriptions and YouTube are included in the same full-scope soft launch; see the [full-scope launch map](full-scope-launch-map.md) and [soft-launch runbook](soft-launch-runbook.md).

## 1. Before any staging deployment

- [ ] Confirm a current backup of the Staging D1 database and verify the restore procedure.
- [ ] Reconcile Staging Worker bindings, D1 database, private R2 bucket, CORS origins, and required secret/configuration names against `wrangler.jsonc` and the operations inventory. Never copy secret values into GitHub or logs.
- [ ] Review the full current migration set through `0039_admin_financial_cost_guard.sql`; apply it to Staging only through the approved Staging deployment workflow after backup/restore readiness is confirmed. Do not use the Production deploy command for Staging.
- [ ] Configure and verify provider credentials in Staging only. Keep `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` unset until an actual RealtimeKit-to-Mux interoperability test passes.
- [ ] Configure the private R2 bucket's CORS policy for the exact Staging/Preview origins before browser upload testing: allow `PUT` and request headers `Content-Type`, `If-None-Match`, and `x-amz-checksum-sha256`. Do not use wildcard origins for Production.
- [ ] Deploy Staging only after explicit release approval; then run the test sections below.

## 2. Provider account and credential readiness

External provider end-to-end readiness is not verified. Do not assume that an existing secret name proves the credential is test-mode, valid, or connected to the correct project.

1. **Stripe** — verify the intended Stripe account and test-mode keys; configure a Staging webhook endpoint and signing secret. Do not use live keys for acceptance testing.
2. **Mux** — verify a Mux project, API token, webhook signing secret, and signing key pair for signed playback.
3. **Cloudflare RealtimeKit** — verify an app/API token and a host preset that permits camera/microphone and live streaming while keeping recording disabled. Prove RTMP output reaches Mux and no unintended RealtimeKit-managed recording is created before setting the confirmation flag.
4. **Resend** — verify the sender identity/domain for the actual test recipients. A configured API key or onboarding sender is not proof of arbitrary-recipient delivery.
5. **Cloudflare R2** — verify a dedicated private Staging bucket, credentials, and exact-origin CORS.

Add credentials only to the Staging Worker through the approved secret/configuration mechanism. Never paste secret values into chat, GitHub, source files, or logs.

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
