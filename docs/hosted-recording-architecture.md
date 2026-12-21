# Hosted Recording & Media Storage — Architecture Decision

**Status:** Proposed architecture for review; this document has not created a bucket, account, payment integration, or production data.

## 1. Product boundaries

Weekday Farbrengen has two distinct modes:

1. **Browser-only (live):** microphone/camera recording stays in the browser, is downloaded to the user's device, and is never sent to the service.
2. **Hosted library (future):** an authenticated user explicitly uploads a recording to a private library. The upload screen must clearly explain that Weekday Farbrengen stores the file and authorized site operators can access it for support, security, and administration. It is not end-to-end private from the site owner.

Never silently move a browser-only recording into hosted storage. The user must choose Hosted Library and initiate each upload.

## 2. Recommended Cloudflare architecture

- **Cloudflare Worker:** same-origin API, session validation, quota enforcement, upload authorization, playback authorization, billing webhook validation, and audit events.
- **Cloudflare D1:** accounts, sessions, storage grants, media metadata, quota reservations, upload state, billing state, archive state, and audit records. Never store media bytes in D1.
- **Cloudflare R2 private bucket:** original media objects and verified archive copies. Keep the bucket private; do not enable public bucket access or expose R2 credentials in browser code.
- **Browser:** uploads directly to R2 using short-lived, object-specific signed URLs issued only after server-side authorization. The browser never receives bucket credentials.
- **Delivery:** private media is accessed through short-lived authorized download/playback URLs or a Worker-mediated range request. Public media is served only after explicit public visibility and a separate publication step. Private objects must never become public merely because a URL is known.

This avoids proxying large media files through the Worker and keeps authorization and quota decisions server-side.

## 3. Account and access model

- Passwordless email sign-in using one-time, short-lived, single-use links/codes; store only hashed session and verification tokens.
- Sessions are revocable, expire, use secure HttpOnly SameSite cookies, and are protected against CSRF on state-changing requests.
- Each media item belongs to one account. Every read, write, list, rename, delete, share, and download operation checks account ownership or an explicitly granted admin permission.
- Admin access is logged and disclosed in the upload/privacy notice. Admins can investigate abuse and support requests but should not browse recordings casually.
- Do not use public account IDs as authorization. Use random opaque identifiers and enforce ownership on every request.

## 4. Storage allowance and quota invariants

- Every new eligible account receives **2 GiB of included storage permanently**, not a seven-day trial.
- Additional capacity is granted only after explicit admin approval. Each approved increment is 2 GiB and is recorded as a separate grant with actor, timestamp, reason, and optional expiry.
- Effective quota = included 2 GiB + active approved increments. Never infer quota from payment status alone.
- Count committed object bytes plus active upload reservations against quota. Reserve the declared maximum before issuing upload credentials to prevent parallel uploads from exceeding quota.
- Reject an upload before it begins if the reservation would exceed the account's effective quota. Do not accept partial over-quota uploads.
- On completion, verify object existence, actual size, allowed media type, and checksum before converting the reservation into committed usage. Release failed/expired reservations.
- Reconcile D1 totals against R2 object inventory periodically. Alert on mismatches; never automatically raise a quota because inventory data is uncertain.
- When full, block new uploads and explain usage, quota, and the request-more-storage path. Existing downloads and deletion remain available.

## 5. Upload protocol and media safety

1. Authenticated client requests an upload intent with filename, expected size, and declared media type.
2. Worker validates size, extension/MIME allowlist, account status, quota, and rate limits; creates a random object key and quota reservation.
3. Worker returns a short-lived signed upload URL scoped to that exact object and operation.
4. Browser uploads directly to the private R2 bucket. Large files use multipart upload with bounded part size/count and a short expiry.
5. Browser calls completion. Worker verifies object metadata and checksum before marking the item ready.
6. Incomplete multipart uploads and stale reservations are cleaned up by scheduled maintenance.

Never trust filename, extension, client-reported size, or client checksum alone. Generate object keys server-side; sanitize display names; do not execute or render uploaded files as HTML. Use Content-Disposition: attachment for downloads and a strict media MIME allowlist. Set upload size limits and per-account/IP rate limits.

Initial supported formats should be limited to common audio/video containers and codecs verified in current Chrome/Android and desktop browsers. Store original quality; do not transcode or generate multiple derivatives in the first hosted release. The UI should show that browser/device compatibility varies.

## 6. Library, visibility, and downloads

