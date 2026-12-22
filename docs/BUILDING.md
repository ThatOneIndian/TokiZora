# Building the phone apps, and pictures of the web screens

The iPhone app needs Xcode and the Android app needs the Android SDK and NDK. Cloud sessions have
neither (and cannot download the Android SDK), so there are two ways to build them.

## 1. GitHub Actions (any session, no Mac needed)

`.github/workflows/mobile.yml` builds and tests both apps from a clean checkout:

| Job | Runner | Runs | Uploads (artifact name) |
| :--- | :--- | :--- | :--- |
| Android app | `ubuntu-latest` | `npm run build:android-core`, `npm run test:android`, `./gradlew :app:assembleDebug` | `android`: debug APK and lint/test reports |
| iPhone app | `xcode-27` | `npm run build:ios-core`, `npm run test:ios` on the newest iPhone simulator in the image | `ios`: simulator `Tokizora.app` and the `.xcresult` |
| iPad app | `xcode-27` | the same build, then only `PadUITests` on an 11-inch iPad Pro simulator | `ipad`: the same, and the tests' pictures |

It runs on pushes to `master` and on pull requests that touch `crates/tokizora-core`, `crates/tokizora-uniffi`,
`apps/ios`, `apps/android`, the two build scripts, `Cargo.*` or `package.json`, and by hand from the
Actions tab (`workflow_dispatch`). A branch without a pull request only runs it by hand. The iPhone
job takes about 70 minutes, most of it UI tests. The repository is public, so macOS minutes are free.

From a cloud session:

```bash
# Push the branch. Without a pull request, start the run by hand:
gh api -X POST repos/ThatOneIndian/TokiZora/actions/workflows/mobile.yml/dispatches -f ref=<branch>
# Find the run for its head commit
gh api "repos/ThatOneIndian/TokiZora/actions/runs?branch=<branch>&per_page=5" \
  --jq '.workflow_runs[] | [.id, .name, .status, .conclusion, .head_sha[:7]] | @tsv'
# Jobs and the step that failed
gh api repos/ThatOneIndian/TokiZora/actions/runs/<run_id>/jobs \
  --jq '.jobs[] | [.name, .conclusion, ([.steps[] | select(.conclusion == "failure") | .name] | join(", "))] | @tsv'
# The log of one job
gh api repos/ThatOneIndian/TokiZora/actions/jobs/<job_id>/logs > job.log
# Artifacts (zip download)
gh api repos/ThatOneIndian/TokiZora/actions/runs/<run_id>/artifacts --jq '.artifacts[] | [.id, .name] | @tsv'
gh api repos/ThatOneIndian/TokiZora/actions/artifacts/<artifact_id>/zip > artifact.zip
# Where artifact downloads are blocked, the iPad's pictures are also in that job's log
gh api repos/ThatOneIndian/TokiZora/actions/jobs/<job_id>/logs \
  | sed -n 's/.*PICTURE \([^ ]*\) \(.*\)/\1 \2/p' | while read -r name data; do echo "$data" | base64 -d > "$name.jpg"; done
```

Things to know:

- The simulator name in `npm run test:ios` defaults to `iPhone 17 Pro`; CI uses it when the image
  has it, else the newest `iPhone NN Pro` (never an odd shape such as a foldable, where the app has
  no tab bar and the UI tests fail).
- The runners and their simulators are on UTC, so a test that only passes in the Mac's time zone
  fails there. Pin the zone inside the test rather than changing CI.
- When GitHub moves to a new Xcode image, change `runs-on: xcode-27`. The project's
  `LastUpgradeCheck` (in `project.pbxproj`) says which Xcode last opened it.
- The NDK and SDK platform are read from `apps/android/app/build.gradle.kts` (`ndkVersion`,
  `compileSdk`), so bumping them there is enough.
- CI builds are unsigned debug builds: a simulator app and a debug APK. Release builds need the
  Apple team and the Android upload key, which are not in CI.

## 2. The owner's Mac

The Mac's home folder shows rustup, Gradle, Android and CocoaPods set up (not yet checked by running
them). A session that can
run commands there (Remote Control) follows `docs/IOS.md` section 2 and `docs/ANDROID.md`
"Build and test":

```bash
rustup target add aarch64-apple-ios aarch64-apple-ios-sim aarch64-linux-android x86_64-linux-android
npm run build:ios-core && npm run test:ios
npm run build:android-core && npm run test:android
```

Use the Mac for anything CI cannot do: running on an emulator with `npm run test:android:ui`,
looking at the app, and signed release builds.

## 3. Pictures of the screens (web)

`apps/web/e2e/visual.e2e.ts` compares the day, week, month and year views, an open event, Quick Add
and Settings with the pictures in `apps/web/e2e/__screens__`, in both themes and at desktop and phone
size. The "Browser tests" job runs it. Text is drawn a little differently on every machine, so it only
runs inside Playwright's container, which needs Docker (in a cloud session, start `dockerd` first):

```bash
npm run build:web
npm --prefix apps/web run test:pictures                          # compare
npm --prefix apps/web run test:pictures -- --update-snapshots    # take them again
```

When a change is meant to be seen, take the pictures again, look at the ones that changed, and commit
them with the change. When a comparison fails, `apps/web/test-results` holds the expected picture, the
actual one and the difference. A new Playwright version brings a new browser, so it may need new
pictures too.
