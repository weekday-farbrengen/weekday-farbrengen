# Weekday Farbrengen — Operations Inventory

**Last reviewed:** 2026-12-20  
**Purpose:** Keep a durable, factual record of repositories, deployments, infrastructure, configuration names, operational changes, and unresolved work. Update this file whenever infrastructure or deployment configuration changes.

## Evidence labels

- **Verified in repository:** Read directly from the organization repository's current `main` branch.
- **Verified by GitHub connector:** Returned directly by the connected GitHub Organization installation.
- **User-reported:** Reported during project troubleshooting; not independently inspected in the live provider dashboard.
- **Unverified / needs review:** Must not be treated as current until checked.

Do not record secret values, API tokens, passwords, private keys, or other credentials here.

## 1. GitHub ownership and repositories

### Organization repository — verified by GitHub connector

- Organization: `weekday-farbrengen`
- Repository: [weekday-farbrengen/weekday-farbrengen](https://github.com/weekday-farbrengen/weekday-farbrengen)
- Visibility: Public
- Default branch: `main`
- Connected GitHub App installation: organization installation ID `195066955`
- Connected account has repository permissions: admin, maintain, push, pull, and triage.
- Repository ID: `1498965928`

This organization repository is distinct from the personal-account repository and the disaster-recovery repository. The organization provides a shared ownership/administration location; actual organization member and team membership still needs a separate review.

### Personal repository — previously established project context

- `ysero28/weekday-farbrengen`
- Keep distinct from the organization repository above.
- Current synchronization/relationship between the personal and organization repositories: **unverified**. Do not assume they are identical or that changes are mirrored.

### Disaster-recovery repository — previously established project context

- `ysero28/weekday-farbrengen-backup`
- Private backup repository, separate from the application and organization repository.
- Previously established purpose: disaster recovery (D1 export, source archive, checksums, dated recovery releases).
- Backup workflow history: earlier workflow correction followed by three successful runs was reported in project history. Current workflow health must be checked in GitHub Actions before relying on it.

## 2. Organization repository branches and work in progress

**Verified branch names returned by GitHub:**

- `main`
- `feature/hosted-media-library`
- `feature/hosted-media-passwordless-auth`
- `feature/hosted-media-accounts-schema`
- `feature/hosted-media-foundation`
- `feature/hosted-media-upload-schema`
- `feature/browser-only-recording`
- `docs/hosted-recording-architecture`
- `security/multi-admin-foundation`
- `security/email-delivery-diagnostics-codeql`
- `security/isolated-media-staging`
- Other security, configuration, and bug-fix branches are present.

Branch existence does not establish that a change is merged, deployed, or production-ready. Check pull request status and deployment history before making that claim.

**Live pull-request status checked 2026-12-20:** PR #35 is the only open pull request returned by the connector. It is open, not draft, targets `main`, and has 23 commits. Do not merge it without explicit approval.

## 2A. Pull request and implementation status — checked 2026-12-20

### Open pull request

- **PR #35 — Add private hosted media library, playback, and downloads**
- Branch: `feature/hosted-media-library`
- State: open, ready for review (not draft), targets `main`
- The PR describes account-scoped library access, private streaming/downloads, browser-to-private-R2 upload, and server-side checksum/size verification.
- It states that `MEDIA_UPLOADS_ENABLED` remains off and no environment is enabled by this PR.
- This PR has 23 commits. It is not merged or deployed by virtue of being open.

### Recently merged media prerequisites

- PR #34: isolated staging Worker, staging D1, and test R2 bucket.
- PR #33: isolated upload-route integration tests.
- PR #32: browser-compatible private R2 presigning.
- PR #31: private R2 bucket binding.
- PR #30: R2 bucket-name configuration.
- PR #29: private upload schema, reservations, verification, quota safeguards, and upload routes.
- PR #27: passwordless hosted-media authentication.
- PR #26: hosted-media account/session schema.
- PR #25: hosted-media foundation primitives and 2 GiB allowance accounting.

These PRs were reported as merged in the GitHub pull-request listing. Their merge status does not establish that every feature is enabled in production or fully validated end-to-end.

### Multi-admin status — important distinction

- PR #2, titled “Harden admin authentication diagnostics,” is closed and **not merged**.
- Its branch was `security/multi-admin-foundation`, but the PR body says it only addressed diagnostic endpoint removal and explicitly left multi-admin identity, roles, invitations, sessions, and audit attribution for later.
- The broader security hardening PR #3 was merged. Its description explicitly says the shared `ADMIN_TOKEN` model remains and multi-admin identity/roles are outside its scope.
- Therefore, **true multi-admin application access is not verified as implemented on `main`**. The organization repository supports shared GitHub ownership, but that is not the same as multiple people having separate admin accounts inside the website.

## 3. Application stack — verified in organization repository `main`

- Cloudflare Worker entry point: `src/worker.js`
- Static frontend directory: `public/`
- Static asset binding: `ASSETS`
- Cloudflare D1 binding: `DB`
- Cloudflare R2 binding: `MEDIA_BUCKET`
- Cloudflare rate-limit binding: `API_RATE_LIMITER`
- Hebrew calendar dependency: `@hebcal/core`
- Runtime/tooling: Node.js 22 in GitHub Actions; Wrangler 4.x in package metadata.
- Observability is enabled in `wrangler.jsonc`, with head sampling rate 1.
- Cron trigger configured in `wrangler.jsonc`: `17 4 * * *` (UTC interpretation follows Cloudflare cron scheduling).

### Production configuration in `wrangler.jsonc`

- Worker name: `weekday-farbrengen`
- D1 database name: `weekday-farbrengen-db`
- D1 database ID: `5202b441-2f62-4473-8cac-35f931192b41`
- D1 binding: `DB`
- R2 bucket: `weekday-farbrengen-media`
- R2 binding: `MEDIA_BUCKET`
- Static assets: `./public`, binding `ASSETS`
- Rate limiter: `API_RATE_LIMITER`, configured limit 180 requests per 60 seconds, namespace ID `2612192026`
- Variable in config: `R2_BUCKET_NAME=weekday-farbrengen-media`

### Staging configuration in `wrangler.jsonc`

- Worker name: `weekday-farbrengen-staging`
- D1 database name: `weekday-farbrengen-staging-db`
- D1 database ID: `3e27032b-f605-4318-be79-0272de54c19a`
- D1 binding: `DB`
- R2 bucket: `weekday-farbrengen-media-test`
- R2 binding: `MEDIA_BUCKET`
- Variable: `R2_BUCKET_NAME=weekday-farbrengen-media-test`
- Variable: `MEDIA_UPLOADS_ENABLED=false`

These are repository configuration values, not a live confirmation that the Cloudflare dashboard currently matches them.

## 4. Deployment and CI/CD — verified in organization repository `main`

### GitHub Actions workflow

File: `.github/workflows/deploy.yml`

- Workflow name: `Deploy Weekday Farbrengen`
- Triggers on pushes to `main` and manual dispatch.
- Runs Node.js 22.
- Installs with `npm ci --ignore-scripts`.
- Checks `src/worker.js` and `public/admin.js`.
- Runs `npm test` and `npm audit --audit-level=high`.
- Applies remote D1 migrations, then deploys Worker and assets.
- Uses GitHub Actions secrets for Cloudflare credentials and optional admin/email configuration.

### Package scripts

- `npm run deploy`: applies remote migrations to `weekday-farbrengen-db`, then deploys.
- `npm run deploy:staging`: applies staging migrations with `--env staging`, then deploys staging.
- `npm run db:migrate:local`
- `npm run db:migrate:remote`
- `npm test`
- `npm run dev`

Do not run a production deployment or merge a pull request without the user's explicit approval.

## 5. Secret and variable NAMES (never values)

### Names referenced by README / workflow — verified in repository

- `ADMIN_TOKEN`
- `ADMIN_EMAIL`
- `NOTIFICATION_FROM`
- `RESEND_API_KEY`
- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

The README describes `ADMIN_EMAIL` and `NOTIFICATION_FROM` as Worker variables, while the current deploy workflow provisions these names using `wrangler secret put` when GitHub Actions secrets are supplied. Resolve this documentation/configuration mismatch before changing email configuration.

### Additional names referenced by README — verified in repository

- `TOMTOM_API_KEY`
- `HERE_API_KEY`

### User-reported hosted-media Preview configuration (not live-verified in this update)

- Secret names reported: `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ACCOUNT_ID`, `RESEND_API_KEY`, `ADMIN_TOKEN`
- Variable names reported: `MEDIA_UPLOADS_ENABLED`, `R2_BUCKET_NAME`, `NOTIFICATION_FROM`
- Bindings reported: `DB`, `MEDIA_BUCKET`, `API_RATE_LIMITER`
- Preview D1 reported: `weekday-farbrengen-staging-db`
- Preview R2 reported: `weekday-farbrengen-media-test`
- Preview settings and current values must be rechecked in Cloudflare before relying on them. Never paste secret values into this document or chat.

## 6. Hosted-media email troubleshooting — outstanding

Previously observed in project troubleshooting:

- Passwordless sign-in request was tested on the hosted-media feature Preview.
- Worker request returned HTTP 200 with a generic response; this alone does not prove that an email was sent.
- User reported no corresponding email in Resend Logs during the test window.
- The media auth route calls an injected `sendEmail(env, ...)` function. The pasted `src/media/auth.js` did not contain the implementation of `sendEmail`; locate and inspect the actual implementation and its wiring.
- User reported that `RESEND_API_KEY` was present in Preview and later in Production; current dashboard state has not been rechecked.
- User reported that `NOTIFICATION_FROM` appeared as an empty variable at one point.

**Next diagnostic:** trace the `sendEmail` definition and dependency injection from the Worker entry point; verify the exact Preview environment configuration and sender identity; then run one controlled test and inspect Worker logs and Resend Logs. Do not infer success from the endpoint's generic 200 response.

## 7. Important operational cautions

- Keep Production and Preview/Staging clearly separated.
- Do not assume Preview inherits Production secrets or variables.
- Do not expose exact home addresses or private user data in public output.
- Do not store secret values in GitHub, issues, documentation, screenshots, or chat.
- Do not merge PR #35 or deploy Production without explicit user approval.
- Verify database migrations and target database before running any migration command.
- A branch name is not evidence that code has been reviewed, merged, or deployed.
- Treat user-reported dashboard state as historical until rechecked live.

## 8. Open verification checklist

- [ ] Review organization members, teams, and admin roles; record names/roles only as appropriate.
- [ ] Inspect organization repository pull requests and identify which feature/security branches are open, merged, or stale.
- [ ] Confirm whether personal and organization repositories are mirrors, forks, or independent copies.
- [ ] Inspect live Cloudflare Production and Staging Workers, bindings, D1 databases, R2 buckets, variables, and secret *names*.
- [ ] Confirm GitHub Actions deployment history and current production deployment commit.
- [ ] Confirm disaster-recovery workflow's latest successful run and restore-test status.
- [ ] Trace and test hosted-media `sendEmail` implementation.
- [ ] Resolve README versus workflow mismatch for email configuration names/types.
- [ ] Record current D1 migration status and table inventory for each environment.

## 9. Change log

### 2026-12-20 — Initial inventory created

- Confirmed connected GitHub App installation for organization `weekday-farbrengen`.
- Confirmed organization repository `weekday-farbrengen/weekday-farbrengen`, public visibility, default branch `main`, and connected admin/maintain/push/pull/triage permissions.
- Read `README.md`, `wrangler.jsonc`, `package.json`, and `.github/workflows/deploy.yml` from organization repository `main`.
- Created this inventory on a documentation-only branch. No Production deployment, branch merge, secret change, or infrastructure mutation was performed.

### 2026-12-20 — Pull-request status review

- Checked current pull requests in the organization repository.
- Confirmed PR #35 is open and is the only open PR returned by the connector.
- Confirmed PRs #25–#27 and #29–#34 are merged.
- Confirmed PR #2 is closed without merge and PR #3 is merged; the shared `ADMIN_TOKEN` model remains. Multi-admin website accounts are therefore still outstanding.
- No pull request was merged and no deployment or infrastructure setting was changed during this review.
