# Hosted Media Upload Schema — Stage 2

**Status:** The multipart upload foundation and checksum-verified cross-session recovery are merged into `main`. The repository's automatic Production workflow previously applied migrations `0031_media_multipart_uploads.sql` and `0032_media_upload_part_checksums.sql` and deployed the Worker; that deployment was not separately approved as a release. Staging, live upload enablement, and real-device verification remain unconfirmed. This PR adds safe cancellation. Do not treat the 10 GB workflow as production-verified until the release gates below pass.

This stage defines metadata required for the private hosted-media upload flow:

- `media_items` binds each opaque object key to one owning account and records display metadata, verified byte size, visibility, lifecycle state, and a SHA-256 digest whose meaning is identified by `checksum_type` (`sha256-full-file-v1` or `sha256-part-manifest-v1`).
- `media_upload_reservations` reserves a positive byte count before an upload is authorized. Active, unexpired reservations and active reservations with `cancel_requested_at` set must count against quota alongside committed media bytes. A reservation with cancellation requested remains charged until storage cleanup is confirmed.
- `media_upload_parts` stores the server-verified SHA-256, byte size, and R2 ETag for each part, keyed by reservation and part number. Completion uses this trusted manifest rather than browser-supplied ETags. The R2 ETag is used only as R2's multipart assembly token; it is not treated as SHA-256 or as a whole-file digest.
- `media_audit_log` records minimal actor/action/target/outcome metadata for security-sensitive operations. Do not put bearer tokens, signed URLs, raw email tokens, filenames containing sensitive data, or media content in audit metadata.

## Security invariants encoded in D1

- Media item IDs and object keys are unique; object keys cannot contain path traversal segments.
- Every media item has one account owner. A reservation's account must match the account owning its media item (composite foreign key).
- Reservation amounts are positive integers, idempotency keys are unique per account, and reservations have explicit expiry and lifecycle states.
- A media item cannot be marked ready without a positive verified size, SHA-256 digest, recognized checksum type, and completion timestamp.
- Public visibility is rejected unless the item is ready; all new items default to private.
- Account deletion cascades media metadata and reservations. Audit rows retain their event record with a null account reference.
- Audit metadata must be a bounded JSON object, not an arbitrary string or array.

## Current boundaries

- Recording bytes remain in the private R2 bucket; D1 stores metadata, reservations, and the opaque multipart upload ID only.
- The browser uploads parts through authenticated, account-scoped Worker routes. No public or anonymous upload endpoint is introduced.
- Per-part hashes, sizes, and R2 ETags are persisted in D1. The account page lists active uploads after reload; when the user reselects the exact same file (matching name, MIME type, and size), the browser re-hashes saved local parts against the server-persisted SHA-256 values and skips only verified parts. The page must remain open while active transfer is running.
- Production deployment and remote migration application occurred automatically after a prior merge; this was not a separately approved release. Staging and feature-flag state still require verification.

## Integration requirements before merge

Release verification must confirm atomic full-file reservation, account ownership, idempotent completion, actual object existence/size/content type, server-recorded part checksums/sizes/ETags, and canonical manifest verification. Expiry and cancellation must not release quota until R2 cleanup is confirmed. Automated tests cover concurrent reservations, cross-account access, replay, expiry, over-quota rejection, cancellation races, and cleanup; real Cloudflare and device testing remains outstanding.


## Worker upload-intent and verification flow

The Worker now contains passwordless-session-gated multipart upload routes:

- `POST /api/media/uploads/intents`: validates an allowed audio/video MIME type, a 1–10 GB file size, and an idempotency key; atomically reserves account quota and creates a private R2 multipart upload.
- `PUT /api/media/uploads/:id/parts/:partNumber`: authenticates each chunk, enforces the exact expected byte count, hashes the bounded chunk with native Web Crypto, uploads those exact bytes to the account-scoped R2 multipart upload, and persists the server-computed SHA-256, size, and returned R2 ETag in D1.
- `POST /api/media/uploads/complete`: ignores browser-supplied ETags, loads the complete ordered part manifest from D1, validates each part's number/size/digest/ETag, assembles R2 from those stored ETags, verifies actual object size and content type, and stores a SHA-256 digest of the canonical part manifest. This is explicitly `sha256-part-manifest-v1`, not a whole-file SHA-256.
- `GET /api/media/uploads/active`: lists account-scoped active or canceling uploads and verified part hashes for recovery; it never returns R2 ETags or object keys.
- `POST /api/media/uploads/:id/cancel`: atomically blocks further part writes/completion, aborts R2, checks for a racing uncommitted object, and releases the reservation only after cleanup is confirmed.
- Scheduled cleanup retries expired uploads and cancellations with `cancel_requested_at` set; reservations with cancellation requested continue counting against quota until cleanup succeeds.

