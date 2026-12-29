# Shared shop data visibility policy

## Product rule
Information that belongs to a shop is shared within that shop, not copied into separate private workspaces for each staff member. Every active member should be able to see the shop's common operational information by default, unless the shop owner deliberately restricts a sensitive category through the custom permission settings.

Examples of common information include the shared dashboard, shop-wide transaction history, inventory totals, customer/supplier records and day-to-day shop status. Access to especially sensitive records (for example payroll, private owner notes or restricted financial reports, if added) can be separately limited.

## Read and write are separate
- Read visibility is not the same as permission to create, edit, void, restore, export or administer.
- Default member templates should grant the read permissions needed for the shared workspace.
- Each user can receive a custom permission set; the owner can remove access to specific categories.
- UI hiding is only presentation. Every read and write must also be authorized by backend security rules.
- A user with read access must not gain edit rights, and a user with edit rights must not gain member-management or license-management rights automatically.

## Tenant isolation
- All shop records are scoped to exactly one shop ID.
- Active members can read only records belonging to their shop and covered by their read permissions.
- No public listing, search index, support dashboard or other shop can expose customer names, phone numbers, invoices, balances, stock or transactions.
- Public product pages show only Zarrin product information, not tenant data.

## Audit and privacy
- Financial changes remain attributable to the acting user.
- Permission changes are audited.
- Exports and backups follow the same shop boundary and permission model.
- Suspended members lose online access immediately; local data must be handled under the documented offline and device-revocation policy.
