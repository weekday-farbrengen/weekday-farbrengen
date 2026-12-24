# Admin financial cost guard and monthly actuals reporting

The private Admin Portal includes a dedicated **Financial cost guard** page. Its default report is an actuals ledger for the selected current or past calendar month. It is not an audited accounting system.

## Actuals-only reporting rule

The monthly dashboard and CSV export include only:
- Successful livestream payment events and hosted-storage subscription receipts, less successfully recorded refunds.
- Admin-issued refunds with a confirmed Stripe success status, including partial refunds, even if webhook delivery is delayed; matching native webhook records are deduplicated by Stripe refund ID.
- Actual other revenue manually entered from received payments or reconciled statements.
- Actual expenses manually entered from provider invoices, Stripe balance/fee statements, Cloudflare bills, receipts, tax records and other source documents.
- Actual adjustments recorded by an administrator.
- Historical activity counts derived from completed broadcasts and recording records.

**No modeled or estimated amount is included in revenue, costs, net result or net margin.** In particular, projected Mux/RealtimeKit usage, assumed Stripe fees, theoretical per-stream cost, estimated cushion and future usage are not part of the default dashboard. Missing costs are excluded from the recorded net and shown as explicit reconciliation warnings. Therefore, an incomplete month can show a positive recorded net that is not the final profit.

Only current and past months are accepted. Future periods are rejected by both the interface and API.

## Monthly bottom line

- Actual revenue = livestream receipts after successful refunds + hosted-storage subscription receipts after successful refunds + manually recorded other receipts.
- Actual expenses = expense entries supported by an actual invoice, statement, bill or receipt.
- Recorded net = actual revenue + actual adjustments − actual expenses.
- Net margin is calculated from those recorded actuals only.
- A month remains provisional until the admin confirms reconciliation. Confirmation is an attestation that invoices/statements were reviewed, not an independent audit.

All amounts are stored as integer USD cents. The ledger categories cover Mux, RealtimeKit, R2/storage, Workers, D1, email, Stripe, taxes, refunds, support and other costs. The Stripe integrations record livestream and hosted-storage receipts and refunds. Admin-issued refunds are retained in a durable audit ledger and reconciled into monthly actuals even if the corresponding webhook record is delayed or missing; duplicate webhook/admin entries are counted once by Stripe refund ID. Actual Stripe processing fees must still be entered from the Stripe balance/fee statement. Provider costs and shared Cloudflare costs must likewise be entered from actual invoices/statements until verified billing feeds are implemented.

## Missing-cost guard

The page warns when actual expenses have not been recorded for Mux, RealtimeKit, R2, Workers, D1, email or Stripe processing fees; when saved recordings exist without an R2 expense; when month-end reconciliation is not confirmed; and when recorded expenses exceed recorded revenue. A missing-cost warning does not mean that a charge definitely occurred—it asks the admin to check the relevant invoice/statement and enter the actual amount if applicable.

## Separate future forecasting feature

A future, separate feature may use historical broadcast minutes, viewer usage, payment history and actual provider invoices to estimate future costs, per-session cushion and scenarios. It must be visibly labelled **Forecast / Estimate**, have a separate view and separate calculations, and never feed forecast values into the actuals dashboard, month-end totals or actuals CSV export.

## Safety and automation limits

- Hosted-storage subscription receipts and refunds are ingested from Stripe events. Reconcile monthly totals against Stripe invoices and balance reports; investigate missing or unmatched events rather than assuming the feed is complete.
- Mux/RealtimeKit invoices and viewer delivery usage are not yet automatically imported; enter actual billed charges.
- Cloudflare Workers, D1 and R2 are shared account costs; enter actual invoices or a clearly documented actual allocation.
- Taxes, disputes, chargebacks, currency conversion, archive retention, email and support charges must be entered from actual records when applicable. Reconcile the admin refund audit ledger and native Stripe webhook ledgers against Stripe reports.
- Never treat a manually entered estimate, rate-card calculation or budget allocation as an actual invoice expense. If a planning allocation is needed for management purposes, it belongs in a separate clearly labelled planning/forecasting view, not this report.
- Never enable Production billing or hosted uploads as a side effect of using this page.
