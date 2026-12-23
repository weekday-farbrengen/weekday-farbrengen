-- Record that the admin was durably alerted when a livestream email exhausts retries.
ALTER TABLE live_broadcast_email_outbox ADD COLUMN admin_alerted_at TEXT;
