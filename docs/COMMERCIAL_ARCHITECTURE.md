# Zarrin commercial architecture

Status: product architecture and delivery contract. This document distinguishes implemented foundations from planned work; it does not claim production readiness.

## Product decision

- Product scope: Complete commercial gold-shop management and accounting product.
- Commercial model: multi-tenant product sold to independent gold shops, with public product information and private shop workspaces. See [Commercial Sales Model](COMMERCIAL_SALES_MODEL.md).
- Shared visibility: shop-wide operational information is shared with active members by default; sensitive categories can be restricted per user. Read access is separate from write/admin access. See [Shared Data Visibility](SHARED_DATA_VISIBILITY.md).
- Authorization model: Custom per-user permissions, configurable by each shop owner/admin. There is no blanket assumption that every member has identical write access.
- Platforms: Android and iOS are product targets. The current repository is an Android WebView app; the separate Expo/React Native Karimi source is a reference/possible migration source, not a drop-in replacement. A platform migration requires a separate compatibility and data-preservation decision.
- Language and UX: Persian RTL first, polished black/gold premium visual system, accessible forms, clear financial states and responsive layouts.

## Core product modules

1. Dashboard: daily sales/purchases, profit and loss, inventory, cash/bank, receivables/payables, alerts and staff activity.
2. Trade: jewelry, molten gold, coins, currency/notes, buy/sell/exchange, returns, discounts, deposits, partial settlement and final settlement.
3. Invoices: sequential numbering, line items, printable/shareable output, revisions, voids and credit notes.
4. Inventory: item master, karat/weight/stone/wage, cost basis, stock movements, counts, discrepancies, barcode/QR and traceability.
5. Gold-shop workflows: assay/riگیری, karat conversion, repairs, custom orders, consignment/amanat and customer-owned/shop-owned gold tracking.
6. Parties: customer and supplier profiles, cash and gold ledgers, statements and settlement.
7. Cash and accounting: cashboxes, bank accounts, transfers, expenses, cheques, chart of accounts, double-entry journal, general ledger, trial balance, profit/loss and balance sheet.
8. Reporting: date-range reports, staff performance, inventory valuation, financial statements, PDF/Excel export and printing.
9. Administration: members, custom permissions, devices, subscription entitlements, backups, restore and support diagnostics.
10. Commercial operations: public product page, plans, trial, license activation, renewal, expiry, revocation, shop onboarding and platform support console.

## Architecture

- Client: retain the existing WebView/HTML app for the first safe implementation slice unless a measured migration decision proves Expo/React Native is better. Do not mix the two codebases by copying components without porting and testing.
- Local persistence: move from localStorage to a versioned local database with explicit migration and backup. On Android, a native SQLite bridge or a carefully selected supported database layer is required. iOS requires a separate native-capable client implementation before claiming iOS support.
- Identity: Google sign-in per person; email identity is not shop membership. Membership requires invitation/approval.
- Cloud: Firebase Authentication + Firestore is the current zero-billing prototype direction, subject to quota monitoring. No billing account, paid plan, paid API, metered service or subscription checkout is to be activated without explicit user approval.
- Authorization: Firestore rules enforce shop membership and per-user permission documents. UI hiding is not security. The API/rules must independently reject unauthorized reads and writes.
- Audit: every financial mutation creates an immutable audit event with actor, timestamp, operation, entity, revision and before/after state in the same atomic write.
- Sync: idempotent operation IDs, revisions, bounded retries, conflict detection and explicit resolution. Never silently use last-write-wins for financial records.
- Entitlements: server-owned entitlement data; five active device slots per shop; 30-day offline grace period. Client-side flags are not authoritative. A trusted issuer/revocation service is needed before production subscriptions can be claimed.
- Platform admin: manage shop status, memberships, devices and entitlements without default unrestricted access to shop financial records.

## Custom permissions

Membership documents contain a permission map. Use stable permission keys, not UI labels. Suggested initial keys:

