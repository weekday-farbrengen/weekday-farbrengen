# Weekday Farbrengen

Mobile-first platform for organizing small, steady weekday and weeknight farbrengen circles.

The project is preparing for a **full-scope controlled soft launch**: circles and scheduling, public content libraries, blog and feedback, browser recording, hosted media and storage subscriptions, livestreaming, admin/financial tools, notifications, and YouTube publishing are all part of the launch target. Provider configuration and end-to-end acceptance are required work toward this launch, not a later product phase.

See the [full-scope launch map](docs/full-scope-launch-map.md), [soft-launch runbook](docs/soft-launch-runbook.md), and [operations/environment inventory](docs/operations-environment-inventory.md).

## Stack

- Cloudflare Worker: `src/worker.js`
- Static frontend: `public/`
- Cloudflare D1: `weekday-farbrengen-db`
- Cloudflare R2: private media buckets through the `MEDIA_BUCKET` binding
- Hebrew calendar and zmanim: `@hebcal/core`

## Local development

```sh
npm install
npm run db:migrate:local
npm run dev
```

Run automated tests with:

```sh
npm test
```

## Deployment

The `npm run deploy` script applies the Production D1 migrations remotely and then deploys the Worker and static assets:

```sh
npm install
npm run deploy
```

Do not run this casually: it changes the live Production database schema and Worker. Use the reviewed GitHub deployment workflow and the project's release/approval process. Staging has a separate `npm run deploy:staging` script.

Cloudflare configuration is in `wrangler.jsonc`. The D1 binding must remain named `DB`, and the static asset binding must remain `ASSETS`.

## Admin access and notifications

- Admin API routes require the `ADMIN_TOKEN` Worker secret in an `Authorization: Bearer` header. Use a long, unique random value and never commit it or paste it into chat/logs.
- Unauthenticated requests and ordinary hosted-media account sessions are not administrator credentials; regression tests require HTTP 401 for those requests.
- The Admin dashboard maintains a durable inbox for circle submissions, join requests, content suggestions, and delivery failures.
- Email uses Resend. Configure `RESEND_API_KEY`, `ADMIN_EMAIL`, and a verified `NOTIFICATION_FROM` sender as appropriate. A configured key alone is not proof that real mail delivery works; verify with a real mailbox during acceptance testing.

## Circles, scheduling, and privacy

- Circle submissions are reviewed before public listing. Hosts use their private creator-management link for circle changes and lifecycle actions; join requests are scoped to the circle and its host.
- Public listings and map pins use an approximate public location. The exact private meeting address is not returned by the public circles API. After a host approves a join request, the private meeting details are sent only to that applicant.
- Circle scheduling stores an IANA time zone, first meeting date, and recurring/one-off schedule. Calendar previews and next-session displays use the circle's local time zone and location.
- Date checks use the selected weekday, owner-maintained excluded dates, the Motzaei Shabbos setting, Hebrew-calendar observances, and local sunset/nightfall calculations. These are calendar estimates, not halachic rulings. The owner must maintain community-specific excluded dates not represented by built-in flags and should confirm local practice with a rav or mashpia.
- Circle creators should never enter an exact home address into a public-location field. Use the separate private-address field only when needed for host operations.

## Map lookup

Intersection verification uses Google Maps Geocoding only. There are no TomTom, HERE, or OpenStreetMap geocoding fallbacks: if Google is unavailable, misconfigured, over quota, or cannot confirm an intersection, the form fails closed instead of silently switching providers. Google Places (New) powers address, street, and neighborhood type-ahead suggestions; Google Geocoding resolves selected place coordinates and confirms intersections. These Google-backed lookups are proxied through the Worker so the API key is never exposed in browser code. The Google API key belongs only in Worker secrets, never in frontend code or Git. Configure both Google Maps Geocoding API and Places API (New) for the same key in Staging and Production.

The map uses Leaflet/OpenStreetMap tiles. Listings without coordinates remain visible in list views but do not receive a map pin.

## Livestream and hosted media — current Production status (December 30, 2026)

