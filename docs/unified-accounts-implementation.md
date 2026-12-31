# Unified accounts and administrator access

## Implementation status

The implementation was merged in PR #194 (squash commit 4e4470c55624203d220605bdd8f4cd1c55ce11e3) and deployed to Production on 2026-12-30. The deployment's application preflight, remote D1 migration, secret preparation, and atomic Worker/assets deployment all succeeded. Worker version: 3d240476-77d1-44f9-a052-8214d4baa05d. Manual end-to-end acceptance testing has not yet been performed. Production remains the only deployment target; no Staging environment is used.

## User accounts

- A public Log In / Create Account entry point sends a one-time email sign-in link.
- Sign-in links expire after 10 minutes and are consumed once.
- User session tokens are opaque, stored only as SHA-256 hashes, and carried in a Secure, HttpOnly, host-only cookie.
- User sessions have a 30-day expiry and are revoked on sign-out.
- Creating a general user account does not create a hosted-media account, start a subscription, or activate billing.
- When an email address is verified, the account is linked to existing hosted-media accounts and circles only where the normalized email matches exactly.
- New circle submissions made while signed in are associated directly with that user account.
- Existing private creator links remain supported. A verified circle owner can also use the account session to open the existing circle-management page and manage the circle and pending join requests.
- The account dashboard lists owned circles, linked hosted recordings, and livestream drafts/broadcasts.

## Hosted media and livestream identity

The general account and existing hosted-media identity remain distinct records, preserving hosted-media opt-in. Their sessions share a secure cookie only after the user has an existing linked hosted-media account. A user who has not opted into hosted media receives no hosted-media account or media access.

Hosted-media login also creates or links the general user identity after email verification, so existing media customers can use the new account dashboard without losing their current access.

## Administrator access

- The existing owner ADMIN_TOKEN and ADMIN_EMAIL are used once to bootstrap the initial owner account and establish a server-side administrator session.
- Administrator sessions are opaque, hashed, Secure, HttpOnly, host-only cookies with a 12-hour expiry.
- Refreshing the admin portal checks the server session; the browser does not persist the bearer token.
- The owner can invite additional administrators by verified email. Invitation links are single-use and expire after seven days.
- The owner can revoke an administrator; revocation also invalidates all of that administrator's sessions.
- Administrator invitations and access changes are recorded in admin_audit_log.
- Existing bearer-token admin access remains temporarily for compatibility during migration review.

## Release and safety boundaries

- Hosted-storage billing remains separate and is not activated by account creation.
- Livestream payment and provider release gates are unchanged.
- No checkout, payment, refund, live broadcast, R2 object, or customer-data test is performed as part of this implementation.
- All requests use same-origin protections, route-specific rate limits, and bounded JSON bodies.

## Acceptance testing after deployment

1. Create a general account with an email address that has no hosted-media account. Confirm sign-in persists after refresh and no media account or billing record is created.
2. Sign out and confirm the session is revoked.
3. Sign in with an email already associated with a hosted-media account. Confirm the existing media library and livestream drafts are available through the same account session.
4. Sign in with an email matching an existing circle creator. Confirm the circle appears in the dashboard and its management page works without the old private link.
5. Create a circle while signed in. Confirm the new circle is associated with the signed-in user and appears in the dashboard.
6. Bootstrap the owner admin session, refresh the admin portal, and confirm access persists without re-entering the owner token.
7. Invite a second administrator, accept the invitation, refresh the portal, and confirm the new administrator session works.
8. Revoke the invited administrator and confirm all of their active sessions stop working.
9. Verify account isolation by attempting to access another user's circles, media, and livestreams.
10. Confirm no payment or livestream release gate was opened by the account changes.


## Optional username/password authentication

Migration `0048_username_password_credentials.sql` adds optional username/password credentials for general user accounts and administrator accounts. Email-link authentication remains available for both account types: users retain the existing one-time login link, while administrators can request a one-time sign-in link after their administrator account has been activated. Owner bootstrap and administrator invitation links remain supported.

- User credentials are enrolled from the signed-in account dashboard.
- Administrator credentials are enrolled from the administrator portal after the first owner bootstrap or invitation acceptance.
- Usernames are normalized to lowercase and constrained to 3–24 letters, digits, dots, underscores, or hyphens. User and administrator username namespaces are separate.
- Passwords require 12–128 characters and are stored as PBKDF2-HMAC-SHA-256 hashes with per-account random salts and 310,000 iterations.
- Password reset links are single-use and expire after 30 minutes; administrator email sign-in links are single-use and expire after 10 minutes.
- Password reset revokes existing sessions, including linked hosted-media sessions for users.
- Password login, credential enrollment, and reset endpoints have application rate limits. Email-based recovery responses do not disclose whether an account exists.
- Existing account sessions remain refresh-persistent. Credential enrollment does not create a hosted-media account or enable billing.

Manual browser acceptance is still required for user enrollment/login/reset, administrator bootstrap/invitation/enrollment/login/reset, session persistence, username collision handling, and existing email-link sign-in.
