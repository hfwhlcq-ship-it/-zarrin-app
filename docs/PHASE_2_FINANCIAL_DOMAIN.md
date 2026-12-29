# Phase 2 — Financial domain foundation

Status: initial deterministic domain layer and unit tests added. This is not yet integrated with the Android UI, Firestore records, inventory or production accounting.

## Numeric contract

- Currency unit in the current product UI is **integer toman**. Do not mix toman and rial in persisted values; currency code/unit must be explicit at API boundaries.
- Money is always a safe integer. Floating-point values are forbidden for persisted money and journal lines.
- Gold weight is stored in integer milligrams (1 g = 1,000 mg), matching the existing UI's 0.001 g precision.
- Assay is stored in thousandths of a karat (18.000k = 18000, 24.000k = 24000).
- Percentage inputs are stored as basis points (100 bps = 1%, 0.5% = 50 bps).
- Rounding is round-half-up to the nearest toman. Base gold amount, wage, profit and tax are rounded separately, in that order. Profit is calculated on base + wage; tax is calculated on wage + profit, matching the existing UI's formula.
- For a gold price quoted per gram of 18-karat gold: base = roundHalfUp(weightMg × pricePerGramToman × assayMilli / 18,000,000).
- Currency quantity uses thousandths of a unit and is rounded to the nearest toman.

## Journal contract

- A journal contains at least two lines.
- Each line has one account code and exactly one positive side: debit or credit.
- Debit and credit totals must be equal and greater than zero before a journal can be posted.
- Sale: debit cash for amount paid, debit receivable for balance, credit gold/currency sales.
- Purchase: debit gold/currency inventory, credit cash for paid amount and payable for balance.
- Expense: debit operating expense and credit cash. Unpaid expense posting is not supported in this initial slice.
- Corrections are represented by a separate reversal journal with debit and credit sides swapped; original posted journals are not mutated.

## Initial implementation

functions/finance-domain.js contains pure deterministic functions for decimal scaling, gold and currency calculation, settlement normalization, journal validation, sale/purchase/expense journal construction and reversal generation. functions/test/finance-domain.test.js tests normal and invalid cases. The existing functions test command already includes test/*.test.js, so the finance tests join the emulator test suite without a separate workflow or APK build.

## Not implemented yet

- No migration of existing localStorage records.
- No change to existing WebView calculation or save flows yet.
- No Firestore journal/ledger persistence or module-specific rules.
- No inventory quantity/weight posting, stock movement or party ledger integration.
- No tax-law assumptions or tax-rate defaults; configured percentages are inputs only.
- No multi-payment settlement history, bank accounts, returns or consignment accounting.
- No production backend deployment. Firebase callable deployment remains outside the free-tier boundary.

## Acceptance checks

- Deterministic integer-only calculation fixtures pass.
- Invalid scales, negative values, unsafe integers and unbalanced journals are rejected.
- Partial settlement creates balanced cash/receivable or inventory/cash/payable journal entries.
- Reversal preserves balance and does not mutate the original journal.