- Private is the default visibility for every upload.
- Library lists metadata and state; media is not publicly enumerable.
- Playback/download requires a fresh authorization check and short-lived access.
- Public sharing is an explicit per-item action with a clear warning. A public item receives an unguessable public identifier; it must not expose the account email, private library, or other items.
- Public view counts are aggregate counters, rate-limited and deduplicated reasonably; do not expose viewer identity.
- The user can revoke public access, delete an item, and download the original. Deletion is pending until object deletion is confirmed, then metadata is finalized.
- Do not promise editing, automatic transcription, multi-track mixing, or live streaming as part of the first hosted release.

## 7. Billing and margin

- Keep billing behind a provider adapter; do not bind the media data model to a payment vendor.
- A subscription/payment provider must support signed webhooks, customer portal/cancellation, payment status, and idempotent event handling.
- Before enabling auto-charge, obtain clear affirmative consent describing amount/frequency and how to cancel. Store consent version, timestamp, account, and payment-provider reference; never store card details.
- Apply the requested **10% gross margin** to initial and recurring hosting costs. Pricing calculation must use customer price = attributable cost / 0.90 (not cost × 1.10, which is only a 10% markup). Show the final recurring amount before consent. Recalculate only through a disclosed price-change process.
- Failed payment blocks new uploads and paid capacity increases. Existing downloads remain available during the grace period. Do not delete data because a webhook is delayed or missing; reconcile provider status before lifecycle actions.
- Billing webhooks are signature-verified, idempotent, replay-safe, and logged without storing payment secrets.

## 8. Cancellation and 90-day grace lifecycle

Cancellation stops future recurring billing according to disclosed billing terms and starts a 90-day grace period with notice to the account owner. It does not immediately delete files.

| Day | Required action |
|---|---|
| Cancellation | Mark account as cancelled/grace; stop new uploads and paid capacity changes; retain downloads; send confirmation and clear deadline. |
| Day 88 | Create a full-quality archive copy of all retained hosted media; record per-object source/destination keys, sizes, and checksums. |
| Day 89 | Independently verify archive object existence, size, and checksum. Any mismatch or incomplete copy blocks deletion and raises an urgent admin alert. |
| Day 90 | Delete active copies only if every required archive object is verified and the account has received the stated notices. Otherwise keep active data, block deletion, and alert an admin. |

The archive is not a loophole for indefinite hidden retention. Its retention period, cost, access, and eventual deletion must be disclosed and specified before launch. Restoration must be possible and tested. A lifecycle job must be idempotent and safe to rerun; no single failed object may cause the only remaining copy to be deleted.

## 9. D1 entities (logical model)

- media_accounts: owner, status, created/updated timestamps.
- media_sessions: hashed session token, expiry, revocation.
- storage_grants: account, bytes, source (included/admin/payment), approver, reason, active dates.
- media_items: account, opaque ID, object key, display filename, MIME, size, checksum, visibility, lifecycle status, timestamps.
- upload_reservations: account, media item, reserved bytes, expiry, multipart upload reference, state.
- billing_customers: provider/customer references and account mapping (no card data).
- billing_subscriptions: provider subscription reference, status, period, cancellation/grace dates.
- billing_events: provider event ID unique constraint, event type, processed timestamp, safe diagnostic metadata.
- archive_jobs and archive_objects: run state, source/destination keys, checksums, verification status, error code.
- media_audit_log: actor, action, target, timestamp, outcome, minimal metadata.

Add foreign keys and indexes for account/status/expiry lookups. Use migrations only after schema and Worker code are reviewed together. Do not create unused production tables early.

## 10. Operational safeguards

- R2 bucket versioning/retention settings and backup/restore strategy must be chosen before production uploads.
- Scheduled jobs: expire upload reservations and multipart sessions; reconcile usage; notify approaching quota; retry archive/verification safely; process lifecycle only when all guards pass.
- Alert on unexpected storage growth, repeated upload failures, quota mismatches, public/private access anomalies, webhook signature failures, archive failures, and failed deletion.
- Keep logs free of signed URLs, session tokens, raw email verification tokens, media contents, and payment secrets.
- Security monitoring agent must review dependency/security alerts and operational health daily or weekly, with immediate alerts for critical issues. It may investigate and recommend fixes but must not deploy, change access controls, or delete media without explicit approval.

## 11. Implementation sequence

1. Finalize and test this architecture; confirm bucket region/data residency and archive retention/cost.
2. Provision a private R2 bucket and non-production test environment; verify signed URL scope, CORS, range requests, and object deletion.
3. Implement schema, passwordless auth, account ownership, and admin audit trail.
4. Implement upload intents, quota reservations, multipart completion, reconciliation, and cleanup.
5. Implement private library/playback/download and explicit public sharing.
6. Add admin-approved 2 GiB grants and quota UX.
7. Add billing provider adapter, pricing, consent, webhook reconciliation, and payment failure handling.
8. Add cancellation notices, 90-day grace, Day 88/89/90 archive lifecycle, and restore/delete drills.
9. Add monitoring agent and operational runbooks.
10. Only then enable hosted mode for real users.