The current Production configuration is not the same as the older pre-launch snapshots below. Hosted uploads are enabled; their real upload/resume/cancel/quota/isolation/download/playback/archive acceptance is still outstanding. Livestream checkout and provider startup remain fail-closed because the RealtimeKit-to-Mux interoperability confirmation has not been made.

- Production `MEDIA_UPLOADS_ENABLED=true` is present in `wrangler.jsonc` and was deployed by PR #191 / Production deployment #381. The `MEDIA_BUCKET` binding targets the private Production bucket `weekday-farbrengen-media`. Do not describe hosted uploads as disabled; do not treat the flag as evidence that upload workflows have passed acceptance.
- Hosted-storage subscription configuration identifiers and both Production Stripe webhook destinations are recorded as configured; Stripe confirmed successful `200 OK` delivery of a signed ping to each destination on December 29. This proves webhook transport only, not checkout, recurring invoice, cancellation, refund, or account lifecycle acceptance. Keep customer billing release-gated until that acceptance is complete and approved.
- Livestream code requires Mux and RealtimeKit configuration plus `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED=true` before paid checkout/provider start can proceed. The confirmation flag remains unset. Do not set it until the actual RealtimeKit-to-Mux RTMP path, playback, shutdown, and recovery are verified.
- The scheduler SQL ambiguity in `unstarted_livestream_refunds` was fixed in PR #189 and a subsequent Production scheduled run succeeded. That proves the query executes, not that a real refund lifecycle has been accepted.
- Automated auth regression fixes in PRs #201 and #202 are deployed; the owner confirmed username/password sign-in works. This does not replace hosted-media/livestream acceptance.
- Remaining evidence: hosted upload/resume/cancel/quota/account-isolation/download/playback/archive; Stripe billing and refund lifecycle; real RealtimeKit/Mux broadcast, playback, reconnect/shutdown, and recording import; and Android Chrome, iOS Safari, and desktop acceptance.

## Current release status

A successful CI run or Worker deployment is not proof that live provider integrations, email delivery, browser behavior, or device compatibility have passed. The full-scope soft launch is not ready until every workstream in the [full-scope launch map](docs/full-scope-launch-map.md) has the required acceptance evidence. Keep the [soft-launch runbook](docs/soft-launch-runbook.md) and [operations inventory](docs/operations-environment-inventory.md) current after each verified change.


## Current soft-launch sequencing — December 27, 2026

The current [soft-launch runbook](docs/soft-launch-runbook.md) and [operations inventory](docs/operations-environment-inventory.md) supersede older pre-launch setup wording in this README. Production Stripe livestream/hosted-storage resources, Mux credentials/webhook, RealtimeKit app/token/preset, and YouTube OAuth client credentials are configured. No live acceptance has been performed.

**No owner action is required before soft launch.** Owner login, YouTube channel authorization and scope review, archive-retention decision, and Resend domain/sender verification (last) all happen after soft launch. Until post-launch acceptance passes, keep hosted uploads/billing disabled, livestream checkout fail-closed, `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` unset, and YouTube publishing false in all environments. The durable in-app/admin inbox remains the notification source of truth until Resend is verified.


## Soft-launch verification update — December 28, 2026

The controlled soft launch is active. Live acceptance is permitted, but customer-impacting feature gates remain closed until each workstream passes its acceptance checks and the owner approves release. The official YouTube channel's saved OAuth authorization has passed a read-only refresh/channel-identity check; publishing remains disabled. The Production R2 backup/restore workflow has also passed against one actual harmless source-bucket test object. These checks do not constitute YouTube publishing or hosted-media product acceptance. See the current [post-soft-launch progress tracker](docs/post-soft-launch-progress.md) and [operations inventory](docs/operations-environment-inventory.md) for the remaining work.


## Current operating boundary — December 30, 2026

Until the full project reaches 100%, all development, configuration, and testing must target Production only; do not use Staging. Do not send synthetic payment events to Production Live webhooks, create live charges/refunds, or run destructive/irreversible tests. Complete implementation and automated checks before asking the owner to perform the combined manual acceptance. After the project reaches 100%, future feature work must first back up Production and restore it to Staging before Staging is used.
