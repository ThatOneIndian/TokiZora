# Tokizora Calendar (`時空`) — Validation Summary & Roadmap

> Compiled from the `r2-validate-polish` cross-area audit across `crates/tokizora-core`, `crates/tokizora-wasm`, `apps/web`, `supabase/migrations/`, and `docs/`.

---

## 1. Completed in This Milestone (`master`)

### Core Engine & WASM Bridge (`crates/tokizora-core`, `crates/tokizora-wasm`)
- **Clippy & Static Hygiene:** Zero warnings under `cargo clippy --workspace --all-targets -- -D warnings`, `#![forbid(unsafe_code)]`, zero I/O in `tokizora-core`.
- **Recurrence & Command Correctness:**
  - `DeleteItem` on a recurring master now cascade-deletes its exception overrides in the same atomic, undoable step.
  - `bulk_shift_remaining` ("Running Late") now materializes remaining recurring occurrences on the target date as overrides (`{master}::{originalStart}`) without inheriting the master's provider `external_id`, shifts them atomically, and restores byte-identical state on `undo()`.
  - `FloatingLocal` write validation rejects lossy offsets/`Z`/date-only strings (`InvalidDateTime`) and unknown `origin_tz` (`InvalidTimeZone`), while keeping the read/projection path lenient for legacy snapshots.
  - Bounded `CommandHistory` (`MAX_HISTORY_DEPTH = 200`).
- **In-Process Host API:** Added serde `EngineRequest` + `TokizoraEngine::dispatch` / `dispatch_json` (ready for direct linking in Tauri Round 2 without `wasm-bindgen`), plus additive `WasmEngine.dispatchJson` shim.
- **Offline `.ics` Importer (`crates/tokizora-core/src/ics.rs`):** Pure-Rust RFC 5545 importer (`parse_ics`, `TokizoraEngine::import_ics`, `WasmEngine.importIcs`) supporting Google, Apple/iCloud, Outlook (Windows timezone mapping), Proton, and Fastmail exports, `EXDATE`/`RECURRENCE-ID` overrides, `VTODO`, DST gap/overlap disambiguation, idempotent re-imports preserving local Tokizora buffers/checklists, and single-step Undo.
- **Test Coverage:** 90 Rust tests passing (`41` core unit, `9` engine audit, `12` ICS import, `21` adversarial QA, `7` WASM crate unit) + 9 real-WASM Node.js integration test groups.

### Web Application (`apps/web` — React Native Web / Expo Web)
- **Transport Abstraction:** Extracted async-capable `CoreBridgeTransport` (`SyncCoreBridgeTransport`, `AsyncCoreBridgeTransport`, `WasmCoreTransport`, `bridge/preferences.ts`) so a future Tauri IPC transport can drop in behind `CoreBridge.fromTransport`.
- **Hoshizora Universe Design System & WCAG AA Contrast:**
  - Added AA-safe `textTertiary` (Yozora `#8189B0`, Asazora `#5F6684`) and `*Text` accent tokens (`goldText`, `blueText`, `tealText`, `roseText`, `coralText`, `>= 4.5:1` across light and dark themes), keeping spec `textMuted` decorative-only.
  - Added theme-aware item accent mapping (`utils/accent.ts`), normalized glass blur to spec `blur(14px)`, and added Hoshizora web shell assets (`public/index.html`, `public/favicon.svg`, `public/manifest.json`) with theme-synced `theme-color`.
- **Accessibility, Multi-Timezone & Responsive Polish:**
  - Multi-timezone side-by-side grid gutters, 1-click primary/companion swap, and trip-timezone entry in Quick Add and Item Inspector.
  - Global gold `:focus-visible` ring, `prefers-reduced-motion` support, proper `tablist`/`tab` view switcher semantics, auto-dismissing non-sync toasts, opaque companion-TZ live clock badge, non-overlapping `✦ Fold` button, two-line wrapping in Rolling 4-Week pills, and narrow-viewport (`375px`) horizontal grid scrolling + overlay TBD drawer.
- **Test Coverage:** 121 Vitest tests across 7 files executing the real compiled `tokizora_wasm_bg.wasm`, zero `tsc --noEmit` errors, clean `expo export --platform web`.

### Reference Schema & Platform Blueprints (`supabase/`, `docs/`)
- **Live PostgreSQL 17 Verified Migrations:**
  - [`0001_initial_schema.sql`](../supabase/migrations/0001_initial_schema.sql): Audited and fixed (`end >= start` zero-duration support, `rrule` allowed on cancelled unscheduled items matching core).
  - [`0002_sync_email_social.sql`](../supabase/migrations/0002_sync_email_social.sql): Additive DDL + RLS for CalDAV sync tokens, webhook secret hashes, read-only ICS `calendar_subscriptions`, `import_batches`/`item_provenance`, `inbound_email_addresses`/`inbound_email_drafts`, `hoshizora_profiles`, `friendships`, `calendar_members`, `member_calendar_settings`, `calendar_invites`, per-event `visibility` with `RESTRICTIVE` RLS, `calendar_busy_blocks()`, and guarded Realtime publication.
