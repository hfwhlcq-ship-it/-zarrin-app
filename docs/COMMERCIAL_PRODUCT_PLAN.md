# Zarrin commercial product plan

This document turns the commercial product requirements into an implementation backlog. It is a plan and acceptance contract, not a claim that the features are already implemented.

## Product outcome

Zarrin is intended to be a multi-tenant, multi-user gold-shop management product that can be sold to independent shops. Each shop owns an isolated data space, users, devices, subscription entitlement, accounting records and audit trail. The commercial platform must not give platform operators default access to customer financial records.

## Delivery order

### C1 — Commercial architecture and tenant isolation
- [ ] Define tenant/shop lifecycle: create, activate, suspend, archive and recover.
- [ ] Define a stable tenant ID and enforce tenant scoping in every server query and write.
- [x] Bind the single local ledger on each app installation to one shop ID; changing shops while local financial/audit records exist is blocked, and backup v4 preserves the binding. Multiple independent shop profiles on one installation remain future work.
- [ ] Verify cross-tenant isolation with negative Firestore emulator tests.
- [ ] Separate platform administration data from shop financial data.
- [ ] Define data retention, deletion, export and recovery policy.
- [ ] Document data ownership and support access boundaries.

**Acceptance:** a user from shop A cannot read, write, query or infer records belonging to shop B, including through audit, search, exports and attachments.

- [x] Escape untrusted customer, transaction, expense, cash and attachment text before inserting it into WebView HTML; restrict receipt links to validated image/PDF data URLs and cover rendering with hostile-input tests.

### C2 — Server-side licensing and subscriptions
- [x] Add server-authoritative subscription state to each shop; trusted backend operations enforce status and expiry (stored in protected Firestore shop metadata, not client state). Signed offline snapshots remain future work.
- [x] Define server-side trial, monthly, quarterly, semiannual, annual and lifetime plan configuration.
- [x] Enforce shop subscription status and expiry on trusted shop, membership, device and financial operations; support suspension and revocation. Grace period remains future work.
- [ ] Define offline entitlement snapshots with a maximum 30-day offline window, secure clock/rollback handling and clear expiry behavior.
- [ ] Define renewal and manual payment reconciliation workflow before integrating any payment provider.
- [ ] Keep provider secrets and signing keys out of the APK and repository.
- [ ] Add emulator tests for activation, expiry, renewal, suspension, revocation, tampered client state and clock rollback (activation, suspension and revocation tests added; expiry and clock-rollback cases remain pending).

**Acceptance:** changing local storage, reinstalling the app or changing the device clock cannot extend a subscription or bypass a server-side suspension. No payment provider or paid service is activated without explicit approval.

### C3 — Device activation and limits
- [x] Register devices through authenticated backend operations with server-side entitlement and permission checks.
- [x] Enforce a configurable server-side plan device limit; initial trial and paid plans currently use five devices.
- [x] Enforce the current slot limit after a subscription downgrade across registration, heartbeat, financial reads/writes and audit reads; keep all five slots visible to shop/platform admins so over-limit devices can be revoked. Emulator coverage verifies that an over-limit slot cannot sync or write and that a new registration cannot bypass the reduced capacity. The management UI explicitly labels over-limit slots and hides the impossible reactivation action.
- [x] Provide a permission-checked device list, friendly manufacturer/model label, app version, last-seen status, revoke action and owner-approved reactivation in the Android WebView UI.
- [x] Bind a stable native device identity and slot to financial sync; trusted server callables now reject reads and writes from unregistered, mismatched or revoked devices. Financial-record pagination also fetches one extra row, with exact 200/201-record boundary tests to prevent phantom pages and skipped/duplicated records.
- [x] Record activation, revocation and owner-approved reactivation in the shop audit trail.
- [x] Complete automatic first-run device registration from the first authorized sync; manual registration remains available as a recovery path. Registration failures stop the sync and are surfaced to the user.
- [x] Implement owner-approved lost/damaged device replacement by revoking and explicitly releasing the old slot with a required reason and immutable audit event; replacement registration only uses a genuinely free slot. Safe reinstall/device-identity rotation beyond this explicit replacement flow remains future work.
- [ ] Verify device-gated sync on physical Android devices and test interrupted/paginated sync under real shop data volume.

**Acceptance:** the configured limit is enforced server-side, concurrent activation cannot exceed it, and server-side financial read/write sync rejects revoked or unregistered device identities. Existing offline data must not be silently erased.

