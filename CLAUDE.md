# CLAUDE.md — Tokizora Calendar (Hoshizora Stack)

## Project Identity
- **App Name:** Tokizora (`tokizora.hoshizora.app`, kanji: `時空`)
- **Suite:** Part of the Hoshizora studio stack (`hoshizora.app`) alongside Xpenzes and Kotonoha.
- **Tagline:** "Time with room to breathe."
- **Mission:** A calm, local-first, layered calendar app built on a shared Rust engine that solves travel time zones, attached commute buffers, task/TBD integration, bulk rescheduling, and multi-provider sync.

## Active Scope Boundary (CRITICAL)
- **BUILD NOW:**
  1. `crates/tokizora-core` — Pure Rust calendar engine with full `cargo test` coverage.
  2. `crates/tokizora-wasm` — Thin `wasm-bindgen` bridge compiling `tokizora-core` to WebAssembly.
  3. `apps/web` — React Native (Expo Web / `react-native-web`) local-first web application consuming `tokizora-wasm`.
  4. `apps/desktop` — Tauri v2 desktop host linking `tokizora-core` in-process (local SQLite store, `TauriCoreTransport` behind `CoreBridge`), per `docs/DESKTOP.md`.
  5. `crates/tokizora-uniffi` + `apps/ios` — UniFFI bridge and native SwiftUI iPhone app (local only), per `docs/IOS.md`.
  6. `apps/android` — native Kotlin/Compose phone app on the same UniFFI bridge (local only), per `docs/ANDROID.md`.
  7. `supabase/` — Hosted Supabase project `slcmgxjqikichsekvylu` (cloud sync + accounts), per `docs/SUPABASE.md`: migrations, `config.jsonc` (auth), and the web client in `apps/web/src/cloud/`. Calendar-provider OAuth (Google/Outlook/iCloud calendars) is still docs-only; Sign in with Google/Apple for Tokizora accounts is in scope.
  8. `docs/` — Blueprints and brand (`DESKTOP.md`, `IOS.md`, `ANDROID.md`, `SYNC.md`, `BRAND.md`, `TRAVEL.md`, `ROADMAP.md`, `FEATURE_PLAN.md`).
- **DO NOT IMPLEMENT YET (Docs Only):**
  - Do NOT scaffold live provider sync crates, inbound-email services, or Google/Outlook/iCloud OAuth flows. Offline `.ics` import is in scope.
- **User-decided defaults (configurable in settings):** `LocalOnly` items never sync unless the user enables it (turning on account sync in Settings is that choice, `docs/SYNC.md` section 11.2); recurring `FixedUtc` events expand in their origin timezone unless set to "fluid" (follow current location).

## Non-Negotiable Architectural Invariants
1. **Pure Rust Core (`tokizora-core`):**
   - `#![forbid(unsafe_code)]`, zero network/filesystem/SQLite/DOM dependencies so it compiles cleanly to `wasm32-unknown-unknown`, `aarch64-apple-ios`, `aarch64-linux-android`, and native desktop targets.
   - Use the `jiff` crate for all date/time math (`jiff::Timestamp` for `FixedUtc`, `jiff::civil::DateTime` for `FloatingLocal`). Enable WASM-compatible IANA timezone support (`tzdb-bundle-always` + `js` on `wasm32`) so timezone projection works in browsers without panicking.
2. **Coarse-Grained FFI / WASM Boundary:**
   - Expose clean, serializable request/response structs and command enums across `tokizora-wasm` (`tokizora-uniffi` forwards the same requests to Swift and Kotlin as JSON). Avoid chatty per-field boundary calls.
3. **Dual-Time Storage:**
   - Every item declares `time_mode`: `FixedUtc` (shifts when `view_tz` changes), `FloatingLocal` (wall-clock `YYYY-MM-DDTHH:mm:ss` pinned regardless of `view_tz`), `AllDay`, or `Unscheduled`.
