# Hosted media passwordless authentication

This change adds the first account sign-in flow for the hosted-media roadmap. It does not enable uploads, create an R2 bucket, or expose a media library.

## Flow
- The visitor explicitly submits an email address and confirms the hosted-media account disclosure.
- The Worker creates an active account only after that explicit request. Existing suspended or closed accounts are not reactivated.
- The Worker creates a cryptographically random 256-bit one-time token, stores only its SHA-256 hash, and emails a sign-in URL.
- The bearer token is placed in the URL fragment, so it is not sent in HTTP requests, referrers, or normal server access logs.
- The link expires after 10 minutes and is consumed once. A successful exchange creates a 30-day session.
- Sessions are stored as SHA-256 hashes and use a Secure, HttpOnly, SameSite=Lax, host-only cookie. Logout revokes the current session.
- Session lookup checks account status, revocation, and expiry on every request.

## Privacy and launch boundaries
- Hosted media is opt-in. The account page must disclose that authorized Weekday Farbrengen site operators can access hosted recordings; it is not end-to-end private.
- The email address is used for account access and service notices.
- No recording bytes, upload endpoint, R2 binding, playback endpoint, billing, or public sharing is introduced here.
- Sign-in request responses do not reveal whether an account exists.
- Sign-in tokens are never written to application logs. Email delivery failures use the existing admin notification path.
- Request and completion endpoints are subject to the Worker API edge limiter and application IP rate limits.

## Email configuration
The existing Worker email sender requires the RESEND_API_KEY secret. A verified sender/domain should be configured through NOTIFICATION_FROM. If email delivery is not configured or Resend rejects the message, the unused token is removed and the generic response is retained to avoid revealing account status; the existing admin email-failure notification records the delivery problem. Do not enable hosted uploads until email delivery has been verified.

## Routes
- POST /api/media/auth/request — explicit account creation/sign-in link request.
- POST /api/media/auth/complete — one-time link exchange for a session.
- GET /api/media/session — current session status.
- POST /api/media/auth/logout — revoke current session.

The account page UI and hosted recording features remain separate follow-up work.
