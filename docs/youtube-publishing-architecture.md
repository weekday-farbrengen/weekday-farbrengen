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

Use a Google OAuth **Web application** client. An External OAuth consent screen left in Testing mode can issue refresh tokens that expire after seven days; move the app to In production before relying on unattended uploads. Google may require app verification for the requested YouTube scopes. Review Google's current [OAuth web-server guidance](https://developers.google.com/identity/protocols/oauth2/web-server) and [YouTube API authorization guidance](https://developers.google.com/youtube/data/guides/authentication) before connecting the channel.
