# Weekday Farbrengen

Mobile-first directory and host-submission starter for regular weekday farbrengens.

## Included
- Responsive Hebrew-ready page structure and RTL-capable document foundation.
- Home, Why a Farbrengen, seven gathering formats, Find a Farbrengen, Start a Circle, and About sections.
- Public directory reads only approved circles.
- Host submissions are pending moderation.
- Private home addresses are not collected as a separate field; use a public venue or general meeting point only.
- Copy-only gathering-packet prompt; no chabad.ai integration.
- Cloudflare Worker + static assets + D1 schema.

## Cloudflare setup
1. Create a D1 database named `weekday-farbrengen`.
2. Replace `REPLACE_WITH_D1_DATABASE_ID` in `wrangler.jsonc` with the database ID.
3. Run `npm install`.
4. Run `npx wrangler d1 migrations apply weekday-farbrengen --remote`.
5. Set an admin secret: `npx wrangler secret put ADMIN_TOKEN`.
6. Deploy with `npm run deploy`.

The current MVP does **not** yet implement user accounts, host logins, role management, Hebrew-calendar date validation, excluded-date administration, or the Motzaei Shabbos toggle. Those are required follow-on items before relying on scheduling as authoritative. Shabbos and festival date exclusions are currently stated as a directory policy, not programmatically enforced.

## Admin moderation
Pending records can be approved or rejected through `POST /api/admin/circles/:id` with header `Authorization: Bearer <ADMIN_TOKEN>` and JSON body `{"status":"approved"}` or `{"status":"rejected"}`. A proper admin interface is not yet included.

## Important
The exact long-form wording from the original project brief should be restored before public launch. This is a functional foundation, not a finished production platform.
