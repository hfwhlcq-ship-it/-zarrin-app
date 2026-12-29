# Zarrin implementation roadmap and acceptance gates

This is the delivery checklist for the Complete product with Custom per-user permissions. A phase is not complete because code exists; it is complete only after its acceptance tests pass. No GitHub Actions build should run unless explicitly approved and useful checks have been batched.

## Phase 0 — Baseline and safety
- [x] Protect work on a feature branch; do not write directly to main.
- [x] Inventory current Android WebView, HTML/JS features, localStorage keys and backup formats.
- [x] Inventory existing commercial-foundation branch and all Firebase changes.
- [x] Inspect supplied Karimi Expo source as a separate reference; document reusable patterns and migration cost. The Expo code is a separate project, not a drop-in replacement.
- [x] Identify the exact source of truth for each feature and avoid duplicate implementations.
- [x] Keep CI disabled/not triggered for documentation-only work; monitor free quota.
- [x] Never add credentials, service-account files or billing configuration to Git.

Evidence: [Phase 1 Repository Audit](PHASE_1_REPOSITORY_AUDIT.md). The audit identifies the Android WebView baseline, package ID, localStorage keys, backupVersion 2, migration risks and the staged architecture decision. Main remains unchanged; no build or CI run was triggered.

Acceptance: **completed by source inspection and documentation**. Build/device behavior remains unverified.

## Phase 1 — Data model and authorization
- [ ] Define tenant-scoped collections and stable IDs.
- [ ] Define effective per-member permission map and role templates.
- [ ] Add read-all/read-own and create/update/soft-delete permissions separately.
- [ ] Enforce permissions in Firestore rules, not only in UI.
- [ ] Protect shop ownership, invites, membership and permission updates.
- [ ] Add emulator tests for allowed and denied access, including cross-tenant access.
- [ ] Add audit events for permission changes.

Acceptance: direct unauthorized reads/writes are denied; shop A cannot access shop B; a member cannot elevate their own permissions.

## Phase 2 — Financial domain and accounting
- [ ] Use integer money units and fixed-precision weights/assay values.
- [ ] Specify rounding, tax and currency conventions.
- [ ] Implement chart of accounts and journal entries.
- [ ] Enforce debit=credit for posted journals.
- [ ] Link invoices, settlements, stock movements and party ledgers.
- [ ] Implement corrections/reversals and audited voids.
- [ ] Add deterministic calculation tests against reviewed examples.

Acceptance: test fixtures reconcile invoice totals, cash/bank, party balances, stock and journal balances.

## Phase 3 — Gold-shop modules
- [ ] Jewelry, molten gold, coins, currency and exchange.
- [ ] Assay/riگیری and karat conversion.
- [ ] Inventory movements, counts and discrepancies.
- [ ] Repairs, custom orders and consignment.
- [ ] Partial payments, deposits, returns and settlement.
- [ ] Barcode/QR, attachments subject to privacy/storage approval.

Acceptance: every business workflow creates traceable financial and stock effects with audit history.

## Phase 4 — Multi-user and device management
- [ ] Google identity per individual.
- [ ] Shop creation and email-bound invitation/approval.
- [ ] Per-user permission editor and reusable role templates.
- [ ] Permission checks on screens and backend operations.
- [ ] Five-device atomic registration and revocation.
- [ ] Audit member, role and permission changes.

Acceptance: test users with different permissions see and can perform only authorized operations; sixth device is denied.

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

Acceptance: export and restore preserve records, balances, audit history and attachments supported by the approved policy.

## Phase 7 — Commercial platform
- [ ] Trusted server-side entitlement issuer and revocation.
- [ ] Trial, subscription and lifetime states.
- [ ] Shop/device limit enforcement.
- [ ] Central admin for shops, users, devices and entitlements.
- [ ] Platform admin cannot read shop financial records by default.
- [ ] Cost and free-tier review before selecting or activating infrastructure.

Acceptance: activation, expiry, renewal, suspension and revocation are tested end-to-end without embedding privileged secrets in clients.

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
- Architecture and Firebase foundation documents exist on the earlier commercial foundation branch.
- This branch records the user's selected Custom permission model and this phased delivery contract.
- No Firebase project is configured, no live backend is verified, no test suite has been run as part of this phase, and no commercial release is ready.
