-- Persist the opaque R2 multipart upload handle for authenticated part and cleanup routes.
ALTER TABLE media_upload_reservations ADD COLUMN multipart_upload_id TEXT;