### Large-upload constraints
- Maximum single-file size: 10 GB (decimal).
- Part size: 32 MiB. This keeps each incoming Worker request below Cloudflare's 100 MB request-body limit. Part requests use a dedicated per-IP limit of 400/minute and bypass the lower general API edge limit so one valid 10 GB upload is not cut off.
- Upload reservations last 12 hours. Per-part metadata is persisted, and a resumed session verifies each previously uploaded part from the user's locally selected file. The page must remain open while bytes are actively transferring.
- The per-file ceiling does not increase account storage. The 2 GB base quota and admin-approved 2 GB grants remain independently enforced. A paid storage subscription is priced on the full allocation from the first 2 GB.
- Each 32 MiB part is buffered and hashed independently with native Web Crypto; the Worker never re-reads the completed 10 GB object to calculate one enormous hash. The final digest covers the ordered part numbers, byte sizes, and part SHA-256 values. Existing Mux imports retain `sha256-full-file-v1`. A future plan upgrade may make whole-file hashing more practical, but any switch must be benchmarked and recorded as a checksum-format change.
- Production hosted uploads are enabled (`MEDIA_UPLOADS_ENABLED=true`) with private R2 storage. This is not acceptance evidence. Keep hosted-storage billing separately disabled (`HOSTED_STORAGE_BILLING_ENABLED=false`) and retain the required private upload/resume/cancel/quota/isolation/playback/archive acceptance checks. Until the entire project reaches 100%, perform development/configuration/testing against Production only; do not use Staging.

## Admin-reviewed storage increments

Migration `0015_media_storage_requests.sql` adds a user request queue for additional capacity. Each request is fixed at 2 GB, requires a short reason, and is limited to one pending request per account. Requests do not change quota until an administrator approves them. Approval atomically marks the request reviewed and inserts an auditable 2 GB row in `media_storage_grants`; rejection grants no capacity. The account page shows the latest request state, and the admin dashboard exposes pending requests for review. This workflow is separate from payment/billing and does not automatically charge users.

The multipart implementation targets a 10 GB (decimal) per-file limit using 32 MiB parts. The account page checks the selected file's full size against fresh available quota before starting, and the Worker atomically reserves the entire file size before creating the R2 multipart upload. This per-file limit does not increase the 2 GB base account allocation or separately approved 2 GB grants. Production hosted uploads are enabled with the private R2 binding. Controlled runtime acceptance (upload, resume, cancellation, quota, account isolation, download/playback, and archive/pointer reconciliation) remains outstanding. Staging is not used while the project is below 100%.


## Production status reconciliation — December 30, 2026

This addendum supersedes earlier statements in this document that Production uploads remain disabled or that the upload feature must remain gated solely pending deployment.

- Production hosted uploads are enabled (`MEDIA_UPLOADS_ENABLED=true`) with the private R2 binding. This records the current approved configuration; controlled runtime acceptance is still pending.
- The 10 GB decimal per-file ceiling and 32 MiB multipart parts are implementation limits, not evidence of successful 10 GB real-device transfers.
- The final multipart digest is a SHA-256 digest of the canonical ordered part manifest (`sha256-part-manifest-v1`), not an independently recomputed whole-file SHA-256. Each part is hashed by the Worker; completion verifies object size and content type.
- Hosted-storage billing is independently disabled (`HOSTED_STORAGE_BILLING_ENABLED=false`). Upload enablement does not enable checkout or capacity upgrades.
- Continue to require controlled acceptance for resume, cancellation/cleanup, quota boundaries, account isolation, download/playback, and archive/pointer reconciliation. Until the whole project reaches 100%, use Production only and do not use Staging.

## Multipart checkpoint retry reconciliation — December 31, 2026

- PR [#247](https://github.com/weekday-farbrengen/weekday-farbrengen/pull/247) adds bounded three-attempt D1 persistence retries for newly created hosted-upload and archive multipart upload IDs, with regression coverage for transient D1 failures.
- The change is merged as `16afc60b6f615842ea4075f5987d537175cd0c9d` and deployed to Production in run [#52983916476](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52983916476). Remote D1 migrations and atomic Worker/assets/secrets deployment succeeded; post-merge Security and CodeQL also passed.
- Recovery boundary: if all D1 checkpoint attempts fail and R2 abort also fails, the unknown multipart upload ID cannot be enumerated through the current Worker R2 binding API. The implementation retains the reservation and related source/archive state fail-closed. This is not guaranteed orphan-upload cleanup.
- This deployment does not establish successful real-device uploads, resume, cancellation, quota, account isolation, download/playback, or archive-pointer reconciliation. Those acceptance requirements remain open. Production-only policy remains in force; do not use Staging.

