-- Prevent overlapping resubscription cleanup workers from racing active-copy deletion.
ALTER TABLE media_archive_jobs ADD COLUMN cleanup_claimed_until TEXT;
