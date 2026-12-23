-- Track the most recent encoder connection and pending disconnect so a
-- reconnect within Mux's reconnect window does not end or overbill a session.
ALTER TABLE live_broadcasts ADD COLUMN mux_last_connected_at TEXT;
ALTER TABLE live_broadcasts ADD COLUMN mux_disconnected_at TEXT;