4. **Sidecar Metadata Pattern:**
   - Rich Tokizora fields (buffers, layers, checklists, `FloatingLocal` flags) live in Tokizora's own model/sidecar store—never stuffed into external calendar `description` fields.
5. **Local-First UI + Debounced Command Pattern:**
   - Every mutation runs through a reversible `Command` in Rust (`CommandHistory` supporting Undo/Redo + atomic `BulkShift`). Include a 5-second sync-debounce grace window metadata hook so undone edits never fire external provider updates.
6. **Viewport-Only Recurrence Expansion:**
   - Store only master RFC 5545 `rrule` + modified exception overrides. Expand occurrences strictly within the active viewport window (`visible_range ± 14 days`).
7. **React Native Web Discipline:**
   - Target Web (`react-native-web` via Expo Web) so `tokizora-wasm` loads natively via browser WebAssembly without Hermes polyfill hacks.
   - Isolate all WASM calls behind a clean `CoreBridge` TypeScript interface in `apps/web/src/bridge/`.

## Visual & Design System Rules (Hoshizora Stack)
- **Default Theme ("Yozora" / Dark):** Deep midnight ink `#0B0C1A` canvas, `#101224` grid well, glassmorphic cards `rgba(21, 24, 48, 0.72)` with `1px` `rgba(255, 255, 255, 0.08)` hairlines (and `backdropFilter: blur(14px)` on web).
- **Optional Daylight Theme ("Asazora" / Light):** Warm alabaster `#F6F5F0` canvas, `#FFFFFF` cards, `#14162B` ink text.
- **Accents:**
  - `#E8C87A` (Celestial Gold) — Primary Tokizora accent, Today, current-time horizon + `✦`, context ribbons.
  - `#7C9EF8` (Starlight Periwinkle) — `FixedUtc` / synced work meetings.
  - `#64D2C5` (Moonlit Teal) — `FloatingLocal` / travel events.
  - `#E684A7` (Sakura Rose) — Personal / milestones.
  - `#F07178` (Warm Coral) — Conflicts / sync warnings.
- **Typography:**
  - `Cormorant Garamond` strictly for editorial anchors (Month/Year hero, `時空` mark, empty states). Never inside dense time slots.
  - `Outfit`, `'Noto Sans JP'`, sans-serif for UI and event cards.
  - **Mandatory:** `fontVariant: ['tabular-nums']` on all hour gutters, timestamps, durations, and buffer badges.
- **No Mystery Dots:** Month cells must display scannable event title pills, never untitled colored dots. Collapse overnight dead hours (`00:00–06:00`) into a single expandable horizon seam (`✦ 6 quiet hours`).

## Verification Requirements
- Before finishing, run and confirm passing:
  1. `cargo test --workspace`
  2. `wasm-pack build crates/tokizora-wasm --target web` (or the repo's configured build script)
  3. Web production build/typecheck for `apps/web`
  4. `cargo test` + `cargo clippy --all-targets -- -D warnings` in `apps/desktop/src-tauri`
  5. `npm run test:e2e` (Playwright against the exported web build, local Chrome), then `npm --prefix apps/web run test:pictures` when a main screen changes (`docs/BUILDING.md` section 3)
  6. For Rust or Android changes: `npm run build:android-core`, then `npm run test:android` (a new `CalendarItem` field must also be added to `apps/android/app/src/main/kotlin/app/hoshizora/tokizora/core/Models.kt`)
  7. For Rust or iOS changes: `npm run build:ios-core`, then `npm run test:ios` (a new `CalendarItem` field must also be added to `apps/ios/TokizoraCoreKit/Sources/TokizoraCoreKit/Models.swift`)
  - Without Xcode or the Android SDK (cloud sessions), 6 and 7 run in the `Mobile` GitHub Actions workflow: push the branch and read the run, per `docs/BUILDING.md`.
- Reference `SPEC.md` for full data structures, design tokens, NLP grammar, and `docs/` blueprints.
