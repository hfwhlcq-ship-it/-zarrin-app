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
- Node tests parse the Android WebView inline JavaScript and exercise the legacy financial migration and backup restore paths.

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

The Phase 1 Firestore model provides tenant-scoped records, immutable auditLogs and operationReceipts. This phase adds the saveFinancialRecord callable for validated journal, stock_movement, settlement and account records. It enforces accounting.post, records.create/update, idempotency receipts and expectedRevision conflict checks in the emulator.

Google Credential Manager, FirebaseAuth credential exchange, sign-out and a WebView auth-state bridge are implemented in Android source. Firebase/OAuth identifiers are configured as GitHub Actions repository secrets and the build workflow writes them into local.properties at build time. The stable signing workflow was merged, but its signing credentials were exposed in chat and must be rotated before a trusted build/release. Live Google sign-in has not been verified on a device.

The Android WebView still does not call saveFinancialRecord, and the Android app module does not include Firebase Functions. The callable has not been deployed to a production Firebase project. No Firebase deployment or paid infrastructure was activated. The client cannot safely post financial records until the shop identity and active membership context are available; those are supplied by the shop/membership flow in the multi-user phase.

## Remaining acceptance boundary

Phase 2 local-domain work is implemented, but full acceptance remains open until:
- The complete emulator-free source suite passes from the repository using `cd functions && npm run test:source`.
- The full Firebase Emulator Suite test passes; this is separate from the source-only test and should be run only when its resource/quota impact is approved.
- An actual Android export/import round-trip is verified on a device. This requires an approved APK build and device access; no APK has been built for this task.
- The Android client is connected to saveFinancialRecord after the shopId/member context and callable deployment are available. Deploying Firebase Functions is an external project action and is not performed without explicit approval; no billing or paid service has been activated.
- Live multi-device persistence and conflict handling are verified after backend deployment.

## Existing verification evidence

- GitHub Actions run #13 (52596133830) passed the callable/domain/WebView syntax suite and Firestore rules suite, including saveFinancialRecord create/idempotency/update/stale-version/permission cases.
- GitHub Actions run #14 (52596476839) passed reconciliation fixtures for sale, two partial settlements, purchase, expense, account balances and reversal of posted transaction/settlement entries.
- GitHub Actions run #15 (52597499130) passed legacy sale/expense/cash migration idempotency and v3 backup ledger-field/older-backup compatibility tests.
- The existing migration test is source-level Node validation; it does not replace an actual Android export/import round-trip.
- The new backup test's three cases passed in a local isolated Node harness using the exact `exportData` and `importData` function bodies from the WebView source. This was not a full repository run or an Android device test.

## Additional work in progress

- Added `functions/test/webview-backup-roundtrip.test.js` to exercise v3 backup export, v3 restore, legacy backup restore and invalid-backup rejection using the actual WebView function bodies.
- Added `npm run test:source` so both WebView source test files can be run without starting Firebase emulators. The repository-level command remains to be run.
- No GitHub Actions run, APK build or Firebase deployment was started for this work.