- shop.read, shop.update, dashboard.read
- records.read_all, records.read_own, records.create, records.update, records.soft_delete, records.restore
- invoices.read_all, invoices.read_own, invoices.create, invoices.update, invoices.void
- inventory.read, inventory.create, inventory.update, inventory.adjust
- parties.read, parties.create, parties.update
- cash.read, cash.create, cash.update
- bank.read, bank.create, bank.update
- expenses.read, expenses.create, expenses.update, expenses.void
- cheques.read, cheques.create, cheques.update
- accounting.read, accounting.post, accounting.close_period
- reports.read, reports.export
- prices.read, prices.update
- repairs.read, repairs.create, repairs.update
- orders.read, orders.create, orders.update
- consignments.read, consignments.create, consignments.update
- members.read, members.invite, members.update_permissions, members.update_role, members.suspend
- devices.read, devices.register, devices.heartbeat, devices.revoke
- audit.read, subscription.read
- backups.export, backups.restore

Default role templates (owner, manager, accountant, salesperson, inventory clerk, custom) are templates only. The effective permissions are stored per member and checked server-side. The initial shared-workspace template should grant ordinary active staff the required shop-wide read permissions; owners can restrict sensitive categories. Write/admin permissions remain separately configurable. The owner retains mandatory shop ownership controls. Permission changes themselves are audited. Sensitive actions may require a reason or second confirmation.

## Financial integrity rules

- Store monetary amounts as integer rial/toman minor units according to one explicit currency convention; do not use floating-point money.
- Store weights/assay values as fixed-precision decimal values, with explicit units and rounding policy.
- Separate transaction date, creation timestamp and server acceptance timestamp.
- Every posted accounting journal must balance debits and credits.
- Inventory movements must be traceable to their source document; no direct silent stock overwrite.
- Correct posted records with reversal/correction entries, not destructive edits.
- Soft deletion/voiding is audited and must reverse or neutralize all related financial and stock effects.
- Taxes and legal invoice compliance must be configurable and reviewed against current Iranian requirements before commercial claims.

## Migration and data protection

- Preserve all current localStorage keys, record properties, invoice numbers and unknown fields.
- Create a timestamped backup before migration.
- Never automatically merge different shops' local datasets.
- Use stable migration IDs and idempotent bounded batches.
- Verify record counts and representative totals before switching to cloud mode.
- Keep original local data available until the shop owner accepts the migration report.
- Defer cloud attachment upload until privacy, retention and storage quota are approved.

## Commercial defaults

- Maximum five active devices per shop.
- Thirty-day offline entitlement grace period.
- Trial, subscription and lifetime license models.
- Server-validated entitlements and revocation.
- A lifetime app license does not promise lifetime cloud hosting or unlimited support.
- Public marketing content must not expose tenant data.
- No paid infrastructure, checkout or billing activation without explicit approval.

## Current implementation boundary

The existing commercial foundation branch adds Firebase SDK dependencies, a native Google sign-in bridge, initial Firestore rules and documentation. It does not yet implement cloud record sync, shop invitation UI, effective custom permissions in rules/UI, robust device-slot registration, conflict resolution, 30-day entitlement enforcement, commercial administration or production backups. Google sign-in has not been configured or device-tested. Rules have not been validated with the Firebase Emulator Suite. The public sales and shared-visibility documents are requirements, not implemented product screens or live sales functionality. Do not call the app multi-user or commercially complete until the acceptance tests pass.

## Delivery sequence

1. Repository and data audit; establish a protected implementation branch and disable unnecessary CI.
2. Data model, migration contract, custom authorization schema and security tests.
3. Financial domain engine and double-entry accounting.
4. Gold-shop workflows and inventory.
5. Multi-user, invitations, device registration and audit history.
6. Offline storage, idempotent synchronization and conflict resolution.
7. Reports, exports, backup and restore.
8. Trusted entitlement service, public product information and platform administration.
9. End-to-end, security, migration, device and release validation.
