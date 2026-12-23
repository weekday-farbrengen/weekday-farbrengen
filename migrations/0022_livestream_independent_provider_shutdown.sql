-- Track each provider independently. One confirmed shutdown is enough to
-- prove that the public stream is cut and release the unstarted payment refund.
ALTER TABLE live_broadcasts ADD COLUMN mux_shutdown_status TEXT NOT NULL DEFAULT 'pending'
  CHECK (mux_shutdown_status IN ('not_required','pending','succeeded'));
ALTER TABLE live_broadcasts ADD COLUMN realtimekit_shutdown_status TEXT NOT NULL DEFAULT 'pending'
  CHECK (realtimekit_shutdown_status IN ('not_required','pending','succeeded'));

UPDATE live_broadcasts SET
  mux_shutdown_status=CASE WHEN mux_live_stream_id IS NULL THEN 'not_required' ELSE 'pending' END,
  realtimekit_shutdown_status=CASE WHEN realtimekit_meeting_id IS NULL THEN 'not_required' ELSE 'pending' END;
