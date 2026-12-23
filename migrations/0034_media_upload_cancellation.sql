-- Keep the existing reservation status CHECK constraint unchanged.
-- A pending cancellation remains an active quota reservation until R2 cleanup
-- is confirmed, while this timestamp blocks new part writes and completion.
ALTER TABLE media_upload_reservations ADD COLUMN cancel_requested_at TEXT;

CREATE INDEX idx_media_upload_reservations_cancel_cleanup
  ON media_upload_reservations(status, cancel_requested_at, expires_at);
