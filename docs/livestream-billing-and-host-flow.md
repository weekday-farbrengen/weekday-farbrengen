# In-Website Livestream — Host Flow and Billing Rules

> **Status reconciliation — 2026-12-23:** This document is chronological. Earlier checkpoint notes below describe what existed at that point and may contain TODOs that were completed by later sections/commits. Current code includes atomic recording-storage reservation during draft creation, payment-gated provider provisioning, Stripe initial/final-payment and recovery flows, recording import/finalization, and scheduler recovery. These are code/CI implementation facts, not proof of live provider operation. Real Stripe test-mode flows, Mux + RealtimeKit interoperability, R2 recording import/playback, and device acceptance remain gated. Production paid checkout remains fail-closed until required provider configuration and the explicit RealtimeKit-to-Mux verification flag are present.


**Status:** Stripe checkout, final-duration settlement, customer payment recovery, and payment-gated provider provisioning are implemented on the feature branch. Provider credentials and real-provider verification remain outstanding. No Production changes or deployment have been made.



**Outstanding-balance gate:** An account with any previously started broadcast whose final duration payment is not marked `succeeded` is blocked from livestream preflight, draft creation, broadcast start, and host-token issuance for any prepared (not already live) broadcast. This includes a balance awaiting scheduler settlement, a pending Stripe charge, a declined charge, or a bank/card action. The host must resolve the prior payment through the authenticated final-payment recovery flow before starting another livestream. The server enforces this gate independently of the browser UI; a currently live session is not interrupted by a later balance check.
## Product requirements

- Host broadcasts directly from a Weekday Farbrengen webpage using browser camera/microphone.
- Use the same Weekday Farbrengen account as the hosted media library; no separate livestream account.
- Before starting, select public/private visibility, associated circle (for public streams), recording destination/visibility, and maximum duration.
- Public streams appear on the main Livestream page and associated circle page. Private streams are link-only and never appear in public listings.
- Hosts may optionally schedule a broadcast 15 minutes to 30 days ahead. The host pays the initial $2.50 in advance; only confirmed, public, paid broadcasts appear in the public Livestream page's Upcoming section. Private scheduled broadcasts remain visible only to the host.
- Scheduled broadcasts do not auto-start. The host must sign in, wait until the scheduled time, prepare the studio, grant camera/microphone permissions, and manually join/start. The server rejects early preparation. A scheduled draft expires two hours after its scheduled time; any confirmed upfront payment follows the existing unstarted-refund process if it expires without starting.
- Recording choice is made before broadcast: save publicly, save privately to the host's account, or do not save.
- Host pays the first $2.50 before starting and explicitly authorizes the final duration-based charge.
- Billing is $2.50 per half-hour, rounded up to the furthest half-hour. The initial $2.50 is credited against the final total; only the balance is charged after broadcast. A billing boundary must never interrupt a stream.
- Default maximum broadcast duration is six hours. Host must affirmatively acknowledge automatic ending at six hours. A longer maximum can be selected before starting, in half-hour increments.
- Display a live countdown. The host selects the maximum total duration before starting (six hours by default, or a longer acknowledged maximum). Only paid time is added to the live deadline in 30-minute increments; extensions cannot exceed the maximum total duration the host authorized before starting. Confirm extension payment before increasing the deadline.
- At the selected maximum duration, the server ends the broadcast. Browser countdowns are display-only and must not be trusted for enforcement.
- If a broadcast cannot start because of a technical failure, refund the upfront payment to the original payment method, not account credit.
- If the service terminates a stream early due to a technical failure, reconcile the charge against actual elapsed duration and refund any overpayment to the original payment method.

## Billing examples

| Elapsed broadcast time | Total price | Upfront | Balance |
|---|---:|---:|---:|
| 1–30 minutes | $2.50 | $2.50 | $0 |
| 30 minutes + 1 ms through 60 minutes | $5.00 | $2.50 | $2.50 |
| 60 minutes + 1 ms through 90 minutes | $7.50 | $2.50 | $5.00 |
| 90 minutes + 1 ms through 120 minutes | $10.00 | $2.50 | $7.50 |
| 2 hours + 1 ms through 150 minutes | $12.50 | $2.50 | $10.00 |

Use server-recorded broadcast start/end times. Do not bill for planned duration not used. A stream that never starts is not billable and the upfront payment must be refunded.

## Payment authorization design — Stripe selected