### C4 — Central platform administration
- [x] Add an authenticated platform-admin overview callable that lists shop name/status, plan/expiry and active-device usage only; it does not return financial records, customer data or shop audit payloads.
- [x] Add a restricted Android admin console for loading the shop overview and activating, renewing, suspending or revoking a subscription with a required reason and confirmation for blocking actions.
- [x] Add an out-of-band Firebase Admin claim-management script. It preserves unrelated custom claims, requires an operator identity and reason, supports role grant/revoke, and writes a pending audit entry before claim mutation, then records applied/failed outcome. It must run from a trusted operator workstation with Application Default Credentials; no client-side claim assignment exists.
- [x] Keep `setShopSubscription` callable restricted to platform_owner or billing_admin; subscription changes write immutable shop audit events with actor and reason.
- [x] Add stable cursor pagination (50 records/page) and server-side name/ID, shop-status and plan filters. Filters apply to each fetched page; operators can continue through pages.
- [x] Add least-privilege platform roles: support_agent (redacted read-only overview), billing_admin (overview + subscription changes), platform_owner (full current platform-admin scope). Legacy platformAdmin remains a backward-compatible platform_owner claim.
- [x] Add platform_owner-only device inventory, revoke and restore actions with mandatory reason, entitlement/capacity checks on restore, safe metadata-only responses and shop audit events.
- [x] Add role-scoped support summary with shop lifecycle timestamps and aggregate member counts; support sees no subscription details or member identities.
- [x] Add production operator runbook with trusted credential setup, role boundaries, grant/revoke examples, audit review, incident response and recovery checklist. Actual credential rotation remains an operator-controlled procedure.
- [x] Add emulator coverage for admin-only listing and verify that financial/customer fields are not returned.

**Acceptance:** platform admin can manage subscriptions and devices but cannot read customer transactions, balances, contacts or audit payloads by default.

### C5 — Shop users, roles and audit
- [x] Implement authenticated shop invitations, expiry, revoke, acceptance, duplicate-member protection and audited member access changes in trusted callables.
- [x] Add per-user permission editing with permission-aware controls; UI sends targeted permission patches and backend preserves unrelated grants while preventing users from changing permissions they cannot grant. Member-list pagination uses a stable createdAt/document-ID cursor and fetches one extra row to distinguish an exactly full page from a real next page; emulator tests cover 100 and 101 members. Named role templates and guided presets remain pending.
- [x] Define and enforce backend permission keys for shared read, create, update, void/delete, restore, export, accounting post, audit read, member invitation/access, and device actions; confirm each financial callable checks the appropriate permission.
- [ ] Complete UI-level affordances and denial states for every permission; UI visibility is not the security boundary. Member list, pagination, suspend/reactivate and permission editing are implemented; device and other settings controls still need permission-aware polish.
- [x] Audit shop creation, invitations, membership/access changes, financial record writes/revisions/deletions and device actions. Sign-in and export audit coverage remains to be added.
- [x] Add server-side cursor pagination and filters for actor email, operation, record/device ID, date range and revision; Android WebView exposes filter controls and page navigation. Categorical filters are intentionally limited to one at a time (date range can be combined) to keep Firestore composite-index requirements bounded. Sign-in and export audit coverage remains pending.

**Acceptance:** each user can perform only explicitly granted operations; audit entries identify authenticated actor, action, target, time and revision and cannot be edited by ordinary shop members.

### C6 — Financial workflows and reports
- [x] Add owner-only, default-off market-insights consent callable with immutable audit event and successful emulator verification.
- [x] Integrate privacy-minimized contribution ledger and aggregate bucket updates into trusted financial-record writes, including revision and transaction tombstone reconciliation.
- [x] Reconcile a shop's existing contribution buckets and delete its private contribution ledgers on opt-out; prevent re-enable during cleanup.
- [x] Add subscription/member-gated, rate-limited aggregate query with minimum-five-shop suppression and rounded/banded output.
- [x] Add owner-controlled opt-in/opt-out and monthly market insights dashboard to Android WebView settings.
- [x] Add paginated, idempotent historical transaction backfill on owner opt-in, including historical tombstone reconciliation; emulator coverage passed in GitHub Actions run #39.
- [x] Focused Firebase callable/emulator, native source-contract and Firestore security-rules workflow passed on current branch head in run #119 (no APK build). Android build/device testing remains pending.
- [ ] Verify existing gold, currency, cash, expense, journal, stock and settlement calculations against shop scenarios (not yet completed).
- [x] Treat malformed or overpaid local payment amounts as unpaid for cash/report totals; payment-history entries must sum exactly to the validated paid amount or reporting safely falls back to the invoice date. This prevents corrupted/imported payment data from inflating cash receipts or payments. Settlement entry now normalizes malformed legacy history before appending a new payment.
- [x] Add local customer/supplier outstanding-balance and aging report: separates receivables from sales and payables from purchases, groups by counterparty, shows 0–30/31–60/61–90/90+ day bands, future and invalid dates, and excludes settled invoices. Legacy records without payment fields follow the prior app behavior and are treated as settled; invalid payment data and unsafe aggregate overflow are counted separately, and totals never silently exceed JavaScript's safe integer range.
- [x] Correct dashboard sales/purchase totals to include sale/buy transactions across gold, molten and currency categories; the dashboard no longer silently omits molten or currency activity.
- [ ] Move report aggregation to a trusted server-side paginated report for very large shops and verify multi-device completeness before treating this as a consolidated cloud report.
- The first UI aging report is a local-device report using the app's stored ISO `YYYY-MM-DD` dates. Non-ISO/invalid transaction dates are included in the outstanding total but isolated from age bands; users must sync all devices before relying on a cross-device total. Persian-calendar conversion and server-side consolidated pagination remain future work.
- [ ] Add sales, purchases, gross/net profit and period comparison reports.
- [x] Add initial local FIFO gold inventory valuation from recorded gold stock movements and purchase invoice totals; expose book inventory cost, matched cost of goods sold, known gross profit, missing-cost quantities and negative-stock outflows in the inventory screen. Regression tests cover FIFO, reversals, missing costs, negative stock and integer rounding.
- [ ] Add physical stock counts, discrepancy adjustments, itemized jewelry inventory and complete currency/coin valuation; verify FIFO cost policy with real shop scenarios before relying on profit figures.
- [ ] Add cash, bank and daily closing reports.
- [ ] Add configurable tax and invoice calculations with jurisdiction-specific rules reviewed before release.
- [ ] Add PDF/Excel export and print layouts with RTL and Persian calendar support.
- [ ] Reconcile every report against ledger fixtures; avoid independent totals that drift from the ledger.

