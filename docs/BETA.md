# Beta builds

`.github/workflows/beta.yml` ("Beta", run by hand from the Actions tab) signs both phone apps and
uploads them: the iPhone app to TestFlight, the Android app to Play internal testing. Each run's
number is the build number on both stores, so every run is newer than the last.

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
| `ASC_KEY_ID`, `ASC_ISSUER_ID` | App Store Connect API key, Admin role (the export signs with a cloud-managed distribution certificate) |
| `ASC_KEY_P8` | The key's `.p8` file, whole |
| `ANDROID_UPLOAD_KEYSTORE_B64` | `base64 -i tokizora-upload.jks` of the upload key |
| `ANDROID_UPLOAD_STORE_PASSWORD`, `ANDROID_UPLOAD_KEY_PASSWORD` | Its passwords (alias `upload`) |
| `PLAY_SERVICE_ACCOUNT_JSON` | Google Cloud service account key with release rights on the app |

## One-time setup

**Apple:** register one iPhone under Devices (automatic signing makes a development profile while
archiving and refuses when the team has no device), register the App Group, then the App ID with the App Groups capability linked to it,
then create the app in App Store Connect with that bundle ID. With the API key, `xcodebuild
-allowProvisioningUpdates` makes the certificates, the widget and share IDs and the profiles itself.

**Google Play:** create the app in Play Console. Play takes API uploads only after one build was
uploaded by hand: run the workflow without `PLAY_SERVICE_ACCOUNT_JSON`, download the `.aab` from the
run, and upload it under Testing → Internal testing. Keep `play_status: draft` until the app's
first release has been through review.

Back up the upload keystore and its passwords outside the repository: losing them means asking
Google to reset the upload key.
