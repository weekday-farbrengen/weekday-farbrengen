# Hosted Recording & Media Storage — Architecture Decision

**Status (reconciled 2026-12-23):** This document records the intended architecture and current implementation boundaries. Hosted-media account, library, quota, multipart upload, recovery, cancellation, public view-count, YouTube-publishing, hosted-storage subscription billing, and protected 90-day archive lifecycle code has been merged and deployed. PR #49 added the separate hosted-storage subscription system and archive lifecycle. This does **not** mean hosted uploads, hosted-storage billing, or YouTube publishing are enabled in Production. Production `MEDIA_UPLOADS_ENABLED` remains off; Google credentials/channel connection are absent; real Cloudflare, payment, provider, and device acceptance tests remain outstanding.

### Current implementation snapshot

- Account-scoped hosted-media library and passwordless access flow are implemented in code.
- Accounts that are not on a paid hosted-storage plan receive an included 2 GB allowance (2,000,000,000 bytes). Approved additions are separate 2 GB grants. If an account subscribes to paid hosted storage, its monthly charge covers the **entire allocated storage amount starting with the first 2 GB**; the first 2 GB is not free within a paid plan. Account quota is separate from the per-file upload ceiling.
- Hosted-storage billing is implemented separately from livestream billing: its own customer/subscription, price configuration, consent, webhook-idempotency, payment-failure, cancellation, and archive records. The code requires a dedicated monthly Stripe Price, webhook signing secret, and restricted Billing Portal configuration; these have not been configured, and no hosted-storage charge has been activated.
- Cancellation enters a fail-closed pending state, pauses new uploads, and starts the 90-day grace only after Stripe confirms cancellation. Day 88–90 archive copying, streaming SHA-256 verification, and guarded active-copy removal are implemented, but real R2 archive/restore/delete drills and the final archive-retention policy remain outstanding.
- Multipart uploads support files up to 10 GB (decimal), using bounded 32 MiB parts and a maximum of 299 parts. The full selected file size is checked and reserved against available account storage before multipart creation; over-quota uploads are blocked before they start.
- Upload integrity uses server-verified per-part SHA-256 manifests. Completion does not trust client-supplied ETags as proof of content integrity.
- Interrupted uploads can be recovered and resumed using verified saved-part hashes. Cancellation is durable and race-safe; a cancellation reservation continues counting against quota until R2 cleanup is confirmed.
- Public recording views are counted with privacy-conscious deduplication; viewer identity/IP is not stored as the view-count key.
- YouTube publishing code is merged, but remains disabled pending Google OAuth setup and non-production end-to-end testing.
- Hosted uploads remain disabled in Production. Do not change that setting without separate explicit approval.

**Evidence boundary:** CI and code review establish implementation behavior covered by automated tests. They do not establish Cloudflare CPU/memory capacity, real R2 behavior, payment/webhook delivery, mobile browser compatibility, or provider interoperability.

## 1. Product boundaries

Weekday Farbrengen has two distinct modes:

1. **Browser-only (live):** microphone/camera recording stays in the browser, is downloaded to the user's device, and is never sent to the service.
2. **Hosted library:** an authenticated user explicitly uploads a recording to a private library. The upload screen must clearly explain that Weekday Farbrengen stores the file and authorized site operators can access it for support, security, and administration. It is not end-to-end private from the site owner. The implementation exists, but Production hosted uploads remain disabled until release gates pass and the owner separately approves enabling them.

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

- Every new eligible account receives **2 GB (2,000,000,000 bytes) of included storage** while not subscribed to a paid hosted-storage plan; this is not a seven-day trial.
- Additional capacity is granted only after explicit admin approval. Each approved increment is 2 GB (2,000,000,000 bytes) and is recorded as a separate grant with actor, timestamp, reason, and optional expiry.
- Effective quota = included 2,000,000,000 bytes + active approved increments. Never infer quota from payment status alone.
- **Paid-plan pricing rule:** when an account subscribes to paid hosted storage, charge monthly for its full allocated quota, including the initial 2 GB. Do not price the subscription as only the incremental storage above the first 2 GB. The account's total approved allocation determines the billable storage tier; disclose the total monthly price before affirmative auto-charge consent.
- Count committed object bytes plus active upload reservations against quota. Reserve the declared maximum before issuing upload credentials to prevent parallel uploads from exceeding quota.
- Reject an upload before it begins if the reservation would exceed the account's effective quota. Do not accept partial over-quota uploads.
- On completion, verify object existence, actual size, allowed media type, and checksum before converting the reservation into committed usage. Release failed/expired reservations.
- Reconcile D1 totals against R2 object inventory periodically. Alert on mismatches; never automatically raise a quota because inventory data is uncertain.
- When full, block new uploads and explain usage, quota, and the request-more-storage path. Existing downloads and deletion remain available.

