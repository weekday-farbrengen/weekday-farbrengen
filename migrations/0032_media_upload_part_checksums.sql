-- Store server-verified per-part hashes for large hosted-media multipart uploads.
-- media_items.sha256 is interpreted according to checksum_type:
--   sha256-full-file-v1       = SHA-256 of the complete object (existing/imported items)
--   sha256-part-manifest-v1   = SHA-256 of the canonical manifest of verified part SHA-256 values
ALTER TABLE media_items ADD COLUMN checksum_type TEXT NOT NULL DEFAULT 'sha256-full-file-v1'
  CHECK (checksum_type IN ('sha256-full-file-v1','sha256-part-manifest-v1'));

CREATE TABLE media_upload_parts (
  id TEXT PRIMARY KEY NOT NULL,
  reservation_id TEXT NOT NULL REFERENCES media_upload_reservations(id) ON DELETE CASCADE,
  media_item_id TEXT NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES media_accounts(id) ON DELETE CASCADE,
  part_number INTEGER NOT NULL CHECK (typeof(part_number)='integer' AND part_number BETWEEN 1 AND 10000),
  size_bytes INTEGER NOT NULL CHECK (typeof(size_bytes)='integer' AND size_bytes BETWEEN 1 AND 33554432),
  sha256 TEXT NOT NULL CHECK (length(sha256)=64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  etag TEXT NOT NULL CHECK (length(etag) BETWEEN 1 AND 128),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (reservation_id, part_number)
);

CREATE INDEX idx_media_upload_parts_item
  ON media_upload_parts(media_item_id, account_id, part_number);
CREATE INDEX idx_media_upload_parts_reservation
  ON media_upload_parts(reservation_id, account_id, part_number);
