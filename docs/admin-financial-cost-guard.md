# Admin financial cost guard and monthly reporting

The private Admin Portal includes a dedicated **Financial cost guard** page. It is an internal operating ledger and management report, not a replacement for Stripe or provider invoices and not audited accounting software.

## Monthly bottom line

The selected calendar month reports:
- Livestream receipts recorded in `live_broadcast_payment_events` (successful and refunded event amounts).
- Manually entered other revenue, expenses, and adjustments.
- Estimated Mux live-input, RealtimeKit export/host-participant usage, and Stripe processing fees based on recorded broadcast minutes and successful charge references.
- Net amount, gross margin, broadcast count/minutes, saved recordings, and a 30-minute livestream unit-economics estimate.
- A dated ledger of manual entries, with provider/category, description and optional invoice reference.

All money is stored in integer USD cents. The ledger supports Mux, RealtimeKit, R2, Workers, D1, email, Stripe, taxes, refunds, support and other categories. Recurring/shared monthly platform costs should be entered for each applicable month until an automated verified billing feed is implemented.

## Cost guard and assumptions

Default planning assumptions (editable by an admin):
- Livestream selling price: $2.50 per 30-minute billed interval.
- Mux live input: 2.5 cents per stream minute.
- RealtimeKit export: 1 cent per stream minute.
- RealtimeKit host participant: 0.2 cents per stream minute.
- Mux delivery: 0.08 cents per viewer-minute; the unit cushion assumes one viewer. Actual viewer minutes are not currently captured automatically.
- Stripe: 2.9% plus 30 cents per successful card charge.
- Hosted storage: $0.76 per decimal 2 GB/month; $0.10 per 2 GB Cloudflare planning allocation.

The default estimated cost for a 30-minute stream includes Mux input ($0.75), RealtimeKit export ($0.30), host participant ($0.06), one viewer's Mux delivery ($0.024), and one Stripe transaction ($0.3725), giving an estimated cushion of about $0.9935 before shared platform allocation, recording storage, taxes, refunds, disputes or other unentered costs. The report's automatically estimated provider subtotal excludes viewer delivery because actual viewer-minutes are not recorded; the unit-economics cushion includes the one-viewer baseline and the report warns that Mux invoice reconciliation is required.

The guard warns when:
- The selected month has not been reconciled against external invoices.
- Workers/D1 shared costs are not allocated.
- Mux delivery/viewer usage is not reconciled.
- Saved recordings exist without storage/operations cost entries.
- Non-livestream revenue such as hosted-storage subscription receipts has not been entered.
- Gross margin or the estimated 30-minute cushion falls below configured thresholds.

## Reconciliation workflow

1. Select the month.
2. Review automatically imported livestream payments and usage-derived estimates.
3. Enter actual Mux, RealtimeKit, R2, Cloudflare Workers/D1, email, Stripe, taxes, refunds, support and other costs from invoices/usage dashboards.
4. Enter hosted-storage receipts and other non-livestream income from reconciled Stripe reports.
5. Add evidence references and notes.
6. Confirm the month only after external invoices and shared platform costs have been reviewed. Confirmation is a user attestation, not independent verification; estimates remain labelled.

## Known automation limits

- Stripe livestream receipts are derived from payment events; hosted-storage subscription invoice amounts are not yet imported automatically.
- Mux viewer delivery and RealtimeKit audience participant minutes are not recorded in the broadcast database. The unit cushion includes a one-viewer baseline; actual provider invoices must be entered.
- Cloudflare account-level Workers, D1 and R2 usage is shared. There is no per-customer allocation feed yet; enter the actual monthly invoice or a documented allocation.
- Email, taxes, refunds, disputes, chargebacks, currency conversion, archive retention, and support costs must be entered when applicable.
- The month-end confirmation does not mean the books are audited or that all costs were independently verified.

Never enable Production billing or hosted uploads as a side effect of using this page. It is reporting and internal guard functionality only.