## 5. Upload protocol and media safety

### Implemented code path

1. The authenticated client selects a file. The UI refreshes available account storage and calculates the selected file's full size against the remaining quota before enabling upload.
2. The Worker independently rechecks the account's effective quota and reserves the **entire declared file size** before creating the R2 multipart upload. Parallel uploads therefore cannot each spend the same remaining capacity.
3. The upload uses bounded 32 MiB parts, with a maximum of 299 parts and a 10 GB (decimal) per-file ceiling. The account's storage allocation is independent of this per-file ceiling; a file must still fit within that account's remaining quota.
4. Per-part SHA-256 values are verified server-side and persisted in the upload manifest. Completion uses the verified manifest rather than trusting client-supplied ETags alone.
5. Interrupted uploads can be recovered and resumed after saved parts are checked against their recorded hashes.
6. Cancellation is durable and race-safe. A reservation remains counted against quota while R2 multipart abort/object cleanup is pending; it is released only after cleanup is confirmed.
7. Failed/expired multipart sessions and stale reservations are subject to scheduled cleanup and reconciliation.

### Security invariants

Never trust filename, extension, client-reported size, or client checksum alone. Generate object keys server-side; sanitize display names; do not execute or render uploaded files as HTML. Use Content-Disposition: attachment for downloads and a strict media MIME allowlist. Enforce account ownership, upload size limits, rate limits, and quota on the server for every relevant operation.

The 10 GB capability is an implementation target supported by bounded multipart code, not a claim that every browser/device/network can complete a 10 GB upload. Actual Cloudflare CPU/memory behavior, R2 limits, transfer reliability, and Android/iPhone/desktop compatibility remain unverified until the separately authorized acceptance tests.

Initial supported formats should be limited to common audio/video containers and codecs verified in current Chrome/Android and desktop browsers. Store original quality; do not transcode or generate multiple derivatives in the first hosted release. The UI should show that browser/device compatibility varies.

## 6. Library, visibility, and downloads

- Private is the default visibility for every upload.
- Library lists metadata and state; media is not publicly enumerable.
- Playback/download requires a fresh authorization check and short-lived access.
- Public sharing is an explicit per-item action with a clear warning. A public item receives an unguessable public identifier; it must not expose the account email, private library, or other items.
- Public view counts are aggregate counters with cookie-based deduplication; do not store IP addresses or expose viewer identity. The implementation counts successful public video GETs and avoids inflating counts from repeated refresh/Range requests.
- The user can revoke public access, delete an item, and download the original. Deletion is pending until object deletion is confirmed, then metadata is finalized.
- Do not promise editing, automatic transcription, multi-track mixing, or live streaming as part of the first hosted release.

## 7. Billing and margin

- Keep billing behind a provider adapter; do not bind the media data model to a payment vendor.
- A subscription/payment provider must support signed webhooks, customer portal/cancellation, payment status, and idempotent event handling.
- Before enabling auto-charge, obtain clear affirmative consent describing amount/frequency and how to cancel. Store consent version, timestamp, account, and payment-provider reference; never store card details.
- Apply the requested **10% gross margin** to initial and recurring hosting costs. Pricing calculation must use customer price = attributable cost / 0.90 (not cost × 1.10, which is only a 10% markup). For paid hosted storage, the recurring price applies to the full allocated quota, beginning with the first 2 GB; no portion of the paid allocation is free. Show the final recurring amount and the full quota included before consent. Recalculate only through a disclosed price-change process.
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

## 11. Implementation sequence and current state

