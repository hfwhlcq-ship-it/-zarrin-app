# Firebase backend foundation (zero-billing prototype)

The client foundation uses Firebase Authentication (Google provider) plus Cloud Firestore. Trusted callable operations are now implemented under `functions/` for shop creation, invitations, membership access changes and device-slot management. They are configured for local Emulator testing only. Deploying Firebase Cloud Functions requires a billing-enabled Firebase plan in the current Firebase product model; deployment is not authorized and must not be attempted without the user's explicit approval. No billing account, Blaze upgrade, paid extension, metered external API or subscription checkout is authorized.

## Cost and reliability boundary

- Keep the project on Spark unless the owner explicitly approves a paid upgrade.
- Do not attach a billing account.
- Quota exhaustion can interrupt affected services until quota resets; it must not be presented as guaranteed continuous free production hosting.
- Spark does not include managed backups. Keep user-exportable backups and retain original local data until cloud migration is verified.
- Review current Firebase quota/pricing before any live rollout; limits can change.

## Firestore layout

- `users/{uid}`: minimal profile owned by that Google identity.
- `shops/{shopId}`: shop metadata and owner UID.
- `shops/{shopId}/members/{uid}`: active/suspended membership, role template and effective per-user permission map.
- `shops/{shopId}/invites/{inviteId}`: email-bound pending invitation and permission template.
- `shops/{shopId}/deviceSlots/{slot-1..slot-5}`: at most five occupied device slots per shop.
- `shops/{shopId}/records/{recordId}`: tenant-scoped business records.
- `shops/{shopId}/auditLogs/{auditId}`: immutable before/after audit events.
- `shops/{shopId}/entitlements/{entitlementId}`: server-owned subscription/lifetime entitlement; clients cannot write.

All business data is scoped beneath a shop. Google authentication alone never grants shop membership. Membership must be created by the owner/admin or accepted through a valid invitation.

## Custom permission contract

Membership documents use a stable boolean permission map. Suggested keys are documented in `COMMERCIAL_ARCHITECTURE.md`. The app may hide unavailable controls for usability, but Firestore rules must enforce every permission on each read/write.

- Ordinary record reads are shared across active members of the same shop by default; an explicit per-member `records.read_all: false` can restrict that visibility.
- Ordinary record creation is enabled for active members by default unless their `records.create` permission is explicitly false.
- Update, soft-delete and restore remain separate permissions and are not granted by shared read/create access.
- Invoice, inventory, cash, bank, expenses, cheques, accounting, reports, price, repair, order, consignment, member, device, audit and backup operations each require their own permission.
- Owner/admin role checks are reserved for shop membership and ownership administration; they do not silently grant every financial permission.
- Permission changes are audit events. A member cannot grant permissions to themselves.
- A permission model is not production-ready until negative tests prove that direct Firestore requests are denied even when the UI is bypassed.

## Atomic record write contract

Every create/update/soft-delete must be one Firestore transaction or batch containing:
1. the record write, including `revision`, `updatedBy` and `lastAuditId`;
2. a new audit document with actor UID, entity ID, revision, operation, before/after values and server timestamp.

Rules must use `getAfter/existsAfter` so a record mutation without its matching audit event is rejected. Revisions must increase exactly by one. Online edits must check the expected revision and surface conflicts. Do not rely on Firestore last-write-wins for financial records.

## Five-device policy

- Five fixed device slots are the maximum per shop.
- Registration must claim an empty slot atomically; a client cannot overwrite another user's occupied slot.
- Revocation is an owner/admin operation with a permission check and audit event.
- A per-install identifier is not hardware attestation and may reset after reinstall. Production device enforcement needs server-side validation and abuse controls.

## Offline and licensing boundary

Firestore's Android SDK cache/queued writes do not implement the commercial 30-day offline entitlement or safe conflict resolution. The client must retain a locally available entitlement snapshot with a server-issued expiry and must stop cloud-authorized operations after 30 days without a successful entitlement refresh. A trusted issuer/revocation service is a separate server component; never put service-account credentials in the APK.

The Spark-only foundation does not implement subscription checkout, lifetime activation, trusted entitlement issuance, platform-owner administration or production remote revocation. These remain unimplemented until a cost-reviewed trusted server exists and the owner approves any service that could incur cost.

## Manual Firebase setup (not yet completed)

1. Create a Firebase project and keep it on Spark; do not add a billing account.
2. Register Android package ID `com.zarrin.app`.
3. Enable Google under Authentication.
4. Create Firestore in production/locked mode.
5. Deploy reviewed Firestore rules.
6. Configure signing fingerprints and OAuth client IDs.
7. Add local-only values to ignored `local.properties`: API key, app ID, project ID and Web OAuth client ID. Never commit secrets or service-account keys.
8. Run Firebase Emulator security tests before connecting real shop data.
9. Configure and device-test Google sign-in before claiming authentication is operational.

## Current integration status

The current branch includes Firebase Auth/Firestore dependencies, a native Credential Manager → Firebase Google sign-in bridge and a settings entry point. Trusted callable source code exists for administrative writes; it has not been deployed or emulator-validated. Firebase initializes only when local configuration values exist. No Firebase project values are present in the repository. The app still stores business data in localStorage. The custom-access feature branch now adds initial Firestore rule checks for shop, member, invitation, device-slot, entitlement, generic record and audit operations, using per-member permission keys. Member creation is limited to owner bootstrap or accepted email-bound invitations; an inviter cannot directly create an uninvited active membership. This is only a rules foundation: module-specific enforcement for every financial workflow, a permission-management UI, audit coverage for membership/permission changes, and Firestore Emulator security tests remain outstanding. Cloud record sync, invitation UI, device-slot workflow, conflict-safe synchronization, 30-day entitlement enforcement and the platform admin console are not implemented. These rules have not been validated with the Emulator Suite. Google sign-in is not configured or device-tested. The app is not yet a production multi-user product.
