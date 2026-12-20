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