## 12. Explicit launch blockers

Hosted mode must not launch until all of the following pass: account isolation tests; signed URL expiry/scope tests; over-quota and parallel upload tests; incomplete multipart cleanup; private/public access tests; upload type/size validation; payment webhook replay tests; cancellation and failed-payment tests; Day 88–90 archive/restore drills; data export/deletion tests; and a security review of admin access and privacy copy.

## 13. Live streaming — Cloudflare Stream WebRTC + R2 recording (research-confirmed design)

**Status:** Recommended architecture, not implemented or deployed. No Cloudflare live input, API token, Worker secret, or live-stream configuration has been created.

### Live delivery

- Use Cloudflare Stream Live WebRTC, not the RTMP/SRT live-input mode.
- Create one Cloudflare Stream Live Input for each broadcast (or a securely managed reusable input if later justified).
- The host broadcasts directly from the Weekday Farbrengen page using browser camera/microphone capture and WHIP.
- Viewers watch from the Weekday Farbrengen page using WHEP.
- Keep the WHIP publish URL secret. It is a broadcast credential and must be issued only to the authorized host; never place it in public HTML, logs, or viewer-facing API responses.
- The Worker should authorize host access, create/manage the live input through a narrowly scoped Cloudflare API token, and provide only the authorized host's publish credential and the viewer playback endpoint.
- Cloudflare Stream WebRTC currently supports browser-native broadcasting and playback, sub-second latency, and thousands of concurrent viewers.

### Recording and permanent storage

- Cloudflare Stream WebRTC does not currently support recording. This is intentional for this architecture and means it consumes no Cloudflare Stream stored-video minutes.
- The host's browser must capture the same camera/microphone stream with the browser MediaRecorder API while simultaneously publishing its tracks to Cloudflare using WHIP.
- The recording must be explicitly identified as a hosted recording before capture begins; it is not the browser-only/no-upload mode.
- After the host ends the broadcast, the browser uploads the recording to the existing private R2 hosted-media flow. The R2 object remains private and account-scoped.
- The current hosted-media upload implementation on this branch is limited to 100 MiB per file. A practical farbrengen recording can exceed that. Do not enable live recording until multipart/large-file R2 upload is implemented and tested, including interrupted-upload recovery, checksum verification, quota reservations, cleanup of abandoned multipart uploads, and mobile-browser behavior.
- A browser-based recording is dependent on the host's browser/device remaining alive and the page remaining active. The UI must warn the host not to close the page, switch apps, lock the device, or allow the browser to be suspended until recording/upload completes. A final recording must not be marked saved until R2 verification succeeds.
- Keep a recoverable local copy or offer an explicit download if the R2 upload fails. Never silently discard the local recording after a failed upload.

### Billing and known WebRTC limitations

- Cloudflare Stream WebRTC delivery is billed at $1 per 1,000 viewer-minutes. Ingest is free.
- WebRTC live broadcasts are not recorded by Stream and therefore consume zero Stream stored-video minutes.
- R2 is the permanent recording store; R2 storage and operation pricing applies separately. R2 internet egress is free.
- Current Stream WebRTC limitations documented by Cloudflare: no live HLS/DASH playback or fallback, no recording, no simulcasting, no broadcast/player experience metrics, and no built-in live viewer counts.
- Because there is no HLS/DASH fallback, test supported browsers and networks (especially Android Chrome and iOS Safari) before release. Plan for a clear offline/reconnecting state.
- If public live viewer counts are required, implement independent application-level presence/counting with privacy and abuse safeguards, or omit the count for the first release.

### Implementation and verification gates

1. Add the live-broadcast data model and authenticated host/admin lifecycle endpoints; store Cloudflare input identifiers and safe metadata only, never publish credentials in D1 logs or client bundles.
2. Add a host page that captures media once, publishes via WHIP, and records simultaneously with MediaRecorder.
3. Add a viewer page using WHEP, with connection/offline/reconnect states and no exposed host publish URL.
4. Implement R2 multipart upload for large recordings with bounded parts, short-lived scoped credentials, server-side completion verification, checksum/size validation, quota reservation, abort/expiry cleanup, and resumability.
5. Do not mark the hosted recording ready until the R2 object is verified and the library metadata is committed.
6. Test real host and viewer devices, host disconnect/reconnect behavior, browser tab/background/screen-lock behavior, upload interruption/retry, quota exhaustion, and account isolation in Preview.
7. Confirm current Cloudflare WebRTC billing and R2 rates before launch. No production live input or deployment without explicit approval.