1. **Architecture and security boundaries — documented; operational acceptance pending.** Confirm bucket region/data residency, R2 retention/versioning, and archive retention/cost before launch.
2. **Private R2 environment and real storage verification — pending.** Signed-scope/CORS/range/delete behavior and Cloudflare resource limits still require authorized non-production testing.
3. **Schema, passwordless auth, account ownership, and audit trail — implementation merged; real account-isolation acceptance remains pending.**
4. **Upload intents, full-size quota reservations, multipart completion, checksums, recovery, cancellation, and cleanup — implementation merged; real R2/large-file/mobile acceptance remains pending.**
5. **Private library/playback/download and explicit public sharing — implementation merged; browser and account-isolation acceptance remains pending.**
6. **Admin-approved 2 GB grants and quota UX — implementation merged; real quota/reconciliation acceptance remains pending.**
7. **Billing — hosted-storage subscription code is implemented and deployed separately from livestream billing in PR #49.** Stripe Price ID, webhook secret, and dedicated restricted Billing Portal configuration are not set up; no test payments or webhook deliveries have been performed.
8. **Cancellation notices and 90-day grace / Day 88–90 archive lifecycle — code implemented and deployed in PR #49; operational acceptance remains outstanding.** Complete R2 archive/restore/delete drills and set the archive retention policy before enabling.
9. **Monitoring and operational runbooks — partial; maintain the separate operations/environment inventory and complete alerting/reconciliation procedures.**
10. **Production hosted mode — disabled.** Do not enable without passing all release gates and receiving explicit approval.

## 12. Explicit launch blockers

Hosted mode must not launch until all of the following pass in an authorized non-production environment: account isolation; signed URL expiry/scope; over-quota and parallel-upload behavior; R2 multipart cleanup and cancellation; private/public access; upload type and size validation; large-file CPU/memory and transfer behavior; payment webhook signature/replay/idempotency and failure handling; Day 88–90 archive/restore drills; data export/deletion; and security review of admin access and privacy copy. Android, iPhone, and desktop browser coverage is also required. Automated CI passing is not a substitute for these tests.

## 13. Live streaming — Cloudflare Stream WebRTC + R2 recording (research-confirmed design)

**Status:** Research alternative only; this Cloudflare Stream design was not selected or implemented. The current preferred live-streaming candidate is Section 15 (RealtimeKit → Mux → R2). Do not mistake this alternative's design description for a deployed Cloudflare Stream configuration.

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
- The hosted-media multipart implementation now supports files up to 10 GB (decimal), with full-size quota reservation, bounded parts, SHA-256 manifest verification, resumable recovery, and safe cancellation. Real R2 and mobile-browser acceptance remains outstanding. Do not enable hosted recording for Production until those tests pass and explicit approval is given.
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

## 14. Alternative live delivery research — MediaMTX relay + Mux

**Status:** Feasibility research only. No MediaMTX server, Mux account, API key, Worker secret, DNS record, or live-stream integration has been created. This is an alternative to the Cloudflare Stream WebRTC delivery design in Section 13; the two are not deployed together.

### Proposed data path

- The host remains on the Weekday Farbrengen page. The browser captures camera/microphone and publishes using WebRTC to a dedicated MediaMTX relay server.
- MediaMTX exposes the incoming stream locally over RTSP. A server-side FFmpeg process reads that stream and pushes RTMP/RTMPS to Mux's ingest endpoint.
- Mux delivers adaptive HLS playback to viewers embedded on the Weekday Farbrengen viewer page.
- In parallel, the host browser records locally using MediaRecorder and uploads the finished recording to the existing private R2 hosted-media library. Mux must not be treated as the permanent library of record.
- The Weekday Farbrengen Worker remains responsible for account/session authorization, broadcast lifecycle, short-lived relay publish authorization, signed Mux viewer playback tokens, and R2 upload authorization. It does not carry media packets.

MediaMTX documents browser WebRTC publishing and RTSP reading; FFmpeg documents RTSP input and RTMP output. Mux documents RTMP/RTMPS ingest and HLS playback. Mux does not accept direct WebRTC ingest. This makes the relay chain technically feasible using supported protocols, but a complete browser-to-Mux end-to-end test has not been performed.

### Relay requirements and risks

