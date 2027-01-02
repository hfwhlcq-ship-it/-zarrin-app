# Zarrin Market Intelligence — privacy-first design

## Goal
Provide a platform-level market trends dashboard that helps the platform operator and, later, participating shops understand which product classes are selling, which are slowing down, and how aggregate sales change over time. This is not a platform backdoor into customer books.

## Data boundary
- Participation is OFF by default for every shop.
- Only a shop owner (or explicitly authorized shop administrator) can enable or disable contribution.
- Enabling requires an in-app explanation and confirmation. A shop can withdraw at any time; withdrawal stops future contributions and schedules deletion/rebuild of its historical contribution under a published retention policy.
- Never expose shop names, owner/staff identities, customer names, phone numbers, national IDs, card/Sheba details, notes, invoices, receipt images, individual transaction IDs, exact transaction timestamps, or raw financial records in market analytics.
- Never give platform administrators general read access to tenant financial collections. Analytics must use a separate, minimized aggregate data model.
- Do not use analytics data for subscription enforcement, credit decisions, advertising profiles, or resale.

## First release metrics
Aggregate only validated transaction records with kind in the current schema (sale, buy, molten, currency):
- transaction count and total amount in toman, separated by sale/buy direction and broad kind;
- total weight only when a validated numeric weight and supported unit can be normalized safely;
- monthly and weekly trend buckets;
- category/range rankings only when the number of contributing shops meets the privacy threshold.

Exclude expenses, cash entries, journals, settlements, accounts, tombstones and customer-level information from the first release. Do not infer profitability from gross sale totals. Show sales and purchases separately.

## Aggregation and privacy safeguards
- Build aggregates server-side from validated records, never from client-submitted summary totals.
- Each contributing shop may affect a bucket only once per logical transaction revision. Updates must apply a deterministic delta; tombstones/soft deletes and reversals must remove or reverse the prior contribution. Idempotency keys and revision checks are mandatory.
- Store only coarse time buckets and broad product kinds. Do not store a shop identifier in globally readable aggregate documents.
- Maintain a private per-shop contribution ledger accessible only to trusted backend code, so opt-out and corrections can be reconciled without exposing tenant data.
- Suppress any result where fewer than 5 distinct shops contributed. Do not expose exact contributor counts below the threshold. Consider a higher threshold for narrow locations or rare categories.
- Avoid exact small-cell amounts and combinations that could reveal one shop's sales. Apply rounding/banding and query-rate limits before any customer-facing market dashboard.
- Platform admin access returns aggregate results only, with an auditable reason and access log. It must not return source shop IDs or source record IDs.
- Use Firestore rules to deny all client reads/writes to internal contribution and aggregate collections; trusted backend functions are the only writers/readers.
- Set retention, deletion, data residency and privacy notice terms before enabling real customer participation. Legal review is required in the markets where Zarrin is sold.

## API and UI shape (proposed)
1. setMarketInsightsParticipation({shopId, enabled, consentVersion})
   - Authenticated active shop member with owner-level permission only.
   - Records consent version, actor, timestamp, and current state in protected shop metadata/audit.
   - No client can write this field directly.
2. getMarketInsights({shopId, period})
   - Authenticated active shop membership and active subscription required.
   - Returns only thresholded aggregate comparisons (minimum five contributing shops), never raw market records or source identities.
   - Validates bounded periods and rate-limits requests.
3. Server-side contribution pipeline
   - Derive a minimized contribution from the validated saved transaction after permission, subscription and revision checks.
   - Use a private per-shop contribution ledger and idempotent bucket updates.
   - Handle edit, deletion, reversal, opt-out and rebuild safely.
   - Prefer a scheduled/backfill reconciliation job for repair; do not make a client-side analytics write path.

## Dashboard
- Most sold broad product types by count and total value.
- Sales vs purchases, shown separately.
- Weekly/monthly trend and change vs previous period.
- Slow-moving product classes only when reliable inventory/stock data exists; sales records alone cannot prove inventory turnover.
- Optional city/region comparison only after enough participating shops exist in each area and location data is explicitly provided for this purpose.
- Always display sample sufficiency and the selected period. Label the data as participating-shop aggregate, not the entire market.

## Delivery sequence and acceptance
1. Confirm data definitions and consent wording; no customer data is collected in this step.
2. Add explicit participation setting, permission checks, audit and Firestore deny rules.
3. Add deterministic contribution extraction tests for create/update/delete/reversal and idempotent retries.
4. Add aggregate pipeline and emulator tests for cross-tenant isolation, opt-out, corrections, threshold suppression and unauthorized access.
5. Add platform-admin dashboard and audit/rate limiting.
6. Only then enable a small opt-in pilot; no automatic enrolment.

Acceptance requires tests proving that a shop cannot inspect another shop's contribution or raw records; non-admins cannot call operator analytics; fewer than five shops never produce a visible result; opt-out stops future processing and removes/reconciles prior contributions; and retries or edits never double-count.

## Current implementation status
- Owner-only, default-off consent callable and immutable audit event are implemented and covered by the successful emulator/security workflow run #39.
- Server-side transaction writes now update private per-shop buckets and global aggregate buckets atomically, using a hashed per-record contribution ledger for idempotent revisions and deletion tombstones.
- Owner opt-in now performs a paginated historical backfill of existing transaction records, re-reading each current record and consent state inside a Firestore transaction. Repeated opt-ins are idempotent through the contribution ledger; historical tombstones are replayed to exclude previously deleted transactions. Backfill stops contributing if consent is withdrawn while it is running.
- Opt-out disables contribution first, reconciles the shop's existing bucket totals out of global aggregates, and deletes its private per-record ledger; re-enabling is blocked while cleanup is pending.
- Added an authenticated, subscription/member-gated, rate-limited market query callable. Results require at least five distinct contributing shops and expose only broad count/amount bands, not exact contributor counts or shop identities.
- Firestore rules explicitly deny client access to global aggregate buckets, per-shop contribution buckets, contribution ledgers and unmatched rate-limit paths.
- Android WebView settings now includes owner-controlled opt-in/opt-out controls and a monthly market dashboard that calls the protected aggregate endpoint.
- **Remaining:** richer product taxonomy, inventory-based slow-moving stock insights, broader accounting/reporting acceptance scenarios, and Android build/device verification. Run #39 passed the configured callable/emulator, native source-contract and Firestore-rules jobs; it is not a substitute for real-device or production verification.

The focused automated workflow now passes. Market insights remain a limited first-release foundation: the current implementation aggregates broad transaction kinds and does not yet provide a complete product taxonomy, regional comparison, or inventory turnover analysis. Do not describe the data as representative of the entire market; it covers only participating shops and must not be enabled for a real pilot until privacy notice, retention/deletion policy and legal review are complete.
