# Weekday Farbrengen — Operations Inventory

**Last reviewed:** 2026-12-22 (updated after Mux-master-to-R2 pipeline implementation)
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
- `feature/in-website-livestream` (dependent feature branch; PR #36)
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

**Live pull-request status checked 2026-12-20:** PR #35 is the only open pull request returned by the connector. It is open, not draft, targets `main`, and has 39 commits. Do not merge it without explicit approval.

## 2A. Pull request and implementation status — checked 2026-12-20

### Open pull request

- **PR #35 — Add private hosted media library, playback, and downloads**
- Branch: `feature/hosted-media-library`
- State: open, ready for review (not draft), targets `main`
- The PR describes account-scoped library access, private streaming/downloads, browser-to-private-R2 upload, and server-side checksum/size verification.
- It states that `MEDIA_UPLOADS_ENABLED` remains off and no environment is enabled by this PR.
- This PR has 39 commits. It is not merged or deployed by virtue of being open.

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

## 3A. Cloudflare environments and URLs — current known inventory

This section deliberately separates live dashboard observations from repository configuration and unknowns. Blank/unknown details are not guesses.

### Production Worker — live dashboard checked 2026-12-20

- Cloudflare Worker display name: **Weekday Farbrengen**
- Worker/config name: `weekday-farbrengen`
- Public workers.dev URL: https://weekday-farbrengen.farbrengen.workers.dev
- Media account page: https://weekday-farbrengen.farbrengen.workers.dev/media-account
- Purpose: live public Weekday Farbrengen application.
- Latest dashboard deployment observed: version `c3354ae6`, status **Ready**, manually deployed with Wrangler, created 2026-12-20 19:46:08 UTC. The dashboard showed 461 invocations and 0 errors for the displayed last-24-hours window at the time checked.
- Live bindings observed: `ASSETS` (Assets), `DB` (D1), `MEDIA_BUCKET` (R2), `API_RATE_LIMITER` (rate limiter).
- Live `DB` target observed: `weekday-farbrengen-db`.
- Live `MEDIA_BUCKET` target observed: `weekday-farbrengen-media`.
- Live secret/configuration names observed under Variables and Secrets: `RESEND_API_KEY`, `NOTIFICATION_FROM`, `ADMIN_EMAIL`. The user confirmed all three are stored as Secrets. Values intentionally not recorded.
- Production passwordless media sign-in was tested successfully on 2026-12-20: email received, link clicked, user reached the signed-in media account page, and Production Worker request logs appeared. This verifies sign-in only, not uploads or library playback.- Upload UI: user reports no Upload button on the Production media account page. This is consistent with hosted-media upload feature PR #35 still being open and its description stating `MEDIA_UPLOADS_ENABLED` remains off; do not enable or deploy without explicit approval.- Custom domain: none observed; dashboard listed only the workers.dev domain.### Staging Worker — URL and test verified by user- Worker/config name: `weekday-farbrengen-staging`- Public workers.dev URL: https://weekday-farbrengen-staging.farbrengen.workers.dev- Media account page: https://weekday-farbrengen-staging.farbrengen.workers.dev/media-account- Purpose: isolated staging/testing environment for hosted-media work; PR #34 introduced isolated staging Worker, staging D1, and test R2 resources.- User successfully received a passwordless sign-in email and signed in using this URL on 2026-12-20.- Repository `wrangler.jsonc` configuration lists D1 `weekday-farbrengen-staging-db`, R2 `weekday-farbrengen-media-test`, and `MEDIA_UPLOADS_ENABLED=false`. These are source-config facts; current live dashboard values have not been independently rechecked in this pass.- Staging Worker deployment version, current dashboard bindings/secrets, and exact preview relationship: **not yet checked live**.### Cloudflare branch previews / Preview builds — partial inventory only- Cloudflare dashboard's Recent Previews list showed these branch previews at the time of the user's check: `docs/operations-inventory`, `feature/hosted-media-library`, `security/multi-admin-foundation`, and `finish-platform-core`.- These are branch-associated preview entries, not evidence of separate named long-lived Workers. Their exact preview URLs, associated Pages project (if any), expiry/retention, and cleanup controls: **unknown / not yet recorded**.- A build log supplied by the user showed `npx wrangler preview` failing with `Your Wrangler configuration is missing a previews block.` The user could not identify whether the log came from Cloudflare Pages Builds & deployments or Workers Deployments. Treat this as a failed Preview build/configuration attempt, not a Production deployment failure. The Production Worker separately showed a Ready deployment.- Do not delete previews or branches until their owners, URLs, and usage are identified.### Local development- Repository package scripts include `npm run dev`; this confirms a local-development command exists in source.- Actual local environment, URL, credentials, and whether the user currently uses it: **unknown**.### Cleanup status- No Cloudflare Worker, Pages project, branch preview, D1 database, R2 bucket, or GitHub branch was deleted or changed during this inventory update.- Cleanup candidates cannot yet be safely identified beyond reviewing old branch previews after recording each preview's URL, project, last use, and whether it is tied to an open PR.- Never remove the Staging Worker, staging D1, or test R2 bucket until hosted-media testing is complete and the user explicitly approves cleanup.## 4. Deployment and CI/CD — verified in organization repository `main`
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

### R2 API tokens — user-reported Cloudflare dashboard inventory (2026-12-21)

The user supplied the following active R2 API token entries from the Cloudflare dashboard. These are **user-reported**, not independently inspected by the assistant. Record token names and scopes only; never record Access Key IDs, Secret Access Keys, or token values.

| R2 API token name | Bucket scope | Permission | Created | Status |
|---|---|---|---|---|
| `weekday-farbrengen-staging` | `weekday-farbrengen-media-test` | Object Read & Write | 2026-12-20 | Active |
| `weekday-farbrengen-worker-test` | `weekday-farbrengen-media-test` | Object Read & Write | 2026-12-20 | Active |
| `weekday-farbrengen-worker` | `weekday-farbrengen-media` | Object Read & Write | 2026-12-20 | Active |

Operational interpretation:
- Two separate active tokens are reported as scoped to the test bucket: `weekday-farbrengen-staging` and `weekday-farbrengen-worker-test`.
- One separate active token is reported as scoped to the Production media bucket: `weekday-farbrengen-worker`.
- The token names alone do not prove which Worker environment currently has each token's Access Key ID and Secret Access Key configured. The exact credential-to-Worker assignment and presence of `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY` in the active hosted-media Preview remain to be verified.
- For the current upload troubleshooting, use only a test-bucket-scoped token in the isolated test/staging environment. Do not use the Production-bucket token, and do not change Production credentials.
- Do not create another token unnecessarily; first identify whether the existing `weekday-farbrengen-staging` or `weekday-farbrengen-worker-test` credentials are already available to the user and which one is intended for the Preview Worker.

## 6. Hosted-media email and upload testing — updated 2026-12-20

### Passwordless sign-in — verified in both environments

- Staging URL tested: `https://weekday-farbrengen-staging.farbrengen.workers.dev/media-account`. User received the email and successfully signed in.
- Production URL tested: `https://weekday-farbrengen.farbrengen.workers.dev/media-account`. User received the email and successfully signed in.
- Production Worker logs showed requests to `GET /media-account`, `GET /media-account.js`, `GET /api/media/session`, and `POST /api/media/auth/request`. The user confirmed clicking the email link completed sign-in. The pasted log excerpt did not include `POST /api/media/auth/complete`, but the user confirmed successful completion.
- Conclusion: passwordless hosted-media sign-in email delivery and login flow are working in both tested environments as of this test. This does not validate other notification types.

### Upload / library — not yet available or verified in Production

- User checked the Production media account page and reported there is no Upload button.
- Live PR #35 (`feature/hosted-media-library`) remains open, not draft, not merged, and targets `main`. Its current body says the hosted-media library/upload interface is part of the PR, `MEDIA_UPLOADS_ENABLED` remains off, and the PR does not enable uploads in any environment.
- Therefore do not treat absence of the Upload button as an email/login failure. Upload UI and end-to-end browser-to-R2 upload are not verified as deployed/enabled in Production.
- Do not merge PR #35, enable uploads, or deploy Production without explicit user approval.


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
- [x] Inspect live Cloudflare Production Worker, bindings, D1/R2 targets, and email secret *names* (2026-12-20); Production sign-in tested.
- [ ] Inspect live Cloudflare Staging Worker, bindings, D1/R2 targets, and secret *names*.
- [ ] Identify the Cloudflare Pages/Workers project that owns branch previews; record exact preview URLs, project name, expiry, and cleanup options. The current hosted-media Preview Visit URL is now user-confirmed below.
- [ ] Confirm GitHub Actions deployment history and current production deployment commit.
- [ ] Confirm disaster-recovery workflow's latest successful run and restore-test status.
- [x] Test hosted-media passwordless email sign-in on Staging and Production (2026-12-20).
- [ ] Verify non-auth email notifications separately.
- [ ] Resolve README versus workflow mismatch for email configuration names/types.
- [ ] Record current D1 migration status and table inventory for each environment.

## 9. Change log

### 2026-12-20 — Initial inventory created

- Confirmed connected GitHub App installation for organization `weekday-farbrengen`.
- Confirmed organization repository `weekday-farbrengen/weekday-farbrengen`, public visibility, default branch `main`, and connected admin/maintain/push/pull/triage permissions.
- Read `README.md`, `wrangler.jsonc`, `package.json`, and `.github/workflows/deploy.yml` from organization repository `main`.- Created this inventory on a documentation-only branch. No Production deployment, branch merge, secret change, or infrastructure mutation was performed.
### 2026-12-20 — Pull-request status review
- Checked current pull requests in the organization repository.- Confirmed PR #35 is open and is the only open PR returned by the connector.
- Confirmed PRs #25–#27 and #29–#34 are merged.- Confirmed PR #2 is closed without merge and PR #3 is merged; the shared `ADMIN_TOKEN` model remains. Multi-admin website accounts are therefore still outstanding.
- No pull request was merged and no deployment or infrastructure setting was changed during this review.
### 2026-12-20 — Cloudflare environment inventory and sign-in verification
- User navigated the live Cloudflare dashboard for the main Worker and confirmed the Worker display name Weekday Farbrengen and URL `weekday-farbrengen.farbrengen.workers.dev`.- User confirmed Production secret names `RESEND_API_KEY`, `NOTIFICATION_FROM`, and `ADMIN_EMAIL` exist; all three are stored as Secrets. No values were viewed or recorded.
- User confirmed live Production bindings: `API_RATE_LIMITER`, `DB` targeting `weekday-farbrengen-db`, and `MEDIA_BUCKET` targeting `weekday-farbrengen-media`. Dashboard also showed `ASSETS`.- Dashboard showed Production deployment `c3354ae6` Ready, 461 invocations, and 0 errors in the displayed last-24-hours window.
- User completed passwordless sign-in successfully on both Staging and Production. Production Worker logs showed account page, session, and auth-request requests.- User reported no Upload button in Production. Current PR #35 is still open and explicitly leaves uploads disabled; upload functionality remains unverified.
- Dashboard Recent Previews showed branch previews for `docs/operations-inventory`, `feature/hosted-media-library`, `security/multi-admin-foundation`, and `finish-platform-core`; exact preview URLs/projects and cleanup status remain unknown.- No environment, branch, deployment, binding, database, bucket, or secret was changed or deleted during these checks.

### 2026-12-21 — Preview hosted-media authentication fixed; upload gate diagnosed
- **Correct repository:** All current application and hosted-media work is in the organization repository `weekday-farbrengen/weekday-farbrengen`. Do not use the separate personal repository `ysero28/weekday-farbrengen` as the source of truth. The disaster-recovery repository `ysero28/weekday-farbrengen-backup` is separate.- **Preview URL now tested:** `https://029ec32b-weekday-farbrengen.farbrengen.workers.dev`
- **Preview deployment version:** `029ec32b-7f75-4bbf-a077-611f084361a0`; branch preview `feature/hosted-media-library`; preview ID `d26512afcf324d529ef08e60a97dc905`.- **Passwordless hosted-media sign-in on this Preview:** user received the email, clicked the sign-in link, and successfully opened the media account/library. This is user-confirmed working.
- **Preview email configuration history:** the prior Preview URL/version was stale after the secret change; testing the new version URL resolved the sign-in email/authentication issue. Do not treat the older `ac7f1c47` Preview URL as current.- **Preview upload feature flag and storage binding:** user confirmed `MEDIA_UPLOADS_ENABLED=true`, `R2_BUCKET_NAME=weekday-farbrengen-media-test`, and `MEDIA_BUCKET` bound to the existing `weekday-farbrengen-media-test` R2 bucket. These were checked in the Preview dashboard by the user.
- **Upload remains failing:** `POST /api/media/uploads/intents` to the Preview URL returns HTTP 503. The user-provided Observability event has `outcome=ok`, indicating the Worker completed and returned a response; it did not report an uncaught Worker exception.- **Root cause identified in source, not yet fixed:** organization repo file `src/media/uploads.js`, branch `feature/hosted-media-library`, function `createUploadIntent`, returns the exact generic 503 message when ANY of these are missing: `MEDIA_UPLOADS_ENABLED` must equal `"true"`; `MEDIA_BUCKET`; `R2_ACCOUNT_ID`; `R2_BUCKET_NAME`; `R2_ACCESS_KEY_ID`; `R2_SECRET_ACCESS_KEY`. Since the user has already verified the feature flag, bucket name, and bucket binding, the remaining likely missing Preview configuration is one or more of `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, or `R2_SECRET_ACCESS_KEY`. Their live presence in the exact Preview version has **not** yet been verified. Do not ask for or record secret values.
- **Next verification:** inspect Variables and Secrets for the exact Preview deployment/environment and confirm the three R2 secret names exist there: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`. Confirm names only; never expose values. If absent, add them to Preview only, then test again. Do not change Production.- **Security note:** the source intentionally fails closed until private R2 storage and narrowly scoped S3 credentials are configured. Do not bypass or remove this guard.
- No PR was merged, no Production deployment occurred, and no Production settings were changed during this troubleshooting.
### 2026-12-21 — R2 API token inventory recorded
- User supplied the live Cloudflare R2 API token list: `weekday-farbrengen-staging` and `weekday-farbrengen-worker-test` are Active with Object Read & Write on `weekday-farbrengen-media-test`; `weekday-farbrengen-worker` is Active with Object Read & Write on `weekday-farbrengen-media`. All three show creation date 2026-12-20.
- Recorded names, bucket scopes, permission, creation date, and status only. No credential values were requested or stored.- The first two tokens are scoped to the test bucket; the third is scoped to the Production media bucket. Do not use the Production-scoped token for Preview testing.
- Still unverified: which token's Access Key ID/Secret Access Key are configured on the hosted-media Preview Worker, and whether the three required R2 environment names are present in that exact Preview environment.- No token was created, revoked, or modified. No Worker settings, Production settings, deployment, or PR state was changed by this documentation update.

### 2026-12-21 — R2 credentials added to hosted-media Preview (user-reported)
- User reports adding the following three values as **Secrets** in the **Preview** environment of Worker `weekday-farbrengen`: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`.- The user reports using the existing Bitwarden entry `Weekday Farbrengen – Staging R2` for the R2 Access Key ID and Secret Access Key, corresponding to the existing test-bucket-scoped token `weekday-farbrengen-staging`. Secret values are not recorded.
- The R2 account ID was retrieved from the Cloudflare dashboard by the user; its value is not recorded.- This is a user-reported configuration change, not independently verified in the live dashboard. Confirm all three names appear under Preview Variables and Secrets before relying on the configuration.
- Next: verify the Preview environment and resulting deployment/version, then retry the upload-intent request and confirm successful private R2 upload. If it still fails, capture the new response and relevant non-secret logs.- No Production settings or credentials were intentionally changed; no Production deployment, PR merge, token creation/revocation, or infrastructure deletion was performed as part of this step.

### 2026-12-21 — Preview secret deployments confirmed Ready (user-reported)
- User inspected the Cloudflare deployment history for the hosted-media Preview Worker and reported these correctly named secret additions, each with status **Ready**:  - `R2_ACCOUNT_ID` — version `90cfb064`
  - `R2_ACCESS_KEY_ID` — version `33f698df`  - `R2_SECRET_ACCESS_KEY` — latest version `4e8ae347`
- User also reported two temporary incorrectly named secret bindings, `Access_key_id` and `Secret_access_id`, were deleted; their deletion deployments showed **Ready** (versions `6e6b179f` and `815e7db0`).- Latest reported deployment is `4e8ae347`, status **Ready**, source Dashboard, triggered by the user, created 2026-12-21 05:48:13 UTC. This indicates Cloudflare created a Ready version after the final correctly named secret was added; the exact live Preview URL/version association and secret values have not been independently inspected.
- Next: open the latest Ready deployment's Preview URL (or use its deployment action) and retry the hosted-media upload flow. Do not test against the older `029ec32b` URL unless Cloudflare confirms it resolves to the latest version.
- No Production deployment or Production secret change was reported.


### 2026-12-21 — Upload still returns the fail-closed 503 after Preview secrets (user-reported)

- After the latest reported Ready secret deployment `4e8ae347`, the user opened the media account page at the previously known Preview URL and still received: `Hosted uploads are not enabled yet. Your account and browser-only recording remain available.`
- Source review of `src/media/uploads.js` on `feature/hosted-media-library` confirms the upload-intent route returns this exact 503 if any of the following is false/missing at runtime: `MEDIA_UPLOADS_ENABLED === "true"`, `MEDIA_BUCKET`, `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, or `R2_SECRET_ACCESS_KEY`.
- Therefore the latest test does **not** yet prove the new credentials are being read by the URL the user tested. Possible causes include a stale/different Preview URL/version or another missing/mismatched variable/binding. Do not weaken or bypass the fail-closed guard.
- Next diagnostic: inspect the exact Preview environment used by the tested URL and verify configuration **names and non-secret values only**: upload flag exactly `true`, bucket name exactly `weekday-farbrengen-media-test`, and R2 binding `MEDIA_BUCKET` targets that same test bucket; verify the three R2 secret names are attached to that same Preview environment/version. Never reveal secret values.
- No Production setting, Production credential, deployment, or PR state was changed as part of this failed test.


### 2026-12-21 — Exact hosted-media Preview configuration and URL confirmed by user

- User confirmed in the same Cloudflare Preview settings that `MEDIA_UPLOADS_ENABLED=true`, `R2_BUCKET_NAME=weekday-farbrengen-media-test`, and the `MEDIA_BUCKET` R2 binding targets `weekday-farbrengen-media-test`.
- User supplied the Visit URL for the latest Ready deployment `4e8ae347`: `https://4e8ae347-weekday-farbrengen.farbrengen.workers.dev/`. This supersedes the previously tested `029ec32b` URL for the next test; the old URL should be treated as stale unless Cloudflare explicitly maps it to the same version.
- The three correctly named R2 secrets (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`) were previously confirmed visible in Preview by the user. Secret values remain undisclosed.
- All six fail-closed configuration prerequisites have now been confirmed by the user at the Preview-settings level. The next test must use the latest deployment URL above, specifically its `/media-account` page and upload-intent flow. A successful settings check does not itself prove runtime access; report the actual response.
- Next action: open `https://4e8ae347-weekday-farbrengen.farbrengen.workers.dev/media-account`, sign in if prompted, and retry only with a tiny disposable test file if an Upload control is available. Do not upload a real recording yet. If the same 503 appears, capture the exact response and inspect runtime diagnostics/logs for missing configuration **names only**; do not expose secret values or weaken the guard.
- No Production configuration, credentials, deployment, PR status, or infrastructure was changed during these checks.


### 2026-12-21 — Latest Preview upload attempt fails in browser (user-reported)

- User opened the latest Ready Preview Visit URL `https://4e8ae347-weekday-farbrengen.farbrengen.workers.dev/`; the homepage loaded.
- User opened `/media-account`, successfully signed in, and confirmed the Upload control is visible.
- Uploading a tiny disposable test file resulted in the browser message **“Failed to fetch.”** The test did not establish whether the failure occurred on the Worker upload-intent request, the direct presigned PUT to R2, or the upload-completion request.
- Source review of `src/media/uploads.js` shows the browser upload flow necessarily involves the Worker endpoint `POST /api/media/uploads/intents`, a direct PUT to the presigned R2 URL returned by that endpoint, and `POST /api/media/uploads/complete`. A browser “Failed to fetch” alone does not identify which stage failed. A direct R2 PUT may fail at the browser CORS layer and would not appear as a request to the Worker.
- Next diagnostic: inspect Cloudflare Worker Observability/Logs for the Preview deployment around the failed attempt and check whether requests to `POST /api/media/uploads/intents` and `POST /api/media/uploads/complete` appear, along with their HTTP status/outcome and any non-secret error text. Do not copy signed URLs, request/response bodies containing credentials, or secret values. If the intent request succeeded but no completion request appears, investigate the browser-to-R2 PUT/CORS path; if intent itself failed, inspect its Worker response/log.
- No Production settings, credentials, deployments, or PR state were changed. PR #35 remains unmerged.


### 2026-12-21 — Hosted-media Preview upload succeeds after R2 CORS origin correction (user-reported)

- User inspected the CORS policy on the isolated R2 test bucket `weekday-farbrengen-media-test`. The policy's `AllowedOrigins` initially contained:
  - `https://weekday-farbrengen-staging.farbrengen.workers.dev`
  - `https://ac7f1c47-weekday-farbrengen.farbrengen.workers.dev`
- The policy allowed `PUT` and headers `Content-Type`, `If-None-Match`, and `x-amz-checksum-sha256`, with `MaxAgeSeconds=3600`.
- The current Preview Visit URL being tested was `https://4e8ae347-weekday-farbrengen.farbrengen.workers.dev/`, so its origin was absent from `AllowedOrigins`.
- User added the exact origin `https://4e8ae347-weekday-farbrengen.farbrengen.workers.dev` to `AllowedOrigins`, preserving the existing origins and all other CORS settings.
- Immediately after this change, user reported: **“Upload complete. Your recording is now in your private library.”** This is user-confirmed successful end-to-end upload for a test recording in the isolated Preview environment. It strongly confirms the missing current Preview origin in the test bucket's CORS allowlist caused the prior browser upload failure.
- The earlier Observability CSP event had `disposition=report`; it was a Content-Security-Policy-Report-Only report and did not itself block the request. The CORS allowlist mismatch was the relevant browser-to-R2 issue.
- **Next validation:** verify the uploaded test item appears in the private library and can be played and downloaded; then test a second small disposable file if needed. Do not upload important recordings until playback/download checks pass.
- Scope: this correction was to the CORS policy for the isolated test bucket and the Preview origin only, as user-reported. No Production bucket CORS, Production credentials/settings, Production deployment, PR merge, or infrastructure deletion was performed.


### 2026-12-21 — Private-library visibility and playback verified (user-reported)

- After the successful Preview test upload, user confirmed the test recording appears in the private library.
- User then opened the recording and confirmed it plays successfully.
- This verifies Preview test upload, private-library listing, and playback for the disposable test recording. Download behavior remains untested.
- Next validation: test downloading this same disposable recording. Keep all testing within the isolated Preview/test bucket; no Production changes.


### 2026-12-21 — Private-library download verified (user-reported)

- User confirmed the disposable Preview test recording downloaded successfully from the private library to their phone.
- Combined Preview test results now user-confirmed: browser upload completes to the isolated test R2 bucket; the recording appears in the private library; playback works; and download works.
- This is an end-to-end functional verification of the tested hosted-media upload/library/playback/download path in the Preview environment for a small disposable recording. It does not establish production readiness, behavior for large files, quota enforcement, payment/billing, archive lifecycle, or cross-account privacy isolation.
- Keep Production untouched. PR #35 remains unmerged unless the user separately authorizes a review/merge.


### 2026-12-21 — Two-account hosted-media privacy test added; live isolation still pending

- User confirmed that sign-in emails to the Resend account's own email address arrive, while a different recipient fails with Resend HTTP 403. The current default Resend sender is therefore usable for the account owner's development testing but is not yet configured for arbitrary recipients. No custom sending domain is owned/configured at this time; do not purchase one solely for this test without a separate decision.
- Source review of `src/media/uploads.js` found account scoping in the library query (`WHERE account_id=?`) and in playback/download lookup (`WHERE id=? AND account_id=? AND status='ready'`). The media object key is also namespaced by account ID. Existing unit tests covered ownership query constraints but did not exercise two distinct authenticated accounts in one route-level scenario.
- Added a two-account route test to `tests/media-library.test.js` on `feature/hosted-media-library`, commit `32bf6e9455719a128c81919f87f69dbc3d3c2ea4`:
  - Account A sees its own recording.
  - Account B, using a separate valid session, receives an empty library.
  - Account B receives 404 when attempting playback or download using Account A's media ID.
  - The denied Account B requests do not trigger an R2 object read.
  - Account A retains playback access after the denied attempts.
- The test uses a two-account D1/R2 test double and the real route handlers; it does not add a test-only authentication bypass or modify production authentication.
- **Validation limitation:** GitHub reported no workflow runs or commit status checks for this test commit, and the test suite has not yet been executed in a local checkout. Treat this as test coverage added, not as a passing test result.
- **Live verification still required:** authenticate a genuinely separate second account in the Preview Worker and repeat library/playback/download checks. Until Resend is configured with a verified sender domain (or another legitimate second-account authentication method is provided), this live two-account test remains blocked. Do not bypass email verification, expose session tokens, or weaken authorization.
- Scope: only `tests/media-library.test.js` on `feature/hosted-media-library` was changed by the test commit. No application route, authentication behavior, R2 bucket, D1 database, Production setting/deployment, PR merge, or Production data was changed.


### 2026-12-21 — Two-account hosted-media privacy test passed in CI

- GitHub Actions run for commit `32bf6e9455719a128c81919f87f69dbc3d3c2ea4` completed successfully: [Security checks run 50797344570](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/50797344570).
- The workflow's single `security-checks` job completed with conclusion `success`. Its steps all passed: dependency installation, `npm audit --audit-level=high`, JavaScript syntax checks, `npm test`, rate-limit/hosted-media migration validation, hosted-media schema validation, and Wrangler dry-run build.
- The passing `npm test` step executed the newly added two-account route-level test in `tests/media-library.test.js`. This confirms the automated test assertions pass for Account A/Account B library isolation, 404 denial of cross-account playback/download, no R2 read on denied requests, and continued Account A playback.
- This is automated route-level evidence using test doubles, not a live two-browser/two-real-account verification. The latter remains pending because Resend's default sandbox sender rejects recipients other than the Resend account email with HTTP 403; a verified sending domain or another legitimate authentication path is still needed.
- No application code, Worker configuration, R2/D1 resource, Production setting, deployment, or PR merge was changed to obtain this CI result. PR #35 remains open and unmerged; Production remains untouched.
### 2026-12-21 — Section 1 security controls and dependency lockfile rechecked

- Re-reviewed the current organization repository `main` source after confirming Security Section 1 was merged in PR #3.- Confirmed `package-lock.json` exists on `main`; the Security Checks workflow installs with `npm ci --ignore-scripts` and runs `npm audit --audit-level=high`. This resolves the earlier PR #3 note that no lockfile was committed at that time.
- Current Worker source includes the Cloudflare API rate-limiter binding (when configured), D1 per-IP/per-route rate limits, Turnstile verification for public submissions, a streamed 64 KB JSON body cap, JSON content-type enforcement, cross-origin mutation rejection, and baseline security headers.
- Content Security Policy remains **report-only**. Do not switch it to enforcement until actual violation reports have been reviewed against the site's required scripts, styles, embeds, maps, and media behavior.- Latest verified Security Checks run for PR #35 head commit `32bf6e9` passed dependency installation, high-severity dependency audit, syntax checks, test suite, migration/schema validation, and Wrangler dry-run. This is CI evidence, not a live Production security test.
- No application code, Worker configuration, Cloudflare resources/secrets, Production settings, migrations, or deployments were changed during this review. PR #35 remains open and unmerged.

### 2026-12-21 — Admin-reviewed hosted-media storage requests added to PR #35
- Added migration `0015_media_storage_requests.sql` on `feature/hosted-media-library`. It creates an account-scoped request queue with one pending request per account and a fixed 2 GiB increment. The migration has **not** been applied to any D1 database.
- Added `src/media/storage-requests.js` with authenticated user request/status routes and admin review routes. Approval atomically changes the pending request and inserts an additional 2 GiB row into `media_storage_grants`; rejection does not grant capacity. The review is recorded in `media_audit_log`.
- Added a request form/status display to `public/media-account.html` and `public/media-account.js`, and an approval/rejection queue to the admin dashboard in `public/admin.js`. Admin decisions attempt to email the account owner; the admin queue remains the durable review surface if email delivery is unavailable.- Added route tests for authentication, disabled-feature fail-closed behavior, fixed 2 GiB request size, duplicate pending requests, reason validation, approval, rejection, and repeat-review denial. Extended the hosted-media schema validator to apply migration 0015 and check the one-pending-request and fixed-increment constraints.
- Updated `docs/hosted-media-upload-schema.md` to document the new workflow and correct the implemented per-file upload limit to **100 MiB**. Multipart/larger uploads are not implemented.
- Added syntax checks for the new storage-request module and tests to `.github/workflows/security-checks.yml`.- Latest PR #35 head at this update: `9c31f126c7d69dfb64bd9477de53ed419b50e32a`. PR #35 remains open, unmerged, and targets `main`.
- GitHub Actions Security Checks run [50802075485](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/50802075485) completed successfully for this head. Dependency audit, JavaScript syntax checks, `npm test`, rate-limit/hosted-media migration validation, hosted-media schema validation (including migration 0015), and Wrangler dry-run build all passed. CodeQL run [50802075614](https://github.com/weekday-farbrengen/weekday-farbrengen/actions/runs/50802075614) was still in progress when this note was written.
- **Not yet verified:** browser behavior of the new request form and admin queue in Preview; successful live D1 migration application in a non-production environment; email delivery of approval/rejection notices. The existing small-file upload/library/playback/download test remains user-confirmed in Preview.- No D1 migration was applied, no Worker was deployed, no R2/D1/Cloudflare setting was changed, no Production setting was changed, and no PR was merged as part of this implementation.

### 2026-12-21 — Live-stream provider research (no vendor selected)

Official vendor pricing and capability pages reviewed. This is research only; no account, API key, subscription, or integration has been created.
| Provider | Best fit | Current public pricing / limitations |
|---|---|---|| Cloudflare Stream Live (RTMP/SRT → HLS) | Simplest one-to-many broadcast with automatic recording; fits existing Cloudflare environment | $5 per 1,000 stored video minutes and $1 per 1,000 delivered minutes; ingest/encoding and bandwidth are included. A 2-hour stream with 100 viewers watching the full 2 hours is approximately $5 for the first 1,000-minute monthly storage-capacity increment plus $12 for 12,000 viewer-minutes delivered = **$17**. Requires an RTMP/SRT encoder such as OBS or Larix; not a native browser-publish workflow. Sources: https://developers.cloudflare.com/stream/pricing/ and https://developers.cloudflare.com/stream/stream-live/ |
| Mux Live | Low-cost RTMP/SRT broadcast with automatic VOD recording and HLS playback | 720p Plus input starts at $0.025/min; storage starts at $0.0024/min; first 100,000 delivery minutes/month are free; pay-as-you-go includes a $20 monthly usage credit. The same 2-hour/100-viewer example is about $3.00 input + $0.29 storage, with delivery within the free monthly allowance, before the usage credit. Direct WebRTC ingest is not supported; browser broadcasts need an RTMP-capable encoder/bridge. Typical latency is 25–30 seconds, reduced mode 12–20 seconds, and low-latency mode can be around 5 seconds. Sources: https://www.mux.com/docs/pricing/overview, https://www.mux.com/docs/guides/live-streaming-faqs, and https://www.mux.com/docs/guides/start-live-streaming |
| LiveKit Cloud | Browser-first, interactive streaming with realtime audio/video, chat/data messages, and recording/export options | Build is free with 5,000 WebRTC participant minutes, 50 GB downstream transfer, 60 transcode minutes, and 100 concurrent connections. Ship starts at $50/month and includes 150,000 participant minutes, 250 GB downstream transfer, 600 transcode minutes, and 1,000 concurrent connections. A 2-hour stream with 100 viewers uses 12,000 participant minutes and roughly 54 GB at 1.2 Mbps per viewer, fitting within the published Ship allowances, but the $50/month plan cost applies. Sources: https://livekit.com/pricing and https://livekit.com/use-cases/livestreaming |
Cloudflare Stream also offers browser-native WHIP/WHEP WebRTC at $1 per 1,000 viewer-minutes and sub-second latency, but its current documentation says this WebRTC path does not support recording, HLS playback, simulcasting, or live viewer counts. It is therefore not a complete replacement for the recorded-media workflow without a separate recording/counting design. Source: https://developers.cloudflare.com/stream/webrtc/
**Current recommendation:** if a host can use OBS or a phone encoder and the main goal is a one-to-many Farbrengen broadcast with automatic replay, start with Cloudflare Stream Live RTMP/SRT → HLS because it is operationally simple and keeps the video pipeline close to the existing Cloudflare stack. Mux may be cheaper at low monthly usage because of its free delivery allowance and monthly usage credit. If the requirement is to broadcast directly from the website browser with interactive chat and robust recording, evaluate LiveKit Cloud instead.

**One product decision is still needed before implementation:** whether the host must go live directly inside the Weekday Farbrengen website, or whether using OBS/a mobile RTMP app is acceptable. No provider has been selected and no live-stream code or vendor secrets have been added.
### 2026-12-21 — Live streaming architecture clarified: Stream WebRTC + R2 (research-confirmed)
- Corrected the earlier assumption that Cloudflare Stream Live must always store a recording. The current Cloudflare Stream WebRTC path supports WHIP browser publishing and WHEP viewer playback but does not currently support recording. It also does not support live HLS/DASH playback or fallback, simulcasting, broadcast/player experience metrics, or built-in live viewer counts.
- Current pricing documentation states WebRTC delivery is $1 per 1,000 viewer-minutes; WebRTC ingest is free; WebRTC broadcasts do not consume Stream storage minutes. This avoids the $5/1,000 stored-minute charge for automatic RTMP/SRT recordings.
- Recommended architecture: host browser captures camera/microphone once, publishes to Cloudflare Stream WebRTC using WHIP, and simultaneously records locally with MediaRecorder; viewers receive the stream through WHEP; after broadcast, the recording uploads to the existing private account-scoped R2 library.- This is not yet implemented or live-tested. No Cloudflare live input, token, secret, subscription, deployment, or live configuration was created.
- Critical blocker before implementation/release: current PR #35 upload path is capped at 100 MiB per file. Typical longer recordings can exceed this. Implement and test R2 multipart/large-file upload, checksum verification, quota reservation, resumability, abandoned multipart cleanup, and mobile browser behavior first.
- Browser recording requires the host's page/device to remain active; screen locking, app switching, browser suspension, or page closure may interrupt recording. The UI must disclose this and preserve a local recovery/download option until R2 verification succeeds.- No HLS/DASH fallback or built-in live viewer count exists on this WebRTC path; test Android Chrome/iOS Safari and networks before launch, and omit or independently implement live viewer counts.
- Updated docs/hosted-recording-architecture.md on feature/hosted-media-library with the architecture, billing, limitations, implementation steps, and launch gates. No production or staging resources were changed.
### 2026-12-21 — MediaMTX relay + Mux browser-live feasibility research

- Researched an alternative to Cloudflare Stream WebRTC delivery: browser WebRTC publish from the Weekday Farbrengen host page → MediaMTX on a separate VPS → local RTSP read by FFmpeg → RTMP/RTMPS ingest to Mux → signed Mux playback embedded on the site. In parallel, browser MediaRecorder uploads the finished recording to the existing private R2 library.- Technical feasibility is supported by official MediaMTX documentation for browser WebRTC publishing and RTSP/RTMP protocol handling, FFmpeg RTSP input/RTMP output documentation, and Mux's RTMP ingest requirements. Mux explicitly does not accept direct WebRTC ingest.
- Key codec requirement: MediaMTX WebRTC supports H.264/Opus, while Mux recommends H.264/AAC for RTMP. FFmpeg likely must convert Opus audio to AAC; VP8 input would also require H.264 video transcoding and more CPU. Android Chrome codec negotiation has not been tested.
- Security design: MediaMTX external HTTP/JWT auth should validate a short-lived broadcast-specific publish credential through the Weekday Farbrengen Worker. Mux RTMP stream keys remain server-side. Mux playback should use signed playback policy and short-lived server-minted viewer tokens; public playback IDs are not appropriate for private broadcasts.- Mux current public pay-as-you-go rates: 720p Plus live input $0.025/min; storage $0.0024/min/month; first 100,000 delivery minutes/month free; $20 monthly usage credit. Mux automatically creates an on-demand asset when a live stream starts, so this may duplicate the R2 recording and create storage charges. Illustrative four 2-hour broadcasts/month: 480 input minutes ≈ $12 input and 480 stored minutes ≈ $1.15 for a full month, before delivery and before the usage credit. Deleting the Mux asset after R2 verification may reduce prorated storage; exact lifecycle/billing needs a test.
- Mux latency is typically 25–30 seconds, reduced mode 12–20 seconds, low-latency mode can be around 5 seconds but varies. This is not as interactive as Cloudflare WebRTC.
- Relay requires a separate always-available VPS (not a Cloudflare Worker), public WebRTC connectivity, FFmpeg, monitoring, and potentially TURN. At 3.5 Mbps, one 2-hour relay-to-Mux stream transfers approximately 3.15 GB; four broadcasts approximately 12.6 GB before overhead/TURN.- Recommendation: credible proof-of-concept candidate, but not proven cheaper overall until VPS/TURN costs and codec/CPU behavior are measured. No provider selected. No Mux account/credentials, VPS, DNS, Worker secret, application code, D1 migration, R2 setting, Production/Staging resource, or deployment was created/changed.
- Updated docs/hosted-recording-architecture.md on feature/hosted-media-library with Section 14 detailing the alternative, security, codec, pricing, operational risks, and proof-of-concept gates.

### 2026-12-21 — Preferred live-streaming candidate: RealtimeKit → Mux → R2
- Researched Cloudflare RealtimeKit as a browser-native host layer, Mux as the viewer delivery layer, and R2 as the permanent recording destination. This avoids Cloudflare Stream and its per-viewer-minute delivery charges; it also removes the separate VPS/MediaMTX/FFmpeg relay from the earlier Section 14 proposal.
- Documented as the preferred proof-of-concept candidate in `docs/hosted-recording-architecture.md` Section 15 on `feature/hosted-media-library`.
- Technical basis: RealtimeKit's meeting recording configuration exposes both an RTMP live-stream target and external `storage_config`; Cloudflare's recording guide lists R2 as a supported destination. Mux accepts RTMP/RTMPS and serves HLS playback. The combined RTMP+R2 workflow has not yet been end-to-end tested.- Pricing model for four 2-hour 720p broadcasts/month (480 minutes), one host, 100 viewers watching each event in full:
  - RealtimeKit host participant minutes: within 10,000 monthly included minutes.
  - RealtimeKit export: 100 minutes included, then $0.010/min; estimated $3.80 if combined recording+RTMP counts once, budget $7.60 if metered as two separate outputs pending confirmation.  - Mux live input: approximately $12 at $0.025/min.
  - Mux delivery: 48,000 viewer-minutes, within 100,000 monthly free minutes.
  - Mux storage: up to $1.15 for a full month if the 480-minute asset remains stored; plan to delete after R2 verification.  - Mux pay-as-you-go includes a $20 monthly usage credit; at this usage it may offset the estimated Mux charges if not consumed by other usage.
  - R2: approximately 12.6 GB for four 2-hour files at 3.5 Mbps; approximately $0.19/month gross at $0.015/GB-month before the 10 GB-month free allowance.
- Complexity: Worker lifecycle/auth 3/5; host SDK/mobile experience 4/5; RTMP export 3/5; R2 direct recording/import and quota integration 4/5; Mux playback/access 3/5; monitoring/cleanup 3/5.- Key unverified items: combined RealtimeKit recording-to-R2 plus RTMP output behavior; whether billing counts one or two export minutes; R2 S3-compatible endpoint/credential/path and recording completion webhook; actual Mux temporary asset deletion/prorated storage; mobile browser stability; quota-safe import into the existing hosted library.
- No RealtimeKit app, Mux account, API keys, R2 bucket, Worker secret, D1 migration, application code, deployment, Production setting, or paid service was created or changed. No Production rollout authorized.

### 2026-12-21 — In-website livestream implementation started
- User approved starting implementation of browser-hosted livestreaming: host stays on Weekday Farbrengen; Cloudflare RealtimeKit handles browser media; Mux delivers playback; R2 remains the permanent recording library.
- User-approved product rules: one Weekday Farbrengen account; public streams listed on the main Livestream page and linked circle; private streams by private link only; recording choice (public/private/no recording) selected before broadcast; $2.50 upfront minimum; final bill rounded up to each half-hour at $2.50, with upfront payment credited; no interruption at billing boundaries; default six-hour maximum with affirmative acknowledgment; longer maximum selected before starting; countdown and paid extensions; refund to original payment method rather than credit.
- Created feature branch `feature/in-website-livestream` based on `feature/hosted-media-library`; this keeps the existing unmerged PR #35 hosted-media work as the base and does not merge it.- Added `src/livestream/billing.js` with deterministic price, duration-validation, countdown, and extension calculations; added `tests/livestream-billing.test.js`.
- Added migration `migrations/0016_live_broadcasts.sql` for account-bound broadcast sessions, visibility, circle association, preselected recording choice, duration ceiling, hashed private-link tokens, billing consent/payment references, and idempotent payment-event metadata; added `tests/livestream-schema.test.js`.
- Added `docs/livestream-billing-and-host-flow.md` documenting approved behavior, payment authorization requirements, server-side invariants, and implementation sequence.- These are initial implementation foundations only. No RealtimeKit/Mux/payment provider integration, API credentials, paid service provisioning, D1 migration application, R2 changes, Worker route integration, browser UI, deployment, or Production changes have occurred.
- Automated tests have been authored but not executed in this environment; migration has not been applied to any database. Payment provider remains unselected. The current schema and billing model require review/validation before integration.
- Next work: validate migration against existing D1 schema, implement authenticated Worker lifecycle endpoints and server-side deadline enforcement, then build host setup/countdown/extension UI. Select a payment provider before any payment API integration.
### 2026-12-21 — Livestream setup/security foundation expanded

- Continued implementation only on feature/in-website-livestream in the organization repository. PR #36 remains a draft dependent on feature/hosted-media-library (PR #35); both remain unmerged.
- Added src/livestream/security.js with pre-broadcast setup validation, explicit final-charge consent, exact maximum-charge calculation, private-link token generation and SHA-256 hashing, allowed lifecycle transitions, and paid-through extension checks bounded by the maximum duration selected before broadcast.
- Added tests/livestream-security.test.js covering required setup choices, public circle association, private link-only setup, six-hour acknowledgment, longer-duration acknowledgment, maximum-charge consent, random/hash-only private tokens, lifecycle transitions, and extension ceiling enforcement.
- Strengthened migrations/0016_live_broadcasts.sql: the optional recording reference now uses a composite foreign key (recording_media_item_id, account_id) to media_items(id, account_id), preventing a broadcast from referencing another account's recording. The FK uses ON DELETE RESTRICT, so referenced media cannot be deleted until the broadcast reference is cleared.
- Added tests/validate_livestream_schema.py, an SQLite integration validator that applies hosted-media migrations 0013–0015 and livestream migration 0016, then checks account ownership, visibility/link requirements, duration/charge constraints, and payment-event idempotency.
- Added .github/workflows/livestream-checks.yml, a feature-branch-only CI workflow for dependency audit, syntax checks, npm test, migration validation, and Wrangler dry-run. It does not deploy. The GitHub Actions lookup returned no workflow run for the workflow-creation commit at the time of this update; tests are authored, not yet verified as passing.
- Clarified the duration model: the host selects and authorizes the maximum total duration before broadcast; extensions purchase additional paid-through time within that ceiling and cannot silently raise it.
- Restream was considered and set aside; it is not part of the selected architecture.
- No Worker lifecycle routes, host webpage, viewer player, payment provider integration, RealtimeKit/Mux credentials, paid service provisioning, D1 migration application, R2 changes, deployment, PR merge, or Production changes have occurred.
- Latest recorded feature branch commit from the workflow addition: 3184b7361f0d20866772333362318fdc9e862c85.

### 2026-12-21 — Host setup page and read-only preflight wired

- Added src/livestream/routes.js and wired it into src/worker.js. POST /api/livestream/preflight is protected by the existing __Host-wf_media_session account session and a dedicated application rate limit.
- Public preflight requires the selected circle to be open, creator-active, and Men’s audience, matching the current public circles listing. Private preflight does not require a circle.
- The preflight endpoint validates setup and returns the $2.50 initial payment plus the maximum charge implied by the selected maximum duration. It is deliberately read-only and returns canStart=false because payment and broadcast providers are not integrated.
- Added public/livestream-host.html and public/livestream-host.js as a direct, unlinked setup page. It checks the existing media account session, loads public circles, collects visibility, recording choice, maximum duration, required acknowledgment, and explicit maximum-charge authorization, then calls preflight. It does not charge, create a broadcast, issue a private link, or start a stream.
- Added tests/livestream-routes.test.js for unauthenticated access, circle validation, private link-only setup, and the no-charge/no-start preflight response. The isolated local Node harness ran 13 new livestream security and route tests: 13 passed, 0 failed. This used copied source files and is not a full repository npm test.
- The SQLite livestream migration constraints were separately exercised against minimal parent-table fixtures: valid account-owned recording references passed; cross-account recording references, invalid visibility/link combinations, invalid duration/charge values, duplicate provider event IDs, and deletion of referenced media were rejected. This is not a live D1 migration test.
- GitHub Actions workflow and commit-status lookups still returned no run/status for the feature branch; CI is not verified. The branch-only workflow does not deploy.
- Latest feature branch code/documentation commit at this update: bae6d040c7eb6e69885671ffaa0154d70fae8928. PR #36 remains draft/unmerged and based on the unmerged PR #35 branch.
- No payment provider, RealtimeKit/Mux account, credential, paid service, D1 migration, R2 change, Worker deployment, Production change, or PR merge was performed.

### 2026-12-21 — Livestream database reference hardening

- Updated migrations/0016_live_broadcasts.sql so both public circle references and account-owned recording references use ON DELETE RESTRICT. A public broadcast cannot silently lose its circle association, and a broadcast cannot reference or lose a recording owned by another media account.
- Updated tests/validate_livestream_schema.py to assert that deleting a circle referenced by a public broadcast is rejected. Separately exercised the composite recording-account FK and circle/recording RESTRICT behavior with SQLite fixtures; both protections rejected the attempted deletes/cross-account reference.
- Updated docs/livestream-billing-and-host-flow.md with the current host-page/preflight boundary and FK behavior.
- Latest recorded feature branch documentation commit: 2c4844934b0422073c0b693f569bf4b342f27274. PR #36 remains draft and unmerged; PR #35 remains unmerged. No merge or deployment authorization has been given.
- Full repository npm test and GitHub Actions remain unverified: the connector returned no workflow run or commit status for the feature branch. The isolated local Node tests previously run for the new livestream modules passed 13/13; that is not a full-repository test result.
- No provider credentials/accounts, payment charges, paid service provisioning, D1 migration application, R2 changes, Worker deployment, Production change, or PR merge occurred.

### 2026-12-21 — Authenticated livestream draft lifecycle implemented on feature branch

- Continued only on `feature/in-website-livestream` in the source organization repository `weekday-farbrengen/weekday-farbrengen`. PR #36 remains a draft based on PR #35's unmerged hosted-media branch; neither PR was merged.
- Expanded `src/livestream/routes.js` with authenticated endpoints:
  - `POST /api/livestream/preflight`: read-only setup and quote validation.
  - `GET /api/livestream/circles`: lists only active public Men’s circles whose host email matches the signed-in account.
  - `POST /api/livestream/drafts`: persists a setup draft with a 24-hour expiry, immutable billing-consent version/time, and exact maximum charge.
  - `GET /api/livestream/mine`: lists only the account’s draft/expired/cancelled history and marks stale drafts expired.
  - `POST /api/livestream/drafts/{id}/cancel`: owner-only cancellation of an unstarted draft.
- Draft creation is idempotent per account; conflicting reuse of a key is rejected. A host may have at most five unexpired drafts. Routes use the existing media account session cookie and have dedicated Worker rate limits.
- Updated `public/livestream-host.html` and `public/livestream-host.js`: the page loads the account-scoped circle picker, reviews the quote, saves a draft, lists prior drafts, and lets the owner cancel an unstarted draft. The page remains unlinked from the main navigation.
- Hardened `migrations/0016_live_broadcasts.sql`: exact maximum charge must equal the selected maximum duration’s half-hour price; private broadcasts require a link hash before becoming ready/live; ready/live/ending/ended require an initial payment provider reference; ended broadcasts require an end timestamp and, when recording was selected, an account-owned recording item; hard deadline must follow start time; payment-event idempotency is unique by provider plus provider event ID.
- Added/expanded `tests/livestream-routes.test.js` for authenticated access, account-owned circle eligibility, draft idempotency, conflicting keys, five-draft cap, draft listing/expiration/cancellation, and private setups. Expanded `tests/validate_livestream_schema.py` for the tightened database invariants.
- Manual SQLite exercise of the current migration DDL against minimal parent-table fixtures passed core DDL and constraint checks. This was not the committed validator against actual migrations 0013–0015. The expanded Node tests and full `npm test` have not been run.
- GitHub Actions and combined commit-status lookups returned no runs/statuses for the latest feature pushes; CI remains unverified. The workflow is branch-only and has no deployment step.
- Latest feature-branch documentation commit: `9cfe3bba732917eaff5f35f23dcb2a99c27812a9`. No payment provider or streaming provider was selected or integrated; no credentials/accounts were created; no charges, refunds, paid provisioning, D1 migration application, R2 changes, Worker deployment, Staging/Production changes, or PR merges occurred.

### 2026-12-21 — Public/private viewer and Mux playback foundation added

- Continued on `feature/in-website-livestream` only. PR #36 remains draft/unmerged, based on unmerged PR #35. No merges or deployments.
- Migration 0016 now stores RealtimeKit meeting/host participant references and Mux live stream/playback/policy/asset references. Unique constraints and checks enforce one-to-one provider resources, public-vs-signed playback policy matching, initial payment/provider refs and full stream refs before ready/live, and hashed private-link requirements for private ready/live broadcasts.
- Added `src/livestream/mux-playback.js` for server-side RS256 JWT signing from the Mux signing key. The signing key remains an environment secret; it is never returned to the browser.
- Added read-only viewer APIs: `GET /api/livestream/public`, `GET /api/livestream/public/{broadcastId}`, and `GET /api/livestream/private/{privateToken}`. Public streams are listed only when live, within their deadline, public-policy playback, and associated with an active public circle. Private playback requires a valid token hash and returns a short-lived signed Mux JWT only for a live private stream.
- Added `public/livestream.html`, `public/livestream-watch.html`, `public/livestream.js`, and `public/livestream-watch.js`. The main navigation now links to the public livestream directory. The all-farbrengens circle cards show a Watch Live link for their matching public stream.
- Updated Worker rate limits for viewer APIs and the report-only CSP allowlist for the Mux Video.js CDN, stream, and image hosts.
- Added `tests/mux-playback.test.js` and expanded `tests/livestream-routes.test.js` for public listing/watch and private signed playback. The Mux JWT helper was manually tested locally with a generated RSA key and successful signature verification. The expanded committed Node tests, full `npm test`, and GitHub Actions are still unverified.
- A local SQLite exercise of the updated DDL against minimal parent-table fixtures passed core schema constraints. The committed migration validator against actual migrations 0013–0015 remains unrun.
- These are viewer/playback foundations only. No Mux live stream or RealtimeKit meeting is provisioned; no stream can start; no private link is issued yet. Payment provider and streaming credentials are not present. No payment, paid service provisioning, D1 migration application, R2 change, deployment, Staging/Production change, or PR merge occurred.
- Latest feature-branch docs commit: `385828039e1a217a4a87c1838eaf842908698af1`.

### 2026-12-22 — Livestream CI and build validation passed

- GitHub Actions run 78 (`50949987127`) completed successfully on feature branch commit `4b02243c3dd888bad80fd5c300ea31d81fe4174a`.
- `npm audit --audit-level=high`: passed.
- JavaScript syntax checks: passed.
- Full automated suite: **131 passed, 0 failed**.
- `tests/validate_livestream_schema.py`: passed against the actual hosted-media migrations 0013–0015 plus livestream migration 0016. A too-short fixture idempotency key was corrected before this successful run.
- `npx wrangler deploy --dry-run`: passed. This did not deploy.
- Latest feature-branch docs commit after recording the successful CI result: `486ea4d19be03e8747ded4baa40962c8ddbb5e4f`.
- PR #35 and PR #36 remain open/unmerged. No Staging or Production deployment, live D1 migration, R2 change, payment or streaming provider provisioning, secret change, or paid service setup occurred.

### 2026-12-22 — Media quota awareness and clean staging build validation

- Livestream preflight and draft creation now query the existing media quota: included 2 GiB plus unexpired admin storage grants, minus ready media bytes and active upload reservations. If the host chooses public/private recording and has zero remaining capacity, the request is rejected; “do not record” does not require storage. The host page displays available capacity and links to `/media-account.html`.
- Important limitation: this is a current-capacity check, not a reservation and not a guarantee that the complete recording fits. The eventual start route must calculate expected recording size using the selected encoding profile and atomically reserve capacity before charging/starting. No recording reservation table or start-time reservation flow is implemented yet.
- Added tests for available quota, full-storage blocking, no-recording behavior, and rejection of recording drafts when storage is full.
- Wrangler dry-run exposed that `env.staging` did not inherit the top-level rate-limit binding. Added a dedicated staging `API_RATE_LIMITER` namespace (`2612192028`) in `wrangler.jsonc`, preserving production namespace `2612192026` and preview namespace `2612192027`.
- GitHub Actions run 89 (`50950625621`) passed on commit `eecc2499d27a80df3dcd00a219c37e71bd52cd1b`: dependency audit passed; syntax checks passed; **135 tests passed, 0 failed**; SQLite migration validator against actual migrations 0013–0015 plus 0016 passed; staging-specific Wrangler dry-run passed with no rate-limit binding warning.
- The staging dry-run was build-only. No Worker was deployed, no D1 migration was applied, and no R2 object/bucket was changed.
- Payment-provider research identifies Stripe as the leading candidate, but it is not approved or integrated. Its current domestic card fee is 2.9% + $0.30 per successful charge; off-session payments are supported but may require authentication. See `docs/livestream-billing-and-host-flow.md` for the detailed comparison and links.
- Latest feature-branch documentation commit after the successful CI record: `f68c8166d4b11ca1f8054b6317f47600f3830e09`. The code commit validated by run 89 is `eecc2499d27a80df3dcd00a219c37e71bd52cd1b`.
- PR #35 and PR #36 remain open/unmerged. No payment/streaming provider accounts, secrets, or paid services were provisioned. No Staging or Production deploy occurred.

### 2026-12-22 — Mock-tested Mux and RealtimeKit adapters

- Added `src/livestream/providers/mux.js` with Mux live input creation, public/signed playback policy, 12-hour maximum duration, 60-second reconnect window, disable/delete helpers, and temporary RTMP destination handling. The RTMP URL contains the stream key and is intended only for server-to-server handoff to RealtimeKit; it must never be returned to the browser or logged.
- Mux creates a VOD asset for each live stream. The planned cleanup is to delete that provider-side asset after the broadcast (after R2 recording verification if the host selected recording; immediately after stream completion for “do not record”). This cleanup lifecycle is not wired yet. This means a temporary provider-side copy exists during the live broadcast.
- Added `src/livestream/providers/realtimekit.js` with meeting creation, host participant token creation (expires at the broadcast ceiling plus five minutes), and shutdown by setting the meeting `INACTIVE`.
- RealtimeKit adapter is guarded: `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED=true` is required because external RTMP output behavior with `record_on_start=false` has not been proven against an actual RealtimeKit app. Recording choices additionally require `REALTIMEKIT_CUSTOM_STORAGE_CONFIGURED=true`; the intended app-level custom R2 storage is not configured yet, and the managed seven-day bucket is explicitly disabled in the meeting config.
- Added Mux and RealtimeKit mock-provider tests. GitHub Actions run 90 (`50951389746`) passed on feature commit `34326e1af57dea537618dc6db012fb4b56623666`: dependency audit passed; syntax checks passed; **157 tests passed, 0 failed**; actual SQLite migration validator passed; staging-only Wrangler dry-run passed.
- Provider adapters have only been mock-tested. No real Mux or RealtimeKit API calls or credentials were used. No service accounts, storage configuration, or paid services were provisioned.
- Mux has a 12-hour continuous-stream ceiling; host setup and validation now enforce 30-minute increments up to 12 hours. The default remains six hours.
- The host setup/preflight now checks current media quota (included 2 GiB + admin grants - ready files - active upload reservations) and blocks saving when no space remains. It does not reserve space; atomic reservation is still required in the future start flow.
- Payment provider is not selected. Stripe is documented as the current candidate, including the fee impact of $2.50-sized charges; no Stripe integration or account was created.
- Latest feature docs commit: `8612a412339fa753e674a0a9a0dea796de15dd81`. PR #35 and PR #36 remain open/unmerged. No deployment or D1 migration apply.

### 2026-12-22 — Provider adapter scaffolding and host account entry point

- Source repo: `weekday-farbrengen/weekday-farbrengen`.
- Branch: `feature/in-website-livestream`; PR #36 remains open, draft, unmerged, based on PR #35's `feature/hosted-media-library` branch.
- Added/verified server-side adapters:
  - `src/livestream/providers/mux.js`: creates Mux live inputs with public/signed playback policy, broadcast passthrough, max continuous duration, server-only RTMP ingest URL, and live input/asset disable/delete helpers.
  - `src/livestream/providers/realtimekit.js`: creates RealtimeKit meetings, configures RTMP output/recording, creates deadline-limited host participant tokens, and ends meetings.
- RealtimeKit adapter fails closed unless `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED=true`; recording-enabled broadcasts additionally require `REALTIMEKIT_CUSTOM_STORAGE_CONFIGURED=true`. Neither verification flag is set/confirmed, and no live RealtimeKit app has been tested. These gates must not be bypassed without a real staging proof.
- Mux creates a video asset for each live input. The no-recording choice therefore still requires a verified post-broadcast cleanup flow to delete the transient Mux asset; this cleanup is not yet integrated. R2 recording import/verification is also not implemented.
- Signed-in media account page now links to `/livestream-host.html`. That host page is explicitly setup/drafts only; it does not yet take payment or start a stream.
- Mocked provider adapter tests are part of the branch. No Mux or RealtimeKit accounts/resources were provisioned, no credentials were added, and no provider API was called.
- GitHub Actions run 110 (`50951417087`) passed: 147/147 Node tests, dependency audit, syntax checks, actual hosted-media + livestream SQLite migration validator, and staging Wrangler dry-run. No deployment occurred.
- A duplicate provider module/test briefly created during continuation was removed; canonical split provider files remain. Deletion commit: `2dd8de89dcbb782ea32b7b596f530da7973ab6dd`.
- Latest feature docs commit: `ca92f09f1c02bb0b51ca350f32d3aca166327bad`.
- No PR merge, D1 migration application, Worker deployment, R2 change, paid provider provisioning, secret change, or Production modification.

### 2026-12-22 — Mux lifecycle hardening and verified CI run 149

- Canonical webhook handler is `src/livestream/mux-webhook.js`; Worker has exactly one import and one route call at `POST /api/webhooks/mux`.
- Fixed completed-asset timestamp handling to use the Mux asset API response/event data when the broadcast's active event was missed.
- Corrected state transition: after a Mux idle/completed event, a recording-enabled broadcast stays in `ending` until its recording is imported into R2 and linked to the same media account. A no-record broadcast may finish without a media item and its transient Mux asset is deleted, with cleanup status persisted.
- Existing test suite now covers this distinction. The first CI attempt exposed a missing Mux asset timestamp in the new test fixture; the fixture was corrected to model the provider response.
- GitHub Actions run 149 (`50952206521`) passed: **154 tests, 0 failures**, dependency audit, syntax checks, SQLite migration validator, and staging Worker dry-run without warnings.
- No Mux webhook secret configured; no live webhook received; no Mux/RealtimeKit credentials or accounts provisioned.
- The duplicate exploratory webhook route, verifier, tests, and migration were removed. The canonical existing webhook handler remains.
- Latest feature docs commit: `160424011ae92dd5f4288877ba7c6f07f01a4172`.
- No PR merge, D1 migration apply, Worker deploy, R2 change, payment, paid provider setup, or Production modification.

### 2026-12-22 — Mux webhook lifecycle and cleanup validated

- Canonical webhook route: `POST /api/webhooks/mux`, wired once into `src/worker.js` and protected by the `MUX_WEBHOOK_SECRET` HMAC signature check (raw-body signature, five-minute timestamp tolerance, 1 MiB body limit). Rate-limited by the Worker.
- Handles Mux `video.live_stream.connected`, `video.live_stream.active`, `video.live_stream.idle`, `video.live_stream.disabled`, and `video.asset.live_stream_completed` events. Reconciles live/idle/disabled state against the Mux API; if the active event was missed, it retrieves the asset creation time to reconstruct the true start and hard deadline.
- Lifecycle rule: no-record broadcasts may transition to ended and their transient Mux VOD asset is deleted after the completed-asset event. Recording-enabled broadcasts stay in `ending` until the R2 recording is verified and attached to the host's media account; only then should the R2 import flow mark them ended and delete the temporary Mux asset.
- Migration 0016 tracks `mux_asset_id` and `mux_asset_cleanup_status` so Mux asset deletion is retry-safe. If deletion fails, the signed webhook returns an error so Mux can retry. The handler is mock-tested only; no real Mux webhook has been received and `MUX_WEBHOOK_SECRET` is not configured.
- GitHub Actions run 149 (`50952206521`) passed on feature commit `4d31db32064f876a7e28eeaa87f6da01a31c52a0`: dependency audit passed; syntax checks passed; **154 tests passed, 0 failed**; SQLite validator passed against hosted-media migrations 0013–0015 plus migration 0016; staging-only Wrangler dry-run passed without warnings.
- The previous CI run on commit `8d96afc8386f0b17576534c9e148d9d404f30545` exposed one test-fixture omission (asset creation timestamp when the active webhook was missed). The fixture was corrected in commit `4d31db32064f876a7e28eeaa87f6da01a31c52a0`, and the subsequent full CI run passed.
- Latest feature docs commit after reconciling Mux cleanup notes: `50f71aadc73eb35597385434b366927d46dd9220`. PR #35 and PR #36 remain open/unmerged. No provider accounts, secrets, paid services, D1 migration apply, or deploy occurred.

### 2026-12-22 — Server-side livestream deadline scheduler and CI run 158

- Added `src/livestream/scheduler.js` to enforce persisted broadcast hard deadlines independently of browser state.
- Every minute, the scheduler selects only `live`/`ending` broadcasts with `hard_deadline_at <= now`, transitions/keeps them in `ending`, and requests Mux live-input disable plus RealtimeKit meeting deactivation.
- Provider calls are independently settled. Failed providers are logged without secrets and retried on the next minute tick. Recording-enabled streams remain in `ending` until R2 import and media-item verification; the scheduler does not bypass that invariant.
- `wrangler.jsonc` now includes a one-minute Cron for the top-level production Worker and the staging environment, alongside the existing daily cleanup Cron. Daily retention and expired-upload cleanup still run only on the daily `17 4 * * *` event; deadline enforcement runs on each scheduled tick.
- Approximate fallback timing: up to one minute of Cron delay. Provider-level maximum-duration settings are also configured. No Cron was deployed or executed against live streams.
- Added scheduler tests for successful provider stop requests, retry after provider failures, and no-due-broadcast behavior.
- GitHub Actions run 158 (`50952551833`) passed: **157 tests, 0 failures**, dependency audit, syntax checks, SQLite migration validator, and staging Wrangler dry-run without warnings.
- Latest feature docs commit: `15fb50f4c5897e2293ffd542fccdf51f4e1fa35c`.
- No PR merge, D1 migration apply, Worker deployment, R2 change, payment, provider provisioning, secret change, or Production modification.

### 2026-12-22 — Server-side deadline enforcement and unified-account copy

- Added `src/livestream/scheduler.js`; Worker `scheduled()` now runs `enforceLivestreamDeadlines` every minute. It selects live/ending broadcasts whose persisted hard deadline has passed, marks them `ending`, then requests Mux live-input disable and RealtimeKit meeting status `INACTIVE`. Provider failures are logged without claiming success and retried on subsequent minute ticks.
- `wrangler.jsonc` now schedules every minute and daily at 04:17 UTC in both Production and Staging configurations. The scheduled handler also runs the existing daily retention cleanup and expired media upload reservation cleanup. These Cron changes are feature-branch configuration only; they have not been deployed or activated.
- Added scheduler tests for provider shutdown, retry behavior, and no-due-broadcast behavior. Updated the existing scheduled-retention test fixture to support the new deadline query.
- GitHub Actions run 158 (`50952551833`) passed on commit `c1e3234aec0599ecf9f0cf642e36e5bed5dd9c64`: dependency audit passed; syntax checks passed; **157 tests passed, 0 failed**; hosted-media + livestream migration validator passed; staging-only Wrangler dry-run passed.
- Updated the host setup page copy: livestreaming, circles, and hosted media use one shared Weekday Farbrengen account. New hosts are directed to create or sign in through the existing account page.- Latest feature documentation commit: `390638a341024a329f2e70928e2e0b09f824314b`. Latest code/UI commit at this point: `754192e28442b7e1441108970f10c5512e398628`.
- No provider accounts or secrets were configured, no D1 migration was applied, and no Staging/Production deployment or PR merge occurred.

### 2026-12-22 — Recording storage reservation and Mux archive source

- Added a 2.3 Mbps combined 720p video/audio estimate with 15% safety allowance: 30 minutes ≈ 517.5 MB; 2 hours ≈ 2.07 GB; 6 hours ≈ 6.21 GB.
- Preflight blocks a recording-enabled setup when available quota is below the planned maximum duration's estimate, and returns the estimate/shortfall. Host setup displays this and links to the existing media storage request page.- Draft creation reserves estimated bytes through `src/livestream/storage.js` using a conditional D1 `INSERT OR IGNORE ... SELECT` against available quota, ready media, upload reservations, other active livestream reservations, and approved grants. Repeated idempotency keys reuse the active reservation.
- Cancelled/expired drafts release their reservation. No-record drafts do not reserve storage.
- Added atomic reservation resize helper for an actual file larger than the estimate, only if remaining account quota permits. The R2 import pipeline is not yet implemented, so this helper is preparatory.
- Mux live input now sets `new_asset_settings.master_access='temporary'`, which enables a temporary MP4 master download URL after the live asset completes. Mux master URL expires after 24 hours; no archive has yet been imported to R2.- GitHub Actions run 217 (`50954246935`) passed: **174 tests, 0 failures**, dependency audit, syntax checks, SQLite migration validator, and staging Worker dry-run without warnings.
- Latest feature docs commit: `b3d5996f87bbddb6c981b0cea5b4fac77fd97716`.
- No D1 migration apply, Worker deploy, R2 object change, provider credentials, paid service provisioning, PR merge, or Production modification.
### 2026-12-22 — R2 recording import and quota reservation foundation

- Migration 0016 now creates `live_broadcast_storage_reservations`, account-bound to the broadcast by composite foreign key. It records reserved bytes, actual bytes, status, and expiry. The migration also enforces the 12-hour maximum duration and stores Mux asset cleanup state.
- Recording-enabled livestream drafts estimate required 720p storage at 2.3 Mbps including 15% headroom and atomically reserve that capacity before accepting the draft. Active livestream reservations are included in media upload quota checks, media-account quota display, and livestream preflight.- Draft cancellation and expiry release the reservation. The storage module supports reserve, extend, resize, actual-byte accounting, completion, release, and failure.
- Added `src/livestream/recordings.js`: the scheduled importer scans `MEDIA_BUCKET` under `REALTIMEKIT_R2_PREFIX` (default `livestream-recordings/`) for the broadcast-specific MP4. It requires an R2 SHA-256 checksum, checks actual file size against the reservation, creates a ready media-library item with public/private visibility, completes the reservation, marks the broadcast ended, and deletes the temporary Mux VOD asset after successful R2 verification.
- If actual file size exceeds the estimate, the reservation is increased to account for the actual object. If that exceeds approved quota, import waits for an admin-approved storage grant. If SHA-256 is unavailable, the object remains pending and reserved; it is not published as a ready media item.
- Worker scheduled handler runs deadline enforcement, R2 recording finalization, and eligible Mux asset cleanup every minute; daily retention and expired-upload cleanup remains at 04:17 UTC. These Cron settings are only in the feature branch and have not been deployed.
- RealtimeKit custom R2 path, filename prefix, and checksum behavior are assumptions until verified with a real RealtimeKit app. No provider account, secret, R2 object, or real API request was used.
- GitHub Actions run 223 (`50954383321`) passed on feature commit `8f6fd1c7ce81682ff94dd2475bb4c1e88b92fd46`: dependency audit passed; syntax checks passed; **180 tests passed, 0 failed**; SQLite validator passed; staging-only Wrangler dry-run passed.
- Latest feature documentation commit: `59b735c585227267b1f34120a725a152223619dd`. PR #35 and PR #36 remain open/unmerged. No migration apply, deployment, Production change, or paid provider provisioning occurred.
### 2026-12-22 — Mux temporary master-access fallback

- Mux live input creation requests `new_asset_settings.master_access='temporary'` so a master MP4 can be downloaded if the normal archive pipeline needs a fallback.- Added `enableMuxMasterAccess()`, which calls the Mux asset master-access endpoint to refresh temporary access. The helper is mock-tested; the Mux master-download-to-R2 fallback is not yet wired. The current importer still relies on the RealtimeKit custom R2 output and SHA-256 checksum.
- Mux documents the temporary master URL as expiring after 24 hours. No real asset or master file was created or downloaded.
- GitHub Actions run 229 (`50954523255`) passed on feature commit `5896fd80989c6d55025b3593ed4f767b0ac62608`: dependency audit and syntax checks passed; **181 tests passed, 0 failed**; SQLite migration validator passed; staging-only Wrangler dry-run passed.
- Latest feature documentation commit: `f4d5e3c425a5ec9049dcbb3188844b76436bb686`. No provider account/secret, paid service, D1 migration apply, deployment, or PR merge occurred.
### 2026-12-22 — Recording source switched to Mux master-to-R2

- RealtimeKit is now strictly the in-website host/WebRTC and RTMP-output component. Its meeting payload always sets `record_on_start=false`; no RealtimeKit custom R2 storage or managed recording bucket is used.- Mux live inputs request temporary master access. `video.asset.live_stream_completed` and `video.asset.master.ready` queue recording-enabled broadcasts for import. For the no-recording choice, the completed Mux VOD asset is deleted immediately.
- Added `src/livestream/recording-import.js`: it validates the Mux asset, live-stream ID, broadcast passthrough, and `https://mezzanine.mux.com` master URL; streams the MP4 into the host's R2 media library; computes SHA-256 incrementally; uses a single R2 put for files up to 5 GiB and multipart upload above 5 GiB; finalizes the media item with public/private visibility; completes the storage reservation; and marks the broadcast ended.
- The importer uses durable `recording_import_status`, attempt counts, and a 30-minute lease. The scheduled Worker claims pending/failed/expired-import leases, applies backoff, and retries Mux master access when needed. Mux assets are deleted after verified R2 import; cleanup retries are scheduled.
- Replaced the earlier RealtimeKit-R2 object-prefix importer. Deleted `src/livestream/recordings.js` and `tests/livestream-recordings.test.js`; Worker scheduled handler now uses `processPendingRecordingImports` and `cleanupCompletedMuxAssets` from `scheduler.js`.
- RealtimeKit external RTMP output remains guarded by `REALTIMEKIT_EXTERNAL_RTMP_CONFIRMED`; no real RealtimeKit or Mux account, credentials, provider API call, live stream, or R2 archive has been used. The 720p storage estimate is provisional; actual Mux master size is checked and the reservation resized before R2 upload.
- GitHub Actions run 253 (`50955456006`) failed only because a Mux webhook test mock treated the new queue update's timestamp as an asset ID. The mock was corrected in commit `3bd47130bc59e8e0e4f1eee04fe87863d1621474`; follow-up CI is pending.
- Latest feature documentation commit: `a76d91499e046bff9d93a48987762687c6cffcee`. PR #35 and PR #36 remain open/unmerged. No provider setup, secret, paid service, migration apply, deployment, or merge occurred.
### 2026-12-22 — Centralize recording import scheduling

- Consolidated the scheduled import claim/retry/cleanup orchestration in `src/livestream/scheduler.js`. `src/livestream/recording-import.js` now contains the Mux-master-to-R2 transfer/finalization logic only.- The scheduled Worker calls `enforceLivestreamDeadlines`, `processPendingRecordingImports`, and `cleanupCompletedMuxAssets`. Recording imports use a 30-minute lease and retry backoff; completed archive assets are deleted after the R2 media item is ready. The cleanup query also retries no-recording Mux assets that remain pending deletion.
- Removed the duplicate scheduler functions from `recording-import.js` and removed `tests/recording-import-scheduler.test.js`; scheduler coverage remains in `tests/livestream-scheduler.test.js`.
- The Worker still has not been deployed. CI run 272 (`50955782024`) is queued for commit `a4368f921e9adf0889f1d9dab5293216febe232f`; no pass is claimed yet.

### 2026-12-22 — In-site host studio and secure participant-token refresh

- Feature branch `feature/in-website-livestream` now includes `public/livestream-studio.html` and `public/livestream-studio.js`. The page uses pinned RealtimeKit browser SDK/UI Kit packages and embeds camera/microphone setup and broadcast controls within Weekday Farbrengen.
- Added `POST /api/livestream/broadcasts/{broadcastId}/host-token`. It requires the shared media account session and ownership of a `ready` or `live` broadcast; it refreshes the already stored RealtimeKit host participant token and never creates a duplicate participant. Provider credentials stay server-side.
- The endpoint returns the persisted hard deadline. The studio displays a live countdown, while Cloudflare Cron and provider-side duration settings remain authoritative.
- Host dashboard now lists ready/live broadcast records and offers an Open Studio link. Host-token endpoint has its own rate limit.
- RealtimeKit token refresh behavior was checked against current Cloudflare docs. Existing participant identity is reused; refreshing does not revoke previous tokens, but all tokens remain bounded by the selected hard deadline. See `docs/livestream-billing-and-host-flow.md`.
- Added tests for token refresh, invalid expiry/IDs, account ownership, unauthenticated access, and server deadline response. CI run 295 (`50956016684`) passed before the final deadline-response/countdown cleanup commits: 195 tests passed, 0 failed; migration validation and staging dry-run passed. The later small changes still need a fresh CI result.
- Added fail-closed Mux master-download redirect handling in `src/livestream/recording-import.js`; its redirect test is in the feature branch. CI for this exact redirect change has not yet been confirmed.
- PR #35 and PR #36 remain unmerged. No payment/start endpoint, provider account setup, D1 migration, Worker deployment, R2 change, or Production change occurred.

### 2026-12-22 — R2 archive import and public recording delivery

- Added `recording_import_status`, attempts, lease, and error-code columns to migration 0016. Mux `video.asset.master.ready` queues recording imports; a scheduled Worker processes one due import with a durable lease and retry/backoff.
- `src/livestream/recording-import.js` fetches only a trusted temporary Mux master URL, refreshes expired temporary access when needed, and streams the MP4 to the existing R2 media bucket.
- R2 upload path uses `FixedLengthStream` for objects up to 5 GiB and 32 MiB multipart parts above 5 GiB. A streaming SHA-256 is calculated without buffering the full recording in memory. The importer verifies object size before finalizing.
- Finalization atomically updates the media item to ready with selected public/private visibility, completes the storage reservation with actual bytes, and moves the broadcast to ended. Mux asset deletion occurs only after verified R2 copy; separate scheduled cleanup retries are in place.
- If actual file size exceeds the initial estimate, an atomic quota-checked reservation resize is attempted. Insufficient quota leaves the source asset and recording import retryable.
- Added public content route `GET/HEAD /api/media/public/{id}/content`, restricted to ready public media items and supporting byte ranges. Private content remains behind account authentication.
- Public media library links are shown in `media-account.js`; public recordings are listed on the matching approved active circle card through `/api/livestream/public-recordings`. Public recording choice is independent of live broadcast visibility.
- GitHub Actions run 301 (`50956129146`) passed: **195 tests, 0 failures**, dependency audit, syntax checks, actual SQLite migration validation, and staging Worker dry-run without warnings.
- Latest feature docs commit: `b71cb92946eb8818b146d3355a87acdf9f89b9fa`.
- No D1 migration apply, Worker deploy, R2 object change, provider credentials, paid service provisioning, PR merge, or Production modification.

### 2026-12-22 — RealtimeKit browser CSP and extension ceiling hardening

- Worker report-only CSP now includes RealtimeKit Web Core/UI Kit 2.2 required service hosts: `api.realtime.cloudflare.com`, `r2.cloudflarestorage.com`, and `rtk-assets.realtime.cloudflare.com` in the relevant connect, asset, font, image, and media directives.
- Added CSP regression tests for those RealtimeKit hosts. Cloudflare's official network allowlist also specifies STUN/TURN hostnames and ports for restrictive firewalls; these are not CSP directives.
- `calculateLivestreamExtension()` now rejects an extension that would exceed the 12-hour provider maximum. Regression tests cover extension at 12 hours and crossing the cap from 11.5 hours.
- GitHub Actions run 311 (`50956313315`) passed: dependency audit, syntax checks, **197 tests passed / 0 failed**, SQLite migration validation, and staging Worker dry-run. This run included host studio, host token refresh, and RealtimeKit CSP changes. The later 12-hour extension-cap helper/test was added after this run and still needs fresh CI verification.
- No PR merge, paid account provisioning, payment capture, D1 migration, R2 change, Worker deployment, or Production change occurred.

### 2026-12-22 — CI run 314 passed after extension and CSP hardening

- GitHub Actions run 314 (`50956390241`) completed successfully on feature commit `a5582fe6164bb87ec3da15837e70e1e4125ec40f`.
- Dependency audit and JavaScript syntax checks passed.
- Automated suite: **198 passed, 0 failed**.
- SQLite migration validation passed against the actual hosted-media migrations 0013–0015 plus livestream migration 0016.
- Staging Worker dry-run passed without deployment.
- This CI run includes the 12-hour extension cap and regression tests, the authenticated host token refresh endpoint, in-site RealtimeKit studio, Mux master redirect protection, and RealtimeKit CSP additions.
- The subsequent documentation-only commit records this CI result; no code behavior changed after the tested feature commit.
- PR #35 and PR #36 remain open/unmerged. No provider account provisioning, payment capture, D1 migration, R2 change, Worker deployment, or Production change occurred.

### 2026-12-22 — Private viewer-link generation and rotation added

- Added `POST /api/livestream/broadcasts/{broadcastId}/private-link`, requiring the signed-in shared account, ownership, private visibility, and a ready/live broadcast.
- Generates a fresh 256-bit token, persists only its SHA-256 hash, and returns the link to the owner once. Replacing the token invalidates the previously shared private link.
- Host studio now exposes a private viewer-link section only for private broadcasts, with generate/replace and copy controls. The UI warns that rotation revokes the old link.
- Worker applies a dedicated rate limit to this route. Tests cover hash-only storage, one-time link return, token rotation, visibility, and ownership.
- The code was added after CI run 314; this exact private-link route/UI change is awaiting a fresh CI result. Previous tested checkpoint remains run 314: 198 passed, 0 failed, migration validation and staging dry-run passed.
- No payment/start endpoint, provider account provisioning, D1 migration, R2 change, Worker deployment, or PR merge occurred.

### 2026-12-22 — CI run 329 passed after private-link work

- GitHub Actions run 329 (`50956827577`) completed successfully on feature commit `6ecbb411c0615c53b8adde95ee2ece0747445ede`.
- Dependency audit and JavaScript syntax checks passed.
- Automated suite: **202 passed, 0 failed**.
- SQLite migration validation passed against hosted-media migrations 0013–0015 plus livestream migration 0016.
- Staging Worker dry-run passed; no deployment or migration was applied.
- This tested commit includes the authenticated private-link generate/rotate endpoint, hash-only token storage, host studio private-link controls, and explicit RealtimeKit managed-recording disablement.
- The earlier CI run 326 had one outdated RealtimeKit provider test expectation. The test and adapter were corrected so RealtimeKit managed storage is explicitly disabled; run 329 is green.
- PR #35 and PR #36 remain open/unmerged. No paid account provisioning, payment capture, D1 migration, R2 change, Worker deployment, or Production change occurred.

### 2026-12-22 — Host studio and early shutdown

- Added RealtimeKit Web UI Kit/Core SDK 2.2.0 host studio page. The browser requests a short-lived host participant token from the authenticated Worker endpoint; no auth token is placed in the URL.
- Studio shows the persisted server deadline countdown, camera/microphone setup, private viewer-link generation/replacement, and an End broadcast control.
- Added authenticated `POST /api/livestream/broadcasts/{id}/end`. It marks the broadcast ending and requests Mux/RealtimeKit shutdown. The minute scheduler retries provider shutdown while `status='ending'` and `ended_at IS NULL`, covering early host-end requests as well as maximum-duration stops.
- RealtimeKit meeting creation now disables managed recordings explicitly (`record_on_start=false`, `realtimekit_bucket_config.enabled=false`). The Mux master-to-R2 archive pipeline is the only recording path. Removed RealtimeKit `max_seconds` because Cloudflare documents it as a recording limit; server hard deadline remains authoritative.
- Added RealtimeKit WebSocket signaling host to the report-only CSP. The RealtimeKit host preset must allow camera/microphone and streaming but disable recording permission; this has not been verified against a real app.
- GitHub Actions run 335 (`50956929992`) passed: **202 tests, 0 failures**, dependency audit, syntax checks, SQLite migration validator, and staging Worker dry-run with no warnings.
- Still blocked: payment provider selection/integration, payment-gated start/provisioning, paid extensions, real RealtimeKit RTMP-to-Mux test, and real Mux-to-R2 end-to-end verification.
- Latest feature docs commit: `f41e83fcc103346f82c4a5a8f75dbff2bea33318`.
- No provider accounts/resources were provisioned; no secrets were added; no D1 migration applied; no Worker deployed; no R2 objects changed; no PR merged; no Production changes.

### 2026-12-22 — Private viewer token moved out of API URL

- Private watch clients now call `GET /api/livestream/private` with the link token in the Authorization bearer header, not the API URL path. This reduces accidental exposure of the private token in API URL logs.
- The shared private watch URL still contains the bearer token as required for link-only access. The site sets `Referrer-Policy: no-referrer`; the page is noindex/nofollow and API responses are no-store.
- Worker rate limiting was updated to the header-based private viewer endpoint. Tests cover valid bearer access, missing token, and rejection of the legacy token-in-path API route.
- These changes were made after CI run 329. Fresh CI verification is pending. Last completed green checkpoint remains run 329: 202 tests passed, 0 failed; migration validation and staging dry-run passed.
- No payment/start integration, paid provider setup, D1 migration, R2 change, Worker deployment, or PR merge occurred.

### 2026-12-22 — Host status polling and explicit end control added

- Added authenticated `GET /api/livestream/broadcasts/{broadcastId}/status`, returning only the account owner's status, visibility, start/deadline/end timestamps, recording choice, and import status.
- Host studio polls status every five seconds, displays ready/live/ending/ended/failed states, and only shows the End Livestream button when the server reports `live`.
- End control calls the existing provider stop workflow and leaves the RealtimeKit meeting; studio continues polling for final status/recording import.
- Status endpoint has a dedicated Worker rate limit and route tests for owner scope and non-disclosure of private token hashes.
- CI run 343 (`50957100513`) passed the previous private-token header hardening checkpoint: 203 passed, 0 failed; migration validation and staging dry-run passed. Status polling and End Livestream UI code was added after that run; the next CI run is pending.
- No payment/start endpoint, provider account provisioning, D1 migration, R2 change, Worker deployment, or PR merge occurred.

### 2026-12-22 — CI run 351 passed after host controls

- GitHub Actions run 351 (`50957328596`) completed successfully on feature commit `5731fddfe267d8d86ade66c36bb127b6a3c14ee8`.
- Dependency audit and JavaScript syntax checks passed.
- Automated suite: **205 passed, 0 failed**.
- SQLite migration validation passed against the actual hosted-media migrations 0013–0015 plus livestream migration 0016.
- Staging Worker dry-run passed; no deployment or migration was applied.
- This tested checkpoint includes the authenticated host status endpoint, status polling, End Livestream control, private viewer token in Authorization header, and private-link generate/rotate UI.
- PR #35 and PR #36 remain open/unmerged. No payment/start integration, paid provider provisioning, D1 migration, R2 change, Worker deployment, or Production change occurred.

### 2026-12-22 — CI run 354 passed for live-state countdown and end control

- GitHub Actions run 354 (`50957514774`) completed successfully on feature commit `45248a3893c939183ffd2d3b86bbd23d44c21367`.
- Dependency audit and JavaScript syntax checks passed.
- Automated suite: **205 passed, 0 failed**.
- SQLite migration validation passed; staging Worker dry-run passed without deployment.
- The tested code starts the browser countdown only after the server reports `live`, uses the persisted hard deadline, and exposes End Livestream only while the stream is live.
- PR #35 and PR #36 remain open/unmerged. No payment/start integration, paid provider provisioning, D1 migration, R2 change, Worker deployment, or Production change occurred.

### 2026-12-22 — Host status polling and final live-state controls

- Studio now polls the authenticated host status endpoint and begins the visible countdown only when the persisted broadcast state becomes `live`; camera setup and provider connection time do not consume the displayed live countdown. The Worker hard deadline remains authoritative.
- Added explicit host End Livestream action, server-side provider shutdown, and scheduler retries until the broadcast completion webhook is recorded.
- Private playback JWTs are transported in the Authorization header, not the playback URL/query string; regression tests cover token transport. Private viewer links remain hashed in D1.
- GitHub Actions run 354 (`50957514774`) passed: **205 tests, 0 failures**, dependency audit, syntax checks, SQLite migration validation, and staging Worker dry-run without warnings.
- Latest verified feature commit before this inventory update: `45248a3893c939183ffd2d3b86bbd23d44c21367`; PR #36 remains open and draft.
- No D1 migration apply, Worker deploy, R2 object change, provider provisioning, credentials, payment capture, merge, or Production change.

### 2026-12-22 — Balanced host camera/audio profile

- RealtimeKit host SDK now requests 1280×720 at 24 fps and enables echo cancellation, noise suppression, and automatic gain control. Browser/device constraints may negotiate lower quality.
- This supports the user's standard/good-quality preference without defaulting to 1080p/60fps. The existing recording size estimate remains conservative and final R2 import checks actual file size against the reservation.
- The profile change is after CI run 354 and awaits fresh CI verification. Last green checkpoint: run 354, 205 passed, 0 failed, migration validation and staging dry-run passed.
- The next major blocker remains the payment provider decision before a real paid start endpoint can be enabled. Stripe is the leading candidate but has not been selected or approved; no paid provider account was created.

### 2026-12-22 — CI run 358 passed for host camera quality defaults

- GitHub Actions run 358 (`50957718743`) completed successfully on feature commit `5a9e0113b25392db1d0678bde2d285b89cb713b4`.
- Dependency audit and JavaScript syntax checks passed.
- Automated suite: **205 passed, 0 failed**.
- SQLite migration validation passed; staging Worker dry-run passed without deployment.
- This tested checkpoint includes the 720p/24fps RealtimeKit host camera defaults and echo cancellation/noise suppression/automatic gain control.
- PR #35 and PR #36 remain open/unmerged. The paid start flow is still gated on payment processor selection; no paid provider account or credentials were provisioned.

### 2026-12-22 — Dormant Stripe candidate adapter and 720p browser defaults

- Added `src/livestream/providers/stripe.js` as a dormant candidate only. It is not imported by routes and no Stripe payment endpoint or customer lifecycle is enabled.
- Candidate adapter supports fixed $2.50 initial PaymentIntent with `setup_future_usage=off_session`, final off-session balance with an enforced host-approved maximum, return of a client secret for authentication recovery, full/partial refunds against the original PaymentIntent, stable idempotency keys, and raw-body webhook signature verification.
- Stripe remains unselected and unconnected. No account, secret, webhook, publishable key, payment capture, or charge has been created. Explicit user approval is required before wiring the adapter into start/final-billing routes.
- Browser host defaults now request ideal 1280×720 at 24 fps with echo cancellation, noise suppression, and automatic gain control. Browser/device may negotiate lower; actual Mux archive size is verified against storage reservation before R2 finalization.
- GitHub Actions run 368 (`50958161412`) passed: **215 tests, 0 failures**, dependency audit, syntax checks, SQLite migration validation, and staging Worker dry-run without warnings.
- Latest feature docs commit: `8072f0d23300d33d303954fca6c1b1baec7a4cfe`.
- No D1 migration apply, Worker deployment, R2 object change, provider provisioning, secrets, payment capture, PR merge, or Production change.