- MediaMTX + FFmpeg require a continuously available server process with public WebRTC connectivity. This is a separate VPS/compute service, not a Cloudflare Worker. Cloudflare Worker routes should not be used as the media relay.
- The browser publisher should negotiate H.264 video where supported. MediaMTX WebRTC supports H.264 and Opus; Mux's recommended RTMP input is H.264 video + AAC audio. FFmpeg will likely need to transcode Opus audio to AAC. If the browser negotiates VP8 instead of H.264, FFmpeg must also transcode video to H.264, increasing CPU requirements and risk.
- Target initial output: 720p, 30 fps, H.264 Main, AAC audio, 2-second keyframes, around 3.5 Mbps video bitrate. Validate actual Android Chrome codec negotiation, audio synchronization, CPU use, reconnects, and stream stability before adopting this profile.
- A TURN relay may be needed for restrictive mobile/carrier/firewall networks. Its traffic and availability are additional costs/operational responsibilities.
- Use MediaMTX external HTTP/JWT authentication for publish authorization. The Worker should issue a short-lived, broadcast-specific credential; never expose the Mux RTMP stream key to the browser. The relay should only publish a stream after an authenticated host session and should stop FFmpeg when that broadcast ends.
- Mux viewer playback should use signed playback policy and short-lived JWTs minted server-side after Weekday Farbrengen viewer authorization. Do not use a public playback ID for private broadcasts.
- Mux standard live latency is typically 25–30 seconds; reduced latency is around 12–20 seconds; low-latency mode can be around 5 seconds but varies. This is less suitable for interactive back-and-forth than Cloudflare WebRTC.
- The host browser still must remain active for local recording and the R2 upload. Screen lock, app switching, browser suspension, and connection loss remain risks. Preserve local recovery until R2 checksum/size verification succeeds.

### Mux charges and R2-only library concern

At the currently published pay-as-you-go rates for 720p Plus live video:

- Input starts at $0.025 per broadcast minute.
- Storage starts at $0.0024 per stored minute per month.
- The first 100,000 delivered minutes each month are free.
- Pay-as-you-go includes a $20 monthly usage credit.
- Mux automatically creates an on-demand asset when a live stream starts; each broadcast session can create another asset. Therefore, this design can create a second recording at Mux even though R2 is intended to be the permanent library.

Illustrative estimate: four 2-hour broadcasts per month = 480 input minutes, about $12.00 in 720p Plus input, and about $1.15/month of storage for 480 minutes retained for a full month, before delivery (assuming delivery remains within the 100,000-minute free allowance). The $20 monthly usage credit may offset these Mux charges, subject to the account's actual billing terms and any other usage. If Mux assets are deleted after the R2 copy is verified, storage should be prorated; deletion timing and actual billing behavior must be tested. Do not assume that Mux recording can be disabled until the API behavior is confirmed.

Relay hosting, bandwidth, backups, monitoring, and any TURN service are separate from Mux charges. As a rough traffic illustration, one 3.5 Mbps 2-hour broadcast sent from the relay to Mux transfers about 3.15 GB; four such broadcasts transfer about 12.6 GB, excluding protocol overhead and any TURN relay traffic. A real VPS quote and measured codec/CPU test are required before estimating monthly relay cost.

### Recommendation and decision gate

This is a credible alternative if the goal is to keep the host browser-based while using Mux's 100,000 free monthly delivery minutes. It is not yet proven to be cheaper overall: the fixed relay/VPS cost, input, duplicate Mux recording storage, TURN, and engineering/maintenance must be included. Mux's free delivery allowance does not mean free live input or free relay infrastructure.

Before selecting it, build a disposable proof of concept outside Production and verify: browser WebRTC publish → MediaMTX → FFmpeg → Mux RTMP ingest → signed embedded playback; 720p H.264/AAC output; Android Chrome; restrictive-network/TURN behavior; reconnect and stop lifecycle; signed viewer access; Mux asset cleanup after R2 verification; and measured relay CPU/bandwidth. Do not provision paid infrastructure or create Mux credentials without an explicit separate approval. No Production or Staging deployment, D1 migration, or R2 configuration change is authorized by this research.


## 15. Preferred live-streaming candidate — RealtimeKit browser host → Mux playback → R2 archive