Stripe is the selected payment provider. The current implementation uses an on-session $2.50 PaymentIntent with \`setup_future_usage=off_session\`, then a separate server-calculated off-session PaymentIntent for the final duration balance. The host sees the maximum charge and explicitly consents before checkout. Weekday Farbrengen never receives or stores card numbers.

A saved card does not guarantee that a later off-session charge will succeed. The implementation therefore handles \`requires_action\` and \`requires_payment_method\` as customer-action states, never as paid, and provides an authenticated recovery session for bank authentication or replacement-card entry. The Stripe webhook is authoritative for payment status.

Refunds are sent to the original PaymentIntent/payment method with stable idempotency keys. Unstarted/expired paid drafts are automatically refunded, and stale pending refund attempts are reclaimed safely after interruption. Real-provider verification remains blocked until Stripe test credentials and a webhook endpoint are configured. When Stripe accepts an unstarted-broadcast refund but reports it as pending, the host receives one progress email (deduplicated by the Stripe refund ID); a separate email is sent only after the Stripe webhook confirms the refund. The host page also shows pending and confirmed states. If Stripe later confirms that a final duration charge was refunded, the account remains blocked and the host page offers a new on-session card payment for the still-outstanding balance. The replacement PaymentIntent is tied to the same broadcast/account, created with a stable idempotency key, and the block is cleared only by a signed Stripe success webhook. Late failure or authentication events for an already-settled final PaymentIntent cannot re-enable the customer-action flag or reopen a settled balance.

## Server-side invariants

- Store immutable billing consent: account, broadcast, price, initial amount, maximum duration, maximum possible total, consent text/version, timestamp, and provider references.
- Store authoritative start time, maximum duration, and hard deadline server-side. Browser countdown is display only.
- Never stop at a 30-minute billing boundary.
- A confirmed paid extension increases the deadline atomically; never update deadline before payment confirmation.
- Extensions are available only while active and before current deadline.
- Maximum duration selected at start is the absolute ceiling. To go beyond six hours, select and acknowledge a longer maximum before starting. Mid-stream extensions purchase additional paid-through time within that preselected ceiling; they do not silently raise it.
- At the hard deadline, server-side scheduled enforcement ends the broadcast even if the host browser is closed or suspended.
- Deduplicate provider webhooks and capture/refund operations with stable idempotency keys.
- Never expose provider API keys, Mux stream keys, or RealtimeKit management credentials to the browser.
- Never mark a recording saved until its R2 object is verified and associated with the correct account.
- Preserve the existing 2 GB included media quota and admin-approved increments; recording does not bypass quota.

## Implementation sequence

1. Pure pricing/countdown rules and automated tests (first implementation slice).
2. D1 schema for broadcast sessions, visibility, circle association, recording choice, duration ceiling, billing consent, payment references, and audit events.
3. Pure validation/security rules for complete host setup, explicit charge consent, maximum-charge calculation, private-link token generation/hashing, lifecycle transitions, and paid extensions.
4. Authenticated, read-only Worker preflight endpoint to validate the host's existing account session, public circle eligibility, setup choices, and maximum-charge quote. It explicitly cannot start or charge a broadcast.
5. Authenticated Worker lifecycle endpoints for create/start/extend/end/status and private-link access.
4. Host setup page and live controls, including countdown and six-hour acknowledgment.
5. Stripe checkout, webhook reconciliation, final-duration settlement, payment recovery, and original-method refunds (implemented; real-provider test still gated).
6. RealtimeKit host session and Mux live delivery (implemented in code; external RTMP interoperability still needs real-app verification).
7. Public Livestream page and circle-page association; private-link authorization (implemented).
8. Recording archive import into the existing R2 media library (implemented in code; real provider end-to-end verification remains).
9. Admin monitoring now includes outstanding final-payment and unstarted-refund states, with account email, broadcast status, balance amount, customer-action flag, and last update time; a customer email is sent when Stripe requires bank verification or a replacement card; separately approved paid-extension flow remains.
10. Android Chrome/iOS Safari/desktop staging tests and security review.

## Explicit non-actions

This feature branch does not merge PR #35, deploy staging or Production, provision paid services, create provider accounts, change Cloudflare resources, or store secrets.


## Current implementation checkpoint — 2026-12-21

- Implemented: pricing/countdown primitives, setup/security validation, private-link token hashing primitives, lifecycle transition rules, paid extension ceiling checks, migration 0016, a committed SQLite migration validator, authenticated preflight, account-scoped circle lookup, and authenticated draft create/list/cancel endpoints.
- The preflight and draft endpoints use the existing hosted-media session cookie/account. Public broadcasts require an open, active, Men’s circle whose host email matches the signed-in account. Private setups do not require a circle.
- Draft creation persists the host's visibility, circle, recording choice, maximum duration, billing-consent version/time, and exact maximum charge. It is idempotent per account; duplicate requests with the same key do not create another row, and reusing a key for different choices is rejected. Drafts expire after 24 hours, each account may hold at most five unexpired drafts, and owners can list/cancel their own drafts. The list contains draft history only.
- Private draft rows do not receive a viewer token yet. A private-link hash becomes mandatory before the broadcast can become ready/live; the raw token will only be issued during the later start/activation flow.
- The host page at /livestream-host.html lets a signed-in host select public/private visibility, an eligible circle, recording destination, maximum duration, six-hour/longer-duration acknowledgment, and explicit maximum-charge consent. Hosts can review the quote, save a draft, and cancel drafts. The page remains unlinked from the main navigation.
- All livestream endpoints are rate-limited. Preflight and draft endpoints do not capture payment, create a live session, issue a private link, or start a stream. They return canStart=false because payment and broadcast providers are not integrated.
- Database checks enforce exact maximum charge for the selected duration, initial payment before ready/live/ended states, a private-link hash before private broadcasts become ready, start/deadline consistency, an end timestamp for ended broadcasts, and a saved recording reference when a recording-enabled broadcast is ended. Recording and circle foreign keys protect ownership/history. Payment webhook event uniqueness is scoped by provider plus provider event ID.
- The committed route tests now cover authenticated access, public circle ownership, private setups, idempotent drafts, conflicting idempotency keys, draft caps/expiration/cancellation, and account-scoped circle listing. The expanded Node suite and committed SQLite validator have not yet been run end-to-end.
- A separate local SQLite exercise of the current migration DDL against minimal parent-table fixtures passed core schema and constraint checks. This is not a full run of tests/validate_livestream_schema.py against the actual hosted-media migrations.
- The branch-only GitHub Actions workflow covers npm test, dependency audit, syntax checks, migration validation, and Wrangler dry-run. GitHub returned no workflow run or commit status for the latest feature branch pushes, so CI remains unverified.
- No payment is taken, no live session is created, no provider credentials/accounts are present, no paid services are provisioned, and no D1 migration or deployment has occurred.


## Provider integration research — 2026-12-21

This is documentation research only. It does not select a new provider, create accounts, provision services, or change the current intended RealtimeKit + Mux + R2 design.

### Cloudflare RealtimeKit

- Official docs: [RealtimeKit overview](https://developers.cloudflare.com/realtime/realtimekit/), [Quickstart](https://developers.cloudflare.com/realtime/realtimekit/quickstart/), [Add participant](https://developers.cloudflare.com/api/realtime/kit/meetings/participants/methods/create/), and [participant tokens](https://developers.cloudflare.com/realtime/realtimekit/concepts/participant/).
- The server creates a meeting, then adds a participant. The Add Participant API returns a participant-scoped auth token for the browser SDK. Tokens default to 100 days unless a shorter expiry is set; implementation should set a short host token lifetime and refresh it securely when needed.
- Meeting creation exposes separate `live_stream_on_start` and `record_on_start` settings, plus a `recording_config.live_streaming_config.rtmp_url` destination. The docs also expose an RTMP output configuration on the recording API. This is promising for sending RealtimeKit output to Mux, but the exact no-recording + RTMP-output behavior must be tested against a real RealtimeKit app before relying on it.
- RealtimeKit also has a separate native “start livestreaming a meeting” API. Its response includes a Cloudflare Stream playback URL and ingest details. This is a different delivery route from Mux and is not selected in this project because the existing plan intentionally avoids Cloudflare Stream delivery costs.
- Current published RealtimeKit pricing: 10,000 audio/video participant minutes included monthly, then $0.002/min; 100 export minutes included monthly for recording/RTMP/HLS, then $0.010/min. Export usage is separate from participant minutes. See [RealtimeKit pricing](https://developers.cloudflare.com/realtime/realtimekit/platform/pricing/).
- RealtimeKit composite recordings normally land in its managed R2 bucket and the download link is temporary (seven days). Its recording API accepts custom `storage_config`, including `type: "cloudflare"` with an account ID and bucket. Direct delivery into the existing Weekday Farbrengen R2 bucket is a candidate to avoid temporary retention, but it has not been proven with this account and must be tested before implementation. See [recording guide](https://developers.cloudflare.com/realtime/realtimekit/recording-guide/) and [recording API](https://developers.cloudflare.com/api/realtime/kit/recordings/methods/start/).

### Mux

- Official docs: [Mux pricing](https://www.mux.com/docs/pricing/overview), [start live streaming](https://www.mux.com/docs/guides/start-live-streaming), [secure playback](https://www.mux.com/docs/guides/secure-video-playback).
- Mux Live requires Plus or Premium quality; Basic is not available for live input. Published Plus live input starts at $0.025/min up to 720p. Mux Pay-as-you-go currently includes 100,000 monthly delivery minutes and a $20 monthly usage credit; credits are account-level and may be consumed by other Mux usage, so do not promise a free service.
- Public playback IDs can be watched by anyone. Signed playback IDs require a server-generated JWT and are suitable for private link-only streams. Public and private links must never share a public playback policy.
- Mux live input and playback pricing are separate from RealtimeKit export and participant usage. Recheck the rates and account credit at implementation/provisioning time.

### Historical decisions checkpoint — superseded by later implementation

The earlier provider-selection checkpoint below is retained as project history. Stripe has since been selected and its payment adapter, checkout, webhook, settlement, recovery, and refund flows have been implemented on this feature branch. The remaining provider gates are RealtimeKit RTMP interoperability and a real end-to-end recording/archive test. No provider credentials are present in this branch.


## Viewer and playback foundation — 2026-12-21

- Added Mux resource references to migration 0016: RealtimeKit meeting ID and host participant ID, Mux live stream ID, playback ID/policy, and optional completed asset ID. Resource identifiers are unique where appropriate; no stream key or provider secret is stored.
- Database invariants now require a payment reference and all provider resource references before a broadcast can become ready/live/ending/ended. Public broadcasts must use public Mux playback policy; private broadcasts must use signed playback policy and retain a hashed private-link token. Ended recording-enabled broadcasts must reference an account-owned media item.
- Added `src/livestream/mux-playback.js`, which creates short-lived RS256 Mux playback JWTs on the server from the Mux signing key. The private viewer route never returns the signing key or stored private-link hash. It signs only the playback ID associated with a currently live private broadcast, with expiry tied to the persisted hard deadline.
- Added read-only viewer APIs: `GET /api/livestream/public`, `GET /api/livestream/public/{broadcastId}`, and `GET /api/livestream/private/{privateToken}`. Public listing includes only currently live public streams associated with an active public circle. Private playback requires the unguessable private token and a server-side Mux signing key. These APIs cannot create, charge, or start broadcasts.
- Added `public/livestream.html` and `public/livestream-watch.html`, using Video.js 10.4.0's Mux HLS media component. The public directory is linked from the main navigation. The all-farbrengens directory now adds a Watch Live link to the correct circle card when that circle has a public broadcast.
- Updated Worker CSP report-only allowances and rate limits for Mux playback. The player is not loaded on the public directory page; viewers load a player only after opening a stream.
- Local manual test of the RS256 helper generated an RSA key pair, created a Mux playback JWT from a base64-encoded PEM, decoded its claims, and verified the signature successfully. The committed `tests/mux-playback.test.js` and expanded route tests have not yet been run through the full test suite.
- A local SQLite DDL exercise against minimal parent-table fixtures passed the current core livestream schema checks. The committed validator against the actual hosted-media migrations 0013–0015 remains unrun.
- Viewer pages and APIs are scaffolding only until the live-start path provisions Mux/RealtimeKit resources and stores the provider IDs. No actual stream is possible yet, no private links have been issued, and no playback secrets exist in the environment.


## Verified feature-branch CI — 2026-12-21/22

GitHub Actions run 78 (`50949987127`) completed successfully for commit `4b02243c3dd888bad80fd5c300ea31d81fe4174a`.

- Dependency audit: passed (`npm audit --audit-level=high`).
- JavaScript syntax checks: passed, including Worker, livestream routes, Mux signer, host UI, public directory, and watch UI.
- Full automated suite: 131 tests passed, 0 failed.
- SQLite migration validator: passed after fixing the fixture's idempotency-key length. It applies the actual hosted-media migrations 0013–0015 plus livestream migration 0016 and checks the schema constraints.
- Wrangler Worker build: `npx wrangler deploy --dry-run` passed. This is a build validation only; it did not deploy.
- No live D1 migration, Worker deploy, R2 change, provider account provisioning, or PR merge was performed.


### Payment provider candidate — Stripe (not yet selected)

Stripe is the selected payment provider because it supports saving a payment method for future off-session use and creating later off-session PaymentIntents. A SetupIntent can be configured for `off_session`; alternatively, the initial PaymentIntent can use `setup_future_usage=off_session`. The host must explicitly agree to future charges and understand the timing/amount calculation. Off-session charges can still be declined or require customer authentication, so this is not a guarantee of collection. See [Stripe's existing-customer payment guide](https://docs.stripe.com/payments/existing-customers?platform=web&ui=stripe-hosted), [SetupIntent API](https://docs.stripe.com/api/setup_intents), and [PaymentIntent API](https://docs.stripe.com/api/payment_intents).

Current US standard domestic card pricing is 2.9% + $0.30 per successful charge. With a $2.50 initial charge and a separate final balance charge:
- A 30-minute broadcast ($2.50 total) incurs about $0.37 in processing fees (14.9%).
- A one-hour broadcast ($2.50 + $2.50 = $5.00) incurs about $0.75 total fees (14.9%).
- A two-hour broadcast ($2.50 + $7.50 = $10.00) incurs about $0.89 total fees (8.9%).

Stripe lists ACH Direct Debit at 0.8%, capped at $5, but ACH settlement/return timing makes it unsuitable as the default immediate pre-broadcast payment method. For card refunds, Stripe does not charge an additional refund fee, but the original processing fee is not returned. See [Stripe pricing](https://stripe.com/payments/pricing) and [pricing FAQ](https://stripe.com/pricing).

This makes Stripe technically suitable but comparatively expensive for very small charges. It is a recommendation for the next implementation phase, not an approved provider selection. No Stripe account has been created or connected, and no Stripe code/credentials have been added.


## Hosted-media quota awareness — 2026-12-22

- Preflight and draft creation now query the existing media account quota: included 2 GB plus unexpired admin grants, minus ready media item bytes and active upload reservations.
- Capacity units are decimal GB (2 GB = 2,000,000,000 bytes). Accounts without a paid storage subscription receive the base 2 GB allowance; once subscribed, monthly billing covers the full allocation beginning with that first 2 GB.
- When the host chooses public or private recording, the setup is blocked if no hosted-media capacity remains. Choosing “do not record” does not require media storage. The host page displays available capacity and links to the existing media account/storage request page.
- This capacity check is supplemented by the atomic `reserveLivestreamStorage` reservation during draft creation. The reservation accounts for ready media, active upload reservations, other livestream reservations, and approved storage grants. Draft cancellation/expiry releases the reservation; recording finalization completes it only after the verified R2 byte count is known. Actual provider encoding can differ from the estimate, so import reconciliation can resize/account for the reservation and fail closed when quota is insufficient.
- Added route tests for available quota reporting, full-storage blocking, no-recording behavior, and draft rejection when storage is full.

## Latest feature CI checkpoint — 2026-12-22

GitHub Actions run 87 (`50950519880`) passed on commit `371cedb263cd2386db7db7b4b42ba00841172acb`:
- Dependency audit passed.
- JavaScript syntax checks passed.
- Automated suite: 135 passed, 0 failed.
- Migration validator against hosted-media migrations 0013–0015 plus migration 0016 passed.
- Wrangler staging dry-run passed. It reported that `env.staging` did not inherit the top-level rate-limit binding. A dedicated staging namespace (`2612192028`) has now been added in `wrangler.jsonc`; rerun the staging dry-run to confirm the warning is gone.
- The dry-run did not deploy or apply migrations.


### Staging configuration dry-run warning resolved — 2026-12-22

GitHub Actions run 89 (`50950625621`) completed successfully for commit `eecc2499d27a80df3dcd00a219c37e71bd52cd1b` (see source commit SHA in GitHub Actions). It confirms:
- Dependency audit passed.
- Syntax checks passed.
- Full suite: 135 passed, 0 failed.
- Actual hosted-media + livestream SQLite migration validator passed.
- Staging-specific Wrangler dry-run passed with no missing rate-limit binding warning after adding a dedicated `API_RATE_LIMITER` namespace to `env.staging`.
- The dry-run only built the staging configuration; no deployment or migration was applied.


## Provider adapters added (mock-tested only) — 2026-12-22

- Added `src/livestream/providers/mux.js`: creates a Mux live input with public or signed playback policy, Plus quality, the preselected maximum continuous duration (capped at 12 hours), a 60-second reconnect window, and returns the RTMP destination only to server-side code. It also has disable/delete helpers.
- Mux's live-stream lifecycle creates a temporary live asset. The provider cleanup helpers can disable/delete the live input and delete the asset. The intended rule is: do not keep a Mux VOD copy; delete it after the broadcast (and after verifying the R2 recording when recording was selected). For “do not record,” delete the temporary Mux asset as soon as the stream ends. This means Mux still holds a provider-side live asset while broadcasting; it is not a permanent user library recording.
- Added `src/livestream/providers/realtimekit.js`: creates a RealtimeKit meeting, adds a host participant with a short-lived token expiring at the broadcast ceiling, and ends a meeting by setting its status to `INACTIVE`. This was an earlier design checkpoint; the current architecture does not use RealtimeKit recording or custom storage. `record_on_start` is always false, and Mux supplies the temporary master for optional import into R2.
- The RealtimeKit adapter also fails closed unless `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED=true`. Although the API exposes separate `live_stream_on_start` and `record_on_start` flags plus `recording_config.live_streaming_config.rtmp_url`, the exact behavior for external RTMP output with recording disabled has not been verified against an actual app. Do not set the flag until an account-level test proves the output goes to Mux and does not start Cloudflare Stream unexpectedly.
- RealtimeKit's separate native “Start livestreaming a meeting” endpoint returns a Cloudflare Stream playback URL. That native path is not wired into the app; it would change the current Mux cost/architecture decision.
- Architecture update (2026-12-22): RealtimeKit is not used to record or store media. Its meeting payload sets `record_on_start=false` and only configures the live RTMP output. Mux creates the temporary archive master; the application copies it to the host's R2 media library when recording is selected, or deletes it when recording is not selected. No RealtimeKit custom storage or managed recording bucket is configured or required.
- Added mock-based tests for Mux live input/master access, visibility policy, 12-hour limit, webhook lifecycle, Mux-master-to-R2 streaming import, incremental SHA-256, and cleanup, plus RealtimeKit RTMP configuration, host token expiry, and shutdown. No real provider API calls or credentials have been used.


### Provider adapter CI — 2026-12-22

GitHub Actions run 90 (`50951389746`) passed on feature commit `34326e1af57dea537618dc6db012fb4b56623666`:
- Dependency audit passed.
- Syntax checks passed for Worker, host/viewer pages, Mux adapter, and RealtimeKit adapter.
- Automated tests: **157 passed, 0 failed**.
- SQLite migration validator passed against the actual hosted-media schema plus migration 0016.
- Staging-only Wrangler dry-run passed.
- Provider adapter tests use mocked HTTP responses. No real Mux or RealtimeKit API calls, accounts, or credentials were used. The RealtimeKit external RTMP and custom R2 storage flags remain unset until verified with the actual app.


## Provider adapter and account entry-point checkpoint — 2026-12-22

- Existing provider adapters are in `src/livestream/providers/mux.js` and `src/livestream/providers/realtimekit.js`. These are server-only modules; no credentials are present in code or sent to browsers.
- Mux adapter creates one live input with public or signed playback policy, stores the broadcast UUID as passthrough, caps continuous duration at the preselected maximum (30-minute increments, up to 12 hours), and returns the RTMP destination only to trusted server code. It also supports disabling/deleting live inputs and deleting Mux assets.
- RealtimeKit adapter creates a meeting, optionally configures an RTMP output destination, and issues a short-lived host participant token limited to the hard deadline plus a small reconnect grace period. It can mark a meeting inactive to remove participants.
- The RealtimeKit adapter deliberately fails closed unless `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED=true`. There is no `REALTIMEKIT_CUSTOM_STORAGE_CONFIGURED` gate in the current architecture: RealtimeKit recording is disabled for every broadcast, and the Mux master is the only recording source imported into R2. The actual RealtimeKit app's external RTMP behavior remains unverified.
- The no-recording path is not yet proven end-to-end. Mux automatically creates an asset for a live input; the canonical signed webhook handler now associates and deletes that transient asset after the broadcast when the host selected “do not record”. The cleanup logic is mock-tested but has not yet received a real Mux webhook.
- The signed-in hosted-media account page now links to `/livestream-host.html` and clearly labels it as setup/drafts only until payment and streaming connections are enabled.
- No provider account was created, no secrets were added, and no API calls were made to Mux or RealtimeKit. These are code adapters with mocked tests only.
- Added/updated provider adapter test suites already in the branch; the accidental duplicate provider adapter files created during this continuation were removed. The canonical provider modules remain the split `providers/mux.js` and `providers/realtimekit.js`.

### Latest CI after provider/account entry-point changes

GitHub Actions run 110 (`50951417087`) completed successfully for feature branch commit `2dd8de89dcbb782ea32b7b596f530da7973ab6dd`:
- Dependency audit passed.
- JavaScript syntax checks passed.
- Full automated suite: **147 passed, 0 failed**.
- Hosted-media + livestream SQLite migration validation passed.
- Wrangler staging dry-run passed without the previous rate-limit binding warning.
- No deployment, D1 migration, paid provider setup, or merge occurred.


## Mux lifecycle webhook reconciliation hardening — 2026-12-22

- Reviewed the existing canonical handler `src/livestream/mux-webhook.js` and its mocked tests. It verifies the raw-body HMAC signature, reconciles live/idle/disabled events against the Mux API, and processes `video.asset.live_stream_completed`.
- Fixed a timestamp lookup bug in completed-asset handling: the handler now retrieves the Mux asset when the authoritative start time is missing and reads the asset timestamp from the returned asset/event data.
- Important lifecycle correction: when a recording-enabled broadcast's Mux stream ends, the broadcast remains in `ending` until the R2 copy is verified and attached to the existing media account. It is no longer prematurely marked `ended` without a `recording_media_item_id`, which the database correctly requires.
- When the host chose “do not record”, the broadcast can end without a media item, and the completed Mux asset is deleted; the cleanup status is persisted so retries are safe.
- The existing canonical webhook implementation was already present. Duplicate webhook handler/migration files created during this continuation were removed; only `src/livestream/mux-webhook.js` and its existing tests remain. The Worker has one import and one route call.
- No provider webhook secret has been configured and no live webhook has been received. All tests use mocked Mux responses.


### Verified lifecycle regression fix and CI — 2026-12-22

GitHub Actions run 149 (`50952206521`) completed successfully for commit `4d31db32064f876a7e28eeaa87f6da01a31c52a0`:
- Dependency audit passed.
- JavaScript syntax checks passed, including the canonical Mux webhook handler and its tests.
- Full suite: **154 passed, 0 failed**.
- Hosted-media + livestream SQLite migration validation passed.
- Staging Worker dry-run passed with no warnings and no deployment.
- The initial regression test exposed that the idle-event fallback fixture omitted the Mux asset creation timestamp. The fixture now models the provider response; the handler keeps recording-enabled streams in `ending` until verified R2 import, while no-record streams are eligible to finish and have the transient Mux asset deleted.
- The duplicate webhook inbox/migration files from an exploratory branch of work were removed; the existing `src/livestream/mux-webhook.js` is the canonical handler and is imported exactly once by the Worker.


## Server-side deadline enforcement — 2026-12-22

- Added `src/livestream/scheduler.js`. It queries only broadcasts in `live` or `ending` whose persisted `hard_deadline_at` has passed, moves them to `ending`, and requests both Mux live-input disable and RealtimeKit meeting deactivation.
- Provider calls run independently. Failures are logged without exposing credentials and retried on the next scheduled tick while the broadcast remains due. The scheduler never marks a recording-enabled broadcast fully ended; the Mux webhook/R2 verification lifecycle remains responsible for finalization.
- Added a one-minute Cloudflare Cron to both the production and staging Worker configurations. The existing daily cleanup Cron remains; the Worker now runs retention/upload cleanup only for the daily cron and deadline enforcement for each scheduled event.
- This is server-side enforcement independent of the host's browser. Cron fallback has up to approximately one minute of scheduling delay; provider-side duration caps are also configured. No cron has been deployed or executed against live broadcasts.
- Added mocked tests for successful provider stop requests, retry behavior after provider failure, and no-op when no broadcast is due.

### Latest CI — 2026-12-22

GitHub Actions run 158 (`50952551833`) passed for commit `c1e3234aec0599ecf9f0cf642e36e5bed5dd9c64`:
- Dependency audit passed.
- Syntax checks passed.
- Full automated suite: **157 passed, 0 failed**.
- Hosted-media + livestream SQLite migration validation passed.
- Wrangler staging dry-run passed without warnings and did not deploy.


## Server-side deadline enforcement — 2026-12-22

- Added `src/livestream/scheduler.js` and wired it into the Worker's scheduled handler. A one-minute Cloudflare Cron queries broadcasts whose persisted `hard_deadline_at` has passed while status is `live` or `ending`.
- The scheduler first marks the row `ending`, then requests Mux live-input disable and RealtimeKit meeting status `INACTIVE`. It does not claim the stream ended merely because the request was sent; the Mux webhook reconciles the provider state. Failed provider stop requests remain retryable on the next minute tick.
- Wrangler config now includes the one-minute deadline Cron in production and staging, plus the existing daily 04:17 UTC cleanup Cron. No deployment or Cron activation occurred; this is configuration in the feature branch only.
- Added scheduler tests for normal provider shutdown, provider failure/retry, and no due broadcasts. The scheduled retention test fixture was updated to model the additional deadline query.

### CI after scheduled deadline enforcement

GitHub Actions run 158 (`50952551833`) passed on commit `c1e3234aec0599ecf9f0cf642e36e5bed5dd9c64`:
- Dependency audit passed.
- JavaScript syntax checks passed, including scheduler and tests.
- Full suite: **157 passed, 0 failed**.
- Hosted-media + livestream SQLite migration validation passed.
- Staging-only Wrangler dry-run passed.


## Recording quota reservation and Mux archive source — 2026-12-22

- Recording-enabled setup now estimates archive size from a 2.3 Mbps combined 720p video/audio budget (includes a 15% safety allowance): 30 minutes ≈ 517.5 MB; 2 hours ≈ 2.07 GB; 6 hours ≈ 6.21 GB. This is a planning estimate, not a guaranteed maximum; actual file size is checked again during import.
- Preflight blocks a recording choice when the account's currently available quota is below the estimate, even if some storage remains. The host is told the estimate, available space, and shortfall and can request another approved 2 GB or choose a shorter maximum duration.
- Draft creation calls the atomic `reserveLivestreamStorage` helper, which reserves capacity in the existing `live_broadcast_storage_reservations` table while accounting for ready media, upload reservations, other live-broadcast reservations, and approved storage grants. Idempotent retries reuse the same active reservation.
- Draft cancellation and expiration release the associated reservation. “Do not record” creates no recording reservation and does not require hosted-media capacity.
- Mux live input configuration requests `new_asset_settings.master_access: "temporary"`. The recording importer is implemented in `src/livestream/recording-import.js` and the Worker scheduler; actual provider master readiness, R2 copy, checksum, playback, and cleanup still require live acceptance tests. Sources: [Mux live stream creation API](https://www.mux.com/docs/api-reference/video/live-streams/create-live-stream) and [Mux download-for-offline-editing guide](https://www.mux.com/docs/guides/download-for-offline-editing).
- Added `resizeLivestreamStorageReservation` to allow an actual file larger than the estimate to increase its reservation only if the account's remaining quota permits it. This avoids silently exceeding the user's allowance.


### Recording quota reservation CI — 2026-12-22

GitHub Actions run 217 (`50954246935`) passed for the current feature branch:
- Dependency audit passed.
- JavaScript syntax checks passed.
- Full automated suite: **174 passed, 0 failed**.
- Hosted-media + livestream SQLite migration validation passed.
- Staging Worker dry-run passed without warnings and did not deploy.
- Tests cover duration-based storage estimates, insufficient-capacity blocking, reservation idempotency, reservation release on cancellation/expiry, and safe reservation resizing.


## R2 recording finalization and quota reservations — 2026-12-22

- Added `live_broadcast_storage_reservations` to migration 0016, with account/broadcast composite ownership, reserved and actual byte counts, expiry, and active/completed/released/failed states. The database now enforces a 12-hour maximum session.
- Recording-enabled drafts estimate 720p storage at 2.3 Mbps (including a 15% safety allowance) and atomically reserve the required bytes before the draft is accepted. The estimate is not a promise about the actual provider file size; actual bytes are checked after upload.
- Active livestream reservations are included in the media-account quota display, host preflight, and browser-upload quota checks. This prevents a later media upload from consuming space already reserved for a livestream. Cancelled and expired drafts release their reservations.
- Added `src/livestream/storage.js` helpers for reserve, extend, resize, account actual provider bytes, complete, release, and fail operations.
- Added `src/livestream/recordings.js`. The scheduled importer scans the configured R2 prefix (default `livestream-recordings/`) for the broadcast-specific MP4, requires an R2 SHA-256 checksum, checks the account reservation and actual file size, creates a ready media-library item with the selected public/private visibility, completes the reservation, and marks the broadcast ended.
- If the recording exceeds the initial estimate, the system accounts for the actual bytes and waits for approved storage if the account would exceed quota. If the R2 SHA-256 checksum is missing, it leaves the recording reserved and pending instead of publishing an unverifiable media item.
- After the R2 recording is verified and attached, Mux's temporary VOD asset is deleted. The scheduled cleanup retries failed deletions. For “do not record,” the Mux webhook deletes the temporary asset after the stream ends.
- The Worker's one-minute scheduled task now runs deadline enforcement, R2 recording finalization, and eligible Mux cleanup. Daily cleanup remains scheduled at 04:17 UTC. These are feature-branch changes only.
- R2 object naming assumes the RealtimeKit custom storage path matches `REALTIMEKIT_R2_PREFIX` and the meeting's `farbrengen-{broadcastId}-` filename prefix. This has not been validated against a real RealtimeKit app; no R2 object was created by a provider in this work.

### CI after R2 finalization

GitHub Actions run 223 (`50954383321`) passed on commit `8f6fd1c7ce81682ff94dd2475bb4c1e88b92fd46`:
- Dependency audit and JavaScript syntax checks passed.
- Full suite: **180 passed, 0 failed**.
- SQLite validator passed against hosted-media migrations 0013–0015 plus migration 0016, including the new reservation constraints.
- Staging-only Wrangler dry-run passed.
- R2 importer, storage reservation, Mux webhook, RealtimeKit, and Mux provider tests use mocked provider/R2 responses. No real provider calls, accounts, or credentials were used.


### Mux master archive is now the primary R2 recording source — 2026-12-22

- Mux live-input creation requests `new_asset_settings.master_access='temporary'`. Mux creates a VOD asset for the live stream and provides a temporary master MP4 URL when ready; the URL expires after 24 hours. The application can refresh master access through `PUT /assets/{id}/master-access`.
- Both `video.asset.live_stream_completed` and `video.asset.master.ready` queue a recording-enabled broadcast for import. The Mux webhook stores the asset ID and updates `recording_import_status`; no-recording broadcasts are ended and their transient Mux asset is deleted immediately.
- `src/livestream/recording-import.js` is now the primary recording pipeline. It validates the Mux asset/live-stream/broadcast association and the trusted `mezzanine.mux.com` master URL, streams the MP4 into the host's R2 media library, computes SHA-256 incrementally, and supports single-put uploads up to 5 GiB plus multipart uploads above that size. It creates the media-library item under the host's account and applies the selected public/private visibility only after the upload and database finalization succeed.
- The importer extends the storage reservation for the finalization window and resizes it if the actual Mux master is larger than the estimate. If approved storage is insufficient, the import waits and retries after the host receives an admin-approved storage increment. The media item is not published as ready until R2 size verification and database finalization complete.
- The importer uses durable `recording_import_status`, attempt counters, and a 30-minute lease managed by `src/livestream/scheduler.js`. The scheduled Worker claims pending imports, applies retry backoff, and retries temporary Mux master access if necessary. After R2 import succeeds, the Mux VOD asset is deleted; scheduled cleanup retries deletion failures.
- RealtimeKit is now only the in-website host/WebRTC and RTMP-output component. `record_on_start` is always false; RealtimeKit does not create a second recording and no custom RealtimeKit R2 storage is required. The host's pre-broadcast recording choice controls whether the Mux master is copied to R2 or discarded.
- The earlier RealtimeKit-custom-R2 prefix importer (`src/livestream/recordings.js`) was removed. `REALTIMEKIT_R2_PREFIX` and `REALTIMEKIT_CUSTOM_STORAGE_CONFIGURED` are no longer required.
- This is still mock-tested only. No real RealtimeKit or Mux account, credentials, provider API call, live stream, or R2 archive was used. `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` remains a hard gate until the in-website RealtimeKit-to-Mux RTMP behavior is verified.
- CI run 253 (`50955456006`) exposed one Mux webhook test-mock mismatch after the completed-asset event began queuing recording imports. The mock was corrected in commit `3bd47130bc59e8e0e4f1eee04fe87863d1621474`; the follow-up CI run is pending.


## In-site RealtimeKit host studio — 2026-12-22

- Added `public/livestream-studio.html` and `public/livestream-studio.js`. The page loads Cloudflare's RealtimeKit browser SDK and Web Components UI Kit from pinned jsDelivr package versions (`@cloudflare/realtimekit@2.2.0` and `@cloudflare/realtimekit-ui@2.2.0`). The host camera/microphone setup and join controls are embedded in the Weekday Farbrengen page; no OBS or external broadcast app is required.
- Added authenticated `POST /api/livestream/broadcasts/{broadcastId}/host-token`. It checks the shared account session, account ownership, ready/live state, provider references, and unexpired hard deadline before refreshing the existing host participant's token. It does not create duplicate participants or expose any provider API credentials. The response includes the server deadline, and the studio displays a one-second countdown. The countdown is informational; the server Cron and provider deadline remain authoritative.
- The host account's livestream list now includes ready/live broadcasts and displays an Open Studio link for those statuses. The Worker applies a dedicated host-token endpoint rate limit.
- Cloudflare documents that refreshing a participant token reuses the existing participant ID and that token refresh does not invalidate earlier tokens; all issued tokens remain valid until their own expiration. The broadcast's hard deadline and server-side meeting shutdown still enforce the actual end. Source: [RealtimeKit participant tokens and refresh](https://developers.cloudflare.com/realtime/realtimekit/concepts/participant/), [RealtimeKit Web UI Kit quickstart](https://developers.cloudflare.com/realtime/realtimekit/quickstart/).
- The host studio is intentionally unavailable for drafts until a future payment/start endpoint has created the RealtimeKit meeting and persisted its host participant reference. Payment processing and live-start orchestration are not yet integrated; no live stream can start from a draft today.
- No provider credentials were added, no RealtimeKit or Mux account was provisioned, no payment was captured, and no D1/R2/Worker deployment occurred.


## R2 recording archive import and public sharing — 2026-12-22

- The verified Mux `video.asset.master.ready` webhook queues a durable recording import on the broadcast row. The Worker scheduled handler processes pending imports with a 30-minute lease and retry/backoff; it does not depend on the host's browser remaining open.
- `src/livestream/recording-import.js` fetches the temporary Mux master only from the trusted `mezzanine.mux.com` host. If the temporary master URL has expired, the worker refreshes temporary master access and re-fetches the asset. Untrusted URLs fail closed.
- The importer streams the MP4 into the existing account R2 bucket. Files up to 5 GiB use Cloudflare's fixed-length stream; larger files use 32 MiB R2 multipart parts. An incremental SHA-256 is calculated while streaming, and R2 object size is checked before D1 finalization.
- Finalization atomically marks the media item ready with the preselected public/private visibility, completes the livestream storage reservation with actual bytes, and moves the broadcast from `ending` to `ended`. The Mux asset is deleted only after successful R2 verification; cleanup retries are separately scheduled.
- If the final recording is larger than the estimate, its reservation can grow only when the account's actual remaining quota permits. If not, the import stays retryable and asks for another approved 2 GB; it does not exceed quota or delete the Mux source.
- Added unauthenticated `GET/HEAD /api/media/public/{mediaItemId}/content`, which serves only ready items with `visibility='public'`, supports byte ranges for seeking, and returns 404 for private items. The existing private media route remains account-authenticated.
- The media account labels each item Public/Private and provides a shareable Public link for public items. The All Farbrengens directory shows public recording links on the matching approved circle card. Public recording visibility is independent of whether the original live broadcast was public or private, as the host explicitly selects the recording visibility before starting.
- GitHub Actions run 301 (`50956129146`) passed: **195 tests, 0 failures**, dependency audit, syntax checks, hosted-media + livestream SQLite migration validation, and staging Worker dry-run with no warnings. The dry-run did not deploy.


### RealtimeKit browser network policy — 2026-12-22

- Updated the Worker report-only CSP for the RealtimeKit Web Core/UI Kit 2.2 browser connection: `api.realtime.cloudflare.com`, `r2.cloudflarestorage.com`, and `rtk-assets.realtime.cloudflare.com` are allowed for their required connect, UI asset, font, image, and media uses.
- Added security regression tests that verify these domains remain present in the CSP. Cloudflare's network allowlist documentation for Web Core/UI Kit 2.1+ identifies these service domains and the STUN/TURN hostnames/ports needed for restrictive outbound networks. The browser SDK uses Cloudflare-managed STUN/TURN; these are network firewall requirements rather than CSP fetch sources. Source: [RealtimeKit network allowlist](https://developers.cloudflare.com/realtime/realtimekit/platform/network-allowlist/).
- The CSP remains report-only; this change does not relax an enforced CSP policy or change deployment configuration.


### Extension ceiling validation — 2026-12-22

- Hardened the billing helper so a half-hour extension cannot push the maximum broadcast duration beyond the provider's 12-hour cap. Added regression tests for extending at 12 hours and crossing the cap from 11.5 hours.
- The extension helper remains a calculation only. No live extension endpoint, payment confirmation, or deadline mutation is enabled until the payment provider and the intended relationship between preselected maximum duration and in-session extensions are finalized.


### Latest CI after host studio, CSP, and extension-cap changes — 2026-12-22

GitHub Actions run 314 (`50956390241`) completed successfully on commit `a5582fe6164bb87ec3da15837e70e1e4125ec40f`:
- Dependency audit passed.
- JavaScript syntax checks passed, including `public/livestream-studio.js`.
- Full suite: **198 passed, 0 failed**.
- SQLite migration validator passed against hosted-media migrations 0013–0015 plus livestream migration 0016.
- Staging Worker dry-run passed.
- The run included the Mux master redirect hardening, host token refresh endpoint and RealtimeKit studio, updated RealtimeKit CSP and tests, and 12-hour extension ceiling tests.
- No deployment or live migration occurred.


## Private viewer-link generation and rotation — 2026-12-22

- Added authenticated `POST /api/livestream/broadcasts/{broadcastId}/private-link`. It requires the shared account session, broadcast ownership, private visibility, and ready/live status.
- Generates a fresh 256-bit cryptographically random token, stores only its SHA-256 hash, and returns the private watch URL once to the host. Rotating the link overwrites the previous hash, immediately invalidating the previously shared URL.
- The host studio shows a private-link panel only for private broadcasts. The host can generate/replace the link and copy it. The UI warns that replacing a link revokes the old one.
- The public viewer route remains separate and does not accept private tokens; the private viewer API continues to return only signed Mux playback access after validating the hash.
- Added rate limiting for private-link generation and route tests for token entropy/format, hash-only storage, old-link revocation, visibility, and account ownership.
- This endpoint is usable only after a future payment/start workflow creates a ready/live private broadcast. No private links are currently issued.


### RealtimeKit recording destination guard — 2026-12-22

- RealtimeKit meeting creation now explicitly sets `record_on_start=false` and `recording_config.realtimekit_bucket_config.enabled=false`. The RTMP output still points to the Mux live input. This prevents RealtimeKit from creating a second recording in its managed bucket; selected recordings are taken from the Mux temporary master and imported into the existing R2 media library.
- Removed the recording-only `max_seconds` field from RealtimeKit's recording config. The application/Mux persisted deadline and server-side Cron enforce the broadcast maximum. This keeps the six-to-twelve-hour stop behavior separate from RealtimeKit recording controls.
- Mock tests now assert the managed bucket is disabled for both recording choices. No actual RealtimeKit app has been provisioned or called; the external RTMP flag remains unset until the live app is tested.


### CI run 329 — private links and RealtimeKit recording guard verified

GitHub Actions run 329 (`50956827577`) passed on commit `6ecbb411c0615c53b8adde95ee2ece0747445ede`:
- Dependency audit passed.
- JavaScript syntax checks passed.
- Full suite: **202 passed, 0 failed**.
- SQLite migration validation passed.
- Staging Worker dry-run passed; no deployment occurred.
- The successful run includes private viewer-link generation/rotation and host studio controls, plus explicit RealtimeKit managed-bucket disablement. The earlier run 326 had one outdated provider-test expectation; the implementation and test were aligned to explicitly disable RealtimeKit-managed recording storage, and run 329 is green.


## In-website host studio and early shutdown — 2026-12-22

- Added `public/livestream-studio.html` and `public/livestream-studio.js` using Cloudflare RealtimeKit Web UI Kit/Core SDK **2.2.0**, pinned from jsDelivr. The host token is fetched via an authenticated POST and never placed in the URL.
- The studio shows the persisted server deadline countdown, camera/microphone setup through RealtimeKit, and a host-only End broadcast control. Private broadcasts can generate/replace their private viewer link from the studio. The end action calls the authenticated Worker route; it does not depend on the host closing or leaving the page.
- Added `POST /api/livestream/broadcasts/{id}/end`. It transitions the host-owned live broadcast to `ending`, requests Mux and RealtimeKit shutdown, and returns accepted/retry status. The one-minute scheduler retries provider shutdown while the broadcast remains `ending` without a completion timestamp.
- RealtimeKit meeting creation now explicitly sets `record_on_start=false` and `recording_config.realtimekit_bucket_config.enabled=false`; no RealtimeKit-managed recording is created. The `max_seconds` field was removed because Cloudflare documents it as a recording duration limit, not a meeting deadline. The Worker hard deadline is authoritative.
- RealtimeKit's host preset must permit camera/microphone and live streaming while disabling its recording permission. This preset configuration has not been verified in a real RealtimeKit app yet. External RTMP forwarding to Mux remains fail-closed until the real app test sets `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED=true`.
- Added the RealtimeKit WebSocket signaling domain to the report-only CSP allowlist. Official network requirements: [RealtimeKit network allowlist](https://developers.cloudflare.com/realtime/realtimekit/platform/network-allowlist/). Web UI Kit integration follows [Cloudflare RealtimeKit Quickstart](https://developers.cloudflare.com/realtime/realtimekit/quickstart/).
- GitHub Actions run 335 (`50956929992`) passed: **202 tests, 0 failures**, dependency audit, syntax checks, SQLite migration validation, and staging Worker dry-run with no warnings. No deployment or migration apply occurred.
- At this historical checkpoint, payment capture/final-balance integration and payment-gated provider provisioning were not yet implemented. Subsequent sections and the current `src/livestream/routes.js`, `src/livestream/billing.js`, and provider modules implement those code paths. Real provider credentials and end-to-end verification remain outstanding; do not infer live readiness from this earlier checkpoint.


### Private viewer-token transport hardening — 2026-12-22

- The private watch page now sends its 256-bit link token to `GET /api/livestream/private` in the `Authorization: Bearer` header instead of embedding the token in the API request path. This avoids placing the secret in URL path logs for the API call.
- The share URL itself still contains the token because it is the bearer link the host shares. The site sets `Referrer-Policy: no-referrer`; the watch page is `noindex,nofollow`, and API responses are no-store.
- The private playback endpoint continues to hash the token and compare it with the stored hash before issuing a short-lived signed Mux playback token. Worker rate limiting now targets the header-based endpoint. Tests reject missing tokens and the old token-in-path API form.


## Host broadcast status and explicit end control — 2026-12-22

- Added authenticated `GET /api/livestream/broadcasts/{broadcastId}/status`. It returns only the signed-in owner's broadcast state, visibility, start/deadline/end timestamps, recording choice, and import status. It does not return provider credentials, playback signing keys, private-link hashes, or internal import errors.
- The studio polls status while open. It shows whether the broadcast is ready, live, ending, ended, or failed, and only exposes the End Livestream button while the server reports `live`.
- End Livestream calls the existing authenticated stop endpoint, which requests RealtimeKit shutdown and Mux disablement. The studio then leaves the RealtimeKit meeting and continues polling until the server reports a terminal state.
- The status endpoint has a dedicated rate limit and account-scoping tests.


### Private-token transport CI checkpoint — 2026-12-22

GitHub Actions run 343 (`50957100513`) passed on commit `d1b2bf4b1c3e233492e424dc3add324ab2299904`:
- Dependency audit and syntax checks passed.
- Automated suite: **203 passed, 0 failed**.
- SQLite migration validation passed.
- Staging Worker dry-run passed.
- This run includes the Authorization-header-only private playback token transport and its regression tests. The subsequent host status polling and End Livestream UI additions are not included in this run and require the next CI pass.


### CI run 351 — host status and end controls verified

GitHub Actions run 351 (`50957328596`) passed on commit `5731fddfe267d8d86ade66c36bb127b6a3c14ee8`:
- Dependency audit and syntax checks passed.
- Automated suite: **205 passed, 0 failed**.
- SQLite migration validation passed.
- Staging Worker dry-run passed.
- This run includes authenticated host broadcast status polling, explicit End Livestream control, private-token Authorization-header transport, and private-link controls. No deployment or D1 migration occurred.


### Countdown timing correction — 2026-12-22

- The host countdown now begins only after the status endpoint reports the broadcast as `live`, using the persisted server hard deadline. It no longer counts down during camera setup or while the stream is still waiting for its live input to become active.
- The Worker/provider hard deadline remains authoritative; the browser countdown is display-only.


### CI run 354 — host status, end control, and live-start countdown verified

GitHub Actions run 354 (`50957514774`) passed on commit `45248a3893c939183ffd2d3b86bbd23d44c21367`:
- Dependency audit and JavaScript syntax checks passed.
- Automated suite: **205 passed, 0 failed**.
- SQLite migration validation passed.
- Staging Worker dry-run passed.
- This includes the authenticated host status endpoint, status polling, End Livestream control, and countdown beginning only after the persisted broadcast status becomes live. No deployment or migration occurred.


### Browser broadcast quality defaults — 2026-12-22

- RealtimeKit host initialization now requests a balanced 720p, 24 fps camera profile and enables browser echo cancellation, noise suppression, and automatic gain control. The device/browser may negotiate a lower resolution when bandwidth or hardware requires it.
- This is intended to provide good standard quality without defaulting to space-heavy 1080p/60fps capture. The recording-size estimate remains a planning estimate and the actual Mux master size is checked against the storage reservation before R2 import.


### Browser quality profile source

The host UI now initializes RealtimeKit with `defaults.mediaConfiguration.video` width/height ideals of 1280×720 and 24 fps, plus echo cancellation, noise suppression, and automatic gain control. This follows the current [RealtimeKit Core SDK initialization options](https://developers.cloudflare.com/realtime/realtimekit/humans/core/). Device/browser constraints may negotiate a lower profile.


### CI run 358 — 720p host profile verified

GitHub Actions run 358 (`50957718743`) passed on commit `5a9e0113b25392db1d0678bde2d285b89cb713b4`:
- Dependency audit and JavaScript syntax checks passed.
- Automated suite: **205 passed, 0 failed**.
- SQLite migration validation passed.
- Staging Worker dry-run passed.
- The 720p/24fps host camera profile and audio cleanup defaults are included. No deployment or migration occurred.


## Stripe selected — provider adapter foundation — 2026-12-22

Stripe is the selected payment provider for the livestream flow. Current US standard domestic card pricing is 2.9% + $0.30 per successful online card transaction; there is no monthly fee on standard pay-as-you-go pricing. The integration is being designed around a server-created $2.50 PaymentIntent with `setup_future_usage=off_session`, followed by a separate off-session PaymentIntent for only the server-calculated unpaid balance. Stripe may require the customer to return and authenticate a later charge; the application must not treat a requires_action/requires_payment_method result as paid.

- Added `src/livestream/providers/stripe.js` with server-side PaymentIntent creation for the fixed $2.50 initial charge, final-balance PaymentIntent creation, original-payment refund support, strict amount/reference validation, Stripe idempotency keys, and raw-body webhook signature verification with timestamp tolerance.
- Added isolated adapter tests for initial amount, off-session card setup, final-balance amount and flags, invalid amounts, idempotent refund request, and webhook signature verification.
- This is only the provider adapter foundation. It is not yet wired into host checkout, broadcast start, final settlement, refunds/reconciliation, or webhook routing. No Stripe account was connected, no API keys were added, and no payment was taken.
- Required Cloudflare Worker secrets will eventually be `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`; do not place either value in source control or browser code. The publishable key, if needed by Stripe.js, is not secret but should be configured separately.
- Remaining implementation: customer/payment-method association and persistence; Stripe.js checkout UI; signed webhook endpoint and event deduplication; payment-gated RealtimeKit/Mux provisioning; final duration settlement and failure refunds; extensions; test-mode end-to-end validation. No deploy or migration apply is authorized.


## Dormant Stripe adapter candidate — 2026-12-22

A server-side Stripe adapter has been added as a technical candidate, but **Stripe has not been selected or activated**:
- Creates the fixed $2.50 initial PaymentIntent with `setup_future_usage=off_session` so a successfully confirmed card can be used for a later off-session balance.
- Creates a final off-session PaymentIntent using a stable idempotency key and refuses any amount above the host-approved maximum charge.
- Returns a client secret when Stripe requires the host to return and authenticate.
- Supports full or partial refunds against the original PaymentIntent.
- Verifies Stripe webhook signatures against the raw request body with timestamp tolerance.
- Card details are never handled or stored by Weekday Farbrengen code.

The adapter is not imported by the livestream routes; there is no payment endpoint, customer creation flow, Stripe.js checkout UI, configured secret, connected Stripe account, or payment capture. It remains dormant until the user explicitly chooses Stripe and approves completing its integration. The provider decision remains open.


### Stripe candidate adapter CI — 2026-12-22

GitHub Actions run 368 (`50958161412`) passed:
- **215 tests passed, 0 failed**.
- Dependency audit, syntax checks, SQLite migration validation, and staging Worker dry-run passed without warnings.
- New adapter tests cover the fixed initial $2.50, off-session final charge, maximum-authorized-charge guard, customer authentication recovery, full/partial original-method refunds, idempotency, and webhook signature verification.
- This does not activate Stripe or select it as the payment provider. No Stripe account or secrets are configured, and no route imports the adapter.


## Stripe checkout implementation status — 2026-12-22

The user approved Stripe as the payment provider. The feature branch now contains the first connected checkout path:

- One persistent Stripe Customer reference per Weekday Farbrengen media account in `live_billing_customers`. Only Stripe's opaque customer ID is stored; card details remain with Stripe.
- Authenticated host endpoint creates/reuses a Stripe PaymentIntent for exactly 250 USD cents and associates it with the broadcast and account metadata.
- The PaymentIntent uses `setup_future_usage=off_session` so the card can be considered for the separately consented final duration balance.
- The host page uses Stripe.js Payment Element; the card number is entered directly into Stripe's hosted component and is never posted to the Weekday Farbrengen Worker.
- Signed Stripe webhook endpoint verifies the raw request body, HMAC signature, and timestamp. It matches account, broadcast, customer, PaymentIntent ID, amount, and payment stage before recording the event and payment status.
- Authenticated payment-status endpoint and host polling wait for server-side webhook confirmation. A browser success response alone is not considered proof of payment.
- New migrations 0017 and 0018 add payment lifecycle fields and account-scoped Stripe customer mapping. SQLite validation and CI checks include these migrations and tests.

Important: successful initial payment currently records the payment but does not start the broadcast. Provider provisioning and host start remain gated until a subsequent server-side start workflow is implemented. Final-duration settlement, failed-off-session recovery/customer authentication, refunds/reconciliation, and real Stripe test-mode end-to-end validation are still outstanding.

Configuration required before any test checkout:
- `STRIPE_SECRET_KEY` — Cloudflare Worker secret, test key first.
- `STRIPE_WEBHOOK_SECRET` — Cloudflare Worker secret from the Stripe webhook endpoint.
- `STRIPE_PUBLISHABLE_KEY` — public Worker variable for Stripe.js (test key first).

Webhook endpoint: `/api/webhooks/stripe`. Subscribe at minimum to `payment_intent.succeeded`, `payment_intent.processing`, `payment_intent.payment_failed`, `payment_intent.canceled`, `payment_intent.requires_action`, and `charge.refunded`. Do not add secret values to GitHub or chat. No credentials have been provisioned and no real charge or deployment has occurred.


## Current implementation checkpoint — 2026-12-22 (supersedes earlier status notes)

The user selected Stripe. The following connected flows are now implemented on `feature/in-website-livestream`:

- Authenticated host checkout creates/reuses a Stripe Customer per existing Weekday Farbrengen media account and creates a fixed $2.50 PaymentIntent with `setup_future_usage=off_session`. The host enters card details through Stripe.js Payment Element; card data never reaches or is stored by the Worker.
- The signed Stripe webhook verifies the raw-body signature and timestamp, validates account/broadcast/customer/payment reference and amount, deduplicates provider events, and records initial/final payment state. A webhook that arrives before the PaymentIntent reference is persisted receives a retryable response.
- After a provider-confirmed end time, the scheduled settlement process calculates actual elapsed time, rounds up to 30-minute increments, credits the upfront $2.50, and creates an off-session PaymentIntent only for the remaining balance. It enforces the maximum amount consented to by the host.
- If the final off-session payment requires bank authentication or a replacement card, the owner sees a recovery action in their host draft list. The authenticated recovery endpoint retrieves the matching PaymentIntent and the host page completes the required Stripe action/card entry. Payment status remains webhook-authoritative.
- The authenticated `POST /api/livestream/broadcasts/{id}/start` route now requires confirmed initial payment and owner session, checks provider configuration and the explicit RealtimeKit external-RTMP verification gate, and uses a short D1 lease to prevent duplicate provider provisioning. It creates the Mux live input, RealtimeKit meeting, and host participant; persists only provider resource IDs; and cleans up partially created provider resources if provisioning fails. The Mux RTMP stream key is passed server-to-server to RealtimeKit and is never returned to the browser or stored in D1.
- The host page now includes the Stripe payment panel, final-payment recovery, and a paid-host action to prepare the broadcast and open the in-website studio.
- Migrations 0017–0020 add Stripe payment lifecycle state, account-scoped Stripe customer mapping, final-payment authentication state, and provider-provisioning lease fields. The committed SQLite validator applies these migrations after 0016.

**Provider verification remains a hard gate:** `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` must remain unset/false until the actual RealtimeKit app is tested for RTMP output behavior. The start route deliberately refuses to provision Mux/RealtimeKit while that flag is false. No Stripe keys, webhook secret, Mux credentials, or RealtimeKit credentials have been added. No real payment, provider provisioning, D1 migration apply, deployment, or Production change has occurred.

Latest completed CI before this checkpoint was run #436: 230 tests passed, dependency audit/syntax/migration validation/Worker dry-run all passed. The provider-provisioning route added new tests; the first run #445 exposed an incorrect test assertion about the Mux stream key being sent to RealtimeKit. The assertion was corrected to verify that the key is absent from browser responses and database writes while allowing the intended server-to-server RTMP handoff. Run #446 is the current validation for that correction and the new route.


### Provider provisioning and refund guard — 2026-12-22

- Paid checkout now fails closed before creating a Stripe PaymentIntent unless Mux credentials, RealtimeKit credentials, the Stripe publishable key, and the explicit RealtimeKit external-RTMP verification flag are all present. The user receives a clear "no payment was taken" message if the provider path is not ready.
- The paid start endpoint uses a D1 provisioning lease to avoid duplicate Mux/RealtimeKit resources from double-clicks or concurrent requests. It provisions Mux first, sends the RTMP destination only from the Worker to RealtimeKit, creates the RealtimeKit host participant, and persists provider IDs only after all steps succeed.
- If provisioning fails after the initial payment, the Worker attempts a full $2.50 refund to the original PaymentIntent using a stable Stripe idempotency key. A successful refund is recorded as refunded; pending refunds are not treated as settled. The host UI prevents reusing that refunded PaymentIntent from the old draft.
- Added `charge.refunded` webhook reconciliation so Stripe's confirmed full refund is reflected in the broadcast payment state.
- The Mux active webhook now resets the hard deadline from the actual provider-confirmed live start time. Time spent in the host setup studio does not consume the paid broadcast duration.
- GitHub Actions run **#446** passed: **234 tests passed, 0 failed**, dependency audit reported 0 vulnerabilities, syntax checks, SQLite migrations through 0020, and Wrangler staging dry-run all passed. No provider credentials were configured and no live provider calls or payment operations occurred.
- The current code remains gated by `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED=true`; this flag must not be set until the actual RealtimeKit app behavior is verified. The current CI uses mocks and does not prove real provider interoperability.


### Unstarted-broadcast cleanup and latest validation — 2026-12-22

- The one-minute scheduler now also shuts down a prepared `ready` broadcast if its setup deadline expires before it becomes live.
- If Mux confirms that a prepared broadcast went idle without ever becoming live, the webhook marks it failed and releases its active media-storage reservation. The scheduled refund worker then returns the initial $2.50 to the original PaymentIntent using a stable idempotency key.
- Refund state is terminal: late PaymentIntent events and races between the refund API response and `charge.refunded` webhook cannot change a confirmed `refunded` state back to `succeeded` or `pending`.
- The final-payment recovery session endpoint now has a dedicated rate limit. The host list refreshes payment/refund state after a failed start attempt.
- GitHub Actions run **#472** passed on the current feature head: **241 tests passed, 0 failed**; dependency audit found 0 vulnerabilities; JavaScript syntax checks, SQLite migration validation through 0020, and the Wrangler staging dry-run all passed.


### Expired paid drafts — 2026-12-22

- The one-minute scheduled refund worker now expires stale unpaid/awaiting-payment drafts, releases any active recording reservation, and automatically refunds an upfront payment if Stripe had already confirmed it before expiry.
- If the Stripe success webhook arrives late for an expired draft, the same scheduled worker sees the confirmed payment and refunds it to the original PaymentIntent. A pending refund is not treated as a successful refund; `charge.refunded` remains the authoritative reconciliation event.
- GitHub Actions run **#479** passed on the latest code head: **241 tests passed, 0 failed**; dependency audit reported 0 vulnerabilities, JavaScript syntax checks, SQLite migration validation through 0020, and the Cloudflare Worker staging dry-run all passed.


### Refund crash recovery — 2026-12-22

- The scheduled refund worker now reclaims stale `pending` refund attempts as well as unclaimed `succeeded` upfront payments. If the Worker crashes after taking the D1 claim or after Stripe creates the refund but before D1 records the result, the next scheduler pass retries with the same per-broadcast Stripe idempotency key instead of leaving the payment stuck indefinitely.
- The retry claim is conditional on the stale update timestamp and current status, preventing concurrent scheduler invocations from both claiming the same refund.
- GitHub Actions run **#482** passed on the implementation head: **241 tests passed, 0 failed**; dependency audit reported 0 vulnerabilities, JavaScript syntax checks, SQLite migration validation through 0020, and the Cloudflare Worker staging dry-run all passed.


### Payment confirmation and immediate retry behavior

- The browser confirms the PaymentIntent with Stripe, then polls the authenticated payment-status endpoint every 2 seconds for up to 40 seconds. The host UI reports success only after the signed Stripe webhook has updated the account-owned D1 broadcast record to `succeeded`; the browser's own Stripe result is not enough to clear the server-side gate.
- Stripe webhooks are expected to arrive quickly, so the usual experience should be a few seconds. There is no guaranteed fixed delivery time. If confirmation has not reached D1 within the 40-second UI wait, the page tells the host not to pay again and to refresh/check again shortly. The server-side livestream gate remains closed until D1 records the verified success.
- Once an upfront payment is confirmed, an immediate-start draft can be prepared at once. A future-dated draft is blocked server-side until its scheduled start time; the host then manually prepares the studio and joins the meeting.
- If a broadcast never went live and its upfront payment is refunded, that refunded draft cannot be reused. The host creates a fresh draft and makes a fresh $2.50 upfront payment. The refund must be confirmed before the old payment is represented as refunded; an unrelated unpaid final-duration balance still blocks the account.
- After a broadcast ends, the one-minute scheduler calculates the final duration balance. If the $2.50 upfront payment already covers the actual duration, it marks the zero balance settled; this can leave a retry blocked for up to about one scheduler interval (roughly one minute). If an additional final charge is due, the account remains blocked until Stripe confirms that balance as paid. A successful webhook updates D1 and the next authenticated request can proceed.


### Host-facing payment and refund notifications

- The host draft list displays explicit confirmation when the initial $2.50 payment succeeds and when a final duration balance is settled.
- Initial payment processing and final-balance processing are labeled as pending, with a clear instruction not to submit another payment while Stripe confirmation is pending.
- If a paid broadcast fails or expires before it starts, the host sees that the upfront payment is being refunded. A pending refund is labeled as processing; a confirmed refund is explicitly labeled as returned. If the refund API request fails, the existing idempotent scheduler retry remains responsible for trying again, and the host-facing message does not falsely claim that the refund has completed.
- The authenticated host account page refreshes its draft/payment state every 15 seconds while open, so payment and refund notices update without requiring a manual refresh. The payment-status endpoint and server-side payment gates remain authoritative; browser display never clears a payment block by itself.
- The Stripe webhook also sends the host an email after a newly recorded successful initial payment, successful final-balance payment, or confirmed full refund. When Stripe reports a PaymentIntent as processing, it sends one deduplicated progress email telling the host not to submit another payment; final-balance processing remains pending without incorrectly prompting for bank authentication. Notification logic also suppresses late processing/success messages after a payment is already settled or refunded, and avoids repeating refund confirmation after the refunded state is already recorded. Email sends are triggered only when the payment-event insert is new, preventing duplicate notices when Stripe retries the same webhook. Delivery failures use the existing Admin email-delivery-failure inbox. The authenticated host account page remains the authoritative live status view; email delivery never changes payment state or clears a server-side block.


## Payment recovery authorization tests — 2026-12-22

- Added regression coverage proving a late Stripe final-payment failure event cannot re-enable customer action after settlement.
- Full refund reconciliation now requires the Stripe charge's original amount to equal the exact stored PaymentIntent amount and the refunded amount to cover it; mismatched original amounts are ignored.
- Final-balance recovery tests now cover account ownership isolation and rejection when the outstanding amount exceeds the original host-authorized maximum.
- CI on commit `8b8ab9d372a87cd5f97c45373f674862203041bd`: 255 tests passed, 0 failed; dependency audit found 0 vulnerabilities; migration validation and Wrangler Worker dry-run passed.
- Remaining external gates are unchanged: actual Stripe/ReatimeKit/Mux provider end-to-end verification, mobile browser staging tests, and security review. Do not run provider E2E tests until the full site todo list is complete. No merge, deploy, migration apply, paid provisioning, or secret changes were performed.

## Private viewer-link browser hygiene — 2026-12-22

- Private viewer pages now declare `no-referrer` before loading the external video player modules. The Worker already applies a global `Referrer-Policy: no-referrer`; the page-level policy is defense in depth.
- After reading the private share token from the URL, the watch page immediately removes the query string from browser history and sends the bearer token to the private-playback endpoint with `referrerPolicy: no-referrer`. The token remains in page memory for that request only; reopening the original share link is required after a page reload.
- Static regression coverage verifies the page metadata, URL cleanup, and no-referrer fetch option.

## Outstanding initial-payment refunds — 2026-12-22

- The account-level outstanding-balance gate now checks both the initial $2.50 payment and the final duration balance for every broadcast that actually started. A later refund of the initial charge can no longer leave the account eligible to create/start another stream merely because its final balance had been settled. The same gate runs before creating a new draft's initial PaymentIntent, so a blocked account cannot incur another upfront charge for a draft it is not allowed to start.
- The host-facing block identifies this as a refunded initial charge and reports the $2.50 amount; Admin payment issues now includes started broadcasts with refunded initial charges for manual review/resolution.
- This is intentionally a hard block rather than an automatic second charge: the existing self-service repayment flow covers refunded final-duration balances only. Do not silently charge the host again for an initial refund; resolve it through the documented support/admin process until a separately reviewed initial-refund recovery flow is added.

## Payment-route isolation and request throttling — 2026-12-22

- Authenticated payment and broadcast-status lookups are scoped by both broadcast ID and the signed-in media account ID. Regression tests cover cross-account access to initial PaymentIntent creation, payment status, and final-payment session/client-secret retrieval; foreign broadcasts return not found without contacting Stripe.
- Livestream end requests are rate limited to five requests per rate-limit window before provider shutdown calls. This complements existing limits on start, host-token, private-link, payment-intent, and final-payment recovery routes.
- These are application-level protections and regression tests; they do not replace browser/device testing or real provider verification. No real payments, provider E2E tests, deployment, or migrations were run.

## Mux activation account-balance race guard — 2026-12-22

- The signed Mux `video.live_stream.active` webhook now performs the prepared-to-live transition with a single conditional D1 update. The update succeeds only when no other started broadcast for the same account is in `ending`, `ended`, or `failed` with an unsettled initial or final payment.
- This closes the stale-host-token race: a host token issued before an older broadcast acquired an outstanding balance cannot independently authorize the new prepared broadcast to become live.
- If the account-level balance gate blocks activation, the new broadcast is marked `failed` with `provider_shutdown_status='pending'` while `started_at` remains null. Mux is disabled and the RealtimeKit meeting is set inactive. A successful shutdown confirmation from either provider is sufficient to mark `provider_shutdown_status='succeeded'`, release the unstarted broadcast's storage reservation, and allow the scheduled refund workflow to request the original $2.50 refund using its stable Stripe idempotency key. The provider-specific `mux_shutdown_status` and `realtimekit_shutdown_status` fields are tracked independently: the one-minute scheduler continues retrying the other provider's cleanup even after the refund becomes eligible. Pending refunds remain pending until Stripe confirms them. The existing five-minute refund-worker retry safety window still applies after the stop confirmation; it is not extended while the second provider's cleanup retries.
- If Mux emits an idle event before a start time is established, the broadcast remains failed and non-billable with provider shutdown pending until the scheduler confirms shutdown of at least one configured provider. If Mux emits a completion event for a transient asset after a blocked activation, the webhook deletes that asset and deliberately does not infer a billable start from its creation timestamp. The broadcast remains unstarted, so the existing upfront-refund path stays applicable.
- The activation path remains webhook-signature verified and does not expose provider tokens or credentials. Migration 0022 adds independent Mux and RealtimeKit shutdown states. Provider behavior is based on the documented [Mux disable endpoint](https://www.mux.com/docs/api-reference/video/live-streams/disable-live-stream) (closes encoder ingest and ends active HLS playback) and [RealtimeKit inactive-meeting behavior](https://developers.cloudflare.com/realtime/realtimekit/faq/) (removes participants and blocks rejoining). Regression coverage checks that one successful provider shutdown is sufficient for refund eligibility while cleanup of the other provider remains retryable, as well as the conditional D1 guard, blocked state, and non-billable transient-asset cleanup.
- This is a mocked unit-test validation only. No real provider E2E, Stripe payment/refund, deployment, migration apply, or production change was performed.


## Provider shutdown response reconciliation — 2026-12-22

- A Mux disable request can fail at the HTTP/client boundary after the provider has already applied the shutdown (for example, a lost response). Before leaving the Mux stop pending for another retry, the scheduler now reads the live-stream resource and accepts only the explicit provider status `disabled` as reconciliation proof. An `idle` stream is not accepted because it may still reconnect.
- The original disable error remains the retry outcome if the status lookup fails or returns anything other than `disabled`. The reconciliation does not treat a timeout, 404, missing resource, or ordinary idle state as a successful stop.

- The same lost-response reconciliation now applies to RealtimeKit: after an ambiguous meeting-deactivation PATCH, the scheduler reads the meeting and accepts only `status: INACTIVE`. A failed/unreadable lookup or an `ACTIVE` response remains retryable. This is supported by Cloudflare's documented meeting GET endpoint and its definition of INACTIVE meetings.
- Added a regression test for a failed disable response followed by a confirmed `disabled` state. This is still mocked provider coverage; no real Mux or RealtimeKit E2E was run.


## Host reconnect prevention and token revocation — 2026-12-22

- RealtimeKit host tokens can be refreshed without invalidating previously issued tokens. Therefore, merely blocking the host-token endpoint after a broadcast enters `ending` does not revoke a token already held by a disconnected host.
- The Worker now re-reads the broadcast state after every host-token refresh and returns no token if shutdown or another terminal transition won the race. It then best-effort deletes the exact host participant before returning the conflict response.
- When provider shutdown is requested, a successful RealtimeKit meeting transition to `INACTIVE` is sufficient to revoke all meeting access. If that meeting-level shutdown fails, the scheduler separately deletes the stored host participant ID. Cloudflare documents that deleting a participant removes active connections and revokes all authentication tokens immediately; unlike single-token revocation, it prevents reconnect using any previously issued token.
- Host-participant revocation has its own D1 status (`realtimekit_host_revocation_status`) and retry lifecycle. It does **not** count as proof that the public stream is cut: refund eligibility still requires an actual Mux disable or RealtimeKit meeting-inactive confirmation. The other provider cleanup continues retrying independently.
- The in-browser studio now leaves the RealtimeKit meeting and hides local meeting controls when polling observes `ending`, `ended`, `failed`, `cancelled`, or `expired`, releasing the host's local camera/microphone session.
- Migration 0023 adds the independent host-token revocation status. Regression tests cover deletion, retries, and a token-refresh/shutdown race.
- Provider behavior: [Cloudflare participant token revocation](https://developers.cloudflare.com/realtime/realtimekit/concepts/participant/) and [Delete Participant API](https://developers.cloudflare.com/api/realtime/kit/meetings/participants/methods/delete/). Cloudflare notes that single-token revocation can take up to 60 seconds to propagate; deleting the participant is the immediate all-token revocation control.
- The Delete Participant API is currently labeled **Beta** in Cloudflare's API reference. The stable meeting-level `INACTIVE` operation remains the primary shutdown action; participant deletion is the retryable fallback for all-token revocation when meeting shutdown does not succeed. Keep real provider E2E validation as a release gate.
- These are mocked tests and documented API behavior, not a live provider E2E test. No provider credentials, live payment, migration apply, or deployment were used.


## Late and reordered webhook lifecycle guards — 2026-12-22

- Mux activation events now re-check the provider's current stream status. If Mux reports an active stream after the broadcast has entered ending or a terminal state, the handler forces fresh Mux disable and RealtimeKit meeting-inactive calls instead of trusting stale persisted shutdown-success flags.
- Late Mux completion events cannot move a started broadcast from failed back to ending/ended or restart its R2 recording import. Ended, cancelled, and expired broadcasts are also terminal to recording-completion events. The special failed-before-start path still deletes its transient asset without creating billable runtime.
- Stripe refund reconciliation now selects the persisted initial/final payment status before deciding whether to send a refund email. A distinct later full-refund event for an already-refunded payment therefore cannot send another confirmation.
- Added regression coverage for terminal activation re-shutdown, late completion/master-ready events, and distinct repeated refund events.
- Latest verified CI on branch head `913f0800fb759bc9deb430380027a78318e8333f`: **282 tests passed, 0 failed**; dependency audit found 0 vulnerabilities; syntax checks, migration validation through 0023, and Wrangler Worker dry-run passed.
- This validation uses mocked provider APIs. No live provider E2E, Stripe payment, D1 migration apply, or production/staging deployment was performed.


## Authoritative stream-end time and recording-import gating — 2026-12-22

- A Mux live-stream idle/disabled webhook is now the only event that establishes the billable `ended_at` timestamp. The stored end time comes from the signed provider event's `created_at`, not Worker receipt time.
- A delayed `video.asset.live_stream_completed` or `video.asset.master.ready` event may attach/queue the archive, but cannot establish the billable end time. The settlement worker and recording-import worker both wait until the authoritative stream-end timestamp exists.
- This prevents a slow Mux archive-finalization delay or webhook delivery delay from adding non-live time to the billed duration.
- If an idle event timestamp is earlier than the persisted start time, it is rejected rather than creating a negative duration or triggering a charge.
- Recording-import setup now links the media item to the still-ending broadcast before inserting the media row. If the lifecycle guard loses a race, it stops before creating an orphan uploading media item.
- Regression tests cover provider-event end time, invalid end-before-start ordering, and import scheduling gated on `ended_at`.


## Mux reconnect-window billing correction — 2026-12-22

- Mux's `video.live_stream.disconnected` event fires when the encoder disconnects, while the live stream remains active during its configured reconnect window. The `video.live_stream.idle` event fires only after that window expires. The live input is configured with a 60-second reconnect window.
- Migration 0024 adds `mux_last_connected_at` and `mux_disconnected_at`. A disconnect is billable only if it is newer than the most recently observed connection. A later reconnect clears the pending disconnect; a late-arriving old disconnect cannot overwrite a newer connection.
- When the stream finally becomes idle/disabled, the billable end is the last confirmed disconnect timestamp, not the later idle webhook timestamp. If the disconnect webhook arrives after idle, it can correct the stored end time earlier, provided final settlement has not started.
- Final settlement now waits at least five minutes after the stored end timestamp. This delivery grace gives late disconnect webhooks time to correct the timestamp before Stripe receives the final amount. The existing five-minute retry backoff remains independent.
- The handler also retains a disconnect received before the active webhook, when a connected event already established the encoder session. This covers out-of-order delivery for short broadcasts.
- Added migration validation and regression tests for reconnect clearing, stale disconnect ordering, early disconnect delivery, late disconnect correction, and the settlement grace cutoff.
- Mux references: [Webhook reference — disconnected/idle events and reconnect window](https://www.mux.com/docs/webhook-reference), [Handle live stream disconnects](https://www.mux.com/docs/guides/handle-live-stream-disconnects).
- These checks use mocked Mux/Stripe APIs; no live provider E2E or payment was performed.


## Settlement read/claim race protection — 2026-12-22

- Final settlement now includes the exact `started_at` and `ended_at` values read during calculation in every conditional state update: zero-balance completion, missing-payment-method handling, final-payment claim, PaymentIntent persistence, and retry timestamp persistence.
- If a delayed disconnect webhook corrects the end timestamp, or a delayed first-frame webhook corrects the start timestamp, between settlement SELECT and claim UPDATE, the conditional claim affects zero rows and Stripe is never called with the stale amount. The next scheduler pass recalculates from the corrected interval.
- Once the settlement claim succeeds, `final_payment_attempted_at` prevents later disconnect events from changing the billable end while the Stripe request is in flight.
- Added regression tests that simulate either endpoint changing between read and claim and assert no Stripe request occurs.


## Reused Mux input / post-idle segment shutdown — 2026-12-22

- Mux live inputs can be reused. A session that reconnects before the configured reconnect window is handled as one broadcast, but a new active session after an idle event is a separate segment and cannot silently extend the original broadcast.
- If an idle/disabled event arrives while the same Mux input is already active again, the Worker treats that as a post-idle new segment: it finalizes the previous segment using its old asset/disconnect time, does not attach the new active asset, and forces Mux plus RealtimeKit back to stopped.
- A late `connected` event after a terminal broadcast also triggers forced provider shutdown, not just an ignored webhook.
- Forced shutdown resets previously successful provider-shutdown flags to pending before attempting the stop. If the provider request fails, the pending state remains visible to the scheduler.
- Deadline reconciliation now retries pending provider shutdown for terminal `ended`, `cancelled`, and `expired` broadcasts as well as the existing in-progress states. This closes the gap where a late session could be detected but a failed forced stop would otherwise be left marked as already successful.
- Regression tests cover a new Mux segment active when the prior idle webhook arrives, forced shutdown failure/retry state, and terminal cleanup.
- Mux reference: [Live Stream API — a live stream may be reused](https://www.mux.com/docs/api-reference/video/live-streams/update-live-stream).


## Mux archive identity validation — 2026-12-22

- Before downloading a master MP4, recording import now requires the authenticated Mux asset to identify the expected broadcast through at least one of `live_stream_id` or the configured broadcast `passthrough`. Any present identity field must match; an asset with neither identity or with a mismatch is rejected.
- This supplements the signed webhook's persisted asset ID and the account-bound media-item link. Regression coverage confirms an asset with no matching identity cannot create a media-library row or R2 object.
- Mux references: [Asset API fields](https://www.mux.com/docs/api-reference/video/assets) and [Mux database schema field definitions](https://www.mux.com/docs/integrations/database-schema).


## First-frame start-time accuracy — 2026-12-22

- The signed Mux `video.live_stream.recording` event marks the point at which Mux has processed the first frames from the encoder. The Worker now uses that event's timestamp as the billable start when it arrives before the active event.
- If the active webhook was delivered first, a later recording event can correct `started_at` and the hard deadline earlier, but only while no final payment attempt has begun. The conditional update also compares the previously read start timestamp so it cannot overwrite a concurrent lifecycle change.
- This avoids excluding the initial frames while still preventing a delayed event from changing a start time after settlement has begun.
- Mux reference: [Webhook reference — video.live_stream.recording](https://www.mux.com/docs/webhook-reference).


## Recording finalization retry safety — 2026-12-22

- Recording finalization is now ordered and checked step-by-step: mark the media item ready, complete the storage reservation with the verified byte count, then mark the broadcast ended. A zero-row update stops the sequence instead of allowing later steps to make the state look complete.
- If the media item becomes ready but reservation completion fails, the broadcast remains ending and the Mux source asset is retained. On retry, the Worker verifies the existing R2 object size and stored SHA-256, completes the still-active reservation, marks the broadcast ended, and only then deletes the Mux source. It does not download or upload the master a second time.
- The same reconciliation repairs an ended broadcast whose media item is ready but whose storage reservation was left active by an earlier partial finalization.
- Completed reservations are accepted only when their actual byte count matches the verified recording size.
- Mux archive identity is now checked immediately after each authenticated asset GET, before enabling master access or downloading anything. This prevents a mismatched asset ID from causing a master-access mutation on another archive.
- Regression coverage simulates reservation-completion failure followed by retry, verifies no re-upload, and verifies source cleanup happens only after finalization succeeds.


## Recording-import finalization race guard — 2026-12-22

- R2 recording finalization now uses a D1 batch with conditional writes tied to the same broadcast, media-item ID, object key, and storage reservation. The batch requires the broadcast to remain in `ending` before it can complete the reservation and move the broadcast to `ended`.
- A recording remains private while finalization is in progress. Its requested public/private visibility is applied only after the broadcast's recording state is confirmed ready.
- A delayed import that discovers the broadcast became `failed`, `cancelled`, or `expired` cannot publish the media item; its uncommitted R2 object is deleted and its active storage reservation is released.
- Retry behavior remains idempotent: if the R2 object and media item were already verified but reservation completion needs retry, the import reuses the ready item rather than downloading the Mux master again.
- Regression coverage includes terminal-state changes during upload/finalization, private-until-finalized visibility, and retry without re-uploading.
- CI on branch head `485f61be200a723a4e6135abdc9d6e65f57292ad`: **302 tests passed, 0 failed**; dependency audit found 0 vulnerabilities; syntax checks, migration validation through 0023, and Wrangler Worker dry-run passed.
- These are mocked R2/D1/provider tests. No live provider E2E, Stripe payment, remote migration, or deployment was performed.


## Settlement timestamp freeze verification — 2026-12-22

- The five-minute post-end grace period allows delayed Mux disconnect events to correct the billable end timestamp before settlement starts.
- The settlement claim atomically records `final_payment_attempted_at` together with the exact `started_at` and `ended_at` values used to calculate the charge. Mux disconnect and first-frame correction updates both require `final_payment_attempted_at IS NULL`, so once the claim wins the D1 race, those timestamps cannot change while Stripe creates or retries the final PaymentIntent.
- If a correction wins first, the settlement claim's exact timestamp predicates fail and no Stripe request is made. Added explicit regression coverage for a disconnect arriving after the claim; it may be recorded as provider telemetry but cannot revise the billable end.
- Stripe webhook handling already returns HTTP 503 with a retry hint when a PaymentIntent event arrives before its reference is persisted, so Stripe retries rather than losing an early success/processing event.


## Recording-import lease fencing — 2026-12-22

- Each scheduled recording-import attempt now passes its exact lease-expiration timestamp as a fencing token through the import and finalization path.
- The initial import read, media-item link, reservation completion, and final D1 batch all require the same active lease. A stale worker cannot mark the broadcast ended or publish the recording after a newer attempt has claimed it.
- Failure handling updates the retry state only when the original lease still matches. If ownership changed, the old worker exits without overwriting the successor's status or retry deadline.
- A stale upload failure no longer deletes the deterministic R2 object unless the worker still owns the lease, preventing an older worker from deleting a newer attempt's completed upload.
- Added regression tests for stale scheduler failure updates and import attempts whose lease has already been replaced.
- GitHub Actions run #731 on branch head `43bc90ef7c0ba87c702e2f3ae2371b36189113a1` passed: **305 tests passed, 0 failed**, dependency audit passed, syntax checks passed, migration validation through 0024 passed, and the Wrangler staging Worker dry-run passed. No live provider test, Stripe payment, remote migration apply, or deployment was performed.

## Settlement-attempt fencing — 2026-12-22

- The scheduler's `final_payment_attempted_at` timestamp is the settlement-attempt fencing token as well as the five-minute retry marker.
- Persisting a PaymentIntent reference now requires the exact timestamp claimed before the Stripe request. A late response from an older scheduler cannot persist state after a newer attempt has taken ownership.
- Stripe-request failure handling also compares the exact attempt timestamp before moving the retry marker. A stale failure can no longer move a newer attempt's retry time backwards and cause an overlapping retry.
- The stable per-broadcast Stripe idempotency key remains unchanged, so a request accepted by Stripe but timed out locally can be retried safely with the same amount and frozen start/end timestamps.
- Added regression coverage simulating a newer attempt taking ownership before an older request fails.
- GitHub Actions run #734 on code head `00818e6bb0e8acbb14599ecd2b72f2a6e2a6c7e1` passed: **306 tests passed, 0 failed**, dependency audit reported 0 vulnerabilities, JavaScript syntax checks passed, migration validation through 0024 passed, and the Wrangler staging Worker dry-run passed. No deployment or remote migration apply occurred.
## Unstarted-refund attempt fencing — 2026-12-22

- The unstarted $2.50 refund scheduler uses the claim's exact `updated_at` timestamp as its attempt token. Both refund-result persistence and failure/retry handling now require that timestamp to remain unchanged.
- A late response from an older refund request cannot overwrite a newer attempt's status, progress-event record, or retry timestamp. The refund-event insert is conditional on the same claim still owning the broadcast.
- The stable per-broadcast Stripe refund idempotency key remains in place for accepted-but-timed-out refund requests.
- Added regression coverage for an older refund failure arriving after a newer retry claim.
- GitHub Actions run #738 on code head `8bf913e4bc095f452224069f6e2ad13e402effc3` passed: **307 tests passed, 0 failed**, dependency audit reported 0 vulnerabilities, JavaScript syntax checks passed, migration validation through 0024 passed, and the Wrangler staging Worker dry-run passed. No deployment or remote migration apply occurred.
## Provisioning-failure shutdown and refund recovery — 2026-12-22

- Provider setup failures now persist any Mux live-stream ID, RealtimeKit meeting ID, and host participant ID before entering the shared provider-shutdown reconciler.
- The original $2.50 payment is no longer refunded directly from the provisioning request. The scheduler can refund only after Mux disable or RealtimeKit meeting-inactive confirmation, then waits the existing five-minute safety window.
- If a provisioning request loses its lease or discovers that another attempt has already changed the broadcast, it cleans only its own uncommitted provider resources and cannot refund the newer attempt.
- If provider shutdown cannot be confirmed, the broadcast remains failed with retryable shutdown state; the refund stays blocked until the scheduler confirms the stream is stopped.
- GitHub Actions run #748 on code head `14691454c69889a8d9f5499028ce6a3a0c027a41` passed: **309 tests passed, 0 failed**, dependency audit reported 0 vulnerabilities, syntax checks passed, migration validation through 0024 passed, and Wrangler staging Worker dry-run passed. No live provider E2E, payment, remote migration apply, or deployment occurred.
## Interrupted provisioning recovery — 2026-12-22

- The start route now checkpoints the Mux live-stream ID, RealtimeKit meeting ID, and host participant ID immediately after each provider resource is created, while the attempt still owns its provisioning lease.
- The deadline scheduler now detects expired provisioning leases with partial provider resources, atomically changes the broadcast to failed/retryable shutdown state, and sends those resources through the shared provider-stop reconciler.
- A recovery claim is conditional on the exact expired lease timestamp. If a newer start attempt owns the broadcast, recovery does not stop or refund that newer attempt.
- The existing refund scheduler remains gated on confirmed provider shutdown and the five-minute safety window. Expired leases without any provider resource remain eligible for a fresh start attempt after lease expiry.
- Added a regression test covering an interrupted attempt after Mux creation and before RealtimeKit creation.
- GitHub Actions run #753 on code head `38a3ca60e0023a7ba41d60183869415e9947d201` passed: **310 tests passed, 0 failed**, dependency audit reported 0 vulnerabilities, syntax checks passed, migration validation through 0024 passed, and Wrangler staging Worker dry-run passed. No deployment, remote migration apply, live provider E2E, or real payment was performed.
## Provider shutdown reconciliation for already-absent resources — 2026-12-22

- Mux live-input disable now treats provider HTTP 404 as confirmed stopped. A missing Mux live input cannot accept ingest, so retrying its disable forever would not improve safety.
- RealtimeKit meeting shutdown now treats provider HTTP 404 as confirmed inactive. A missing meeting cannot host participants or publish its RTMP output.
- This closes a recovery loop where a provider resource removed outside the Worker (or removed after a successful request whose response was lost) could otherwise remain marked pending forever and block the unstarted-payment refund queue.
- RealtimeKit host participant deletion already treated 404 as revoked; this makes meeting-level and Mux-level shutdown consistent. Authentication, authorization, timeout, and other non-404 errors still fail closed and remain retryable.
- Added adapter tests for both 404 cases. GitHub Actions run #758 on code head `49fc219e2be837d4887a77854100fd5404d54c49` passed: **312 tests passed, 0 failed**, dependency audit reported 0 vulnerabilities, syntax checks passed, migration validation through 0024 passed, and Wrangler staging Worker dry-run passed. No live provider E2E, payment, remote migration apply, or deployment occurred.
## Partial-resource retry guard — 2026-12-22

- A new host start claim now requires all persisted provider resource IDs (Mux live input, RealtimeKit meeting, and host participant) to be NULL. If a previous Worker crashed after checkpointing any resource, a later host retry cannot create a second resource or overwrite the ID needed for recovery.
- The host receives the existing preparation-in-progress response; the deadline scheduler owns the expired lease, transitions the broadcast to retryable failed shutdown state, and reconciles the persisted resource IDs.
- Regression test verifies a stale Mux resource plus an expired provisioning lease prevents any new provider API call.
- GitHub Actions run #761 on code head `858be1381391bd08c78be57b53b62ce75248e9e7` passed: **313 tests passed, 0 failed**, dependency audit reported 0 vulnerabilities, syntax checks passed, migration validation through 0024 passed, and Wrangler staging Worker dry-run passed. No deployment, remote migration apply, live provider E2E, or real payment occurred.
## Ambiguous Stripe timeout recovery regression coverage — 2026-12-22

- Added sequential retry tests for both the unstarted $2.50 refund and the final duration-balance PaymentIntent when the network connection drops after Stripe may already have accepted the request.
- The tests verify the five-minute retry gate and that the exact same per-broadcast Stripe idempotency key and amount are reused. This lets Stripe return the original refund/PaymentIntent instead of creating a second financial operation.
- Existing conditional D1 claims still fence concurrent scheduler instances, and settlement timestamp predicates continue to prevent a delayed provider webhook from changing the amount after the billing claim.
- GitHub Actions run #769 on code head `dc9f7472c13c685153c11e612eef42d80c4db227` passed: **316 tests passed, 0 failed**, dependency audit reported 0 vulnerabilities, syntax checks passed, migration validation through 0024 passed, and Wrangler Worker dry-run passed.
- No live Stripe payment/refund, real provider E2E, remote migration apply, or deployment was performed.
## Recording visibility reconciliation — 2026-12-22

- The recording-import scheduler now checks for broadcasts already marked `ended`/`ready` whose verified media item visibility differs from the broadcast's saved recording choice.
- It reuses the existing verified R2 object and calls the idempotent ready-item finalizer; it does not download the Mux master again. Visibility is only changed when the broadcast remains ended, its import state remains ready, and the linked media item is ready.
- This provides recovery if the D1 batch committed the broadcast/item readiness transition but the final visibility statement matched zero rows. Private remains the safe intermediate state; a failed reconciliation retries on the next scheduler pass.
- Added regression coverage for an ended public recording left private after interrupted finalization.
- GitHub Actions run #769 on code head `dc9f7472c13c685153c11e612eef42d80c4db227` passed: **316 tests passed, 0 failed**, dependency audit reported 0 vulnerabilities, syntax checks passed, migration validation through 0024 passed, and Wrangler staging Worker dry-run passed. No deployment, remote migration apply, live provider E2E, or real payment occurred.
## Concurrent recording-import and Stripe timeout regression coverage — 2026-12-22

- Added sequential retry tests for both the unstarted $2.50 refund and the final duration-balance PaymentIntent when the connection drops after Stripe may already have accepted the request. Both retries reuse the exact per-broadcast Stripe idempotency key and amount after the five-minute retry gate.
- Added a shared-state two-scheduler test for recording imports: both workers may read the same pending archive, but only one conditional D1 lease claim succeeds. The loser exits without importing or overwriting the winner's lease.
- GitHub Actions run #772 on code head `e927aab9686201e7e1d43483fda2db7dce43bbb3` passed: **317 tests passed, 0 failed**, dependency audit reported 0 vulnerabilities, syntax checks passed, migration validation through 0024 passed, and Wrangler Worker dry-run passed.
- No live Stripe payment/refund, real provider E2E, remote D1 migration apply, or deployment was performed.
## Scheduler recovery guard follow-up — 2026-12-22

- Recording-import failure handling now updates `recording_import_status` only while the broadcast is still `ending` and the exact import lease remains current. A late failure from a worker cannot write `failed` after the broadcast has become terminal; it reports lease loss instead.
- Final-balance settlement retains its compare-and-set claim on the exact start/end timestamps and the five-minute retry marker. Added a two-scheduler regression test proving only one worker reaches Stripe and stores the final PaymentIntent for a broadcast.
- GitHub Actions run #787 on code head `bb3c2bc27a17e58a0bed9a8406c70cc3eb58b54a` passed: **321 tests passed, 0 failed**, dependency audit reported 0 vulnerabilities, syntax checks passed, migration validation through 0024 passed, and Wrangler Worker dry-run passed.
- No real Stripe payment/refund, live provider E2E, remote D1 migration, or deployment occurred.
## RealtimeKit revocation recovery — 2026-12-22

- If a Worker stops after the RealtimeKit meeting is confirmed `INACTIVE` but before the separate host-revocation status is persisted, the next scheduler pass now treats the persisted meeting-shutdown success as proof that all meeting participant tokens are invalidated and repairs the host-revocation status to `succeeded`.
- Added regression coverage for this interrupted-write state. It verifies no unnecessary provider request is made and the status is reconciled from the already-persisted shutdown confirmation.
- GitHub Actions run #790 on code head `d72e07701b2ab3900a4ebb5f30ea03e40ea257e8` passed: **322 tests passed, 0 failed**, dependency audit reported 0 vulnerabilities, syntax checks passed, migration validation through 0024 passed, and Wrangler Worker dry-run passed.
- No live provider E2E, real Stripe payment/refund, remote D1 migration, or deployment occurred.
## Ended-but-still-cleaning shutdown recovery — 2026-12-22

- `enforceLivestreamDeadlines()` now continues selecting `ending` broadcasts when any provider shutdown or host-token revocation status remains pending, even after `ended_at` has been persisted. This prevents cleanup from becoming stranded between the Mux end webhook and recording-import completion.
- Combined with the prior reconciliation change, a persisted RealtimeKit `INACTIVE` confirmation also repairs a pending host-revocation status after an interrupted Worker execution.
- Added regression coverage for an `ending` broadcast with a populated `ended_at` and pending host revocation.
- GitHub Actions run #794 on code head `13eff82eb95bdc58194119c261fb6adc694d9c72` passed: **323 tests passed, 0 failed**, dependency audit reported 0 vulnerabilities, syntax checks passed, migration validation through 0024 passed, and Wrangler Worker dry-run passed.
- No live provider E2E, real Stripe payment/refund, remote D1 migration, or deployment occurred.
## Pending cleanup after end-time persistence — 2026-12-22

- The shutdown scheduler's `ending` predicate now includes broadcasts whose `ended_at` is already set when any provider shutdown or host revocation flag is still pending. The scheduler can therefore recover a partial shutdown after the Mux end webhook, while recording import is still in progress.
- The test also verifies that a confirmed RealtimeKit shutdown reconciles the host-revocation flag without repeating provider calls.
- GitHub Actions run #794 on code head `13eff82eb95bdc58194119c261fb6adc694d9c72` passed: **323 tests passed, 0 failed**, 0 dependency vulnerabilities; syntax, migration-through-0024 validation, and Wrangler Worker dry-run all passed.
## Admin reconciliation visibility and notification-state correctness — 2026-12-22

- The Admin livestream review queue now includes unresolved provider shutdown, host-token revocation, recording-import, and Mux source-cleanup states in addition to payment/refund issues. Each row exposes the relevant provider states, recording-import attempt/error/lease information, Stripe PaymentIntent references, and the last final-payment attempt timestamp. This is read-only visibility; it does not create an automatic payment or refund action.
- The Admin dashboard JavaScript had an orphaned duplicate handler/template fragment after its main `loadAdminPanel()` function. It has been removed, and CI now runs `node --check public/admin.js` plus `node --check tests/security.test.js` so the Admin asset cannot silently ship with a syntax error.
- Stripe webhook notification deduplication now captures the payment's prior status before the D1 batch mutates it. A post-batch read still confirms the committed status before sending, preventing duplicate/incorrect email decisions with mutable D1 adapters and across webhook races.
- GitHub Actions run #811 on code head `07a667af9da0457a1fd4a04019307c1c629cad06` passed: **325 tests passed, 0 failed**, dependency audit reported 0 vulnerabilities, all JavaScript syntax checks passed (including Admin), migration validation through 0024 passed, and Wrangler Worker dry-run passed.
- No live provider E2E, real Stripe payment/refund, remote D1 migration, or deployment occurred.
## Early Stripe refund webhook ordering — 2026-12-22

- A `charge.refunded` webhook can arrive before the Worker has persisted the corresponding PaymentIntent reference. Previously, an unknown reference was acknowledged as unrelated, which could lose a legitimate refund event if Stripe delivered it before the PaymentIntent success event.
- When no broadcast matches the charge's PaymentIntent ID, the webhook now retrieves that PaymentIntent from Stripe, verifies its USD amount/customer and Weekday Farbrengen metadata (`broadcast_id`, `account_id`, `payment_stage`), then checks the corresponding D1 broadcast. If the correct reference is not yet persisted, it returns HTTP 503 with `Retry-After: 30` so Stripe retries; unrelated or stale PaymentIntents remain ignored.
- Added regression coverage for an early full-refund event arriving before the initial PaymentIntent reference is saved. The test verifies metadata lookup and retry without writing a false refund state.
- GitHub Actions run #822 on code head `3210a3d8adb1e9462f50075fc3d0f0e11d7a6e6a` passed: **326 tests passed, 0 failed**, dependency audit reported 0 vulnerabilities, syntax checks passed, migration validation through 0024 passed, and Wrangler Worker dry-run passed.
- No live Stripe API call, payment/refund, provider E2E, remote D1 migration, or deployment occurred.

## Scheduled broadcast implementation — 2026-12-22

- Added optional `scheduled_start_at` (migration 0028), validated from 15 minutes to 30 days in the future.
- Host setup displays a live countdown and the server independently rejects early preparation. The host still manually opens the studio and joins the RealtimeKit meeting; the site does not auto-enable camera or microphone.
- Scheduled draft expiry is two hours after its selected start time. Existing expiry/refund scheduler logic remains responsible for unstarted paid drafts.
- Public listing returns a separate Upcoming collection only for public broadcasts whose initial Stripe payment is confirmed and whose circle remains active. Private events are never included.
- Automated tests cover schedule validation, the early-start server gate, and the new migration. Real provider/payment testing remains a later staging gate.


## Paid extensions while live

The selected maximum duration (6 hours by default, up to 12 hours when selected before the broadcast) is the hard ceiling. The initial $2.50 payment covers the first 30 minutes only. A host may purchase another 30 minutes for $2.50 while the broadcast is live and before the current paid-through deadline, but only while the extension remains within the selected ceiling. Each increment is a separate on-session Stripe card PaymentIntent. A pending extension is resumable and blocks a second concurrent extension. The hard deadline advances only after Stripe confirms the extension payment; the selected maximum and maximum authorized charge do not increase. Stripe webhook processing and the host confirmation route share an idempotent application path. Paid extension amounts are credited against the final duration settlement so they are not charged twice. Any prepaid extension interval not reached by the final billable half-hour is refunded as an actual Stripe refund (not retained as an account credit). If the previous deadline is reached before a confirmed extension can be applied, the extension payment is also refunded and recorded separately for financial reporting.

## Current Production reconciliation — December 31, 2026

This section supersedes older release-state statements above where they conflict.

- PR [#246](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/246) merged as `d8519c676c92396cc6ad2bf6c1669a4ccf565bea` and deployed to Production. It added paid 30-minute extensions with a selected hard duration ceiling, idempotent extension-payment application, final settlement/refund reconciliation, hosted-storage checkout recovery and subscription event-order safeguards, owner media lifecycle controls, and more accurate scheduled-job outcome reporting.
- PR [#247](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/247) merged as `16afc60b6f615842ea4075f5987d537175cd0c9d` and deployed to Production. It added up to three D1 persistence attempts for newly created hosted-upload and archive multipart IDs, with regression tests for transient checkpoint failures.
- Production deployment run [#52983916476](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52983916476), post-merge Security run [#52983916415](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52983916415), and CodeQL run [#52983916735](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52983916735) succeeded. These are implementation and CI results, not live provider acceptance.
- Current Production hosted uploads are enabled, but private upload/resume/cancel/quota/isolation/download/playback/archive acceptance remains outstanding. Hosted-storage billing remains disabled. Livestream checkout/provider startup remain fail-closed while `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` is unset.
- Actual RealtimeKit-to-Mux RTMP interoperability, ingest/playback, reconnect, deadline shutdown, provider cleanup, recording import, and supported-device acceptance remain outstanding. Do not set the external RTMP confirmation flag based on configuration presence or CI.
- Multipart recovery limitation: if all D1 checkpoint retries and R2 abort fail, the multipart ID cannot be enumerated or rediscovered through the current Worker R2 binding API. The reservation and related state remain fail-closed; automatic orphan multipart cleanup is not guaranteed.
- No Staging, live Stripe charge/refund, synthetic Production Live webhook, destructive R2 operation, or real-customer data mutation was used. The evidence-based hosted-media/livestream estimate remains approximately 65%; do not increase it on code/deployment evidence alone.

