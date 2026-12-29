# Phase 1 — Repository and product baseline audit

Audit date: 2026-12-29
Repository: `hfwhlcq-ship-it/-zarrin-app`
Audited branch: `feature/zarrin-custom-access-foundation`
Default branch: `main`
Scope: source inspection and architecture decision only. No APK, Gradle build, GitHub Actions workflow, Firebase deployment or live account was run.

## 1. Product identity and release baseline

- Product name in Android manifest and UI: زرین / Zarrin.
- Android application ID and namespace: `com.zarrin.app`.
- Current Android client: one native Android Activity hosting a local HTML/JavaScript app in Android WebView.
- Android minimum SDK: 24 (Android 7.0); target SDK: 35; compile SDK: 35.
- Current repository is Android-only. There is no iOS target, Xcode project or iOS build configuration.
- Firebase Google sign-in bridge is present in `MainActivity.java`, but it requires local Firebase/OAuth configuration. It is not proof that sign-in works in a configured Firebase project or on a device.
- Firebase Authentication and Firestore libraries are declared. No Firebase project identifiers are committed in the repository; local values are expected in ignored `local.properties`.
- Existing branch has an Android WebView app and initial Firestore rules. It is not a production-ready cross-platform client.

## 2. Current app structure and user-facing modules

Primary UI/source file: `app/src/main/assets/index.html`.

Observed panels:
- Home/dashboard
- Buy and sale
- Molten gold
- Currency
- Calculator
- Customers
- Inventory
- Cashbox
- Expenses
- Invoices
- Reports
- Daily ledger
- Settings

The UI also links to repair/custom orders and consignment/amanat, but current navigation points some of those entries to existing invoice/cashbox panels. They must not be represented as completed independent workflows until implemented and tested.

Observed existing operations include transaction creation, partial payments/settlement history, transaction edits, expense edits, invoice printing, customer/inventory/cash/report rendering and JSON backup/restore. These are legacy local features, not yet shared multi-user services.

## 3. Existing persistence and migration-critical data

The current app uses browser `localStorage`; no IndexedDB or SQLite implementation was found in the main HTML.

Known keys:
- `zarrinTransactions`: transaction objects (buy, sale, molten, currency and related payment/assay fields).
- `zarrinCash`: cash entries.
- `zarrinExpenses`: expenses and receipt attachments.
- `zarrinSettings`: shop name, phone and default tax settings.
- `zarrinInvoiceCounter`: invoice counter.
- `zarrinMarketGold`, `zarrinMarketDollar`, `zarrinMarketCoin`, `zarrinMarketMolten`: manually entered market values.

Backup export uses JSON `backupVersion: 2` and includes transactions, cash entries, expenses, settings, invoice counter and market values. Restore replaces current local state after confirmation. The existing backup is a useful migration input but is not a complete migration guarantee until fixture-based import/export tests are added.

Receipt attachments are read as Data URLs and embedded in expense/transaction objects. This can inflate localStorage usage and must be considered when designing cloud attachments and database migration.

## 4. Data-integrity and collaboration gaps observed

- LocalStorage is isolated to one app/WebView installation. A transaction saved on one phone is not automatically visible on another phone.
- Current transaction IDs are generated with `Date.now()`; this is not a globally safe idempotency strategy for multi-device writes.
- Local transaction and expense deletion is destructive in the current UI. Commercial financial records need audited void/correction workflows instead.
- Existing edit functions mutate records without a complete immutable before/after audit trail.
- Existing invoice counter is local; multi-device invoice numbering needs a server-coordinated strategy to avoid duplicates.
- No branch/location identity, shop tenant ID or active-member context is present in the current local record model.
- No sync status, retry queue, conflict resolution or cross-device listener is implemented.
- Current dashboard and reports are calculated from local arrays. They will need to read a consistent shop-scoped data source.
- Google sign-in state is currently rendered in settings; sign-in alone does not create or select a shop workspace.

## 5. Existing backend foundation and limitations

- Firebase Auth/Firestore dependencies and a native Google credential bridge exist.
- Firestore rules define shops, members, invites, device slots, entitlements, generic records and audit logs.
- The current rules have not been validated in Firebase Emulator. They must not be treated as production-secure.
- The generic record model is only a starting point; financial domain validation, membership/permission audit coverage, trusted seat/device enforcement and safe conflict semantics remain to be implemented.
- `firebase.json` currently points to Firestore rules only; no emulator configuration or executable security test suite was found in the inspected configuration.
- No live Firebase project, credentials, configured OAuth client or deployed rules were verified in this audit.

## 6. Architecture decision for safe delivery

1. Preserve the current app identity `com.zarrin.app` and current WebView UI for the first implementation slices. This minimizes unnecessary app replacement and gives the existing local data a controlled migration path.
2. Do not copy the separate Karimi Expo project over this repository. It is a different app/codebase and has not been validated as a drop-in replacement. Its useful patterns may be evaluated independently.
3. Build a clear data-access boundary between the current UI and persistence before connecting cloud sync. Keep existing screens working while introducing versioned domain models and repositories.
4. Introduce a versioned local persistence/migration layer and export-before-migrate path before replacing LocalStorage. Do not delete or overwrite old data automatically.
5. Introduce shop-scoped identity and membership. A shop is the tenant; branches/cities are locations within the same shop. All active members of that shop see shared ordinary records by default, while write/admin permissions remain configurable.
6. Treat Firestore as a prototype backend only until emulator tests, real project configuration and device tests are completed. Do not add a billing account or paid service.
7. Keep iOS as a planned separate client target. Do not claim iOS support until an iOS client, migration, authentication and release tests exist.

## 7. Required next implementation order

- Normalize legacy local records into versioned domain entities without changing user-visible calculations.
- Define stable shop, branch, member, transaction, cash, expense, invoice and audit schemas.
- Add a local repository interface and a migration/backup test fixture from backupVersion 2.
- Add Firestore repository and atomic record-plus-audit writes behind that interface.
- Add shop creation, membership invitation and shared record subscription.
- Add sync state and idempotent retry/conflict handling.
- Only then wire the purchase, sale, molten, currency, cash, expense, customer and report screens to shared data.

## 8. Verification and limits

Verified by source inspection:
- Android WebView architecture and application ID.
- Current HTML panel inventory.
- LocalStorage keys and JSON backup structure.
- Presence of Google/Firebase dependencies and native bridge.
- Absence of IndexedDB/SQLite and Firestore calls in the inspected HTML.
- Absence of an iOS project and Firebase emulator configuration in the inspected repository files.

Not verified:
- Successful Gradle build or APK install.
- Google sign-in against a configured Firebase project.
- Firestore rule syntax/security in Emulator.
- Any real-time multi-user sync or cross-city behavior.
- Backup restore on multiple historical app versions.
- iOS support.

No build or GitHub Actions run was triggered for this audit.
