# Phase 2 — Financial domain and local ledger integration

## Implemented on the feature branch

- Deterministic gold calculations use integer milligrams, thousandths of a karat, basis-point percentages and round-half-up integer toman.
- Currency totals use fixed-scale quantities and integer toman.
- New transactions create balanced double-entry journal entries for sales, purchases, molten gold and currency.
- Partial settlements append separate cash/receivable or payable/cash entries.
- Cash adjustments and paid expenses create balanced journals.
- Gold and currency stock movements are persisted separately from the transaction list.
- Editing a transaction or expense reverses prior journals and stock movements, then posts the revised entry. Deleting a transaction or expense removes it from the active list but retains the audit snapshot and reversal entries.
- Legacy localStorage transactions, expenses and cash entries are migrated once into the local journal/stock ledgers. Existing backup imports remain accepted; backup format v3 now includes the new ledgers.
- The daily ledger displays journal totals, stock movement count and local audit event count.
- A Node test parses the Android WebView inline JavaScript so syntax errors are caught without building an APK.

## Financial data contract

- Monetary amounts are integer toman. Persisted monetary values must be safe integers.
- Gold weight is integer milligrams; assay is thousandths of a karat; percentages are basis points.
- The base formula assumes the entered price is the price per gram of 18-karat gold:
  base = roundHalfUp(weightMg × pricePerGramToman × assayMilli / 18,000,000).
- Wage is calculated on base; profit on base + wage; tax on wage + profit. Each component is rounded separately.
- Currency quantity is stored in thousandths of a currency unit.
- Journal entries must balance; corrections use reversals rather than mutating posted journal lines.
- Stock movements use milligrams of 18-karat-equivalent gold and thousandths of currency units.

## Storage and security boundary

The current Android WebView stores its ledgers in localStorage. The local audit actor is local-device, not a verified user identity. These local ledgers are useful for single-device accounting and migration, but they are not tamper-proof and are not shared across devices.

The Phase 1 Firestore model provides tenant-scoped records, immutable auditLogs and operationReceipts. This phase adds the saveFinancialRecord callable for validated journal, stock_movement, settlement and account records. It enforces accounting.post, records.create/update, idempotency receipts and expectedRevision conflict checks in the emulator. The Android source already implements Google Credential Manager sign-in, FirebaseAuth credential exchange, sign-out and a WebView auth-state bridge. However, the required Firebase/OAuth identifiers are not configured in this environment, so live Google sign-in has not been verified. The Android WebView still does not call saveFinancialRecord, and the callable has not been deployed to a production Firebase project. No Firebase deployment or paid infrastructure was activated.

## Remaining acceptance boundary

Phase 2 local-domain work is ready for automated validation, but it is not complete until:
- The WebView syntax and financial domain tests pass in GitHub Actions.
- The reviewed reconciliation fixture for sale, two partial settlements, purchase, expense and reversal passes in GitHub Actions run #14.
- Emulator tests verify financial record permissions, saveFinancialRecord create/update, idempotency, stale-revision rejection and immutable audit/idempotency behavior.
- `functions/test/webview-finance-migration.test.js` exercises legacy sale/expense/cash migration, verifies repeated migration is idempotent, and asserts v3 backup ledger fields plus compatibility with older backup payloads. GitHub Actions run #15 (52597499130) passed. This is a source-level Node test; it does not replace a real Android export/import round-trip test.

GitHub Actions run #13 (52596133830) passed the callable/domain/WebView syntax suite and Firestore rules suite, including the new saveFinancialRecord create/idempotency/update/stale-version/permission cases. GitHub Actions run #14 (52596476839) passed the new reconciliation fixtures for sale, two partial settlements, purchase, expense, account balances and reversal of posted transaction/settlement entries.

The repository has no `google-services.json` and no `local.properties` is committed (correctly); the Android build reads Firebase API key, app ID, project ID and Google Web Client ID from root local.properties. Added `local.properties.example` and `docs/FIREBASE_ANDROID_SETUP.md` with the exact configuration and verification steps. The WebView still has no call to `saveFinancialRecord`, and the Android app module does not include Firebase Functions. Therefore live callable integration is not yet implemented. No APK build, Android device test or production deployment has been run.
