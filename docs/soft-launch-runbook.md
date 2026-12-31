# Weekday Farbrengen — Soft Launch Runbook

**Target:** The next controlled soft-launch window after code/static readiness is confirmed. No calendar date is fixed in this runbook.  
**Purpose:** Invite a limited first group to use the complete Weekday Farbrengen product and collect real feedback across every workstream.  
**Release type:** Full-scope controlled soft launch. Community, content, browser recording, hosted media/storage subscriptions, livestreaming, admin/financial tools, notifications, and YouTube publishing are all part of this launch target. No major product area is intentionally deferred. **All live testing happens after the soft launch.** Current provider resources and credentials are recorded in the Operations & Environment Inventory; remaining owner authorizations and decisions happen after soft launch. Live provider, browser, device, payment, media, and end-to-end acceptance testing must not be performed before launch. Automated CI/unit tests and non-live code/configuration checks may run before launch.

## 1. What the soft launch is for

The first launch should validate the complete product scope. Use the [full-scope launch map](full-scope-launch-map.md) as the master checklist. Browser recording, hosted recording/storage subscriptions, livestream scheduling/checkout/broadcast/playback, YouTube publishing, and actuals-only financial reporting are part of this same launch—not a later phase.

The community experience includes:

- Visitors can understand the purpose and find the relevant pages.
- A circle host can submit a weekday/weeknight circle for admin review.
- Only approved, active circles appear in public listings and maps.
- Public location details remain approximate; a private home address must never appear in public responses, cards, maps, calendar exports, or page source.
- Circle information, date rules, Hebrew-date display, recurring/one-off schedules, filters, and calendar exports behave as intended.
- Join/contact/notification flows give clear feedback and do not expose private information.
- Hachlotos, Sources, Resources, Blog, Nigunim, Duch, and Contact pages load and their relevant submissions are routed to the intended review/admin workflow.

Do not promise that every feature is fully tested merely because its page is visible.

## 2. Full-scope launch gates (not deferred features)

The following are part of this full-scope launch. Their accounts, provider resources, credentials, secrets, webhooks, OAuth, and code/configuration integrations must be prepared before launch. **Their live acceptance tests happen only after soft launch.** Keep customer-impacting actions behind appropriate release controls until the corresponding post-launch acceptance checks pass:

- **Hosted recording uploads and hosted-storage subscriptions:** create the Stripe Price at $0.76 per decimal 2 GB block per month, configure the dedicated webhook secret and restricted Billing Portal, provision private R2 and integrate the flows before launch. Keep customer uploads/charges behind release controls until the post-launch live acceptance checks pass.
- **Paid livestreaming:** configure Stripe, Mux and RealtimeKit accounts, credentials, webhooks, host preset, and integrated code before launch. Keep customer charges/broadcast activation behind release controls until post-launch live acceptance checks pass.
- **Recording import/playback and archive lifecycle:** provision and integrate R2 before launch. Do not claim live behavior is verified until post-launch upload/import/playback, checksum, restore, and deletion drills pass.
- **YouTube publishing:** complete Google OAuth and official channel/playlist authorization and integration before launch. Keep publishing behind a release control until post-launch live publishing/privacy/unpublish/retry checks pass.
- **Admin access:** never share the Admin token or the hidden admin URL as a substitute for proper authorization. The admin API must continue to reject unauthenticated and ordinary-account requests.

A visible page may be used for non-destructive review. Before launch, finish account/provider provisioning and code/configuration integration, but do not perform live acceptance tests. After launch, execute the live acceptance matrix with controlled test accounts/data. Do not expose unverified customer-impacting operations to general users before the corresponding checks pass.

## 3. Pre-launch preparation (no live acceptance testing)

Complete these before announcing the soft launch. These are configuration and code-readiness checks only; do not probe the live Production site, submit real forms, test provider endpoints, use test devices against the live service, run payment/upload/broadcast flows, or perform live signed-in security tests before the soft launch.

