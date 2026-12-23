# Large hosted-media uploads (10 GB per file)

## Goal

Replace the current 100 MiB single-PUT browser upload with resumable R2 multipart uploads, targeting a hard maximum of 10 GiB per file. This limit is independent of the account's storage quota (2 GiB included, plus separately approved 2 GiB grants).

## Cloudflare constraints

- R2 multipart supports objects up to 5 TiB, at most 10,000 parts, with non-final parts between 5 MiB and 5 GiB.
- Incoming requests to Workers on Free/Pro zones are limited to 100 MB; Business is 200 MB. A 16 MiB part size keeps each browser-to-Worker part request comfortably below those request-body ceilings.
- Workers have a 128 MB memory limit. The browser and Worker must stream or process one bounded part at a time; neither may buffer the whole recording.
- Use 16 MiB parts (10 GiB requires at most 640 parts), leaving ample headroom under R2's 10,000-part ceiling.

## Proposed flow

1. Browser computes the full-file SHA-256 incrementally from Blob slices, without calling File.arrayBuffer() on the whole file.
2. Authenticated intent endpoint validates type, file size (1 byte through 10 GiB), idempotency key, and quota; atomically creates the private media item and byte reservation.
3. Worker starts an R2 multipart upload and stores its opaque upload ID against that account-owned reservation.
4. Browser sends numbered 16 MiB slices to an authenticated part endpoint. The Worker checks ownership, reservation expiry, expected part number/size, streams the request body to R2 uploadPart, and stores the returned part number/ETag and verified byte count in D1. No client-supplied object key or R2 upload ID is trusted.
5. Retries are idempotent: a part number can be replaced only under a guarded state transition, and the latest confirmed R2 ETag is what completion uses. The browser can ask the Worker for uploaded-part state and resume after a reload.
6. Completion is authenticated and account-scoped. The Worker requires all expected parts, exact total bytes, valid part ordering, and the expected final-part size; it completes the R2 multipart upload, checks R2 HEAD size and content type, then atomically marks the item ready and the reservation completed.
7. Expiry/failure cleanup aborts the R2 multipart upload before releasing the reservation and quarantining metadata. Cleanup must be retry-safe and must never delete a completed media object.
8. Browser progress is based on acknowledged parts; errors identify the part and allow retry. Cancel explicitly aborts the multipart upload.

## Integrity requirements

- Do not assume a multipart object's R2 SHA-256 metadata is equivalent to the whole-file SHA-256 from a single PUT. Cloudflare documents SHA-256 checksum metadata for put() and describes multipart part ETags separately.
- Verify each received part on the Worker while streaming it, persist the returned R2 part ETag and exact byte count, and verify the final assembled object's byte size/content type before publication.
- Preserve the browser-computed full-file SHA-256 as an integrity manifest only if its meaning is explicit; do not label it server-verified unless the server independently verifies the full byte stream.
- Tests must cover missing/reordered/duplicate parts, retries, incorrect lengths, wrong-account access, expired reservations, interrupted uploads, failed completion, abort cleanup, quota races, and 10 GiB boundary validation.

## Release gates

- Keep uploads disabled unless the existing explicit environment flag and R2 binding are present.
- Do not apply the new migration remotely or deploy as part of this change.
- Run all repository checks, schema validation, multipart route tests, and Wrangler Staging dry-run.
- Test on Android, iPhone, and desktop, including interrupted/resumed uploads and limited-memory devices.
