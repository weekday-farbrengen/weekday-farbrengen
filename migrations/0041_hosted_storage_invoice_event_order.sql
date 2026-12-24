-- Prevent delayed Stripe invoice events from overwriting newer payment state.
ALTER TABLE media_storage_subscriptions
  ADD COLUMN last_payment_event_created INTEGER;
