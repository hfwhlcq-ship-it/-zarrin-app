# Existing local data inventory and migration contract

This document describes the current WebView storage as inspected in `app/src/main/assets/index.html`. It is a migration contract, not evidence that cloud migration has been implemented.

## Current localStorage keys

| Key | Current value | Migration handling |
|---|---|---|
| `zarrinTransactions` | Array of transaction objects | Preserve every property; assign stable cloud document IDs without changing invoice numbers |
| `zarrinCash` | Array of manual cash entries | Preserve direction, amount, note, date, time and original ID |
| `zarrinExpenses` | Array of expense objects | Preserve category, amount, date, payer, method, note and receipt |
| `zarrinSettings` | Object with shopName, shopPhone, defaultTax | Migrate as shop settings; never overwrite a cloud shop's settings silently |
| `zarrinInvoiceCounter` | Integer-like string | Preserve the maximum of local counter and parsed invoice suffix |
| `zarrinMarketGold`, `zarrinMarketDollar`, `zarrinMarketCoin`, `zarrinMarketMolten` | Manual price strings | Preserve as local market inputs; do not treat as verified live prices |

Customer profiles are currently derived from transaction name/phone pairs, not stored as an independent customer collection. Inventory, reports, cash summaries and ledger views are calculated from transactions, expenses and cash entries.

## Transaction object fields observed

Common fields include `id`, `kind`, `date`, `time`, `name`, `phone`, `type`, `weight`, `carat`, `price`, `total`, `note`, `paidAmount`, `remainingAmount`, `paymentStatus`, `paymentHistory`, `invoice`, `editedAt`.

Additional fields depend on kind:
- Sale: `wagePercent`, `profitPercent`, `taxPercent`, `wage`, `profit`, `tax`, `numberRate`, assay fields and `attachments`.
- Buy: `nationalId`, `cardNumber`, `sheba`, `buyExtra`, `numberRate`.
- Molten: `direction`, assay fields and weights.
- Currency: `direction`, `count`, `unit`.

Do not discard unknown fields during import/export or cloud conversion. Older transactions may omit `paidAmount`; the current app treats those as fully paid for compatibility.

## Other object fields observed

- Cash entry: `id`, `direction` (`in`/`out`), `amount`, `note`, `date`, `time`.
- Expense: `id`, `category`, `amount`, `date`, `time`, `payer`, `method`, `note`, `receipt`.
- Attachment/receipt: `name`, `type`, `data` (data URL) or an error marker.

Attachments may contain identity documents, bank details or invoice images. Do not copy them into cloud storage by default. Cloud attachment storage requires a separate privacy, retention and quota decision.

## Non-destructive migration requirements

1. Require an explicit shop selection and successful membership check before uploading any local data.
2. Create and retain a timestamped JSON backup before migration.
3. Compute a stable migration ID for every source record; do not use array position as identity.
4. Preserve invoice numbers and all unknown fields.
5. Upload records in bounded batches with idempotency markers; a retry must not duplicate records.
6. Verify counts and representative field values between local and cloud data before enabling cloud mode.
7. Keep the local copy read-only/available until the owner confirms the migration report.
8. Never merge two different shops' local datasets automatically.
9. Preserve the current backup import/export format until a versioned migration has passed tests.

## Known correctness/security concerns to address before migration

- Current transaction IDs use `Date.now()`; collisions are possible across devices. Cloud IDs must be generated independently and old IDs retained as `legacyId`.
- Current transaction and expense deletion is permanent and has no audit log. Cloud deletion must become an audited soft delete.
- Existing attachments are embedded as data URLs in localStorage. Large files can exceed browser storage limits; defer cloud attachment migration until a separately approved storage design exists.
- Current customer records are derived; creating customer documents requires deduplication rules for name/phone changes and must not silently combine different people.
- Current edit prompts mutate objects in place and do not record before/after snapshots. Cloud editing must capture the pre-edit version and create an immutable audit event atomically.