**Status:** Preferred live-streaming architecture candidate. The corresponding application code has been merged, but the combined RealtimeKit/Mux/R2 workflow is not yet accepted: provider interoperability, recording import/verification, billing, failure recovery, and Android/iPhone/desktop tests remain outstanding. Sections 13 and 14 remain research records of alternatives. No Production provider enablement is authorized by this document.

### Decision and media path

1. The host opens a Weekday Farbrengen host page and grants camera/microphone access.
2. The Weekday Farbrengen Worker authenticates the host, creates a RealtimeKit meeting, and adds the host with a publisher role. The browser receives only a short-lived RealtimeKit participant token.
3. RealtimeKit routes the host's browser media. The meeting recording configuration directs:
   - a live RTMP output to a Mux Live Stream; and
   - the recording file to the private R2 bucket using RealtimeKit's supported external storage configuration.
4. Mux transcodes and delivers adaptive HLS playback. Viewers stay on Weekday Farbrengen; they do not join the RealtimeKit meeting.
5. Mux's live playback ID is exposed only through the site's authorized viewer API. Use signed playback policy/tokens for private events; never expose the Mux stream key.
6. When the event ends, RealtimeKit's recording-completed event and Mux's live-stream/asset webhooks notify the Worker. The Worker verifies the R2 object (expected path, size, media type, checksum where available), associates it with the correct account and broadcast in D1, and marks it ready only after verification.
7. Once R2 is verified and playback/asset lifecycle is complete, delete the temporary Mux VOD asset if it is not intended to remain in Mux. R2 remains the permanent Weekday Farbrengen library of record.

The Cloudflare RealtimeKit meeting API exposes both `live_streaming_config.rtmp_url` and `storage_config` in its recording configuration. Its recording guide explicitly supports R2 as an external storage destination. Mux accepts RTMP/RTMPS ingest and provides HLS playback. These documented components make the path plausible without a separate VPS/MediaMTX/FFmpeg relay, but the combined RTMP-plus-R2 recording workflow still needs an end-to-end test.

### Why this is preferred over the earlier alternatives

- No Cloudflare Stream live-delivery minutes and no Stream simulcast-delivery charge.
- No separate always-on VPS, MediaMTX service, or FFmpeg relay to maintain.
- Host broadcasts from the Weekday Farbrengen page rather than requiring OBS or a separate phone app.
- Mux handles one-to-many viewer delivery; viewers do not consume RealtimeKit participant minutes.
- RealtimeKit can send the recording to the R2 bucket directly, avoiding a large browser upload and avoiding a long-lived duplicate Mux archive after verification.
- The architecture keeps the existing Worker/D1/R2 account, quota, access, audit, and library rules.

### Important qualifications and launch gates

- RealtimeKit's documented export price groups recording, RTMP, and HLS export at $0.010/min after 100 included export minutes/month. It is not yet verified whether simultaneous recording-to-R2 plus RTMP output is metered once per meeting minute or as separate exports. Budget a range until the first real billable test confirms the meter.
- RealtimeKit recording configuration supports an external storage destination, including R2, but the exact R2 endpoint, credentials, path, filename, permissions, completion callback, and checksum workflow must be tested. Use a dedicated R2 API token restricted to the test/target bucket; never place its credentials in browser code or logs.
- A bucket-scoped R2 token does not itself provide per-account object-prefix isolation. The Worker must generate unpredictable per-broadcast paths, validate webhook-to-broadcast association, and keep the bucket private. RealtimeKit's write credential is a service credential and should be rotated if exposed.
- The Worker must not return the Mux stream key or RealtimeKit management token to the browser. Create the Mux Live Stream server-side; use a server-held RTMP URL/key in the RealtimeKit meeting configuration. The browser gets only its RealtimeKit participant token and the public/authorized viewer state.
- Test Mux signed playback and ensure a private broadcast cannot be watched using an unauthenticated/public playback policy.
- Mux creates an on-demand asset for a live stream when broadcasting begins. Confirm the asset is complete, confirm R2 is verified, then delete the Mux asset if R2 is the only intended permanent copy. Verify deletion and actual prorated storage billing.
- Mux standard HLS latency is typically 20+ seconds; low-latency LL-HLS can be about 4–7 seconds, varying by network and location. This is suitable for a one-to-many talk, not a real-time two-way conversation with viewers.
- Confirm RealtimeKit's current service availability, limits, supported browser/device matrix, recording duration, and support posture before production use.
- The browser multipart upload path supports files up to 10 GB (decimal), but RealtimeKit's direct recording-to-R2 export is a separate ingestion path and must not bypass account quota, full-size reservation, object verification, or ownership checks. The resulting recording must fit the account's remaining quota and be imported idempotently into the hosted library.
- RealtimeKit's direct recording-to-R2 flow still requires a safe import/verification path (or a dedicated ingestion bucket/prefix and idempotent Worker job) before users can rely on it.
- Keep a local/independent fallback recording plan for failed recording export or R2 upload; a live stream being viewable does not prove the archive was saved.

