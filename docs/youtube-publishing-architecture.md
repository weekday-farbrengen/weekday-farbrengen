# YouTube publishing — implementation plan

## Product behavior

- Publishing is an explicit, per-recording action by the owner of a hosted media account.
- Only a completed video recording that is already marked Public can be submitted.
- The owner confirms they have the rights or permission to publish the video publicly and understands that a separate copy will be uploaded to the official Weekday Farbrengen YouTube channel. Changing or deleting the source recording later does not automatically remove the YouTube copy.
- Every media account gets its own YouTube playlist on the official channel. The playlist title is selected by the account owner when requesting the first publication.
- Requests enter an admin review queue. Approval starts an asynchronous, resumable upload; rejection never uploads the file.
- Public uploads are not enabled until the official channel owner completes Google OAuth and the site administrator enables the feature. Hosted uploads remain independently disabled until separately approved.

## Technical design

- Use YouTube Data API v3 with the server-side OAuth authorization-code flow and offline access. Request `youtube.upload` and `youtube.force-ssl`: the first supports video uploads; the second is needed for playlist management and also permits viewing, editing, and permanently deleting YouTube videos, ratings, comments, and captions. The admin connection screen must disclose this before authorization.
- Store the refresh token and resumable upload-session URL encrypted with AES-GCM using a dedicated 256-bit Cloudflare Worker secret. Never return or log either value.
- Bind the OAuth callback to a one-time, short-lived state token stored only as a hash in D1 and compared with a Secure, HttpOnly, SameSite cookie.
- Verify the connected channel with `channels.list(mine=true)` before saving the connection.
- Store one playlist ID per media account. The playlist belongs to the official channel, not the individual account.
- Use YouTube's resumable upload protocol. Read bounded ranges from the private R2 object and send fixed-size chunks; persist the encrypted upload session and confirmed byte offset so scheduled work can resume after interruption.
- Run at most one chunked publication job at a time through the existing once-per-minute Worker cron. Lease jobs in D1 to prevent concurrent workers from uploading the same chunk.
- Verify the source remains public and ready before starting and while continuing a publication. If the source is made private/deleted before upload completion, stop the upload.
- After YouTube confirms the video, add it to the account's playlist and record the resulting video ID and URL. Retry playlist insertion idempotently.
- Record every request/review/publish/reject/failure in the existing media audit log. Show only safe status and public URLs in the account/admin UI.

## Required Worker secrets / configuration

- `YOUTUBE_OAUTH_CLIENT_ID`
- `YOUTUBE_OAUTH_CLIENT_SECRET`
- `YOUTUBE_TOKEN_ENCRYPTION_KEY` — 32 random bytes encoded as 64 hex characters
- `YOUTUBE_PUBLISHING_ENABLED` — must remain off until OAuth and a staging test are complete

No secret values belong in GitHub, D1 plaintext, source code, or chat.

## Release gates

- Google Cloud project with YouTube Data API v3 enabled and OAuth web application credentials.
- Exact production redirect URI configured in Google Cloud Console.
- Channel owner signs in and confirms the correct Weekday Farbrengen channel.
- Verify playlist creation, one small test video, interruption/resume, duplicate prevention, quota errors, rejection, cancellation, and private-source revocation in a non-production environment.
- Confirm channel ownership, privacy disclosures, and user-facing consent text before enabling public publication.
- No live upload or YouTube channel mutation occurs during CI or this implementation phase.


## Google OAuth production note

Use a Google OAuth **Web application** client. The configured Google OAuth project has been confirmed as External / In production, and its Verification Center reports that data-access verification is not required for the currently requested scopes. Branding verification is a separate trust/presentation task and is deferred until after hard launch. Do not create a replacement Google project or rotate the token-encryption key based solely on the former Testing-mode assumption. Before enabling publishing, perform a read-only connection check that forces a refresh-token exchange and verifies the saved official channel with channels.list(mine=true).
