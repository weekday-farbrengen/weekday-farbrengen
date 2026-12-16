# Weekday Farbrengen Platform

Mobile-first platform for starting and sustaining small weekday farbrengens. The website content in sections 3–8 follows the owner-provided build brief.

## Current implementation
- Home mission, how-it-works strip, Why page with eight expandable source cards.
- Find Your Structure: three-question / seven-answer quiz, top and runner-up results, seven format cards.
- Directory and circle-submission flow with weekly/monthly cadence and fixed venue/time fields.
- Motzaei Shabbos setting and owner-maintained excluded-date list.
- D1-backed approval workflow, join-request and notification capture endpoints.
- Session print card and editable copy-only chabad.ai packet prompt.
- Admin overview and settings protected by ADMIN_TOKEN.
- Responsive layout and browser-native RTL support when Hebrew text is entered.

## Cloudflare setup
1. Create a D1 database named `weekday-farbrengen`.
2. Replace `REPLACE_WITH_D1_DATABASE_ID` in `wrangler.jsonc` with the database ID.
3. Install dependencies: `npm install`.
4. Apply schema: `npx wrangler d1 migrations apply weekday-farbrengen --remote`.
5. Set admin secret: `npx wrangler secret put ADMIN_TOKEN`.
6. Deploy: `npm run deploy`.

The Worker uses a Worker entry point with static assets bound as `ASSETS`; it is not configured as a static-assets-only Worker.

## Important implementation limits
- The form's exclusion check currently validates the submitted first date and festival flag, plus the manually maintained exact-date list. A complete Hebrew-calendar exclusion workflow must be expanded to validate every generated recurrence and sunset-to-nightfall boundaries; do not treat this as fully production-safe scheduling yet.
- The UI has no full account/login/role management yet. Admin token protects moderation/settings; host identity and private home address approval workflow need hardening before public launch.
- Join requests and notification signups are stored, but outbound host notifications/email/SMS are not wired.
- Next-session recurrence generation, calendar feed with fully populated event dates, split-circle workflow, resolution log, reminder delivery, metrics for sessions/resolutions/splits, report moderation, and format-page editing are follow-on work.
- Weekly content packet text is a copyable prompt only. No chabad.ai integration and no generated packet content are provided by this site.
- The platform does not provide halachic rulings. Refer personal and halachic questions to each participant's rav or mashpia.