### Cost model — illustrative monthly usage

Assumptions: four broadcasts/month, each two hours (480 total broadcast minutes); one host per event; 720p Mux Plus; 100 viewers watching each event for the full two hours (48,000 Mux viewer-minutes total); recording bitrate around 3.5 Mbps; R2 Standard storage; no existing Mux usage consuming the monthly credit.

| Component | Published rate / allowance | Estimate for this scenario |
|---|---|---:|
| RealtimeKit host participant | 10,000 audio/video participant-minutes included; then $0.002/min | $0.00 (480 host-minutes) |
| RealtimeKit export | 100 export minutes included; then $0.010/min | $3.80 if the combined recording+RTMP export is counted once; budget up to $7.60 if the two outputs are metered separately |
| Mux live input | 720p Plus starts at $0.025/min | $12.00 |
| Mux viewer delivery | First 100,000 delivery minutes/month free; then starts at $0.0008/min at 720p | $0.00 (48,000 minutes) |
| Mux temporary VOD storage | $0.0024/min-month at 720p Plus; no minimum storage charge for Plus | Up to $1.15 if all 480 minutes remain stored for a full month; much less if deleted promptly after R2 verification |
| R2 permanent storage | $0.015/GB-month; first 10 GB-month included; internet egress free | Four 2-hour files at ~3.5 Mbps are ~12.6 GB total, about $0.19/month gross before the 10 GB allowance (about $0.04/month beyond it if the allowance is otherwise unused) |
| Weekday Farbrengen Worker/D1 | Existing infrastructure; incremental usage depends on current plan and request volume | No separate live-video bandwidth charge; allow for ordinary Worker/D1 usage and monitoring |

**Estimated incremental monthly cost at 100 full-session viewers:** approximately **$3.80–$7.60** for RealtimeKit export, plus negligible R2 storage; Mux's estimated $12 input and up to $1.15 temporary storage are within its published $20/month pay-as-you-go usage credit if that credit is available and not consumed by other Mux usage. Without the Mux credit, add approximately $13.15. This estimate excludes taxes, existing account usage, and any optional services.

Viewer-scale sensitivity at the same 480 total live minutes, 720p delivery, and assuming the Mux $20 credit is available:

| Average concurrent viewers across all events | Mux viewer-minutes | Mux delivery before credit | Approx. Mux usage (input + max one-month storage + delivery) | Approx. total including RealtimeKit export after Mux credit |
|---:|---:|---:|---:|---:|
| 100 | 48,000 | $0 | $13.15 | $3.80–$7.60 |
| 250 | 120,000 | $16 | $29.15 | $12.95–$16.75 |
| 500 | 240,000 | $112 | $125.15 | $108.95–$112.75 |
| 1,000 | 480,000 | $304 | $317.15 | $300.95–$304.75 |

The sensitivity table assumes Plus 720p delivery at the first published paid tier ($0.0008/min), full-month Mux storage, and the $20 credit offsetting Mux usage only. Actual invoices vary with actual watch minutes, resolution mix, storage duration, other account usage, and the credit balance.

### Complexity by component

Scale: 1 = straightforward; 5 = difficult/high-risk.

