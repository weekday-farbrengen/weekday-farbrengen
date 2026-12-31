-- Track Stripe subscription lifecycle event ordering separately from invoice payment events.
ALTER TABLE media_storage_subscriptions
  ADD COLUMN last_subscription_event_created INTEGER;
