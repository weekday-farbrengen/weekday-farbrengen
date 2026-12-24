# Weekday Farbrengen — Mandatory Post-Soft-Launch Issues & Live Acceptance

**Purpose:** A single holding document for anything that cannot be resolved through a reasonable, focused pre-launch attempt, plus the mandatory live acceptance work that begins only after the full-scope soft launch.

## Operating rules

- **No live testing before soft launch.** Do not perform live provider, browser/device, payment, media, or integrated end-to-end acceptance tests before the soft launch.
- Before launch, create/configure every required provider account, provision resources, configure secrets/webhooks/OAuth, and complete code/configuration integration.
- Automated CI, unit tests, static checks, and non-live configuration/code review may be performed before launch.
- Do not enter endless troubleshooting loops. Make a focused attempt; if blocked, record the blocker here with evidence, impact, owner action, and next step, then continue with other workstreams.
- A recorded issue is not silently considered resolved or accepted. After launch, triage it and pause only the affected feature when necessary.
- Security/privacy exposure, incorrect charges, lost media, unsafe deletion/archive behavior, and other material financial/data-loss risks remain stop-launch concerns.

## A. Mandatory live acceptance after soft launch

| Workstream | Required live verification | Status |
|---|---|---|
| Community & circles | Submit → review → approve → public listing → creator edit/cancel; confirm private address and management-link isolation | Pending |
| Calendar & discovery | Weekly/monthly, one-off, series, overnight end, Motzaei Shabbos, excluded dates, Hebrew dates, timezone, filters, feeds | Pending |
| Hachlotos / Sources / Resources | Suggestion → pending queue → draft → moderation → publish; Turnstile and no auto-publish | Pending |
| Blog / Nigunim / Duch / Contact | Submission moderation, links/embeds, contact delivery and admin routing | Pending |
| Browser-only recording | Permissions, audio/video recording, automatic download, no server upload, failure recovery | Pending |
| Hosted media | R2 multipart/resumable upload, cancellation, quota, checksums, download, delete, public view count, account isolation | Pending |
| Storage subscriptions | Stripe checkout, recurring invoices, first 2 GB included only for non-paying accounts, paid capacity billing, consent, failure, cancellation, portal, webhook retries | Pending |
| Livestreaming | Stripe checkout/refunds, RealtimeKit host, Mux ingest/playback, private/public viewing, shutdown/reconnect, notices, recording import | Pending |
| Admin & financial tools | Admin vs ordinary-user access, moderation permissions, durable inbox, actuals-only financial reconciliation | Pending |
| YouTube publishing | OAuth, official channel, user-specific playlists, publish/privacy/unpublish/retry | Pending |
| Email & abuse protection | Resend delivery, retries/outbox, preferences/unsubscribe, Turnstile, rate limits | Pending |
| Operations/security/recovery | Backup/restore, migrations, cron, rollback, monitoring, account isolation, privacy, accessibility, supported devices | Pending |

## B. Blockers deferred from pre-launch

Add entries only when a focused attempt cannot resolve an issue. Do not wait on one entry before progressing elsewhere.

| Date | Workstream | Blocker / exact symptom | Attempt made | Risk / affected feature | Required owner action | Next step / status |
|---|---|---|---|---|---|---|
| — | — | No blockers recorded yet | — | — | — | — |

## C. Post-launch defect log

| Date | Environment/device | Workstream | Reproduction steps | Expected vs actual | Severity | Evidence (no secrets/private data) | Fix / status |
|---|---|---|---|---|---|---|---|
| — | — | — | — | — | — | — | — |

## D. Owner reminder — long-term archive retention

**Reminder after soft launch:** decide and document the long-term retention period, retrieval process, deletion process, and user-facing disclosure for verified archive copies. Until this is decided, do not silently delete verified archive copies. The existing Day 88 copy / Day 89 checksum / Day 90 active-copy deletion process must not be interpreted as permission to delete the verified archive.

## E. Live-test evidence standard

For every completed live test, record date/time, environment, provider/account mode (test or production), browser/device, safe reproduction steps, expected result, actual result, and evidence. Never paste API keys, tokens, webhook secrets, private addresses, or private user data into this document.
