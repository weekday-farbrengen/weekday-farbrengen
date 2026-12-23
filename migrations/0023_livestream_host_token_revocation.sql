-- Persist revocation of the host's RealtimeKit participant independently from
-- meeting shutdown. Deleting the participant invalidates every issued token.
ALTER TABLE live_broadcasts ADD COLUMN realtimekit_host_revocation_status TEXT NOT NULL DEFAULT 'not_required'
  CHECK (realtimekit_host_revocation_status IN ('not_required','pending','succeeded'));

UPDATE live_broadcasts SET realtimekit_host_revocation_status=CASE
  WHEN realtimekit_host_participant_id IS NULL THEN 'not_required'
  WHEN realtimekit_shutdown_status='succeeded' OR status IN ('ended','cancelled','expired') THEN 'succeeded'
  ELSE 'pending'
END;
