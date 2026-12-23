# Hosted Media Foundation — Stage 1

**Status:** Isolated implementation prototype; not connected to production routes or storage.

This stage adds independently testable primitives only:

- Email normalization for account lookup.
- Cryptographically random 256-bit opaque tokens and SHA-256 token hashing. Persist only hashes, never bearer tokens.
- Secure host-only session cookie construction and clearing.
- Included 2 GB base allowance plus active approved storage grants; paid storage subscriptions are priced from the first 2 GB.
- Quota accounting that includes committed bytes and active upload reservations.
- A fail-closed upload reservation decision helper.

## Deliberate non-goals

- No D1 migration is added or applied.
- No Worker route imports this module.
- No account/session records are created.
- No R2 bucket, binding, credentials, signed URL, or production resource is created.
- No deployment is triggered by this PR.

## Next stage

After review, integrate these primitives with a reviewed D1 schema and passwordless email verification flow in a separate PR. Add ownership-scoped account/session lookup and audit events before implementing any upload route. Production migrations must not be added until the Worker changes that use them are ready together.
