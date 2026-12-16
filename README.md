# Weekday Farbrengen

Mobile-first MVP for organizing small, steady weekday and weeknight farbrengen circles.

## Stack
- Cloudflare Worker: `src/worker.js`
- Static frontend: `public/`
- Cloudflare D1: `weekday-farbrengen-db`
- Hebrew calendar checks: `@hebcal/core`

## Local development
```sh
npm install
npm run db:migrate:local
npm run dev
```

## Deploy
The `npm run deploy` script first applies the D1 migrations remotely, then deploys the Worker and static assets:
```sh
npm install
npm run deploy
```

Cloudflare configuration is in `wrangler.jsonc`. The D1 binding must remain named `DB`, and the static asset binding must remain `ASSETS`.

Before using the admin panel, set a Worker secret named `ADMIN_TOKEN` in Cloudflare. The admin panel sends it as a Bearer token. Use a long, unique random value and do not commit it to GitHub.

## Important MVP limitations
This is a development MVP, not production-ready software. The current date validation checks weekday selection, owner-maintained excluded dates, Motzaei Shabbos toggle, and Hebrew-calendar festival flags. It does **not** yet calculate local sunset/nightfall boundaries or automatically exclude every Chassidic date / yoma depagra. The owner must maintain the excluded-date list.

Secure member/host accounts, host-visible join-request management and approval, email/SMS notifications, accurate next-session generation, valid per-circle calendar event times, resolution logs, circle splitting, and complete admin metrics/moderation still need implementation and testing. Do not publish sensitive home addresses or rely on this MVP for private member data until access controls are implemented and independently tested.