- [ ] Confirm all 12 workstreams are implemented in the release candidate and automated CI/unit/static checks pass.
- [ ] Create and configure every required external account: Stripe, Mux, RealtimeKit, Resend, Google/YouTube, and Cloudflare resources.
- [ ] Create the hosted-storage Stripe recurring Price at exactly $0.76 USD/month per decimal 2 GB block; configure the separate hosted-storage webhook secret and restricted Billing Portal configuration.
- [ ] Configure livestream Stripe products/prices, test-mode credentials, webhook endpoint/secrets/events, and refund settings.
- [ ] Configure Mux project credentials, webhook secret, signing keys, and playback settings.
- [ ] Configure RealtimeKit app/API credentials and host preset; record the external RTMP configuration as unverified until its post-launch live check.
- [ ] Provision private Production and Staging R2 buckets/bindings, CORS configuration, and archive paths.
- [ ] Configure Resend sender/domain and API credentials.
- [ ] Configure Google OAuth app/client, authorize the official YouTube channel, and prepare playlist permissions.
- [ ] Confirm required Worker secrets/configuration names are present without exposing values; verify Production and Staging resource separation.
- [ ] Confirm D1 migration files are included, backup/restore procedures are documented, rollback controls are prepared, and feature-release controls are in place.
- [ ] Confirm no known critical security, privacy, billing-logic, or irreversible-data-loss defect remains based on code review and automated checks.
- [ ] Do not mark any live behavior as verified. Record unresolved setup blockers in `docs/mandatory-post-soft-launch-issues.md` and continue with other workstreams.

## 4. Post-soft-launch live test matrix

**Timing rule:** Start this matrix only after the full-scope soft launch has begun. Do not perform these live tests before launch. Use real but low-risk test submissions. Avoid entering anyone's exact home address or unnecessary personal details.

### A. Circle lifecycle

- [ ] Submit a test circle with a safe public venue or an approximate public cross-street.
- [ ] Verify the submission is pending and not publicly visible before approval.
- [ ] Review and approve it in the admin portal.
- [ ] Verify the approved circle appears in All Farbrengens and the map.
- [ ] Verify neighborhood/city, English date, Hebrew date, weekday, local time, cadence, format, and place type are correct.
- [ ] Verify search and filters work before and after applying filters.
- [ ] Verify calendar export uses the correct local time zone and omits excluded/invalid dates.
- [ ] Verify the creator's private management link can request changes or cancellation without exposing private fields.
- [ ] Verify an edit request does not overwrite fields the host left unchanged.
- [ ] Verify suspended/canceled circles no longer appear publicly.
- [ ] Verify no exact private address is present in public API responses, map pins, cards, exports, or HTML.

### B. Scheduling and calendar rules

- [ ] Test a weekly circle and a monthly circle.
- [ ] Test a one-off circle and a series with an optional end date.
- [ ] Test an overnight meeting whose end time falls after midnight.
- [ ] Test Motzaei Shabbos with the setting enabled and disabled.
- [ ] Test an excluded date and at least one Hebrew-calendar blocked date.
- [ ] Check that the next English and Hebrew dates match the circle's local time zone.
- [ ] If a calendar or date result is uncertain, do not publish the affected circle until corrected.

### C. Join requests, notices, and email

- [ ] Submit a join request to an approved circle and verify the host/admin workflow receives it.
- [ ] Confirm private requester details are not exposed publicly.
- [ ] Test nearby-circle notification signup and self-service unsubscribe/preferences.
- [ ] Confirm admin inbox notices are created.
- [ ] Verify actual email delivery separately; a configured Resend secret alone is not proof of delivery. If delivery fails, keep the durable admin inbox as the source of truth and record the issue.

### D. Community content and feedback

- [ ] Submit a Hachlota suggestion; verify it is pending review.
- [ ] Submit a Source suggestion; verify it is pending review.
- [ ] Submit a Resource suggestion; verify it is pending review.
- [ ] Submit a Blog article; verify it is pending review and not public.
- [ ] Submit Contact/Feedback; verify it reaches the admin workflow.
- [ ] Verify the public libraries display approved content only.
- [ ] Review Nigunim links/embeds and the Duch page without assuming third-party sites will always be available.

### E. Devices and accessibility

- [ ] Android Chrome: homepage, directory, map, forms, and circle detail.
- [ ] iPhone/iOS Safari: same critical paths.
- [ ] Desktop Chrome/Edge/Safari: same critical paths.
- [ ] Check keyboard focus, labels, readable errors, and mobile form layout.
- [ ] Record browser/device, page, exact action, expected result, actual result, and a screenshot only when it contains no private information.

### F. Security and privacy

