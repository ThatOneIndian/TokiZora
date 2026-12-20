# Beta builds

`.github/workflows/beta.yml` ("Beta", run by hand from the Actions tab) signs both phone apps and
uploads them: the iPhone app to TestFlight, the Android app to Play internal testing. Each run's
number is the build number on both stores, so every run is newer than the last.

## Public links

The welcome page (`apps/web/public/welcome.html`, "Join the beta") links to these:

- iPhone: TestFlight public link https://testflight.apple.com/join/EdJsJVjt
- Android: Play testing opt-in https://play.google.com/apps/testing/com.hoshizora.tokizora.app,
  then the listing https://play.google.com/store/apps/details?id=com.hoshizora.tokizora.app

## Identifiers

| What | Value |
| :--- | :--- |
| Apple Team ID | `3N3U6U7U32` (in the workflow; a repository variable `APPLE_TEAM_ID` overrides it) |
| iOS app / widget / share | `com.hoshizora.tokizora.app`, `.Widget`, `.Share` |
| App Group | `group.com.hoshizora.tokizora.app` |
| Android application id | `com.hoshizora.tokizora.app` |

These follow the Xpenzes pattern and cannot change once a build is uploaded.

## Secrets (Settings → Secrets and variables → Actions)

| Secret | What |
| :--- | :--- |
| `ASC_KEY_ID`, `ASC_ISSUER_ID` | App Store Connect API key, Admin role (it makes and revokes a distribution certificate each run) |
| `ASC_KEY_P8` | The key's `.p8` file, whole |
| `ANDROID_UPLOAD_KEYSTORE_B64` | `base64 -i tokizora-upload.jks` of the upload key |
| `ANDROID_UPLOAD_STORE_PASSWORD` | Its password (alias `upload`); `ANDROID_UPLOAD_KEY_PASSWORD` only if the key's differs |
| `PLAY_SERVICE_ACCOUNT_JSON` | Google Cloud service account key with release rights on the app |

## One-time setup

**Apple:** the team has no iPhone, so Xcode's automatic signing (which wants a development
profile, and so a device) is not used. Instead `scripts/ci/ios_signing.py` makes a fresh Apple
Distribution certificate and an App Store profile per target through the API, the archive signs
manually with them, and the certificate is revoked at the end of the run (uploaded builds are
re-signed by Apple, so they are not affected). The API cannot link an App Group to an App ID, so
register these by hand once in Certificates, Identifiers & Profiles:

1. App Group `group.com.hoshizora.tokizora.app`.
2. App IDs `com.hoshizora.tokizora.app`, `com.hoshizora.tokizora.app.Widget` and
   `com.hoshizora.tokizora.app.Share`, each with the **App Groups** capability linked to that group.
   The app's ID also needs **Time Sensitive Notifications** (`Tokizora.entitlements`); the widget and
   share extension use `Extension.entitlements`, which has only the App Group.
3. The app in App Store Connect with the first bundle id.

**Google Play:** create the app in Play Console. Play takes API uploads only after one build was
uploaded by hand: run the workflow without `PLAY_SERVICE_ACCOUNT_JSON`, download the `.aab` from the
run, and upload it under Testing → Internal testing. Keep `play_status: draft` until the app's
first release has been through review.

Back up the upload keystore and its passwords outside the repository: losing them means asking
Google to reset the upload key.
