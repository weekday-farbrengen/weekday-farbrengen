import test from "node:test";
import assert from "node:assert/strict";
import { matchesVerifiedArchiveObject } from "../src/media/subscription-archive.js";

const row = { size_bytes: 8_000_000, archive_etag: "verified-etag-123" };

test("active-copy deletion requires the archive object to retain its verified size and ETag", () => {
  assert.equal(matchesVerifiedArchiveObject(row, { size: 8_000_000, etag: "verified-etag-123" }), true);
  assert.equal(matchesVerifiedArchiveObject(row, { size: 8_000_001, etag: "verified-etag-123" }), false);
  assert.equal(matchesVerifiedArchiveObject(row, { size: 8_000_000, etag: "changed-etag-456" }), false);
  assert.equal(matchesVerifiedArchiveObject(row, null), false);
});

test("active-copy deletion fails closed when the verified archive has no stored ETag", () => {
  assert.equal(matchesVerifiedArchiveObject({ size_bytes: 8_000_000, archive_etag: null }, { size: 8_000_000, etag: "etag" }), false);
  assert.equal(matchesVerifiedArchiveObject({ size_bytes: 8_000_000 }, { size: 8_000_000 }), false);
});
