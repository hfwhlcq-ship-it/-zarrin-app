# Shared workspace and multi-user synchronization

## Required user experience

A shop is one shared workspace, not a separate database per employee. The shop owner can add as many users as the active license allows. Every active member of the same shop sees the same operational records and shared dashboard, including records entered by another member in another city.

Example: the owner works in Tehran and their brother works at another branch or city. The brother records a purchase or sale under the same shop. After the write is accepted by the server, the transaction appears in the owner's shared transaction list, dashboard totals, customer ledger and relevant reports. The record keeps the brother's identity as its creator and last editor.

## Default access

- All active members of a shop receive shared read access to ordinary shop data by default: purchases, sales, invoices, customers/suppliers, inventory, cash movements and ordinary shop reports. This includes records created by every other member and branch.
- All active members may create ordinary purchases and sales by default. A restriction applies only when the shop owner explicitly turns that member's permission off or the license is read-only/expired under the published entitlement rules.
- Each member's ability to edit, void, restore, export, manage members, change permissions, manage devices or administer licenses is separately controlled.
- The owner can create a custom permission set for each member. Sensitive categories can be restricted deliberately, but records must never be silently hidden just because another employee created them.
- Every write records actor UID, display name snapshot, timestamp, operation ID and revision. Audit history is visible to users who have the audit permission.

## Data ownership and isolation

- Every shop has a stable shopId. Every transaction, party, invoice, stock movement and cash entry is stored under that shopId.
- Membership is explicit. Sharing applies only to active members of the same shop.
- A member of shop A cannot read or query shop B, even if they know a document ID.
- A person may belong to more than one shop, but each shop has a separate workspace, permissions, license and data boundary.
- Inviting a person adds them to the selected shop; Google sign-in alone never grants shop access.
- Branches and locations belong to the same shop when the owner wants a unified ledger. Branch/location is a field on each transaction, not a separate tenant. Independent businesses must use separate shopIds.

## Real-time and offline behavior

- Online clients subscribe to shop-scoped record changes and update the shared view without requiring manual refresh.
- Server acceptance is the source of truth. A local optimistic record must be marked pending until acknowledged.
- Offline writes are queued with globally unique operation IDs and retried idempotently.
- The sync engine must detect revision conflicts. Financial records cannot use silent last-write-wins; users must resolve or create a correction/reversal.
- Show sync state clearly: synced, pending, conflict, or failed. Never display a pending local transaction as if every other user can already see it.
- Revoke/suspend membership immediately for online access. Offline cached data must be encrypted and access must expire under the defined offline policy.

## License and user count

- Each shop's plan defines the maximum active user seats and device seats separately.
- The owner can invite users up to the plan's active-user limit. If full, show a clear upgrade/seat-management explanation; do not silently drop or block existing transactions.
- The user limit must be checked by a trusted server transaction, not only by the client.
- The five-device policy is separate from the user-seat count. A person may use more than one device only within the shop's device limit.
- Trial, monthly, yearly and lifetime license terms must state what happens to cloud sync and offline access after expiry. Payment activation remains disabled until explicitly approved.

## Acceptance tests

1. User A creates a sale; user B in the same shop sees it and the dashboard total updates.
2. User B creates a purchase; user A sees it with B recorded as creator.
3. Two users in different cities/branches see the same shared customer balance and inventory after sync.
4. A user in another shop cannot read, search or infer any of those records.
5. A read-only member can see shared records but cannot create or edit.
6. A member with create permission can create but cannot change another user's posted transaction unless separately authorized.
7. Offline duplicate retry does not create duplicate financial records.
8. Concurrent edits produce a visible conflict or audited correction, never a silent overwrite.
9. Reaching the license user-seat limit prevents only new activation/invitation, not access to existing records for active members.
10. Audit history identifies who created, edited, voided or restored each record.

## Implementation status

This file is a binding product requirement. Firestore rules now express default shared read/create access for active members, with explicit per-member false permissions able to restrict it. This rules change has not yet been validated in the Firebase Emulator. It does not claim that real-time sync, invitations, user-seat enforcement or cloud persistence are already implemented. The current legacy WebView app stores data locally; those capabilities require a tested shared data layer and authenticated shop membership.
