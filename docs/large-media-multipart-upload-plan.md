# Large hosted-media uploads — implementation and release plan

## Current implementation target

- Maximum individual file: **10 GB decimal** (10,000,000,000 bytes).
- Multipart part size: **32 MiB** (at most 299 parts for a 10 GB file).
- Account storage remains separate: 2 GiB included, plus administrator-approved 2 GiB grants.
- The full file size is checked and reserved **before the first media byte is accepted**.

## Upload and quota sequence

1. The browser reads the selected file's size from its metadata; it does not read the recording contents to estimate size.
2. Before upload begins, the account page refreshes the server's quota figures and compares the complete file size with currently available bytes. It displays required and available storage and blocks the start if the file will not fit.
3. The browser then requests an upload intent with the exact file size.
4. The Worker performs the authoritative quota check and atomically creates the private media item and a reservation for the **entire file size**, subtracting existing ready media, active upload reservations, and active livestream reservations.
5. Only after that D1 reservation succeeds does the Worker create the R2 multipart upload and return an upload intent.
6. The browser sends one 32 MiB-or-smaller chunk at a time to the authenticated Worker part endpoint. The Worker streams each request body to the account-scoped R2 multipart upload; it does not buffer the entire recording.
7. The browser reports acknowledged part progress and retries a failed part. Completion requires all expected part numbers in order.
8. The Worker assembles the object, verifies its actual size and content type, streams the completed object through server-side SHA-256, and only then marks the item ready and completes the reservation.
9. Expired incomplete uploads are aborted and quarantined by cleanup; their active reservation is released only after storage cleanup succeeds.

## Important behavior and limitations

- The page currently must remain open during an upload. Part ETags are held by the active browser page; cross-session resume after closing/reloading is not implemented yet.
- Each part is proxied through the Worker rather than sent directly to R2. The 32 MiB part size stays below the documented 100 MB request-body limit for Free/Pro Workers, but it does mean Worker request capacity and account plan must be checked before enabling large uploads.
- The completed object is read once more by the Worker for server-side SHA-256 verification. A 10 GB hash may exceed the Workers Free CPU allowance. Do not enable the 10 GB limit on Workers Free. Confirm Workers Paid and configure an adequate CPU limit (up to 300,000 ms) before Staging tests.
- The browser-side quota preflight is for clear feedback only. The atomic server-side reservation is authoritative and prevents concurrent uploads from overbooking storage.
- If a file is larger than the account's available quota, no upload intent or R2 multipart upload is created. The user must free storage or receive an approved 2 GiB grant.
- Do not describe the feature as resumable across browser sessions until persisted part tracking and resume tests are implemented.

## Mandatory tests and release gates

- Verify exact full-file reservation happens before R2 multipart creation.
- Verify quota math includes ready media, all active upload reservations, and active livestream reservations.
- Verify concurrent requests cannot reserve more than the account quota.
- Verify 10 GB accepted and 10 GB + 1 byte rejected.
- Verify missing, reordered, duplicate, and incorrect-sized parts are rejected.
- Verify retries, interrupted uploads, expiry, abort cleanup, completion retry, wrong-account access, and checksum mismatch.
- Run all repository tests, schema validation, security checks, CodeQL, and Wrangler Staging dry-run.
- Test Android, iPhone, and desktop browsers, including limited-memory devices and interrupted network connections.
- Do not apply the migration remotely, deploy, or enable uploads in any environment without the separate release approval.

## Remaining work

- Persist uploaded part numbers and ETags in D1 so uploads can resume after page reload or device reconnect.
- Add an explicit cancel endpoint and UI that aborts the R2 multipart upload and safely releases its reservation.
- Validate Workers plan and CPU configuration before large-file Staging tests.
- Complete real-device upload tests before calling the 10 GB target production-ready.