- [ ] Confirm unauthenticated `GET /api/admin/overview` returns HTTP 401.
- [ ] Confirm an ordinary signed-in account cannot use admin endpoints. Automated tests now cover the ordinary media-session cookie and Bearer-token forms; the separate live browser test is intentionally deferred until implementation is complete.
- [ ] Confirm public pages never expose Admin tokens, session tokens, private home addresses, private circle-management links, or private livestream tokens.
- [ ] Confirm private livestream links are never placed in public listings or referrers.
- [ ] Report any unexpected access, data exposure, or cross-account visibility immediately and pause the affected feature.

## 5. Post-soft-launch integrated media, payments, and provider acceptance

These tests are mandatory immediately after the full-scope soft launch. They are not pre-launch tasks. Before launch, create/configure the provider accounts, provision required resources, set secrets, and complete code/configuration integration; do not execute live acceptance tests:

1. After launch, live-verify Staging D1 migration state and exercise backup/restore recovery using test data.
2. Configure Stripe test mode and test payment intents, authentication-required flows, duplicate/out-of-order webhooks, refunds, failures, and email notices.
3. Verify Mux and RealtimeKit together, including host join, reconnect, start/stop, provider shutdown, and playback.
4. Verify recording import into the private R2 bucket, file size, SHA-256, visibility, download, and cleanup.
5. Verify multipart uploads, quota reservations, cancellation/retry, and the 10 GB per-file cap against real R2/browser behavior.
6. Verify subscription checkout, recurring invoice, payment failure, cancellation, consent, restricted Billing Portal, and webhook retry in Stripe test mode.
7. Verify Day 88 archive copy, Day 89 checksum, Day 90 pointer switch/deletion, restore, and failure alerts using test objects.
8. Complete Android, iOS Safari, and desktop tests for recording and livestream workflows.
9. Complete the separate live signed-in regular-account vs admin endpoint test.
10. Submit issue requests from separate signed-in accounts; verify category/notes, account-history isolation, full Admin queue visibility, status transitions, email notices, and multiple requests per account.
11. Verify admin refunds and account-review totals: exactly $20 does not flag, more than $20 flags red, full refund details remain visible, and flagged accounts retain normal access.
12. After launch, remind the owner to decide the long-term archive-retention policy. Until that decision is made, do not silently delete verified archive copies; preserve them and document the unresolved policy.

## 6. Pause / rollback triggers

Pause invitations or disable the affected feature if any of the following occurs:

- An unpublished circle, private address, private link, or private account detail becomes public.
- A non-admin account can access admin data or actions.
- A submission is lost, silently published, or assigned to the wrong review queue.
- A payment is attempted unexpectedly, duplicated, or cannot be reconciled.
- A recording upload, quota reservation, or archive operation could overwrite or delete user data.
- A calendar/time-zone error materially changes the advertised meeting date or time.
- The site is unavailable or a critical form cannot be submitted.

Preserve evidence without copying secrets or private user data into GitHub issues or chat. Record the affected route, approximate time, environment, and safe error details.

## 7. Launch status record

Before launch, update only account-setup and integration readiness; leave all live-test statuses pending. After launch, update this section after each test session:

| Area | Status | Notes / evidence |
|---|---|---|
| Production public-page smoke test | Not yet performed | |
| Circle submit → review → publish | Not yet performed | |
| Creator management and cancellation | Not yet performed | |
| Join requests and notifications | Not yet performed | |
| Calendar/date/time-zone behavior | Not yet performed | |
| Content suggestions and Blog review | Not yet performed | |
| Map privacy | Not yet performed | |
| Android / iOS / desktop (all launch features) | Not yet performed | |
| Email delivery | Not yet verified | |
| Livestream provider E2E | Pending — perform only after soft launch | |
| Hosted uploads and billing | Accounts/integration must be configured pre-launch; live verification only after soft launch | |
| Live signed-in regular-user security test | Pending — perform only after soft launch | |

**Important:** CI passing proves the automated checks passed. A successful Worker deployment proves the deployment workflow completed. Neither proves the live user experience or third-party providers have passed the tests above.


## 7. Current launch sequencing addendum — December 27, 2026

This addendum supersedes conflicting pre-launch owner-setup wording in Sections 2 and 3 above. The owner has directed that all remaining owner participation happen **after** the soft launch. Do not ask for provider setup, logins, authorizations, decisions, or live tests before then.

