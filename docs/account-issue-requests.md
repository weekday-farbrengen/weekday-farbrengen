# Hosted-media account issue requests

Every authenticated hosted-media account can submit issue requests from the signed-in account portal.

## User form

The required category list is:

- Account access or sign-in
- Billing or payment
- Refund
- Uploads or storage
- Livestream or recording
- Playback or download
- Privacy or security
- Technical problem
- Other

The user must provide notes between 10 and 4,000 characters. Multiple requests are allowed. The account portal shows each request's category, notes, submission time, and status.

## Admin review

Requests appear in the private Admin Portal under **Account issue requests**. The queue displays the account email snapshot, account ID, category, request ID, notes, submission time, and status. Administrators can set the status to Open, In progress, or Resolved. Status changes are written to the account audit log and trigger an email notice to the account holder.

## Security and privacy

- User requests require the account's active HttpOnly session cookie; account IDs are derived from the verified session, never trusted from the submitted body.
- Users can read only their own issue requests.
- Admin listing and status changes are behind the existing Admin bearer-token authorization guard.
- Same-origin protections, JSON body limits, and per-route rate limits apply.
- The account email is snapshotted on each issue so the admin record remains attributable if the account email later changes.
- Notes are escaped before being rendered in the Admin Portal.
- Issue requests do not change account access, billing, upload quota, livestream eligibility, or any other account functionality.
- Email delivery is best effort; the durable D1 request and Admin Portal queue remain the source of truth if email delivery fails.
- User history and Admin queue are not truncated by arbitrary row limits.

Live browser/email acceptance is deferred until after the full-scope soft launch. Automated tests, schema validation, and non-live build checks may run before launch.
