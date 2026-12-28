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

## Livestream and hosted media — implementation present, launch verification outstanding

The livestream and hosted-media code has substantial automated coverage, but external provider/device acceptance is not complete. These features are part of the full-scope launch target. Provider resources and credentials are configured as recorded in the Operations & Environment Inventory; remaining owner authorizations and decisions happen after soft launch. Perform all live provider/device acceptance only after soft launch.

- Paid livestream checkout and provider start remain fail-closed until required Stripe/Mux/RealtimeKit configuration is present. Production Stripe/Mux/RealtimeKit credentials are configured; set `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED=true` only after the post-launch live interoperability test passes. Do not set `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED=true` before that test.
- Hosted recording uploads and hosted-storage billing remain **disabled in Production**. Do not enable `MEDIA_UPLOADS_ENABLED` or configure live hosted-storage billing without the separate release gates and explicit approval.
- Hosted-storage pricing is $0.76 per decimal 2 GB block per month; once subscribed, the full approved allocation including the first 2 GB is billed. One subscription line item uses the total block count.
- Google OAuth client credentials are configured; official channel authorization and playlist setup happen after soft launch. Keep publishing behind a release control until post-launch live publishing/privacy/unpublish/retry checks pass.
- Real Stripe test-mode flows, Mux/RealtimeKit interoperability, R2 upload/import/playback/archive drills, and Android/iOS/desktop media acceptance remain outstanding.

## Current release status

A successful CI run or Worker deployment is not proof that live provider integrations, email delivery, browser behavior, or device compatibility have passed. The full-scope soft launch is not ready until every workstream in the [full-scope launch map](docs/full-scope-launch-map.md) has the required acceptance evidence. Keep the [soft-launch runbook](docs/soft-launch-runbook.md) and [operations inventory](docs/operations-environment-inventory.md) current after each verified change.


## Current soft-launch sequencing — December 27, 2026

The current [soft-launch runbook](docs/soft-launch-runbook.md) and [operations inventory](docs/operations-environment-inventory.md) supersede older pre-launch setup wording in this README. Production Stripe livestream/hosted-storage resources, Mux credentials/webhook, RealtimeKit app/token/preset, and YouTube OAuth client credentials are configured. No live acceptance has been performed.

**No owner action is required before soft launch.** Owner login, YouTube channel authorization and scope review, archive-retention decision, and Resend domain/sender verification (last) all happen after soft launch. Until post-launch acceptance passes, keep hosted uploads/billing disabled, livestream checkout fail-closed, `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED` unset, and YouTube publishing false in all environments. The durable in-app/admin inbox remains the notification source of truth until Resend is verified.


## Soft-launch verification update — December 28, 2026

The controlled soft launch is active. Live acceptance is permitted, but customer-impacting feature gates remain closed until each workstream passes its acceptance checks and the owner approves release. The official YouTube channel's saved OAuth authorization has passed a read-only refresh/channel-identity check; publishing remains disabled. The Production R2 backup/restore workflow has also passed against one actual harmless source-bucket test object. These checks do not constitute YouTube publishing or hosted-media product acceptance. See the current [post-soft-launch progress tracker](docs/post-soft-launch-progress.md) and [operations inventory](docs/operations-environment-inventory.md) for the remaining work.
