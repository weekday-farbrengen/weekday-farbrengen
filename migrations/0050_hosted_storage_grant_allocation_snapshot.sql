-- Track which approved storage grants are already included in a paid allocation.
-- New grants must require explicit customer consent before increasing recurring quantity.

ALTER TABLE media_storage_subscriptions
  ADD COLUMN grant_bytes_included INTEGER NOT NULL DEFAULT 0
  CHECK (grant_bytes_included >= 0);

ALTER TABLE media_storage_subscriptions
  ADD COLUMN pending_grant_bytes_included INTEGER
  CHECK (pending_grant_bytes_included IS NULL OR pending_grant_bytes_included >= 0);

-- Existing checkout quotes included all active grants that existed when the
-- local subscription row was created. Preserve that baseline during upgrade.
UPDATE media_storage_subscriptions
SET grant_bytes_included = COALESCE((
  SELECT SUM(g.bytes)
  FROM media_storage_grants g
  WHERE g.account_id = media_storage_subscriptions.account_id
    AND (g.revoked_at IS NULL OR g.revoked_at > media_storage_subscriptions.created_at)
    AND (g.expires_at IS NULL OR g.expires_at > media_storage_subscriptions.created_at)
    AND g.granted_at <= media_storage_subscriptions.created_at
), 0);