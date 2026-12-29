# Phase 1 — Tenant data model and authorization contract

Status: schema contract for implementation. This document is not a claim that the full data model, repositories or tests are implemented.

## Tenant boundary

`shopId` is the tenant boundary. Every business record belongs to exactly one shop. A branch/city is a location inside a shop and never creates a separate data silo unless the owner intentionally creates a separate shop.

Stable IDs:
- Shop, member, branch, party, transaction, invoice, expense, cash entry and audit event IDs are generated once and never derived from timestamps alone.
- Client-generated operation IDs are globally unique (UUID) and retained across retries.
- Invoice numbers are allocated by a shop-scoped server transaction/counter; a device-local counter is not authoritative.
- Each record stores `shopId`, `createdAt`, `createdBy`, `updatedAt`, `updatedBy`, `revision`, `operationId` and `lastAuditId` where applicable.

## Firestore collection layout

| Path | Purpose | Write authority |
|---|---|---|
| `users/{uid}` | Minimal Google identity/profile | User may update only approved profile fields |
| `shops/{shopId}` | Shop identity, owner, settings and status | Trusted callable only |
| `shops/{shopId}/members/{uid}` | Active/suspended membership, role and permission map | Trusted callable only |
| `shops/{shopId}/membersByEmail/{encodedEmail}` | Unique email-to-member index for invitation duplicate prevention | Trusted callable only |
| `shops/{shopId}/invites/{inviteId}` | Email-bound invitation and granted permissions | Trusted callable only |
| `shops/{shopId}/branches/{branchId}` | Shop locations/cities | Authorized shop admin |
| `shops/{shopId}/parties/{partyId}` | Customer/supplier identity and contact | Permission-controlled |
| `shops/{shopId}/transactions/{transactionId}` | Buy, sale, molten, coin, currency, exchange, return | Permission-controlled |
| `shops/{shopId}/invoices/{invoiceId}` | Invoice snapshots and numbering | Permission-controlled |
| `shops/{shopId}/cashEntries/{entryId}` | Cash in/out and transfers | Permission-controlled |
| `shops/{shopId}/expenses/{expenseId}` | Expenses and receipt metadata | Permission-controlled |
| `shops/{shopId}/inventoryItems/{itemId}` | Stock item master | Permission-controlled |
| `shops/{shopId}/inventoryMovements/{movementId}` | Auditable stock movement | Permission-controlled |
| `shops/{shopId}/journals/{journalId}` | Posted accounting journal headers | Accounting permission |
| `shops/{shopId}/journals/{journalId}/lines/{lineId}` | Debit/credit journal lines | Accounting permission |
| `shops/{shopId}/auditLogs/{auditId}` | Immutable financial and administrative change history | Create only through validated atomic writes |
| `shops/{shopId}/operationReceipts/{operationId}` | Idempotency receipts for accepted client record operations | Atomic client record batch, immutable and rule-bound |
| `shops/{shopId}/accountCounters/{counterId}` | Server-coordinated invoice/journal counters | Trusted transaction only |
| `shops/{shopId}/deviceSlots/{slotId}` | Active device registrations | Trusted callable only; five-slot transaction |
| `shops/{shopId}/entitlements/{entitlementId}` | Server-issued plan and seat/device limits | Trusted issuer only |

The current `records/{recordId}` collection in the rules is a temporary foundation. Shop creation/profile updates, invitations, membership creation/access changes and device-slot registration/heartbeat/revocation are routed through Firebase callable functions in `functions/index.js`; direct client writes to those administrative collections are denied. It must not be mistaken for the final normalized accounting schema. Migration from that temporary path and the legacy localStorage arrays requires explicit versioned migration code.

## Shared-workspace policy

- All active members of a shop see ordinary shared shop records by default, regardless of which member or branch created them.
- All active members may create ordinary purchases and sales by default unless their individual create permission is explicitly disabled or the shop entitlement is read-only/expired.
- Each member's ability to edit, void, restore, export, manage members, change permissions, manage devices or administer licenses is separately controlled.
- The creator and last editor are always retained. The UI displays the actor and sync state.
- A member of shop A cannot read or write shop B, even when they know a document ID.
- Server-accepted records are shared. Pending offline records must be visibly marked as pending and must not be presented as already synchronized to other users.

## Permission map

Membership `permissions` is a map of explicit booleans. Missing optional keys use the documented default only where stated; malformed or missing permission maps must fail closed.