**Acceptance:** reports reconcile to journal and stock ledgers for tested scenarios, and exported totals match the on-screen report.

### C7 — Gold-shop specialist modules
- [ ] Jewelry and itemized inventory.
- [ ] Molten gold, assay/riگیری and karat conversion.
- [ ] Coins and currency inventory.
- [ ] Repair intake, custom orders and consignment.
- [ ] Deposits, partial payments, returns, reversals and final settlement.
- [ ] Barcode/QR workflows.
- [ ] Receipt/document attachments with explicit privacy, size, retention and storage-cost policy.

**Acceptance:** each workflow records the required stock and accounting effects, has a reversible correction path and is represented in audit history.

### C8 — Backup, offline and recovery
- [ ] Finish migration from localStorage to a versioned local database.
- [ ] Take and validate a pre-migration backup.
- [ ] Use idempotent operation IDs and bounded sync batches.
- [ ] Add clear conflict resolution for simultaneous edits.
- [ ] Test interrupted uploads, duplicate retries, process termination and reconnect.
- [ ] Verify backup/restore across app upgrades and device replacement.
- [ ] Define customer export and account closure process.

**Acceptance:** no tested failure mode silently loses or duplicates financial records; restore preserves balances, ledgers, shop identity and audit metadata.

### C9 — Commercial UX, support and release
- [ ] Finalize black-and-gold brand system, responsive RTL layouts and accessible contrast.
- [ ] Add onboarding for shop owner, staff invitation and device activation.
- [ ] Show sync, backup, subscription and device status in plain language.
- [ ] Add in-app help, support request and diagnostic export with secrets/personal data redacted.
- [ ] Add release notes and safe update/rollback strategy.
- [ ] Test on supported Android versions and screen sizes.
- [ ] Validate iOS separately before advertising iOS support; current Android project does not establish iOS readiness.

**Acceptance:** new shop can onboard without developer intervention, users understand subscription/device state, and upgrade/rollback preserves customer data.

## Non-negotiable engineering and cost rules

- No APK, Gradle build, production deploy, paid API, payment provider, SMS provider or usage-based service without explicit user approval.
- Prefer local/source tests and Firebase emulators where practical; do not trigger repeated CI runs for documentation-only changes.
- Do not store service-account credentials, signing keys, payment secrets or privileged tokens in source control or the client.
- Do not claim a feature is complete until its acceptance tests pass. Emulator tests do not prove live production behavior or device compatibility.
- Prices and plan limits in this document are proposals, not final commercial commitments. Confirm market pricing, tax/legal obligations and support costs before sale.

## Current implementation boundary

The repository already contains foundations for Google identity, shop invitations, member permissions, shared financial records, revision-aware sync, audit history, ledgers and versioned backups. These foundations still require end-to-end verification. The server-authoritative subscription enforcement foundation and platform-admin subscription callable are implemented. Trusted backend operations and Firestore rules check subscription status/expiry. The market-insights branch's run #112 passed callable/emulator, native source-contract and Firestore-rules steps on the current head; this does not establish full product readiness or Android device compatibility. The initial platform admin console, shop overview, subscription actions and out-of-band claim tool are implemented on the current feature branch; role separation, overview pagination, production operator procedures, signed offline entitlement snapshots, grace-period policy, payment reconciliation, complete reporting suite and specialist modules remain outstanding.
