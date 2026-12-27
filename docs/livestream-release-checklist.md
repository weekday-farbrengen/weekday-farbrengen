# Livestream release checklist

This checklist separates pre-launch account/configuration integration from post-soft-launch live acceptance. A passing GitHub Actions run is not proof that Stripe, Resend, Mux, or RealtimeKit is configured correctly.

**Timing rule:** Production provider resources and credentials are configured as recorded in the Operations & Environment Inventory; remaining owner-side authorization and decisions happen after soft launch. Do not deploy a live acceptance environment, send test transactions, upload media, send test emails, exercise provider endpoints, or run browser/device end-to-end tests before the full-scope soft launch. All live acceptance tests in this checklist begin only after soft launch. Automated CI/unit/static checks and non-live configuration review may run before launch.

**Blocker rule:** Make a focused attempt to complete setup. If blocked, record the exact symptom, attempts, risk, required owner action, and next step in [mandatory post-soft-launch issues](mandatory-post-soft-launch-issues.md), then continue with other workstreams. Do not enter endless troubleshooting loops.

# Livestream release checklist

This checklist separates pre-launch account/configuration integration from post-soft-launch live acceptance. A passing GitHub Actions run is not proof that Stripe, Resend, Mux, or RealtimeKit is configured correctly.

**Timing rule:** Before soft launch, create/configure all provider accounts, provision resources, set credentials/secrets/webhooks, and complete code/configuration integration. Do not deploy a live acceptance environment, send test transactions, upload media, send test emails, exercise provider endpoints, or run browser/device end-to-end tests before the full-scope soft launch. All live acceptance tests in this checklist begin only after soft launch. Automated CI/unit/static checks and non-live configuration review may run before launch.

**Blocker rule:** Make a focused attempt to complete setup. If blocked, record the exact symptom, attempts, risk, required owner action, and next step in [mandatory post-soft-launch issues](mandatory-post-soft-launch-issues.md), then continue with other workstreams. Do not enter endless troubleshooting loops.

> **Current status — 2026-12-23:** The hosted-media foundation and livestream implementation PRs #35–#49 have been reconciled/merged into `main`; code includes Stripe checkout/final settlement/recovery, payment-gated Mux/RealtimeKit provisioning, recording import, storage reservation, and scheduler recovery. Automated CI coverage is extensive. The remaining release blockers are external: verified Staging D1 migration/backup, actual Stripe test-mode webhook/payment scenarios, actual Mux + RealtimeKit interoperability, R2 recording upload/import/playback/archive drills, and Android/iOS/desktop acceptance. Production hosted uploads and hosted-storage billing remain disabled until those gates pass. Livestreaming, hosted media, subscriptions and YouTube are included in the same full-scope soft launch; see the [full-scope launch map](full-scope-launch-map.md) and [soft-launch runbook](soft-launch-runbook.md).

## 1. Pre-launch provider account and configuration setup (no live tests)

- [ ] Prepare Staging and Production resource definitions and exact Worker/D1/R2 bindings from `wrangler.jsonc`; keep credentials isolated by environment.
- [ ] Prepare the migration set through `0039_admin_financial_cost_guard.sql` and the approved Staging deployment/backup/rollback procedures. Do not run live migration/restore acceptance drills before soft launch.
- [ ] Configure the private Staging and Production R2 buckets, bindings, CORS policies, and archive paths. CORS must use exact approved origins; never use wildcard origins for Production.
- [ ] Add provider credentials only through the approved secret/configuration mechanism. Never paste secret values into chat, GitHub, source files, or logs.
- [ ] Complete code/configuration integration for every provider. Do not claim provider interoperability, email delivery, payments, uploads, or playback are live-verified.
- [ ] Keep customer-impacting release controls in place until the corresponding post-launch live acceptance checks pass.

## 2. Provider account and credential readiness (pre-launch setup only)

Production provider resources and credentials are configured as recorded in the Operations & Environment Inventory. This section documents the integration model; remaining owner-side authorization and decisions happen after soft launch.

1. **Stripe** — configure the intended account(s), separate test/live keys, hosted-storage monthly Price, hosted-storage webhook secret and restricted portal, plus livestream products/prices and webhook endpoints/secrets. Do not create live customer charges before launch.
2. **Mux** — configure the project, API credentials, webhook signing secret, signing key pair, and playback policy.
3. **Cloudflare RealtimeKit** — configure the app/API token and host preset. Keep `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` unset until the post-launch interoperability test passes.
4. **Resend** — configure sender identity/domain and API credentials. Do not treat a configured key as proof of successful delivery.
5. **Cloudflare R2** — provision dedicated private Staging and Production buckets, bindings, credentials, CORS, and archive prefixes.
6. **Google/YouTube** — configure the OAuth client, encryption key, and callback URL; complete official channel authorization and playlist permissions after soft launch. Keep publishing behind its release control until post-launch live verification.
7. **Cloudflare Workers/D1** — prepare environment-specific bindings, migration deployment workflow, backup/restore procedure, cron, monitoring, and rollback configuration.

