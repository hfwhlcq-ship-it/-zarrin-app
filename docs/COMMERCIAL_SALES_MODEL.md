# Zarrin commercial sales and distribution model

Status: product requirements. This document does not claim that checkout, licensing or an admin portal is implemented.

## Product positioning
Zarrin is a multi-tenant gold-shop operations and accounting product. It is sold to independent shops; it is not a shared database where one shop can see another shop's customers, stock or transactions.

## Public visibility and discovery
- Product information must be publicly discoverable: a public product/landing page, feature list, screenshots, supported-platform status, plan comparison, contact/support route, privacy terms and version/release notes.
- Public visitors may view product information and create a prospective shop account. They must not be able to browse customer records, shop names, balances, invoices, staff or other private tenant data.
- Every authenticated shop has a private workspace. Shop data is visible only to active members of that same shop and only within the configured visibility policy.
- Never display demo/sample records as real customer data. Demo mode must use isolated synthetic data and a clear demo label.

## Sales and activation lifecycle
1. Visitor reviews product information and transparent plan terms.
2. Shop owner creates an account and verifies identity/email.
3. Owner creates a shop workspace and becomes its initial owner.
4. Owner selects a plan or starts a clearly described trial.
5. Entitlement is issued by a trusted server-side process; the mobile client cannot mint or extend licenses.
6. Owner invites staff and configures per-user permissions.
7. Devices are registered against the shop's active-device limit.
8. Owner can see plan, renewal/expiry date, device list, invoices/receipts and support status.
9. Renewal, upgrade, cancellation, expiry, suspension and reactivation are explicit states with clear user messaging.
10. Support staff can assist with account/entitlement operations without default access to shop financial records.

## Plans and commercial policy
- Support trial, monthly, yearly and lifetime license types in the entitlement model.
- Plan price, duration, included features, device count, support scope, renewal behavior, refund/cancellation terms and data-export rights must be displayed before purchase.
- Do not hard-code prices or promise lifetime cloud hosting. A lifetime app license does not imply free cloud storage, synchronization or support forever.
- Keep payment-provider integration disabled until the owner explicitly approves a provider, its fees, legal requirements and billing obligations.
- Until a payment provider is approved, support a manually issued/test entitlement workflow for controlled testing; clearly label it as administrative activation, not online checkout.

## Platform operator/admin
- Separate platform operator accounts from shop memberships.
- Admin functions: shop status, plan catalog, entitlement issue/revoke, device support, account recovery, product announcements, support tickets and aggregate service health.
- Platform operators must not have default read access to shop financial records. Any exceptional support access must be time-limited, purpose-bound, approved and audited.
- Record who issued or changed each entitlement and why.

## Entitlement and device requirements
- Entitlements are tenant-scoped and server-authoritative.
- Enforce plan status and expiry on trusted backend/rules, not just by hiding UI.
- Target maximum five active devices per shop; registration must be atomic so concurrent requests cannot exceed the limit.
- Target 30-day offline grace period using a signed/verified entitlement snapshot and last successful server validation.
- Device revocation and shop suspension must take effect on the next successful sync; define safe offline behavior without deleting local records.
- Never put service-account keys, privileged secrets or license-signing secrets in the app.

## Sales-readiness gates
- Public landing page and accurate feature matrix.
- Terms, privacy policy, support contact and data export/deletion process.
- Tested shop isolation and invitation flow.
- Tested activation, expiry, renewal, revocation and offline grace behavior.
- Tested device limit and recovery.
- No payment integration until costs and compliance are approved.
- No claim of Android/iOS support until installation and update tests pass on each platform.
