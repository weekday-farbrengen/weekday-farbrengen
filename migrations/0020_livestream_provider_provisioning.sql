-- A short lease prevents duplicate provider provisioning when a host double-clicks Start.
ALTER TABLE live_broadcasts ADD COLUMN provider_provisioning_lease_until TEXT;
ALTER TABLE live_broadcasts ADD COLUMN provider_provisioning_attempts INTEGER NOT NULL DEFAULT 0
  CHECK (typeof(provider_provisioning_attempts)='integer' AND provider_provisioning_attempts BETWEEN 0 AND 1000);