If a provider account requires the owner's login, consent, or billing decision, record the exact action required and continue with other setup tracks. Never substitute guessed credentials or claim a provider is integrated when required secrets/resources are absent.

## 3. Post-soft-launch Stripe test-mode verification

**Run only after the full-scope soft launch.** The staging Worker endpoint `/api/webhooks/stripe` must already be configured before launch with its own Stripe test-mode signing secret. Subscribe the endpoint to:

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
- [ ] One partial refund is recorded at its exact amount; the livestream payment remains succeeded while the cumulative successful refund total is below the original charge.
- [ ] Multiple partial refunds are deduplicated by Stripe refund ID and the livestream payment becomes refunded only when their cumulative successful amount reaches the original charge.
- [ ] An admin-issued partial refund updates the remaining refundable balance; an ambiguous response can be retried with the same Stripe idempotency key without creating a second refund.
- [ ] An admin-issued refund with the reason **Unqualified dispute** retains the account/email snapshot, original payment, Stripe refund ID, amount, reason, supporting review notes, admin actor, status, and timestamps.
- [ ] The admin refund review queue flags an account red only when confirmed cumulative refunds across livestream and hosted-storage payments exceed $20.00; exactly $20.00 is not flagged, and a flagged account remains fully functional.
- [ ] A successful admin refund appears in monthly actuals if its webhook is delayed or missing; when the webhook later arrives, the refund is counted once, not twice.
- [ ] Pending, action-required, failed, and canceled refunds do not reduce actual revenue or count toward the $20.00 confirmed-refund review threshold.
- [ ] Duplicate and out-of-order webhook delivery cannot downgrade a succeeded/refunded state or duplicate the same email.
- [ ] Full `charge.refunded` reconciliation agrees with the per-refund lifecycle record.
- [ ] Invalid signatures, unrelated PaymentIntents, partial refunds, wrong customer, wrong currency, and wrong amounts are rejected/ignored safely.

## 4. Post-soft-launch email delivery

- [ ] Configure a sender identity that Resend authorizes for the actual recipient addresses. The default `onboarding@resend.dev` sender must not be assumed to work for arbitrary hosts.
- [ ] Confirm `RESEND_API_KEY` and `NOTIFICATION_FROM` exist in the staging Worker secret/variable configuration.
- [ ] Confirm a real host mailbox receives initial payment, processing, final payment, and refund lifecycle emails.
- [ ] Force a provider rejection and confirm the outbox records the actual HTTP/error reason, retries with backoff, and creates exactly one Admin alert after the retry limit.
- [ ] Confirm an Admin can find the exhausted-delivery alert in the existing Admin notification inbox.

## 5. Post-soft-launch Mux and Cloudflare RealtimeKit

- [ ] Verify Mux live-stream creation, RTMP ingest, first-frame/active webhooks, reconnect/disconnect timestamps, and HLS playback.
- [ ] Verify RealtimeKit meeting creation, host join, participant token refresh, meeting deactivation, and participant revocation.
- [ ] Verify the configured Mux and RealtimeKit resources work together in one broadcast.
- [ ] Verify the safety rule: explicit confirmation that either provider has stopped the stream is sufficient for stream-stop/refund eligibility; the other provider's cleanup continues retrying.
- [ ] Verify lost-response reconciliation against actual provider GET status.
- [ ] Verify Mux recording master readiness, R2 archive import, byte count, SHA-256, media visibility, and cleanup after successful finalization.
- [ ] Do not set `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` until external RTMP interoperability is demonstrated against the actual RealtimeKit app and ingest endpoint.

## 6. Post-soft-launch browser and user acceptance

- [ ] Android Chrome: create, pay, start, stop, recover payment, view public/private stream, and download recording.
- [ ] iOS Safari: camera/microphone permissions, host studio, playback, payment authentication, and reconnect behavior.
- [ ] Desktop Chrome/Edge/Safari: same critical flows.
- [ ] Verify the host sees payment status updates promptly after Stripe confirms the webhook.
- [ ] Verify scheduled broadcasts at 15 minutes and 30 days, timezone display, host countdown, early-start rejection, manual studio join, public upcoming listing only after confirmed payment, private schedule non-disclosure, and automatic unstarted-draft expiry/refund after the two-hour grace period.
- [ ] Verify private viewer links do not leak tokens through referrers, browser history, or public pages.
- [ ] Verify no attendee is charged; only the host pays the upfront and final duration amounts.

