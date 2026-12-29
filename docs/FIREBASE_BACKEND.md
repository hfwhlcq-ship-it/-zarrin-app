# Firebase backend foundation (Spark-only)

This repository targets Firebase Authentication (Google provider) plus Cloud Firestore, initially on the **Spark ($0) plan only**. No billing account, Blaze upgrade, paid extension, Cloud Function, or metered external API is authorized or required by this foundation.

## Why Firebase for the first prototype

- Google sign-in is a first-party authentication provider.
- Spark does not require a payment method for the supported no-cost products.
- Firestore provides realtime listeners and offline-capable Android SDKs.
- Firestore's current free quota is 1 GiB stored data, 50,000 document reads/day, 20,000 writes/day, 20,000 deletes/day and 10 GiB outbound transfer/month.
- Exceeding Spark quotas shuts the affected product off until the next quota period; it does not automatically bill the project. **Do not attach a billing account or switch to Blaze without the owner's explicit approval.**

Firebase is not a promise of production-grade zero-cost hosting: usage caps can interrupt sync, and Firestore's free plan does not include managed backups. Keep user-exportable backups and retain the original local data until cloud migration is verified.

## Firestore layout

- `users/{uid}`: minimal profile owned by that Google identity.
- `shops/{shopId}`: shop metadata and owner UID.
- `shops/{shopId}/members/{uid}`: active/suspended membership and role.
- `shops/{shopId}/invites/{inviteId}`: email-bound pending invitation.
- `shops/{shopId}/deviceSlots/{slot-1..slot-5}`: at most five occupied device slots per shop.
- `shops/{shopId}/records/{recordId}`: normalized business records. `recordType` distinguishes sale, buy, molten, currency, customer, cash entry, expense, invoice and other record categories.
- `shops/{shopId}/auditLogs/{auditId}`: immutable before/after audit events.
- `shops/{shopId}/entitlements/{entitlementId}`: server-owned subscription/lifetime entitlement; clients can read but cannot write.

All business data is tenant-scoped beneath a shop. Membership is required for every read and write. All active shop members have the same record CRUD permission; role checks are reserved for membership/shop administration. Physical deletion is denied: a delete is represented as an audited update with `deletedAt` and `deletedBy`.

## Atomic record write contract

Every create/update must be a Firestore batch/transaction containing both:
1. the record write, with `revision`, `updatedBy` and `lastAuditId`;
2. a new audit document with `actorUid`, `entityId`, `revision`, `operation`, `before`, `after` and `createdAt`.

The rules use `getAfter/existsAfter` so a record mutation without its matching audit event is rejected. Revisions must increase by exactly one. Clients must read the latest revision before an online edit; if the expected revision changed, surface a conflict instead of overwriting. Do not rely on Firestore's default last-write-wins behavior for competing edits.

## Five-device policy

The rules permit only the five fixed slot document IDs. A device claims an empty slot and stores a random per-install key, UID and registration time. An occupied slot cannot be overwritten by another user. Removing a lost device is an owner/admin operation in the app workflow; a production remote-revocation console still requires a trusted server credential and is not included in client code. A client-generated key is an installation identifier, not hardware attestation, and can be reset by reinstalling the app.

## Offline and licensing boundary

Firestore's Android SDK persists cached data and queues writes while offline. That does **not** by itself implement the product's 30-day commercial offline entitlement, nor does it provide conflict resolution for simultaneous edits. The app must keep a local entitlement snapshot with a trustworthy server-issued expiry and must stop cloud-authorized operations after 30 days without a successful entitlement refresh. A secure issuer/revocation service is a separate server component; never put service-account credentials in the APK.

The Spark-only foundation intentionally does not claim that subscription checkout, lifetime activation, server-side entitlement issuance, platform-owner administration, or remote device revocation is live. Those features need a trusted server. Cloud Functions are not available on Spark; a separate free-tier service could be evaluated later, but it must be cost-reviewed and explicitly configured before use.

## Setup checklist (manual Firebase Console work)

1. Create a Firebase project and keep it on **Spark**. Do not add a billing account.
2. Register the Android package ID `com.zarrin.app`.
3. Enable Google under Authentication → Sign-in method.
4. Create the Firestore database in production/locked mode.
5. Publish `firestore.rules` to Firestore Rules.
6. Add the Android app's SHA-1/SHA-256 signing fingerprints and configure the Google OAuth consent screen/client as required by Firebase.
7. Keep the existing `sdk.dir` line in `local.properties` and add these values from Firebase Project settings and Google OAuth credentials:

   ```properties
   zarrin.firebaseApiKey=YOUR_FIREBASE_WEB_API_KEY
   zarrin.firebaseAppId=YOUR_ANDROID_FIREBASE_APP_ID
   zarrin.firebaseProjectId=YOUR_FIREBASE_PROJECT_ID
   zarrin.googleWebClientId=YOUR_WEB_OAUTH_CLIENT_ID
   ```

   Gradle reads these into BuildConfig. `local.properties` is ignored by Git. This project initializes Firebase with `FirebaseOptions`, so `google-services.json` is not required for this code path. Never put a service-account key in the APK or repository.
8. Build and test Google sign-in on an actual Android device. Then test membership denial, tenant isolation, five-slot cap, and atomic audit writes with the Firebase Emulator Suite before migrating real shop data.

## Integration status

The Android project now contains Firebase Auth/Firestore SDK dependencies, a native Credential Manager → Firebase Google sign-in bridge, and Gmail sign-in controls in Settings. The current Firebase Auth SDK requires Android API 24 or newer, so the app's minimum supported Android version is now Android 7.0 (API 24). Firebase initializes only when the four local Gradle properties are present. This path has **not yet been built or tested on a device**, and no Firebase project values have been configured. The app still saves business records only in localStorage: Firestore record sync, shop creation/invitations UI, five-device registration workflow, conflict-safe synchronization, and 30-day entitlement enforcement are not implemented. The rules have not yet been run through the Firebase Emulator Suite. Do not describe the app as multi-user or commercially complete until these items pass tests.
