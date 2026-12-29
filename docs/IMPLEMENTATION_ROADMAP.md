# Zarrin implementation roadmap and acceptance gates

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
- [x] Add WebView JavaScript syntax test and Firestore permission tests.
- [ ] Verify all new domain, WebView syntax and Firestore tests pass in GitHub Actions.
- [ ] Complete a reviewed reconciliation fixture covering sale, buy, partial settlement, edit, reversal, cash and expense.
- [ ] Connect remote Firestore persistence after Google sign-in and Firebase project configuration are approved and available.
- [ ] Test migration and backup/restore round-trip with representative legacy data.

Acceptance: Phase 2 is not complete until the tests and reconciliation fixture pass. LocalStorage accounting is single-device and its audit actor is not a verified identity; it is not a substitute for secure multi-device persistence.

- [x] Define integer toman, milligram weight, assay scale, basis-point percentage and rounding contracts.
- [x] Add deterministic gold/currency calculation primitives.
- [x] Add settlement normalization and balanced journal/reversal primitives.
- [ ] Integrate the financial domain with existing WebView transaction calculations and save flows.
- [ ] Add reviewed fixtures for invoice, cash, inventory, party balances and tax configuration.
- [ ] Add persistent journal, account and stock-movement schemas with tenant rules and audit coverage.
- [ ] Add multi-payment settlement, returns and correction workflows.

Acceptance: invoice totals, cash/bank, party balances, stock and journal balances reconcile against reviewed fixtures. Phase 2 is not complete until integration and tests pass.

## Phase 3 — Gold-shop modules
- [ ] Jewelry, molten gold, coins, currency and exchange.
- [ ] Assay/riگیری and karat conversion.
- [ ] Inventory movements, counts and discrepancies.
- [ ] Repairs, custom orders and consignment.
- [ ] Partial payments, deposits, returns and settlement.
- [ ] Barcode/QR and attachments subject to privacy/storage approval.
Acceptance: every business workflow creates traceable financial and stock effects with audit history.

## Phase 4 — Multi-user and device management
- [ ] Google identity per individual.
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
- Phase 2 deterministic financial primitives are added but are not yet integrated with the app or persistent storage.
- The current app still stores transactions, cash and expenses in localStorage.
- No production Firebase project is configured; no live backend is verified.
- No APK build, Android device test or deployment has been performed in this phase.
