-- Count approximate unique browser views for public recordings only.
-- The opaque viewer token is stored as a one-way hash; no IP or fingerprint is retained.
ALTER TABLE media_items ADD COLUMN public_view_count INTEGER NOT NULL DEFAULT 0
  CHECK (public_view_count >= 0);

CREATE TABLE media_public_views (
  id TEXT PRIMARY KEY,
  media_item_id TEXT NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
  viewer_hash TEXT NOT NULL CHECK (length(viewer_hash) = 64),
  created_at TEXT NOT NULL,
  UNIQUE(media_item_id, viewer_hash)
);

CREATE INDEX idx_media_public_views_item_created
  ON media_public_views(media_item_id, created_at);