## 7. Soft-launch deployment preparation and post-launch operations

**Before soft launch — configuration only:**

- [ ] Production D1 backup and rollback procedures are prepared and documented (do not perform live restore/acceptance drills before launch).
- [ ] Production Stripe webhook endpoint and signing secret are configured separately from Staging.
- [ ] Production sender identity and provider credentials are configured.
- [ ] Required Production and Staging secrets, bindings, OAuth callbacks, and provider resource IDs are in place.
- [ ] Apply migrations and deploy the complete full-scope release as the soft-launch action, following the approved sequence.

**After soft launch — live acceptance:**

- [ ] Complete the Staging test report and sign-off.
- [ ] Exercise backup/restore and rollback procedures with safe test data.
- [ ] Run post-deploy smoke tests and confirm scheduler/cron execution.
- [ ] Complete all live Stripe, email, Mux/RealtimeKit, R2, archive, browser/device, and account-security checks in Sections 3–6.
- [ ] Monitor payment, refund, provider-shutdown, recording-import, and email-outbox Admin alerts.

## Historical repository verification snapshot — 2026-12-22

The notes below describe repository/CI state at that date. The current timing rule at the top of this document supersedes any older wording about when live acceptance or deployment checks should occur.

- The circle directory now shows confirmed-paid public scheduled livestreams on the associated circle cards, including their scheduled time and a clear manual-start note. It does not create a watch link until the event is live.
- The regression test file now checks the existing Stripe final-payment authentication behavior and the upcoming-circle-card behavior.
- Livestream branch CI [#51129027383](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/51129027383) passed: **338 tests passed, 0 failed**, dependency audit found 0 vulnerabilities, syntax checks passed, migrations through 0028 validated, and the Wrangler Staging dry-run passed.
- Dependent PR security CI [#51129041738](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/51129041738) passed the same **338 tests, 0 failures**, dependency audit, syntax checks, hosted-media/livestream schema validation, and non-deploying Worker dry-run.
- The previous CI attempt exposed two incorrect regression assertions; those assertions were corrected and both latest runs are green.

**Current state:** repository-side implementation and automated validation are at the provider-onboarding stage. Real provider tests, sender authorization, remote D1 migration application, and staging/production deployments remain release gates. No production operation is authorized by this checklist.


## 8. Current owner-action sequencing — December 27, 2026

This section supersedes older pre-launch account-setup and owner-action instructions in Sections 1, 2, and 7. Per the current launch plan, no owner login, provider setup, authorization, business decision, or live test is required before soft launch.

- Production Stripe livestream and hosted-storage resources/secrets are configured. The hosted-storage Live product, $0.76 monthly Price per decimal 2 GB block, restricted Billing Portal configuration, dedicated webhook endpoint, and separate signing secret are configured.
- Production Mux credentials/signing keys/webhook and RealtimeKit app/token/host preset are configured. Keep livestream checkout fail-closed and `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` unset until post-launch interoperability acceptance passes.
- YouTube OAuth client credentials and token-encryption key are configured; the official channel remains unconnected and publishing is explicitly disabled in Production, Staging, and Preview.
- Resend domain verification and final sender setup are intentionally last and happen after the other post-launch acceptance workstreams.
- Staging D1 migration state, R2 CORS, backup/restore, and provider/browser/device behavior remain unverified. These are post-launch acceptance items, not reasons to request owner action or perform live tests before soft launch.
- After soft launch, execute the test matrix in this checklist. Then complete YouTube scope/channel authorization, Resend last, archive-retention decision, and release approvals only after evidence is recorded.
- Preserve all existing release gates: no hosted uploads/billing, no live Stripe webhook events, no livestream charge/broadcast activation, no external RTMP confirmation, and no YouTube publishing before their respective post-launch checks pass.

## Current post-soft-launch configuration status — 2026-12-27

- Production Live Stripe livestream credentials and webhook configuration, Mux credentials/signing keys/webhook, and RealtimeKit app/API token/host preset are configured.
- Livestream checkout remains fail-closed. `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` remains unset until a real RealtimeKit-to-Mux broadcast/shutdown/playback acceptance test passes.
- The official YouTube channel is not connected; publishing remains false in Production, Staging, and Preview. Complete scope review and channel authorization only when the owner participates in post-launch acceptance.
- Staging Worker/D1/test-R2 deployment succeeded in run [#52102400425](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52102400425). That deployment did not include Staging Stripe secret/publishable credentials, so it is not evidence of livestream checkout readiness.
- No live Stripe transaction, provider webhook delivery, RealtimeKit-to-Mux broadcast, recording import, or YouTube publish test is claimed. Keep all release gates closed until evidence is recorded and the owner approves.
