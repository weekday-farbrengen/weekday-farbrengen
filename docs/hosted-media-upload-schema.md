# Hosted Media Upload Schema — Stage 2

**Status:** Draft schema and local validation only. Do not merge this migration until the Worker upload-intent and completion paths are reviewed together.

This stage defines metadata required for the private hosted-media upload flow:

- `media_items` binds each opaque object key to one owning account and records display metadata, verified byte size, SHA-256, visibility, and lifecycle state.
- `media_upload_reservations` reserves a positive byte count before an upload is authorized. Active, unexpired reservations must count against quota alongside committed media bytes.
- `media_audit_log` records minimal actor/action/target/outcome metadata for security-sensitive operations. Do not put bearer tokens, signed URLs, raw email tokens, filenames containing sensitive data, or media content in audit metadata.

## Security invariants encoded in D1

- Media item IDs and object keys are unique; object keys cannot contain path traversal segments.
- Every media item has one account owner. A reservation's account must match the account owning its media item (composite foreign key).
- Reservation amounts are positive integers, idempotency keys are unique per account, and reservations have explicit expiry and lifecycle states.
- A media item cannot be marked ready without a positive verified size, SHA-256 digest, and completion timestamp.
- Public visibility is rejected unless the item is ready; all new items default to private.
- Account deletion cascades media metadata and reservations. Audit rows retain their event record with a null account reference.
- Audit metadata must be a bounded JSON object, not an arbitrary string or array.

## Deliberate non-goals

- No upload route, signed URL, R2 binding, bucket, or object access is introduced.
- No media bytes are stored in D1.
- No migration is applied to production by this draft.
- No public sharing, playback, downloads, billing, or library UI is enabled.

## Integration requirements before merge

The Worker integration must create the media item and reservation atomically, enforce account ownership and quota before returning upload authorization, and make completion idempotent. It must verify actual object existence, actual byte size, allowed content type, and server-obtained checksum before marking the item ready and completing the reservation. Expiry/failure paths must release reservations safely. Tests must cover concurrent reservations, cross-account access, replay, expiry, over-quota rejection, and cleanup.


## Worker upload-intent and verification flow

The Worker now contains passwordless-session-gated routes:

- `POST /api/media/uploads/intents`: validates a supported audio/video MIME type, a 1–100 MiB size, a SHA-256 digest, a bounded display name, and an opaque idempotency key. It creates the private media item and byte reservation in one D1 batch, with a quota condition that includes committed bytes, active reservations, and unexpired approved grants. It returns a five-minute, object-specific R2 presigned PUT URL.
- `POST /api/media/uploads/complete`: looks up the item only within the authenticated account, checks the active reservation, uses R2 `head()` to verify the actual object size, content type, and stored SHA-256 checksum, then atomically marks the item ready and the reservation completed. Invalid objects are deleted and quarantined.
- Daily scheduled cleanup expires abandoned reservations and deletes only their incomplete objects. It does not delete ready user media.
- Both routes have dedicated rate limits and write minimal audit events. Presigned URLs, session tokens, and raw credentials are never logged.

### Explicit production launch gates

The code intentionally returns 503 until all of the following are present: `MEDIA_UPLOADS_ENABLED=true`, the private `MEDIA_BUCKET` R2 binding, `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`. No such binding or secret is added by this PR. The R2 bucket must remain private and must have a CORS policy allowing only the production site origin, PUT, and the exact browser-settable required headers (`Content-Type`, `If-None-Match`, and `x-amz-checksum-sha256`). Do not require JavaScript to set `Content-Length`; browsers control that header. Do not enable the feature until credentials are scoped to the single bucket and the live signed-upload/checksum/restore tests pass.

The presigned URL is a bearer credential and expires after five minutes. It is restricted to one generated object key, PUT, the expected content type, and the expected SHA-256 checksum, and a create-only `If-None-Match: *` condition so the presigned URL cannot overwrite the object after its first successful PUT. `Content-Length` is not signed because browsers control that forbidden request header; the checksum binds the exact body, and completion requires the R2-reported byte count to equal the reserved size. The reservation lasts 15 minutes to allow completion after the browser upload. A maximum single-file size of 100 MiB is enforced at intent creation and again during completion; larger/multipart uploads are a later, separately reviewed feature.


## Admin-reviewed storage increments

Migration `0015_media_storage_requests.sql` adds a user request queue for additional capacity. Each request is fixed at 2 GiB, requires a short reason, and is limited to one pending request per account. Requests do not change quota until an administrator approves them. Approval atomically marks the request reviewed and inserts an auditable 2 GiB row in `media_storage_grants`; rejection grants no capacity. The account page shows the latest request state, and the admin dashboard exposes pending requests for review. This workflow is separate from payment/billing and does not automatically charge users.

The current implementation is being replaced with bounded R2 multipart uploads. The new flow must remain disabled until its migration, Worker routes, browser chunking, cleanup, and tests are verified.

### Large-upload design
- Maximum single-file size: 10 GB (decimal).
- Browser sends 32 MiB chunks as separate same-origin Worker requests; the entire file is never loaded into browser memory.
- The Worker authenticates each chunk, enforces the exact expected byte count, and streams it into the account-scoped R2 multipart upload.
- The Worker assembles ordered parts, checks the final object size and MIME type, then streams the completed object through incremental SHA-256 verification before marking it ready.
- Upload reservations last 12 hours. The page must remain open during the current upload; cross-session resume is not yet implemented.
- The 10 GB per-file ceiling does not increase account storage. The normal 2 GiB base quota and admin-approved 2 GiB grants remain independently enforced.
- Expiry cleanup must abort the R2 multipart upload before quarantining the incomplete item and releasing its reservation.
