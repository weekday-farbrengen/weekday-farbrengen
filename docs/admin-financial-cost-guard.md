# Admin financial cost guard and monthly actuals reporting

The private Admin Portal includes a dedicated **Financial cost guard** page. Its default report is an actuals ledger for the selected current or past calendar month. It is not an audited accounting system.

## Actuals-only reporting rule

The monthly dashboard and CSV export include only:
- Successful livestream payment events and hosted-storage invoice receipts, less successfully recorded refunds.
- Successful admin-issued refunds are included from the durable admin refund ledger when a provider refund webhook has not yet populated the source ledger; matching Stripe refund IDs are deduplicated so the same refund is never counted twice.
- Actual other revenue manually entered from received payments or reconciled statements.
- Actual expenses manually entered from provider invoices, Stripe balance/fee statements, Cloudflare bills, receipts, tax records and other source documents.
- Actual adjustments recorded by an administrator.
- Historical activity counts derived from completed broadcasts and recording records.

**No modeled or estimated amount is included in revenue, costs, net result or net margin.** In particular, projected Mux/RealtimeKit usage, assumed Stripe fees, theoretical per-stream cost, estimated cushion and future usage are not part of the default dashboard. Missing costs are excluded from the recorded net and shown as explicit reconciliation warnings. Therefore, an incomplete month can show a positive recorded net that is not the final profit.

Only current and past months are accepted. Future periods are rejected by both the interface and API.

## Monthly bottom line

- Actual revenue = livestream and hosted-storage receipts after recorded refunds + manually recorded other receipts.
- Actual expenses = expense entries supported by an actual invoice, statement, bill or receipt.
- Recorded net = actual revenue + actual adjustments − actual expenses.
- Net margin is calculated from those recorded actuals only.
- A month remains provisional until the admin confirms reconciliation. Confirmation is an attestation that invoices/statements were reviewed, not an independent audit.

All amounts are stored as integer USD cents. The ledger categories cover Mux, RealtimeKit, R2/storage, Workers, D1, email, Stripe, taxes, refunds, support and other costs. The Stripe payment-event integration records livestream receipts and refunds; hosted-storage invoice receipts and refund events are also recorded. Admin-issued partial refunds are retained in the admin refund ledger and included in actuals, deduplicated against provider refund tables by Stripe refund ID. Actual Stripe processing fees must be entered from the Stripe balance/fee statement. Provider costs and shared Cloudflare costs must likewise be entered from actual invoices/statements until verified billing feeds are implemented.

## Missing-cost guard

The page warns when actual expenses have not been recorded for Mux, RealtimeKit, R2, Workers, D1, email or Stripe processing fees; when saved recordings exist without an R2 expense; when month-end reconciliation is not confirmed; and when recorded expenses exceed recorded revenue. A missing-cost warning does not mean that a charge definitely occurred—it asks the admin to check the relevant invoice/statement and enter the actual amount if applicable.

## Separate future forecasting feature

A future, separate feature may use historical broadcast minutes, viewer usage, payment history and actual provider invoices to estimate future costs, per-session cushion and scenarios. It must be visibly labelled **Forecast / Estimate**, have a separate view and separate calculations, and never feed forecast values into the actuals dashboard, month-end totals or actuals CSV export.

## Safety and automation limits

- Hosted-storage subscription invoice receipts and refund events are imported automatically; reconcile them against Stripe statements and enter any missing actual charges or fees.
- Mux/RealtimeKit invoices and viewer delivery usage are not yet automatically imported; enter actual billed charges.
- Cloudflare Workers, D1 and R2 are shared account costs; enter actual invoices or a clearly documented actual allocation.
- Taxes, disputes, chargebacks, currency conversion, archive retention, email and support charges must be entered from actual records when applicable. Admin-issued partial refunds are captured in the refund ledger and actuals report.
- Never treat a manually entered estimate, rate-card calculation or budget allocation as an actual invoice expense. If a planning allocation is needed for management purposes, it belongs in a separate clearly labelled planning/forecasting view, not this report.
- Never enable Production billing or hosted uploads as a side effect of using this page.
