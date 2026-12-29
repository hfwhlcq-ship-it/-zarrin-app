# Zarrin commercial architecture decisions

Status: product decisions and implementation plan. This document does not claim that cloud sync, authentication, licensing, or offline synchronization are implemented.

## Confirmed product requirements

- Preserve the existing purchase, sale, molten-gold, currency, customer, inventory, cashbox, expenses, calculator, invoices, reports, ledger, backup and restore workflows.
- Google/Gmail sign-in for each individual staff member. Never share a shop-wide Gmail password.
- A user must be invited or approved into a shop after signing in. A new Google account must not automatically gain access to a shop.
- All approved members of the same shop can view, create, edit and delete business transactions.
- Keep an audit history for transaction edits and deletions, including actor, timestamp, and before/after values. Prefer reversible soft deletion.
- Strict tenant isolation: users in one shop must not see another shop's business records.
- Live multi-device updates when online, plus offline transaction entry and queued synchronization after reconnect.
- Detect concurrent edits and surface conflicts; never silently overwrite one member's changes.
- Commercial access is enforced by the server, not by a secret embedded in the APK. Copying an APK must not grant access to cloud data.
- A separate service-owner administration area is needed for shops, users, devices, subscription status, renewal and revocation. Platform administration must not imply unrestricted access to shop financial records.
- Keep current data export/import compatibility and plan a safe migration from localStorage before replacing local persistence.

## Commercial defaults confirmed by the user

- Sales model: subscription and lifetime purchase.
- Device limit: 5 registered devices per shop.
- Offline entitlement grace period: 30 days.
- No paid infrastructure, subscription, API, or metered service may be activated without the user's explicit approval. Evaluate free-tier limits and practical risks before selecting a provider.

## Recommended implementation sequence

1. Preserve and test the current feature set; inventory all stored record shapes and backup formats.
2. Add a local database and a migration path from existing localStorage data without deleting the original backup.
3. Use Firebase Authentication + Cloud Firestore on Spark for the first prototype, subject to quota monitoring and the explicit no-billing boundary documented in `docs/FIREBASE_BACKEND.md`.
4. Implement shop membership, Google identity, server-side row-level authorization and tenant-scoped data.
5. Add idempotent sync operations, revisions, audit events, conflict handling and reconnect recovery.
6. Add server-validated shop entitlements, five-device registration, trial/subscription/lifetime states, renewal and remote revocation.
7. Add owner/admin workflows, then run unit, migration, security-isolation, offline/reconnect and multi-device tests.
8. Build and distribute only after source-level checks and a deliberate review of free CI quota.

## Important implementation boundary

The current Android app is a WebView wrapper around a single HTML asset. The supplied Expo/React Native components are a design reference, not drop-in source code for this project. The visual treatment can be translated into CSS while retaining the current WebView architecture. A full Expo migration is not assumed.

The current app stores business data in browser localStorage. Firebase rules, a migration contract, Firebase SDK dependencies and a native Google sign-in bridge have been added. The app initializes Firebase and can attempt Google sign-in only after local Firebase/OAuth configuration is supplied; this path has not yet been built or device-tested. Record synchronization, shop/invitation UI, runtime five-device registration, conflict handling and 30-day offline entitlement validation remain unimplemented. No Firebase project is configured, and no billing account has been added.
