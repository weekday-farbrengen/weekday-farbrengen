# Hosted Media Upload Schema — Stage 2

**Status:** Integrated implementation in draft PR #38. No remote migration has been applied and no environment has been deployed or enabled. Keep hosted uploads disabled until the release gates below pass.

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

## Current boundaries

- Recording bytes remain in the private R2 bucket; D1 stores metadata, reservations, and the opaque multipart upload ID only.
- The browser uploads parts through authenticated, account-scoped Worker routes. No public or anonymous upload endpoint is introduced.
- This first multipart version does not yet resume after the browser page is closed or reloaded; uploaded part tracking is not persisted.
- The migration has not been applied remotely, and the Worker has not been deployed or enabled as part of this work.

## Integration requirements before merge

The Worker integration must create the media item and reservation atomically, enforce account ownership and quota before returning upload authorization, and make completion idempotent. It must verify actual object existence, actual byte size, allowed content type, and server-obtained checksum before marking the item ready and completing the reservation. Expiry/failure paths must release reservations safely. Tests must cover concurrent reservations, cross-account access, replay, expiry, over-quota rejection, and cleanup.


## Worker upload-intent and verification flow

The Worker now contains passwordless-session-gated multipart upload routes:

- `POST /api/media/uploads/intents`: validates an allowed audio/video MIME type, a 1–10 GB file size, and an idempotency key; atomically reserves account quota and creates a private R2 multipart upload.
- `PUT /api/media/uploads/:id/parts/:partNumber`: authenticates each chunk, enforces the exact expected byte count, and streams the chunk into the account-scoped R2 multipart upload.
- `POST /api/media/uploads/complete`: assembles ordered parts, verifies actual object size and content type, then streams the completed object through incremental SHA-256 verification before marking it ready.
- Daily cleanup aborts expired multipart uploads before quarantining incomplete items and releasing reservations.

### Large-upload constraints
- Maximum single-file size: 10 GB (decimal).
- Part size: 32 MiB. This keeps each incoming Worker request below Cloudflare's 100 MB request-body limit. Part requests use a dedicated per-IP limit of 400/minute and bypass the lower general API edge limit so one valid 10 GB upload is not cut off.
- Upload reservations last 12 hours. The page must remain open during the current upload; cross-session resume is not yet implemented.
- The per-file ceiling does not increase account storage. The 2 GiB base quota and admin-approved 2 GiB grants remain independently enforced.
- Server-side SHA-256 verification reads the completed R2 object once more. A 10 GB hash can exceed the Workers Free 10 ms CPU allowance; do not enable this ceiling on Workers Free. Verify the account is on Workers Paid and configure an adequate CPU limit (up to 300,000 ms) before Staging tests. Add that CPU-limit setting only after the account plan is confirmed.
- Do not enable hosted uploads until the migration, Worker routes, cleanup, and browser tests pass.

## Admin-reviewed storage increments

Migration `0015_media_storage_requests.sql` adds a user request queue for additional capacity. Each request is fixed at 2 GiB, requires a short reason, and is limited to one pending request per account. Requests do not change quota until an administrator approves them. Approval atomically marks the request reviewed and inserts an auditable 2 GiB row in `media_storage_grants`; rejection grants no capacity. The account page shows the latest request state, and the admin dashboard exposes pending requests for review. This workflow is separate from payment/billing and does not automatically charge users.

The multipart implementation targets a 10 GB (decimal) per-file limit using 32 MiB parts. The account page checks the selected file's full size against fresh available quota before starting, and the Worker atomically reserves the entire file size before creating the R2 multipart upload. This per-file limit does not increase the 2 GiB base account allocation or separately approved 2 GiB grants. The feature remains disabled until the migration, Worker plan/CPU requirements, automated checks, and Android/iPhone/desktop tests are complete.
