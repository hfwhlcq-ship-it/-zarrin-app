# Firebase and Google sign-in setup for Zarrin

## What is already implemented

The Android source already contains:
- Firebase Authentication initialization from four values in the root `local.properties`.
- Google Credential Manager sign-in and Firebase Google credential exchange.
- A WebView bridge that publishes signed-in / signed-out state to the settings screen.
- Sign-out support.

This is source-level implementation only. It has not been verified against a real Firebase project or on a device.

## 1. Configure Firebase

1. Open Firebase Console and select the intended project.
2. In Project settings, register an Android app with package name `com.zarrin.app`.
3. Copy the Android app's Firebase API key, App ID (`mobilesdk_app_id`) and Project ID.
4. In Authentication → Sign-in method, enable Google.
5. In Google Cloud / Firebase OAuth configuration, create or confirm a **Web application** OAuth client. Copy its client ID (the value ending in `apps.googleusercontent.com`). Do not use the Android client ID in this field.
6. Register the Android OAuth client with package name `com.zarrin.app` and the SHA-1 certificate fingerprints used for the debug and release builds. The fingerprints must match the certificate actually signing the installed APK.

## 2. Add local build configuration

Copy `local.properties.example` to a root-level file named `local.properties` and fill:

- `zarrin.firebaseApiKey`: Firebase Android app API key.
- `zarrin.firebaseAppId`: Firebase Android App ID.
- `zarrin.firebaseProjectId`: Firebase Project ID.
- `zarrin.googleWebClientId`: OAuth Web client ID.

Do not commit `local.properties`, service-account JSON, OAuth client secrets, or signing keys. The Firebase client API key and OAuth client ID are app configuration identifiers, not substitutes for server credentials.

## 3. Verification gate

After the four values and OAuth provider are configured:
- Build and install the Android app (requires explicit build approval).
- Test Google account selection, successful Firebase sign-in, app restart/session persistence, sign-out, and a rejected/cancelled sign-in.
- Confirm the Firebase Authentication user record and verified email.
- Only then mark Google sign-in as live.

## 4. Cloud data is a separate step

Google sign-in does not automatically create a shop or synchronize local transactions. The repository has callable backend operations (including `createShop` and `saveFinancialRecord`), but the Android app does not yet include Firebase Functions or a client bridge for them, and no production callable deployment has been verified.

Do not deploy Functions or enable billing as part of this setup. Check the current Firebase plan and cost requirements first; production deployment requires separate explicit approval. Until that is completed, local records remain on the device and are not shared across users/devices.