### Pre-soft-launch work we can complete without owner participation

- Complete source-level review and focused code fixes; run automated CI, dependency/security checks, unit tests, schema/migration validation, and non-live configuration review.
- Confirm production/staging isolation, release flags, migrations, and deployment workflow results.
- Keep unverified customer-impacting operations fail-closed. A successful deploy is not proof of live provider acceptance.
- Do not run live provider, payment, webhook, media, OAuth, email-delivery, browser/device, or integrated acceptance tests.

### Current provider and release-gate status

- Production Stripe livestream and hosted-storage resources/secrets are configured. Hosted storage has its Live product, $0.76 monthly Price per decimal 2 GB block, restricted Billing Portal configuration, dedicated endpoint, and separate webhook secret. Hosted uploads/billing and the dedicated webhook remain disabled pending post-launch acceptance.
- Production Mux credentials/signing keys/webhook and RealtimeKit app/token/host preset are configured. Do not set `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` until the post-launch RealtimeKit-to-Mux interoperability check passes; livestream checkout remains fail-closed.
- Google OAuth client credentials and token-encryption key are configured. The official channel is not connected; publishing remains explicitly disabled in all environments. Channel authorization and permission review happen after soft launch.
- Resend domain verification and final sender setup are intentionally last and happen after the other post-launch acceptance workstreams. Until then, use the durable in-app/admin inbox as the source of truth; do not claim email delivery is verified.
- Production hosted uploads remain disabled. Do not enable billing, uploads, livestream charging/broadcast, or YouTube publishing merely because a page or provider resource exists.

### Owner actions — post-soft-launch only

1. Participate in the live acceptance matrix using controlled accounts and low-risk test data.
2. Review the exact YouTube OAuth scopes, authorize the official channel, and prepare user-specific playlists; publishing stays disabled until publish/privacy/unpublish/retry acceptance passes.
3. Complete Resend domain/sender verification **last**, then test actual delivery, failure/retry, and outbox behavior.
4. Decide the long-term retention, retrieval, deletion, and user-facing disclosure for verified archive copies.
5. Give explicit approval for any production release-gate changes only after the corresponding acceptance evidence is recorded.

No owner action is a pre-launch task. The launch decision depends on our code/static readiness review, green automated checks, safe release gates, and absence of known critical source-level risks—not on completing live acceptance early.

## Staging deployment evidence — 2026-12-27

