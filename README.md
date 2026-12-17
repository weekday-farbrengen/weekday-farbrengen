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

## Map location lookup
Street suggestions use the Photon geocoding service. The final intersection/block lookup is routed through the same-origin Worker endpoint, which tries multiple OpenStreetMap Overpass instances. If those public services are unavailable, the lookup may temporarily fail; street autocomplete can still work independently.

## Important MVP limitations
This is a development MVP, not production-ready software. The current date validation checks the selected weekday, owner-maintained excluded dates, the Motzaei Shabbos toggle, and Hebrew-calendar flags for Yom Tov, Chol HaMoed, Rosh Chodesh, Shabbat Mevarchim, major/minor fasts, minor/modern holidays, Chanukah, and Yom Kippur Katan. It uses Hebcal's NOAA-based sunset and 8.5-degree nightfall calculation at the circle coordinates, with `America/New_York` as the current time-zone assumption. Motzaei Shabbos submissions must be after the calculated nightfall. The owner must still maintain the excluded-date list for Chassidic dates and yoma depagra not represented by the built-in flags. The times are calendar estimates, not halachic rulings; the owner should confirm the local practice with a rav or mashpia.

The map page uses Leaflet and OpenStreetMap tiles. Circle hosts enter a separate public street/cross-street description; the exact private address is never returned by the public circles API. The public description is geocoded on submission and the resulting coordinates are used for map pins. The map supports day/time filters and optional browser-based nearby sorting. Listings without coordinates remain visible in the list but do not receive a map pin.

Secure member/host accounts, host-visible join-request management and approval, email/SMS notifications, accurate next-session generation, valid per-circle calendar event times, resolution logs, circle splitting, and complete admin metrics/moderation still need implementation and testing. Do not publish sensitive home addresses or rely on this MVP for private member data until access controls are implemented and independently tested.
