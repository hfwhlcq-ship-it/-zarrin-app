# Zarrin implementation roadmap and acceptance gates

Commercial product backlog: see [docs/COMMERCIAL_PRODUCT_PLAN.md](./COMMERCIAL_PRODUCT_PLAN.md) for tenant isolation, licensing, subscriptions, device limits, admin console, reports, gold-shop modules, recovery and release acceptance criteria.

This is the delivery checklist for the complete product with custom per-user permissions. A phase is not complete because code exists; it is complete only after its acceptance tests pass. No APK/build/deploy or paid service is authorized without explicit approval.

## Phase 0 — Baseline and safety
- [x] Protect work on a feature branch; do not write directly to main.
- [x] Inventory current Android WebView, HTML/JS features, localStorage keys and backup formats.
- [x] Inventory existing commercial-foundation branch and all Firebase changes.
- [x] Inspect supplied Karimi Expo source as a separate reference; document reusable patterns and migration cost.
- [x] Identify the exact source of truth for each feature and avoid duplicate implementations.
- [x] Keep CI focused on necessary tests; monitor free quota.
- [x] Never add credentials, service-account files or billing configuration to Git.

Evidence: docs/PHASE_1_REPOSITORY_AUDIT.md. Main remains unchanged.
Acceptance: completed by source inspection and documentation. Build/device behavior remains unverified.

## Phase 1 — Data model and authorization
- [x] Define tenant-scoped collections and stable IDs.
- [x] Define effective per-member permission map and role templates.
- [x] Add shared read/create defaults and separate update/soft-delete/restore permissions.
- [x] Enforce initial permission checks in Firestore rules.
- [x] Restrict shop, invitation, membership and device administration to trusted callable operations.
- [x] Add immutable audit events and idempotency receipt rules for generic record writes.
- [x] Add callable and Firestore emulator tests for permissions, invitations, membership and device limits.
- [x] Execute the callable, permission and Firestore rules suites in GitHub Actions Emulator run #7.

Evidence: commit b6e2d5f; GitHub Actions run 52593341077 completed successfully. Job 162740243072 passed both the callable/permission emulator tests and Firestore security rules tests. This verifies the tested emulator scenarios only; it does not verify a live Firebase project, production deployment, Google sign-in on device or every possible security case.
Acceptance: **Phase 1 emulator gate passed**. No production Firebase deployment or live financial data connection has been performed.

