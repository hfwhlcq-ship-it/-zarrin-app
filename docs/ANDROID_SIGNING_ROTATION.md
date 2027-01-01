# Android signing-key rotation before the next build

The previous signing material was exposed in a chat and must be treated as compromised. Do not use it for a trusted build or distribution.

## New certificate

- Alias: `zarrin-release-2026`
- SHA-1: `03:D9:71:82:F4:03:F6:D4:9E:F7:68:13:37:B3:63:11:D0:64:FE:11`
- SHA-256: `4F:01:98:36:37:3D:83:E6:DD:DC:9E:51:0E:CA:94:10:7C:5D:2E:61:53:02:CA:91:CB:AB:D8:32:5C:6C:2E:E2`
- The replacement JKS and its secret values are stored outside this repository. Never commit the keystore, Base64 value, passwords, or local.properties.

## Required manual actions before build approval

1. In GitHub repository Settings → Secrets and variables → Actions, replace these four existing secrets using the values in the private `GITHUB_ACTIONS_SECRETS.txt` file supplied separately:
   - `ZARRIN_KEYSTORE_BASE64`
   - `ZARRIN_KEYSTORE_PASSWORD`
   - `ZARRIN_KEY_ALIAS`
   - `ZARRIN_KEY_PASSWORD`
2. In Firebase Console → Project settings → Your apps → Android app `com.zarrin.app`, add the new SHA-1 fingerprint above.
3. Keep the old SHA-1 registered until the new APK has been installed and Google sign-in has been verified. Remove the old fingerprint afterward if no trusted app build still uses it.
4. Do not run the APK workflow until all four GitHub secrets have been replaced and the new SHA-1 is registered.

## Important

- Generating the replacement key did not run a build, workflow, deployment, or paid service.
- The private key file must be backed up securely. Loss of this key prevents future updates signed with the same identity.
- Do not paste passwords or Base64 key material into chat, issues, commits, or workflow logs.
- The SHA-1 fingerprint is public certificate metadata; the JKS and its passwords are private credentials.
