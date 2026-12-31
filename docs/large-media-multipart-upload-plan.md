# Large hosted-media uploads — implementation and release plan

## Current implementation target

- Maximum individual file: **10 GB decimal** (10,000,000,000 bytes).
- Multipart part size: **32 MiB** (at most 299 parts for a 10 GB file).
- Account storage remains separate: accounts without a paid storage plan receive 2 GB included, plus administrator-approved 2 GB grants. A paid storage subscription charges for the full allocated amount, including the first 2 GB.
- The full file size is checked and reserved **before the first media byte is accepted**.

## Upload and quota sequence

1. The browser reads the selected file's size from its metadata; it does not read the recording contents to estimate size.
2. Before upload begins, the account page refreshes the server's quota figures and compares the complete file size with currently available bytes. It displays required and available storage and blocks the start if the file will not fit.
3. The browser then requests an upload intent with the exact file size.
4. The Worker performs the authoritative quota check and atomically creates the private media item and a reservation for the **entire file size**, subtracting existing ready media, active upload reservations, and active livestream reservations.
5. Only after that D1 reservation succeeds does the Worker create the R2 multipart upload and return an upload intent.
6. The browser sends one 32 MiB-or-smaller chunk at a time to the authenticated Worker part endpoint. The Worker buffers only that bounded part (not the entire recording), computes its SHA-256 with native Web Crypto, uploads those exact bytes to the account-scoped R2 multipart upload, and persists the verified part size, digest, and R2 ETag in D1. A retry of the same part number replaces that part's stored manifest record.
7. The browser reports acknowledged part progress and retries a failed part. Completion does not trust browser-supplied ETags: the Worker loads the server-recorded part manifest, checks every expected part number and exact byte size, and assembles R2 using the stored ETags.
8. The Worker assembles the object, verifies its actual size and content type, hashes a small canonical manifest of the server-verified per-part SHA-256 digests, and only then marks the item ready and completes the reservation. The `checksum_type` column explicitly identifies `sha256-part-manifest-v1`; this digest is not represented as a conventional whole-file SHA-256.
9. Expired incomplete uploads are aborted and quarantined by cleanup; their active reservation is released only after storage cleanup succeeds.

## Important behavior and limitations

- The browser can recover an active upload after a reload or interrupted session: it lists the account's active uploads, matches the selected file by exact name/type/size, re-hashes each previously received local part, and skips only parts whose SHA-256 matches the server-persisted digest. A mismatched part is uploaded again and replaces its manifest record. The page must remain open while each resumed session is actively transferring.
- Users can cancel an unfinished upload. The Worker first atomically sets `cancel_requested_at` while keeping the reservation's existing `active` status, which blocks part writes and completion while keeping the reserved bytes counted against quota. It then aborts the R2 multipart upload, checks for an object assembled by a racing completion request, and deletes only an uncommitted object. The library item is quarantined, the reservation becomes `cancelled` (or `expired` if its TTL elapsed), and part-manifest rows are removed only after storage cleanup is confirmed. If abort fails and no object is visible, the reservation remains active with `cancel_requested_at` set and remains charged against quota until retry/cleanup succeeds.
- Each part is proxied through the Worker rather than sent directly to R2. The 32 MiB part size stays below the documented 100 MB request-body limit for Free/Pro Workers. The Worker buffers only one part at a time, so memory use is bounded by the part size plus runtime overhead; still verify real Workers memory and CPU usage before enabling large uploads.
- Each part is hashed separately with native Web Crypto. The final manifest hash covers the ordered part numbers, byte sizes, and per-part SHA-256 digests; it is intentionally not a whole-file SHA-256. `media_items.checksum_type` distinguishes `sha256-full-file-v1` (existing Mux/imported media) from `sha256-part-manifest-v1` (large multipart uploads). A future Workers plan upgrade may make whole-file hashing more practical, but it must be benchmarked and introduced as an explicit checksum-format migration, not assumed.
- The browser-side quota preflight is for clear feedback only. The atomic server-side reservation is authoritative and prevents concurrent uploads from overbooking storage.
- If a file is larger than the account's available quota, no upload intent or R2 multipart upload is created. The user must free storage or receive an approved 2 GB grant.
- Do not describe cancellation as complete until the cancel/complete race, abort-failure retry, and quota-retention tests pass.

## Mandatory tests and release gates

- Verify exact full-file reservation happens before R2 multipart creation.
- Verify quota math includes ready media, all active upload reservations, and active livestream reservations.
- Verify concurrent requests cannot reserve more than the account quota.
- Verify 10 GB accepted and 10 GB + 1 byte rejected.
- Verify missing, reordered, duplicate, and incorrect-sized parts are rejected; verify the Worker ignores client-provided ETags and completes only from the persisted server-side manifest.
- Verify retries, interrupted uploads, expiry, abort cleanup, cancellation during completion, abort-failure retry, quota retention while canceling, completion retry, wrong-account access, per-part digest persistence, manifest mismatch, and final object size/content-type mismatch.
- Run all repository tests, schema validation, security checks, CodeQL, and Wrangler Staging dry-run.
- Test Android, iPhone, and desktop browsers, including limited-memory devices and interrupted network connections.
- Do not apply the migration remotely, deploy, or enable uploads in any environment without the separate release approval.

## Remaining work

- Validate Workers plan and CPU configuration before large-file Staging tests.
- Complete real-device upload tests before calling the 10 GB target production-ready.


## Production status reconciliation — December 30, 2026

- Production hosted uploads are enabled (`MEDIA_UPLOADS_ENABLED=true`) with the private R2 binding. The previous statement that uploads must not be enabled is historical and superseded by the current approved configuration.
- The 10 GB decimal per-file target, 32 MiB part size, and server-recorded per-part SHA-256 manifest are implemented in code. Real upload/resume/cancel/quota/account-isolation/download/playback acceptance remains outstanding; do not call the workflow production-verified until evidence is recorded.
- Hosted-storage billing is separately disabled (`HOSTED_STORAGE_BILLING_ENABLED=false`); new checkout and capacity upgrades remain blocked.
- Current project operating policy is Production-only until the entire project reaches 100%; do not use Staging. Do not perform synthetic Live payment events, real charges/refunds, destructive tests, or customer-data mutations.