## Phase 2 — Financial domain and accounting
- [x] Define integer toman, milligram weight, assay scale, basis-point percentage and rounding contracts.
- [x] Add deterministic gold/currency calculation primitives and domain tests.
- [x] Integrate integer-based gold and currency calculation into WebView entry, preview and edit flows.
- [x] Add local double-entry journals for sales, purchases, molten gold, currency, cash and paid expenses.
- [x] Add partial settlement journal entries, reversal entries for edits/deletions and local audit snapshots.
- [x] Add gold and currency stock-movement ledgers and one-time legacy localStorage migration.
- [x] Include financial ledgers in backup format v3 and restore older backups through migration.
- [x] Add Firestore rules requiring accounting.post for journal, stock_movement, settlement and account records.
- [x] Add WebView JavaScript syntax tests and Firestore permission tests.
- [x] Add saveFinancialRecord callable with validation, idempotency receipts and expectedRevision conflict checks.
- [x] Verify domain, callable and Firestore security suites in GitHub Actions run #13 (callable suite and rules suite passed).
- [x] Verify the reconciliation fixture for sale, two partial settlements, purchase, expense and reversals in GitHub Actions run #14 (52596476839).
- [ ] Connect the Android client to the callable after an approved Firebase project/configuration is supplied and the callable is safely deployed.
- [x] Add Node regression tests for legacy sale/expense/cash migration idempotency and v3 backup ledger-field/older-backup compatibility (GitHub Actions run #15, 52597499130, passed).

Acceptance: the financial domain and emulator backend foundation are implemented. The full phase remains open until the migration regression suite passes, an actual Android backup/restore round-trip is verified, and the Android client is connected to an approved Firebase project. Repository inspection found no google-services.json; Firebase identifiers are read from untracked root local.properties. Native Google Credential Manager/FirebaseAuth sign-in and the WebView auth-state bridge already exist in source, but live Firebase/OAuth configuration and device verification are still missing. The Android app has no Firebase Functions dependency or WebView callable bridge yet. LocalStorage accounting remains single-device; its audit actor is not a verified identity and it is not secure multi-device persistence. See docs/FIREBASE_ANDROID_SETUP.md and local.properties.example.

## Phase 3 — Gold-shop modules
- [ ] Jewelry, molten gold, coins, currency and exchange.
- [ ] Assay/riگیری and karat conversion.
- [ ] Inventory movements, counts and discrepancies.
- [ ] Repairs, custom orders and consignment.
- [ ] Partial payments, deposits, returns and settlement.
- [ ] Barcode/QR and attachments subject to privacy/storage approval.
Acceptance: every business workflow creates traceable financial and stock effects with audit history.

## Phase 4 — Multi-user and device management
- [x] Implement native Google identity sign-in and WebView auth-state bridge in source (live Firebase/OAuth setup and device verification pending).
- [ ] Shop creation and email-bound invitation/approval UI.
- [ ] Per-user permission editor and reusable role templates.
- [ ] Permission checks on screens and backend operations.
- [ ] Five-device registration and revocation UI.
- [ ] Audit member, role and permission changes.
Acceptance: users can perform only authorized operations; sixth device is denied. Phase 1 callable source is not equivalent to a deployed service.

## Phase 5 — Offline and sync
- [ ] Versioned local database and safe migration from localStorage.
- [ ] Timestamped pre-migration backup.
- [ ] Idempotent operation IDs and bounded sync batches.
- [ ] Revision checks and conflict UI.
- [ ] Retry/reconnect handling without duplicate transactions.
- [ ] 30-day offline entitlement snapshot and expiry behavior.
- [ ] Recovery tests after process kill, network loss and partial sync.
Acceptance: offline records are preserved; retries do not duplicate; concurrent financial edits never silently overwrite.

## Phase 6 — Reporting, exports and recovery
- [ ] Reports for sales, purchases, profit/loss, inventory, parties, cash, bank and tax.
- [ ] PDF/Excel export and print/share.
- [ ] Backup and restore with versioning and validation.
- [ ] Retention, privacy and attachment policy.
- [ ] Verify report totals against ledger fixtures.
Acceptance: export and restore preserve records, balances, audit history and supported attachments.

## Phase 7 — Commercial platform
- [ ] Trusted server-side entitlement issuer and revocation.
- [ ] Trial, subscription and lifetime states.
- [ ] Shop/device limit enforcement.
- [ ] Central admin for shops, users, devices and entitlements.
- [ ] Platform admin cannot read shop financial records by default.
- [ ] Cost and free-tier review before selecting or activating infrastructure.
Acceptance: activation, expiry, renewal, suspension and revocation are tested without privileged secrets in clients.

## Phase 8 — Release validation
- [ ] Unit and domain tests.
- [ ] Firestore emulator security tests.
- [ ] Migration and restore tests.
- [ ] Multi-user and multi-device tests.
- [ ] Offline/reconnect and conflict tests.
- [ ] Android installation/update tests.
- [ ] iOS client/build validation before claiming iOS support.
- [ ] Accessibility, RTL, performance and privacy review.
- [ ] Release checklist and rollback plan.
Acceptance: no unresolved critical/high defects in financial correctness, tenant isolation, authorization, data loss or recovery. Build only after source checks and explicit user approval.

## Current status
- Phase 1 emulator security tests passed on run #7.
- Phase 2 local financial calculations, journals, stock movements, local audit snapshots, legacy migration and backup v3 are implemented on the feature branch.
- Phase 2 callable and Firestore rules tests passed on run #13; reconciliation fixtures passed on run #14.
- The Android WebView still stores its working data locally and does not call saveFinancialRecord; live multi-device persistence is not integrated.
- Google sign-in source and setup instructions are present, but no Firebase/OAuth identifiers have been supplied; no live sign-in has been verified. No production callable backend is deployed.
- No APK build or Android device test has been performed.