| Component | Complexity | Main work |
|---|---:|---|
| Worker authorization and broadcast lifecycle | 3/5 | Create/stop meetings, validate host ownership, issue short-lived participant tokens, store IDs/status in D1, rate-limit and audit |
| Host page and RealtimeKit browser SDK | 4/5 | Mobile camera/mic permissions, preflight, reconnects, host controls, SDK lifecycle, Android Chrome/iOS Safari testing |
| RealtimeKit-to-Mux RTMP export | 3/5 | Server-side Mux stream creation, secure RTMP target configuration, live status and webhook handling |
| RealtimeKit recording directly to R2 | 4/5 | S3-compatible credentials, private bucket path, object verification, retry/failure recovery, R2-to-library metadata import |
| Mux viewer page and access control | 3/5 | HLS player, signed playback tokens, private/public policy, offline/reconnecting state, event status |
| Quota, billing, and hosted library integration | 4/5 | Apply existing 2 GB grants, reserve quota, verify actual object size, avoid double counting, keep account isolation |
| Monitoring, cleanup, and support | 3/5 | Alerts, webhook retries, delete temporary Mux assets after verified archive, reconcile missing/failed recordings |

### Proof-of-concept sequence

1. Create a non-production RealtimeKit app and a dedicated test R2 bucket/prefix; do not alter Production.
2. Create one Mux test Live Stream using signed playback; keep its stream key server-side.
3. From a test Worker endpoint, create a RealtimeKit meeting with one host participant and configure both RTMP output to Mux and recording storage to R2.
4. Broadcast from Android Chrome and desktop Chrome; watch the Mux player from a separate device/network.
5. End the broadcast. Confirm the R2 object exists, is private, has the expected size and playable media, and can be imported into the hosted library without violating quota/account ownership.
6. Confirm Mux's live asset completes, R2 is verified, then delete the Mux asset and verify it no longer incurs ongoing storage.
7. Review RealtimeKit and Mux usage dashboards/invoices to establish whether combined recording+RTMP is one export meter or two.
8. Test network interruption, host reconnect, phone screen lock/app switch, R2 failure, webhook retry, duplicate webhook, and a failed archive. Never mark a recording ready until R2 verification succeeds.
9. Only after Preview tests and security review, propose a separate Production rollout for explicit approval.

### Sources reviewed

- Cloudflare RealtimeKit overview and browser SDK model: https://developers.cloudflare.com/realtime/realtimekit/
- Cloudflare RealtimeKit pricing: https://developers.cloudflare.com/realtime/realtimekit/platform/pricing/
- Cloudflare RealtimeKit custom cloud storage / R2 support: https://developers.cloudflare.com/realtime/realtimekit/recording-guide/custom-cloud-storage/
- Cloudflare RealtimeKit meeting API recording and RTMP configuration: https://developers.cloudflare.com/api/resources/realtime_kit/subresources/meetings/methods/create/
- Mux live streaming setup, RTMP ingest, playback, and automatic live asset lifecycle: https://www.mux.com/docs/guides/start-live-streaming
- Mux pricing: https://www.mux.com/docs/pricing/overview
- Mux live streaming latency and lack of direct WebRTC ingest: https://www.mux.com/docs/guides/live-streaming-faqs
- R2 pricing: https://developers.cloudflare.com/r2/pricing/


## Production status reconciliation — December 30, 2026

This addendum supersedes older status statements above that say Production hosted uploads are disabled or that Staging/Preview is the current testing target.

- Production hosted uploads are enabled (`MEDIA_UPLOADS_ENABLED=true`) with the private R2 binding. This is an approved feature-flag state, not proof that real upload, playback, quota, account-isolation, archive, or device acceptance is complete.
- Hosted-storage billing is separately disabled (`HOSTED_STORAGE_BILLING_ENABLED=false`); new checkout and capacity upgrades remain blocked.
- Livestream checkout and provider startup remain fail-closed because `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` is unset. Do not enable it until real RealtimeKit-to-Mux interoperability and recording acceptance pass and the owner approves.
- Signed Stripe webhook destination pings verify transport only. They do not establish billing lifecycle acceptance.
- Until the full project reaches 100%, development/configuration/testing must target Production only; do not use Staging. Preserve the existing prohibition on synthetic Live payment events, real charges/refunds, destructive tests, and customer-data mutations.
- Browser recording remains dependent on the page/device remaining active. The host navigation warning is best-effort and cannot guarantee recording continues after browser/device closure.
