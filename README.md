# Tokizora `時空`

**Time with room to breathe.**

Tokizora is a calm, local-first calendar from the [Hoshizora](https://hoshizora.app) studio, alongside
Xpenzes and Kotonoha. It runs one Rust engine everywhere: in the browser as WebAssembly, in-process in the
desktop app, and through UniFFI in the native iPhone and Android apps. That engine handles the hard parts of a
calendar: travel across time zones, commute buffers attached to events, tasks and "to be decided" items
alongside the schedule, rescheduling a whole day at once, and full undo.

**Try it:** [tokizora.hoshizora.app](https://tokizora.hoshizora.app)

## What it does

- **Two kinds of time.** Every item is either fixed to a moment (`FixedUtc`, a meeting that moves when you
  change time zone), pinned to the wall clock (`FloatingLocal`, a 7 AM run that stays at 7 AM wherever you
  are), all-day, or unscheduled.
- **Travel-aware.** Side-by-side time zone gutters, trip time zones, day-by-day trip plans, and Find a time
  across two zones.
- **Buffers that belong to the event.** Commute and prep time are attached to an item and move with it, with
  optional automatic travel estimates (demo estimates for now, see [`docs/TRAVEL.md`](docs/TRAVEL.md)).
- **Running late.** Shift the rest of your day in one undoable step, including repeating events.
- **Undo everything.** Every change is a reversible command. Edits wait five seconds before they would sync,
  so an undone edit never reaches another calendar.
- **Quick Add in plain words.** "Lunch with Aiko tomorrow noon at Ichiran for 1 hour" becomes an event, with
  live highlighting as you type.
- **Repeats done properly.** RFC 5545 rules with "this", "this and following" and "all" edits, expanded only
  for the dates on screen.
- **Your data stays local.** `.ics` import and export, shared calendars modelled locally, and the phone's own
  calendars shown read-only. Cloud sync is designed but not built yet.
- **Month, week and day views** with readable event pills (no mystery dots) and the quiet overnight hours
  folded into a single `✦ 6 quiet hours` seam.

## Platforms

| Platform | Stack | Status |
| :--- | :--- | :--- |
| Engine | Rust, [`jiff`](https://crates.io/crates/jiff), `serde` (`crates/tokizora-core`) | Built |
| Web | Expo Web / `react-native-web` + WASM (`apps/web`) | Built, live at tokizora.hoshizora.app |
| Desktop | Tauri v2, engine in-process, local SQLite (`apps/desktop`) | Built, checked on macOS |
| iPhone | SwiftUI, WidgetKit, EventKit (`apps/ios`) | Built, local only, checked in the simulator |
| Android | Kotlin, Jetpack Compose (`apps/android`) | Built, local only, checked in the emulator |
| Sync | Rust + Supabase + Google / Microsoft / CalDAV | Designed only ([`docs/SYNC.md`](docs/SYNC.md), `supabase/migrations/`) |

## Repository layout

```text
crates/
  tokizora-core/     Pure Rust engine: no unsafe code, no I/O, compiles to WASM, iOS, Android and desktop
  tokizora-wasm/     wasm-bindgen bridge for the web app
  tokizora-uniffi/   UniFFI bridge for Swift and Kotlin (JSON requests)
apps/
  web/               Expo Web app; also the desktop app's UI
  desktop/           Tauri v2 host (src-tauri/)
  ios/               SwiftUI app, widgets, share extension, TokizoraCoreKit package
  android/           Compose app and widgets
supabase/migrations/ Reference Postgres schema and row-level security (not wired up)
docs/                Platform blueprints, brand, roadmap
scripts/             build-wasm.mjs, build-ios.sh, build-android.sh, CI helpers
```

`SPEC.md` has the full data model, command set, Quick Add grammar and design tokens.

## Getting started

You need **Node 24**, **Rust stable** with the `wasm32-unknown-unknown` target, and
[`wasm-pack`](https://rustwasm.github.io/wasm-pack/) (CI uses 0.15.1).

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-pack --version 0.15.1 --locked

npm --prefix apps/web install
npm run build:wasm        # builds the engine into apps/web/src/wasm and apps/web/public/wasm
npm run dev:web           # Expo dev server for the web app
```

The built WASM engine is committed, so the web app runs without Rust. After changing anything in
`crates/`, run `npm run build:wasm` and commit its output, or the website ships the old engine.

### Desktop

```bash
npm --prefix apps/desktop install
npm run dev:desktop       # tauri dev
npm run build:desktop     # tauri build
```

See [`docs/DESKTOP.md`](docs/DESKTOP.md) for the Tauri prerequisites on each OS.

### iPhone and Android

The iPhone app needs Xcode; the Android app needs the Android SDK and NDK.

```bash
rustup target add aarch64-apple-ios aarch64-apple-ios-sim aarch64-linux-android x86_64-linux-android
npm run build:ios-core && npm run test:ios
npm run build:android-core && npm run test:android
```

Without a Mac or the Android SDK, the `Mobile` GitHub Actions workflow builds and tests both apps
([`docs/BUILDING.md`](docs/BUILDING.md)). Signed beta builds go out through the `Beta` workflow
([`docs/BETA.md`](docs/BETA.md)).

## Tests

| Command | What it checks |
| :--- | :--- |
| `npm run test:rust` | `cargo test --workspace`: engine, WASM and UniFFI crates |
| `npm run typecheck:web` | `tsc --noEmit` for the web app |
| `npm run test:web` | Vitest against the real compiled engine |
| `npm run build:web` | Builds the engine and exports the web app |
| `npm run test:e2e` | Playwright against the exported web build in local Chrome, desktop and phone sizes |
| `npm --prefix apps/web run test:pictures` | Compares the main screens with stored pictures, in Docker ([docs/BUILDING.md](docs/BUILDING.md)) |
| `npm run test:desktop` | `cargo test` for the Tauri host (also run `cargo clippy --all-targets -- -D warnings` there) |
| `npm run test:ios` / `npm run test:android` | Unit and UI tests for the phone apps |
| `npm run test:all` | Rust, desktop, WASM build, typecheck, Vitest and web export in one go |

CI (`.github/workflows/ci.yml`) runs the Rust, WASM and web checks on every push.

## Architecture in brief

- **One engine, coarse boundary.** Hosts send serializable `EngineRequest`s and get responses back
  (`TokizoraEngine::dispatch_json`), rather than making many small calls across the bridge.
- **Commands and history.** Every change is a `Command` in a bounded `CommandHistory` with undo, redo and
  atomic bulk shifts. A five-second sync queue lets undone edits cancel before they go anywhere.
- **Sidecar metadata.** Buffers, layers, checklists and floating-time flags live in Tokizora's own store,
  never stuffed into another calendar's description field.
- **Viewport-only recurrence.** Only the master rule and its exceptions are stored; occurrences are expanded
  for the visible range plus 14 days.
- **`CoreBridge`.** The web UI talks to the engine through one TypeScript interface in
  `apps/web/src/bridge/`, with a WASM transport in the browser and a Tauri IPC transport on desktop.

## Design

Two themes: **Yozora** `夜空` (dark, default, midnight ink `#0B0C1A` with glass cards) and **Asazora** `朝空`
(light, warm alabaster `#F6F5F0`). Celestial Gold `#E8C87A` marks today and the current-time horizon `✦`.
Cormorant Garamond for editorial headings, Outfit and Noto Sans JP for everything else, tabular numbers for
every time. The full system is in [`docs/BRAND.md`](docs/BRAND.md).

## Docs

- [`SPEC.md`](SPEC.md): architecture and data model
- [`docs/ROADMAP.md`](docs/ROADMAP.md): what's done and what's next
- [`docs/FEATURE_PLAN.md`](docs/FEATURE_PLAN.md), [`docs/FEATURE_PLAN_2.md`](docs/FEATURE_PLAN_2.md): planned features
- [`docs/DESKTOP.md`](docs/DESKTOP.md), [`docs/IOS.md`](docs/IOS.md), [`docs/ANDROID.md`](docs/ANDROID.md): platform blueprints
- [`docs/SYNC.md`](docs/SYNC.md): sync design (not built yet)
- [`docs/TRAVEL.md`](docs/TRAVEL.md): automatic travel time
- [`docs/BUILDING.md`](docs/BUILDING.md), [`docs/BETA.md`](docs/BETA.md): phone builds and beta releases

Contributors and coding agents: read [`CLAUDE.md`](CLAUDE.md) first.

## License

All rights reserved, © 2026 Hoshizora Studio. The source is public for reference only; see [`LICENSE`](LICENSE).
