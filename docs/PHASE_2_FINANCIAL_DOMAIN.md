# Phase 2 — Financial domain and shared shop data

## Implemented in source

- Deterministic gold calculations use integer milligrams, thousandths of a karat, basis-point percentages and round-half-up integer toman.
- Currency totals use fixed-scale quantities and integer toman.
- Transactions create balanced double-entry journals; partial settlements are represented in payment history and the journal model.
- Cash adjustments and paid expenses create balanced journals.
- Gold and currency stock movements are persisted separately.
- Editing transactions/expenses reverses prior journals and stock movements before posting the revised entries. Deletion retains audit snapshots and reversal entries.
- Legacy localStorage transactions, expenses and cash entries are migrated once into the local ledgers. Backup v4 includes all local finance ledgers, cloud shop ID, revision/snapshot metadata and deletion tombstones; older backups remain accepted.
- Google Credential Manager and FirebaseAuth sign-in/sign-out are implemented in Android source.
- Android now includes the Firebase Functions SDK and a restricted native bridge for shop creation/update, invitation creation/revocation/acceptance, member access updates and saveFinancialRecord.
- The WebView now provides shop creation, invitation creation/acceptance and an explicit manual cloud-sync action.
- Manual sync covers transactions, expenses, cash entries, journals and stock movements. Financial deletions are represented by cloud tombstone records so deleted transactions/expenses do not reappear on another device. It reads shared records under Firestore membership rules, stores per-record cloud revisions/snapshots, and uses expectedRevision/idempotency on writes.
- Backend payload validation now includes transaction, expense, cash_entry and tombstone types. Firestore rules classify these as accounting records.
- Invitations grant ordinary members shared read, create, update, accounting.post and audit.read permissions, plus cash/expense create/update permissions. Immutable server audit events now include the authenticated actor email as well as UID, operation, revision and before/after snapshots; the settings screen can display the latest audit events.

## Financial data contract

- Monetary amounts are integer toman. Persisted monetary values must be safe integers.
- Gold weight is integer milligrams; assay is thousandths of a karat; percentages are basis points.
- The base formula assumes the entered price is the price per gram of 18-karat gold:
  base = roundHalfUp(weightMg × pricePerGramToman × assayMilli / 18,000,000).
- Wage is calculated on base; profit on base + wage; tax on wage + profit. Each component is rounded separately.
- Currency quantity is stored in thousandths of a currency unit.
- Journal entries must balance; corrections use reversals rather than mutating posted journal lines.
- Stock movements use milligrams of 18-karat-equivalent gold and thousandths of currency units.

## Storage, synchronization and security boundary

Local records remain available in WebView localStorage. The cloud sync is manual by design; it does not run in the background, to avoid uncontrolled reads/writes and Firebase quota consumption. The sync flow checks remote revisions and avoids overwriting a newer remote record when the local copy has diverged. Conflicts are reported for manual resolution. Backup v4 preserves pending tombstones so offline deletions survive export/restore. Attachments and receipts are intentionally excluded from cloud records and remain local to the device.

The Firebase callable backend is trusted to enforce active shop membership, permissions, idempotency, expectedRevision checks and immutable audit events. Firestore direct reads are restricted by active membership and records.read_all. The local audit actor is still local-device for offline-only activity; cloud writes are attributed to the authenticated Firebase UID in server audit logs.

The callable client and shop/invitation UI have not yet been compiled or verified on a real device. Firebase Functions have not been deployed to production. No billing change or paid infrastructure was activated. The new signing key must replace the exposed previous signing credentials before a trusted build. See `docs/ANDROID_SIGNING_ROTATION.md`.

## Remaining pre-build and acceptance gates

1. Run the full source-only test command: `cd functions && npm run test:source`.
2. Run the full Firebase Emulator Suite against current backend and rules, and fix any failures.
3. Resolve Android compile/dependency issues for Firebase Functions and verify JSON conversion in the native bridge.
4. Verify shop creation, invite acceptance, manual sync, cross-device record merge, edit propagation and revision conflicts on two Android devices after an approved build and backend deployment.
5. Deploy Firebase Functions only after a separate approval and a check of the Firebase plan and quotas. No production deployment has been performed.
6. Verify Google sign-in using the new signing certificate. Replace the four GitHub signing secrets with the replacement key values and add the new SHA-1 in Firebase before the next trusted build.
7. Decide whether attachments require a separate storage design. They are currently not uploaded.

## Existing verification evidence

- GitHub Actions run #13 (52596133830) passed the callable/domain/WebView syntax suite and Firestore rules suite, including saveFinancialRecord create/idempotency/update/stale-version/permission cases.
- GitHub Actions run #14 (52596476839) passed reconciliation fixtures for sale, two partial settlements, purchase, expense, account balances and reversal.
- GitHub Actions run #15 (52597499130) passed legacy sale/expense/cash migration idempotency and v3 backup ledger-field/older-backup compatibility tests.
- The new backup test's three cases passed in a local isolated Node harness using the exact exportData/importData function bodies. This was not a full repository run or an Android device test.
- Added source-level cloud-sync coverage for the Android callable bridge, shop/invitation UI, backend financial record types, Firestore permission boundary, revision conflicts and deletion tombstones. The full repository source command has not yet been run.
- No GitHub Actions run, APK build or Firebase deployment was started for the current changes.
