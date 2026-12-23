# Hosted media account and session schema

Migration `0013_hosted_media_accounts.sql` is a metadata-only foundation for the hosted recording service.

## Tables

- `media_accounts`: one account per normalized email address; explicit active, suspended, and closed states. Account creation and verification flows are not wired yet.
- `media_auth_tokens`: short-lived, single-use sign-in challenges. Only a SHA-256 token hash is persisted; the raw token is returned once by a future email flow and must never be logged.
- `media_sessions`: revocable sessions keyed by the SHA-256 hash of a 256-bit opaque cookie token. The browser receives the raw token only in the Secure, HttpOnly, host-only cookie.
- `media_storage_grants`: auditable administrator-approved extra capacity, with positive byte counts, reason, grantor, optional expiry, and paired revocation metadata.

## Security and lifecycle rules

- Normalize and validate email in application code before every lookup; the database adds uniqueness and basic normalization constraints.
- Auth challenges are purpose-limited to sign-in, expire, and can be consumed once. A later worker change must atomically consume the challenge before creating a session.
- Session validation must check hash match, account status, expiry, and revocation on every authenticated request. Never trust cookie presence alone.
- Sessions expire no later than the 30-day cookie lifetime. Later code should rotate/revoke sessions on account suspension or closure.
- Storage grants count only when not revoked and not expired. The 2 GB base allowance remains application policy, not a mutable grant row; paid hosted-storage subscriptions charge for the full allocation starting at this base amount.
- No IP address, user-agent string, recording metadata, recording bytes, payment data, or credentials are stored by this migration.
- The schema is not yet connected to routes, email delivery, R2, billing, or the production Worker.

## Deployment safety

This PR adds a numbered D1 migration but does not apply it. The existing deploy command applies migrations when a merged change reaches the production deployment workflow. Review CI and the migration carefully before merge; no account signups or hosted uploads are enabled by this schema alone.
