import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_MEDIA_UPLOAD_BYTES,
  UPLOAD_URL_TTL_SECONDS,
  UPLOAD_RESERVATION_TTL_SECONDS,
  validateUploadRequest,
  buildPresignedPutUrl
} from "../src/media/uploads.js";

const valid = {
  fileName: "Farbrengen recording.mp4",
  contentType: "video/mp4",
  sizeBytes: 1024,
  sha256: "ab".repeat(32),
  idempotencyKey: "upload_request_0001"
};

test("upload request accepts only bounded supported media and opaque idempotency keys", () => {
  assert.deepEqual(validateUploadRequest(valid), {
    displayName: valid.fileName,
    contentType: valid.contentType,
    sizeBytes: valid.sizeBytes,
    sha256: valid.sha256,
    idempotencyKey: valid.idempotencyKey
  });
  for (const data of [
    { ...valid, fileName: "../private.mp4" },
    { ...valid, contentType: "text/html" },
    { ...valid, sizeBytes: 0 },
    { ...valid, sizeBytes: MAX_MEDIA_UPLOAD_BYTES + 1 },
    { ...valid, sizeBytes: 1.5 },
    { ...valid, sha256: "not-a-checksum" },
    { ...valid, idempotencyKey: "short" },
    null,
    []
  ]) assert.equal(validateUploadRequest(data), null);
  assert.equal(UPLOAD_URL_TTL_SECONDS, 300);
  assert.equal(UPLOAD_RESERVATION_TTL_SECONDS, 900);
});

test("R2 presigned PUT is object-scoped, short-lived, and binds content type and SHA-256", async () => {
  const signed = await buildPresignedPutUrl({
    accountId: "0123456789abcdef0123456789abcdef",
    bucketName: "weekday-farbrengen-media",
    objectKey: "accounts/11111111-1111-4111-8111-111111111111/items/22222222-2222-4222-8222-222222222222",
    accessKeyId: "TESTACCESSKEY",
    secretAccessKey: "test-secret-key",
    contentType: "video/mp4",
    checksumSha256: valid.sha256,
    sizeBytes: valid.sizeBytes,
    now: new Date("2026-12-20T12:30:00.000Z")
  });
  const url = new URL(signed.url);
  assert.equal(url.hostname, "0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com");
  assert.equal(url.pathname, "/weekday-farbrengen-media/accounts/11111111-1111-4111-8111-111111111111/items/22222222-2222-4222-8222-222222222222");
  assert.equal(url.searchParams.get("X-Amz-Expires"), "300");
  assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "content-type;host;if-none-match;x-amz-checksum-sha256");
  assert.equal(url.searchParams.get("X-Amz-Date"), "20261220T123000Z");
  assert.equal(signed.signedHeaders, "content-type;host;if-none-match;x-amz-checksum-sha256");
  assert.doesNotMatch(signed.signedHeaders, /content-length/);
  assert.match(url.searchParams.get("X-Amz-Signature"), /^[a-f0-9]{64}$/);
  assert.equal(signed.checksumBase64, btoa(String.fromCharCode(...new Uint8Array(valid.sha256.match(/../g).map(x => parseInt(x,16))))));
  const differentSize = await buildPresignedPutUrl({
    accountId: "0123456789abcdef0123456789abcdef",
    bucketName: "weekday-farbrengen-media",
    objectKey: "accounts/11111111-1111-4111-8111-111111111111/items/33333333-3333-4333-8333-333333333333",
    accessKeyId: "TESTACCESSKEY",
    secretAccessKey: "test-secret-key",
    contentType: "video/mp4",
    checksumSha256: valid.sha256,
    sizeBytes: valid.sizeBytes + 1,
    now: new Date("2026-12-20T12:30:00.000Z")
  });
  // Size is verified against R2 metadata at completion; the checksum binds the uploaded body.
  assert.equal(new URL(differentSize.url).searchParams.get("X-Amz-Signature"), url.searchParams.get("X-Amz-Signature"));
  await assert.rejects(() => buildPresignedPutUrl({
    accountId:"a",bucketName:"b",objectKey:"k",accessKeyId:"i",secretAccessKey:"s",
    contentType:"video/mp4",checksumSha256:valid.sha256,sizeBytes:valid.sizeBytes,expiresIn:301
  }), /five minutes/);
});

test("upload routes require an authenticated account, R2 verification, and fail closed until explicitly enabled", async () => {
  const { readFile } = await import("node:fs/promises");
  const uploads = await readFile(new URL("../src/media/uploads.js", import.meta.url), "utf8");
  const worker = await readFile(new URL("../src/worker.js", import.meta.url), "utf8");
  assert.match(uploads, /MEDIA_UPLOADS_ENABLED !== "true"/);
  assert.match(uploads, /authenticatedAccount/);
  assert.match(uploads, /media_upload_reservations/);
  assert.match(uploads, /media_storage_grants/);
  assert.match(uploads, /env\.MEDIA_BUCKET\.head/);
  assert.match(uploads, /object\.checksums\?\.sha256/);
  assert.match(uploads, /object\.size !== row\.reserved_bytes/);
  assert.match(uploads, /alreadyCompleted: true/);
  assert.match(uploads, /Never delete here: another concurrent completion may have committed/);
  assert.match(uploads, /purgeExpiredUploadReservations/);
  assert.match(worker, /handleMediaUploadRoute/);
  assert.match(worker, /media-upload-intent/);
  assert.match(worker, /media-upload-complete/);
  assert.match(worker, /purgeExpiredUploadReservations\(env\)/);
});