Baseline default for active members:
- `records.read_all = true` (shared ordinary records)
- `records.create = true` (ordinary purchase/sale creation)

Default-deny administrative and sensitive permissions:
- `records.update`, `records.soft_delete`, `records.restore`, `records.void`
- `members.read`, `members.invite`, `members.update_permissions`, `members.update_role`, `members.suspend`
- `devices.read`, `devices.register`, `devices.heartbeat`, `devices.revoke`
- `audit.read`, `subscription.read`, `shop.update`
- `cash.create`, `cash.update`, `expenses.create`, `expenses.update`, `accounting.post`, `reports.export`, and future module-specific permissions.

Role labels (owner, admin, operator, accountant, read-only) are convenience templates. The effective permission map is authoritative. A role label alone must never bypass permission checks. The owner membership cannot be demoted, suspended or modified by another member through ordinary member updates.

## Record and audit contract

A financial record has:
- stable `id`, `shopId`, `type`, `branchId` (optional), business date, money/currency fields and domain-specific values;
- creator/editor UIDs plus display-name snapshots;
- integer money in the explicitly declared currency unit (never floating-point currency);
- fixed-precision weight/assay values (for example integer milligrams and a documented purity scale);
- `revision`, `operationId`, `lastAuditId`, and optional soft-delete/void metadata.

Every accepted client record create/update/soft-delete/restore must atomically write:
1. the new record revision;
2. one immutable audit event with actor, timestamp, operation ID, entity ID, revision, operation type and exact before/after snapshots;
3. one immutable idempotency receipt keyed by operation ID.

The Firestore rules now require both the audit event and receipt in the same atomic batch. Reusing an accepted operation ID cannot create a second receipt. Trusted callable operations own shop creation, invitations, membership changes and device-slot writes; direct client writes to those collections are denied.

A retry must first check the receipt for its operation ID and must not create another record if that receipt already exists. The rules reject a second revision that reuses an existing receipt. The client-side retry/result recovery behavior is not yet implemented. Concurrent updates must compare the expected revision; the rules require exactly the next revision so a stale writer is rejected. Financial edits must surface a conflict or create a correction/reversal; never silently use last-write-wins.

## Legacy migration

Source of truth today is localStorage in `app/src/main/assets/index.html`:
- transactions: `zarrinTransactions`
- cash: `zarrinCash`
- expenses: `zarrinExpenses`
- settings: `zarrinSettings`
- invoice counter: `zarrinInvoiceCounter`
- manual market values: `zarrinMarketGold`, `zarrinMarketDollar`, `zarrinMarketCoin`, `zarrinMarketMolten`

The existing JSON backup is version 2. Migration must:
- require a successful export before changing the local store;
- preserve original IDs/invoice numbers and all payment/assay/attachment fields;
- generate a stable shopId only after the user creates/selects a shop;
- assign an explicit legacy-import actor and migration batch ID rather than inventing staff identities;
- detect duplicate imports using stable source fingerprints and operation IDs;
- verify record counts and monetary/weight totals before marking migration complete;
- retain the original backup until the user confirms the migrated data.

## Phase 1 security acceptance tests

1. Anonymous and non-member users cannot read shop or business records.
2. An active member can read all ordinary records in their shop, including records created in another city.
3. A suspended member cannot read or write shop data.
4. Shop A members cannot read or write shop B data.
5. A member can create an ordinary record only while the create permission is enabled.
6. A member cannot edit/void/restore without the corresponding permission.
7. A member cannot grant or elevate their own permissions.
8. Member creation requires owner bootstrap or a valid email-bound invitation acceptance; an inviter cannot silently create an uninvited account.
9. Owner membership cannot be demoted/suspended/deleted by another member.
10. A record mutation without its matching audit event is rejected.
11. An audit event cannot be fabricated for a record revision that did not change.
12. Invite acceptance cannot change the permissions granted by the inviter.
13. Device slots and entitlements cannot be forged or expanded by ordinary members.
14. Cross-tenant query and direct-document access both fail.

## Current implementation boundary

The current branch has Firestore rules for the temporary generic `records` collection, atomic audit and operation-receipt checks, and trusted callable source for shop, invitation, membership and device administration. The normalized domain collections above, client repository/UI integration, robust idempotent retry recovery, module-specific rules and migration code are not implemented. The Emulator suites have not been executed and there is no configured production Firebase project. Do not connect real shop financial data until the Emulator tests pass and a cost-approved trusted deployment path exists.
