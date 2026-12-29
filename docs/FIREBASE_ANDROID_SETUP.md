# Firebase and Google sign-in setup for Zarrin

## What is already implemented

The Android source already contains:
- Firebase Authentication initialization from four values in the root `local.properties`.
- Google Credential Manager sign-in and Firebase Google credential exchange.
- A WebView bridge that publishes signed-in / signed-out state to the settings screen.
- Sign-out support.

This is source-level implementation only. It has not been verified against a real Firebase project or on a device.

## 1. Configure Firebase

1. Use the Firebase project that owns the Android app with package name `com.zarrin.app`.
2. In Authentication → Sign-in method, enable Google.
3. Confirm that the Android OAuth client uses package name `com.zarrin.app` and the SHA-1 fingerprint of the APK signing certificate.
4. Confirm a separate **Web application** OAuth client exists. Use its client ID for `zarrin.googleWebClientId`; do not use the Android client ID.

## 2. Configure GitHub Actions without committing Firebase files

The APK workflow can generate the ignored root `local.properties` at build time. Add these four **repository Actions secrets** in GitHub → Settings → Secrets and variables → Actions:

| Secret name | Value |
| --- | --- |
| `ZARRIN_FIREBASE_API_KEY` | `api_key.current_key` from the Firebase Android app configuration |
| `ZARRIN_FIREBASE_APP_ID` | Android `mobilesdk_app_id` |
| `ZARRIN_FIREBASE_PROJECT_ID` | `project_id` |
| `ZARRIN_GOOGLE_WEB_CLIENT_ID` | OAuth client ID whose type is Web (not Android) |

For the Firebase configuration supplied for this project:
- Android App ID: `1:747038036:android:b7a52450bc37d767f26717`
- Project ID: `zarrin-a861d`
- Web OAuth client ID: `747038036918-hajtbj481be6nl22a6ob6gb5322hq7mm.apps.googleusercontent.com`

Copy the API key directly from the `api_key.current_key` field in the supplied Firebase JSON into the matching GitHub secret. Do not paste it into a commit, issue, or workflow file.

The workflow writes the values to the ignored `local.properties` only on the runner. If any secret is missing, it warns that Google sign-in will not be configured; it does not print the values. The `google-services.json` file is not required by this source because the app initializes Firebase from `BuildConfig` values.

## 3. Verification gate

The workflow configuration only injects settings; it does not prove that sign-in works. After adding all four secrets, manually run the APK workflow (only when a build is approved), install that artifact, and test:
- Google account selection and successful Firebase sign-in.
- App restart and session persistence.
- Sign-out.
- User cancellation or rejected sign-in.

Confirm the user appears in Firebase Authentication before treating Google sign-in as live. The SHA-1 fingerprint registered in Firebase must match the certificate that signs the APK being installed.

## 4. Cloud data is a separate step

Google sign-in does not automatically create a shop or synchronize local transactions. The repository has callable backend operations (including `createShop` and `saveFinancialRecord`), but the Android app does not yet include Firebase Functions or a client bridge for them, and no production callable deployment has been verified.

Do not deploy Functions or enable billing as part of this setup. Check the current Firebase plan and cost requirements first; production deployment requires separate explicit approval. Until that is completed, local records remain on the device and are not shared across users/devices.