- **Documentation:** Added [`docs/BRAND.md`](./BRAND.md) (Hoshizora Universe design language), turned [`docs/DESKTOP.md`](./DESKTOP.md) into a step-by-step Round 2 build plan, audited [`docs/IOS.md`](./IOS.md) and [`docs/ANDROID.md`](./ANDROID.md), and extended [`docs/SYNC.md`](./SYNC.md) with Sections 8 (Provider Import & Sync Matrix), 9 (Email-to-Calendar), and 10 (Friends & Shared Calendars).

---

## 2. Recommended Next (Prioritized Backlog)

### High Priority (Pre-Desktop / Web UX)
1. **Wire `.ics` File Import UI in `apps/web`:** Expose a "Import `.ics`" button / drag-and-drop handler calling `WasmEngine.importIcs` via `CoreBridge`, displaying `IcsImportSummary` warnings and single-click Undo toast.
2. **Async `useTokizoraEngine` Hook:** Update `useTokizoraEngine` to `await` `AsyncCoreBridgeTransport` calls (with optimistic revision bumps) so `TauriCoreTransport` plugs in cleanly in Round 2.
3. **Resilient Projection on Legacy Corrupt Snapshots:** Skip/flag individual corrupt legacy `FloatingLocal` items inside `project_day` instead of failing the entire day projection.
4. **First-Class Occurrence Commands in Core:** Add `CancelOccurrence`, `ModifyOccurrence`, and `"this and following"` split commands in `tokizora-core` to replace web-side override synthesis in `occurrenceOps.ts`.

### Medium Priority (Core & Web Polish)
5. **Optional `originTz` on `FixedUtc` Recurring Masters:** Expand `FixedUtc` recurring masters without `TZID=` in their `originTz` so occurrence instants and `originalStartUtc` override keys remain invariant across `view_tz` switches.
6. **Per-Entry History Diffs & Pluralization:** Store affected-item diffs instead of full-list snapshots in `CommandHistory` for very large calendars, and properly pluralize Rust mutation labels (`"Shift 1 item"` vs `"Shift 2 items"`).
7. **NLP Grammar Extensions:** Support `noon`/`midnight`, spaced `2 pm`, `90 min`/`2 hrs`, explicit years (`Dec 18 2027`), and explicit warnings on impossible calendar dates (`2/30`).
8. **Offline Fonts & Zero-Flash Asazora Paint:** Self-host `Cormorant Garamond` / `Outfit` / `Noto Sans JP` in `apps/web/public/fonts/` with `font-display: swap`, add an inline pre-paint theme script in `index.html`, and add a service worker for offline PWA support.
9. **Modal Focus Trap & E2E Browser Smoke Tests:** Trap/restore keyboard focus in `QuickAddModal` and `ItemInspector`, add arrow-key card navigation, collapse narrow-screen TopBar secondary actions into an overflow menu, and run `wasm_node_test.mjs` + Playwright smoke tests in CI.

---

## 3. Deferred to Desktop (Round 2 — `docs/DESKTOP.md`)
- Scaffold `apps/desktop` (Tauri v2) linking `crates/tokizora-core` directly in-process via `EngineRequest` / `TokizoraEngine::dispatch_json` (zero WASM/FFI overhead).
- Implement `TauriCoreTransport` in `apps/web/src/bridge/` (`invoke('tokizora_*')`) backed by local `rusqlite` SQLite storage, host-owned clock (`now_ms`), and 5-second sync flush timer.
- Native OS integrations: global `Cmd+K` quick-capture shortcut, macOS menu bar agenda popover, native notifications, and OS keychain credential storage.

---

## 4. Deferred to Mobile & Cloud Sync (`docs/IOS.md`, `docs/ANDROID.md`, `docs/SYNC.md`)
- **iOS / iPadOS:** `crates/tokizora-uniffi` + `XCFramework` (`aarch64-apple-ios`, `aarch64-apple-ios-sim`), native SwiftUI shell, App Group shared SQLite container for zero-network scannable WidgetKit widgets, and two-way EventKit sidecar bridge.
- **Android:** `crates/tokizora-uniffi` + `cargo-ndk` JNI bindings (`arm64-v8a`, `x86_64`), Jetpack Compose shell, CalendarContract bridge, Jetpack Glance scannable widgets, and WorkManager sync.
- **Cloud Sync, Email & Social (`crates/tokizora-sync`):** Local SQLite outbox + 5-second debounce dispatcher, Google/Microsoft/CalDAV adapters, ICS feed poller (`calendar_subscriptions`), inbound email Edge Function (`inbound_email_drafts`), cross-account deduplication, privacy mirror loop guard (`x-tokizora-mirror-origin`), and Hoshizora friends/shared calendars over Supabase Realtime.