Manual Staging deployment run [#52102400425](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52102400425) succeeded on main commit `4ace92e3fabfc06d2b1e5d1c6d4b42576b11afc2`. Staging D1 migrations and Worker/assets deployment succeeded; Worker version `58a82892-3bab-4e39-8e60-b445bc4c1b2d`. Bindings point to the isolated Staging D1 and test R2 bucket. Staging Turnstile is configured.

**Outstanding configuration:** the run did not receive `STAGING_GOOGLE_MAPS_API_KEY`, so the key was not included in the atomic secret bundle. If it is not already present directly on the Staging Worker, add the Staging-only value to the GitHub Actions `staging` environment and rerun. Never use the Production key.

The run is not live acceptance. Complete the interactive map/intersection, calendar, submission, moderation, upload, and other acceptance steps below using Staging-only test data. Do not enable Production feature gates based on this deployment.


## Current-state reconciliation — December 28, 2026

This section supersedes older status statements above where they conflict with the verified results below. Historical deployment notes are retained as history, not as current state.

### Verified post-soft-launch checks
- **YouTube OAuth connection health: PASS.** Production PR #161 is deployed. The owner ran the read-only **Test connection** control and received: “Connection verified: Weekday Farbrengen. Google successfully refreshed the saved authorization. No videos or playlists were changed.” This confirms refresh-token health and official channel identity only. It does not test upload or playlist publishing. Keep `YOUTUBE_PUBLISHING_ENABLED=false`.
- **Google OAuth app status:** the owner verified the Google Console status is **In production**, user type External. Google Data Access states verification is not required for the requested scopes. Branding is not currently being shown and is deferred until after hard launch. Earlier statements that the app was not connected or remained in Testing are stale.
- **Production R2 source-object backup/restore: PASS for the test fixture.** The owner uploaded `weekday-farbrengen-restore-test.txt` to the Production source bucket `weekday-farbrengen-media`. Backup workflow [#52232211701](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52232211701) found one source object, backed up 137,468 bytes, verified the backup, and passed its restore self-test. This supersedes the earlier zero-object/empty-source-bucket result. It does not prove a hosted recording upload, playback, or archive lifecycle.
- The private R2 backup destination, integrity verification and approved retention schedule remain in place: daily 30 days, weekly 12 months, monthly 5 years. Do not delete the harmless test fixture without intentionally scheduling cleanup.

### Remaining acceptance boundary
- YouTube per-recording authorization, admin review, test upload, playlist creation, public visibility, and retry/recovery remain untested. Publishing stays disabled.
- Hosted-media browser upload/download/playback/quota/sharing and Stripe subscription/webhook/failure/cancellation/refund acceptance remain pending.
- Livestream Stripe test-mode checkout/refunds, RealtimeKit-to-Mux external RTMP interoperability, recording import/playback, provider reconnect/shutdown, and device checks remain pending.
- Circle, calendar, join-request, community-content, map-privacy, and device acceptance remain to be completed as tracked in the matrix and progress tracker. Passing unit tests and deployment workflows do not count as live acceptance.
- Resend sender verification and actual delivery/failure/retry remain deliberately last. Archive-retention policy, Worker configuration/secret recovery rehearsal, and approved RPO/RTO remain owner-dependent follow-ups.

### Deployment and authorization policy correction
The owner revoked the previous requirement for separate explicit authorization before Production deployments, remote D1 migrations, and Staging deployments. These may proceed as normal implementation work without asking for separate approval, while retaining all other project guardrails. This does not authorize enabling customer-impacting feature gates: hosted uploads/billing, livestream charging/broadcast, and YouTube publishing remain closed until their own acceptance evidence and explicit release approval.

## Staging deployment evidence — December 28, 2026

The owner triggered the manual current-main Staging workflow. Run [#52317800149](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52317800149) completed successfully:

- Application preflight and all required Staging-only credential checks passed.
- Staging secret/configuration preparation passed, remote Staging D1 migration step passed, and the isolated Staging Worker/assets deployment succeeded.
- Staging configuration included admin, Turnstile, Google Maps, Mux, RealtimeKit, and YouTube credentials. YouTube publishing remains disabled.
- Staging Stripe test-mode publishable/secret keys and billing webhook signing secrets were absent. Billing acceptance remains blocked until Staging-only test credentials and webhook secrets are configured. Never use Production Live credentials in Staging.
- This is a deployment/configuration milestone, not live feature acceptance. Continue the non-billing acceptance matrix using Staging-only data. Keep Production customer-impacting gates closed until their own acceptance evidence and explicit release approval.
- Latest Production deployment [#52309003375](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52309003375), Security [#52309003298](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52309003298), and CodeQL [#52309003320](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/52309003320) are all successful.
- Latest isolated remote D1 restore [#52308313280](https://github.com/ysero28/weekday-farbrengen-backup/actions/runs/52308313280) passed for 53 application tables and 133 application-owned schema objects. Full hosted-media library/pointer reconciliation, Worker reconstruction, secret recovery rehearsal, and owner-approved RPO/RTO remain open.


## L. Owner-directed Production-first execution policy — December 29, 2026

This policy supersedes earlier instructions in this runbook that direct the current completion work to Staging, including older Staging-only acceptance directions and historical owner-action sequencing. Historical Staging evidence remains in this document as historical evidence; it is not a direction to continue Staging work.

### Environment policy until the project reaches 100% completion

- **Production is the sole active project environment** for implementation validation, configuration review, operational verification, and acceptance work until the owner-approved project roadmap reaches 100% completion.
- Do not deploy to, configure, migrate, or run acceptance tests against Staging during this completion phase. Do not ask the owner to repeat Staging setup or testing.
- Treat the Production Worker, Production D1, and Production R2 resources as authoritative. Prefer read-only checks and controlled, reversible test records in Production.
- Track evidence across all roadmap categories as work proceeds, even when the current priority is hosted media and livestream, so completed work is not repeated.
- After all roadmap categories reach 100%, if future features are proposed, first take and verify a fresh Production backup and restore it into isolated Staging resources. Use that restored Staging environment for future feature development and testing. Do not use a stale Staging database or media snapshot.

### Production safety boundaries

Production-first does not authorize unsafe or irreversible testing:

- Never create an actual customer charge, subscription, refund, payout, or other financial movement merely to simulate a test. Do not send Stripe Sandbox-signed events to a Live webhook or mix Sandbox credentials/secrets with Live resources.
- For provider tests that require Sandbox/Test mode, do not use the Staging Worker. Use a separately isolated, explicitly designated test endpoint only if it is demonstrably part of the Production deployment and cannot mutate customer, billing, media, or account state. If no such safe path exists, mark that specific test blocked and use read-only Production verification or request an owner decision before changing architecture.
- Do not run destructive database, R2 object, archive-expiry, account-deletion, or bulk cleanup tests against real Production records. Use non-customer test fixtures with explicit identification and cleanup, or a non-mutating verification.
- Do not enable hosted uploads, billing, livestream checkout/broadcast, external RTMP, or YouTube publishing merely to make a test pass. Each customer-impacting release gate stays fail-closed until its required evidence is recorded and the owner explicitly approves activation.
- Before any Production operation that can send a real notification, expose content, charge money, delete/overwrite data, or affect a real account, state the impact and obtain explicit owner approval when the action is not already clearly authorized.
- Preserve privacy: never copy secret values, private livestream links, exact private home addresses, or customer personal data into chat, issues, or logs.

### Completion tracking

Use the owner-directed priority order and current project tracker as the source of truth:
1. Hosted media and livestream — first category to 100%.
2. Backup and disaster recovery.
3. Owner acceptance and operations.
4. Core website and functionality.
5. Full Production mode activation.

Update the relevant checklist/status evidence in each category whenever work completes, regardless of which category is currently the active priority. Do not repeat a test when its existing evidence still applies to the current Production code/configuration; rerun only when a relevant change invalidates that evidence.

**This policy changes the working environment, not the release gates:** Production-only execution does not mean Production features are automatically enabled or that unverified payment/media flows may be exercised against real customers.


## M. Owner-directed manual Cloudflare troubleshooting — December 30, 2026

The owner reports that the Cloudflare dashboard diagnostic/observability card does not work. **Never ask the owner to use that card again.** Do not link to it, repeat its workflow, or treat it as a prerequisite. When owner-side Cloudflare inspection is genuinely necessary, provide normal dashboard navigation and concise, sequential manual instructions. Ask for one screen/action at a time and explain exactly what to read or copy. Do not ask the owner to repeat an operation merely to make a dashboard widget work.

### Manual Worker log inspection

Use the Cloudflare dashboard's standard navigation, not the nonworking card:

1. Open the Cloudflare dashboard and select the account that owns the Weekday Farbrengen Production Worker.
2. Open **Workers & Pages** and select **weekday-farbrengen** (Production, not the Staging Worker).
3. Open **Observability** and then **Logs** / **Live Logs** (the exact tab label can vary with the dashboard layout).
4. If retained logs are available, set the time range to the time of the reported failure. Otherwise, use the live log stream only when a new, explicitly approved, non-destructive reproduction is appropriate.
5. Narrow the view to the request path and method, for example POST /api/account/credentials, and inspect the Worker exception/error entry around the reported time.
6. Share only the exception type, safe error message, source file/line if shown, and timestamp. Never share request bodies, passwords, password hashes/salts, cookies, authorization headers, session tokens, or other secrets/personal data.

Do not ask the owner to repeat credential enrollment just to generate a log. Do not ask for the password or any card/widget output. If the dashboard does not expose retained logs, continue with code review and a reviewed diagnostic change; only then ask for a new manual step if it is essential.

### Current credential-enrollment incident

The account settings page sends POST /api/account/credentials; the Worker routes it to handlePasswordAuthRoute, which resolves the signed-in account and calls setCredentials. The Worker outer catch logs the underlying exception server-side but returns only the generic “Server error.” response. The existing password-auth test is primarily static and does not execute a real credential-enrollment request against a D1 test database. Therefore the exact runtime exception remains unconfirmed until safe evidence is available. Do not claim a root cause or ask the owner to resubmit credentials. Add focused enrollment-path tests and safe diagnostics before considering a Production fix; diagnostics must never include credentials, hashes, salts, cookies, or session tokens.
