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
  - [`20261222023615_initial_schema.sql`](../supabase/migrations/20261222023615_initial_schema.sql): Audited and fixed (`end >= start` zero-duration support, `rrule` allowed on cancelled unscheduled items matching core).
  - [`20261222023839_sync_email_social.sql`](../supabase/migrations/20261222023839_sync_email_social.sql): Additive DDL + RLS for CalDAV sync tokens, webhook secret hashes, read-only ICS `calendar_subscriptions`, `import_batches`/`item_provenance`, `inbound_email_addresses`/`inbound_email_drafts`, `hoshizora_profiles`, `friendships`, `calendar_members`, `member_calendar_settings`, `calendar_invites`, per-event `visibility` with `RESTRICTIVE` RLS, `calendar_busy_blocks()`, and guarded Realtime publication.
- **Documentation:** Added [`docs/BRAND.md`](./BRAND.md) (Hoshizora Universe design language), turned [`docs/DESKTOP.md`](./DESKTOP.md) into a step-by-step Round 2 build plan, audited [`docs/IOS.md`](./IOS.md) and [`docs/ANDROID.md`](./ANDROID.md), and extended [`docs/SYNC.md`](./SYNC.md) with Sections 8 (Provider Import & Sync Matrix), 9 (Email-to-Calendar), and 10 (Friends & Shared Calendars).

---

### Desktop Round 2 & r3 Features (`apps/desktop`, all layers)
- **Tauri v2 desktop host (`apps/desktop/src-tauri`):** links `tokizora-core` in-process, SQLite store (schema v2 with layers + engine prefs), persisted sync outbox with 5s debounce, `TauriCoreTransport` at parity with `WasmCoreTransport`, async `useTokizoraEngine`.
- **User-decided defaults:** local-only items never sync unless `syncLocalOnlyItems` is enabled; recurring `FixedUtc` series anchor to `originTz` unless set to "Fluid timezone" (`followCurrent`), with the global default stamped only on new series.
- **Shared calendars (local model + UI):** layers with owner/editor/viewer/free_busy roles, per-layer show-on-home / colour / mute, read-only enforcement, redacted "Busy" blocks, "Create shared calendar" flow (e.g. Japan Trip); invites are marked "Sync coming soon".
- **`.ics` import UI:** button + drag-and-drop, import summary with warnings and one-click Undo; Settings and Calendars sheets; pluralised "calendar"-worded undo labels.
- **Schema:** [`20261222023857_recurrence_tz_and_engine_prefs.sql`](../supabase/migrations/20261222023857_recurrence_tz_and_engine_prefs.sql) (recurrence anchoring + `user_engine_preferences`, PG17-verified with 0001/0002).
- **Damaged items:** an item whose dates, zone or rule can't be read is left out by itself (a changed day alone, a series whole) instead of failing the day; a notice at the start and Settings > Damaged items list it, with Delete.
- **Lighter undo:** each history step keeps only what it changed (`history.rs`), so 200 steps no longer mean 400 copies of the calendar.
- **Web data safety:** saved data that can't be loaded (corrupt, or written by a newer version) is copied verbatim to `tokizora.v1.snapshot.backup.<ms>` and the app starts empty with a coral recovery notice, never an empty calendar written over it; if the backup can't be written, the session stops persisting so the original stays intact.
- **Persistent sync queue:** `EngineSnapshot.pendingSync` carries the 5s debounce queue, so web keeps pending pushes across reloads (desktop keeps using its SQLite outbox).
- **Playwright e2e harness (`apps/web/e2e`, `npm run test:e2e`):** runs the exported build in the installed Chrome at desktop and phone sizes. Covers the shell, saved-data recovery, `.ics` import + Undo + idempotent re-import, Settings, Calendars / "Japan Trip" sharing, default-calendar protection, Esc stacking with focus, busy/read-only cards and the series fluid switch.
- **Fixes found by e2e:** switches, checkboxes, tabs and expanders now expose `aria-checked` / `aria-selected` / `aria-expanded` / `aria-busy` (RN-web 0.21 ignores `accessibilityState`); Escape is owned by one capture-phase listener so it always closes exactly the top sheet (RN-web dropped it while a sheet was fading in); the "Fluid timezone" switch now appears on occurrences and changes the whole series (it was unreachable for existing series).
- **Auto travel time ([`TRAVEL.md`](./TRAVEL.md), demo estimates only):** off-by-default, personal travel sidecar (settings, per-item plan, estimate) that overrides the projected travel buffer without touching the item; pure request planner with fingerprints and staleness tiers; undoable settings/plan changes; desktop SQLite `0003_travel.sql`; pluggable `TravelTimeProvider` with a deterministic `MockTravelProvider`; Settings, Inspector and grid badge UI. `free_busy` details never reach a provider request and travel never queues sync.
- **Drag to choose a time (web, Mac, iPhone, Android):** drag over empty time to open the new-item form with that start and end (rules in `SPEC.md`). The span math is `dragSpan` in `utils/dates.ts` and `GridScale.span` on both phones; keep the three in step.
- **Move, resize, repeats, "this and following" and search (web, Mac, iPhone, Android):** rules in `SPEC.md`. The core does the work (`series.rs`, `search.rs`: commands `editSeries`, `deleteFollowing`, and `saveItem`, `removeItem` and `nudgeItem` for one occurrence, requests `searchItems` and `adjustTime`). The drag math and the choice of scopes live in each host and must stay in step: `utils/eventDrag.ts` and `utils/seriesEdit.ts`, `GridScale` and `SeriesScope.choices` on both phones.
- **`.ics` export, Find a time, trip plans, Duplicate (web, Mac, iPhone, Android):** rules in `SPEC.md`; all of the logic is in the core (`ics_export.rs`, `find_time.rs`, `trip.rs`). The phones also gained a Calendars page: import, and making, renaming and coloring calendars. Every app can move an item to another calendar, except repeating ones (their changed days would stay behind).
- **Quick Add in plain words:** repeats, spans of days, `noon`, `2 hours`, years, and warnings for impossible dates; grammar in `SPEC.md`.
- **Alert for each event (Mac, iPhone, Android):** its own notice, up to a week, or none; rules in `SPEC.md`.
- **"Running late" on phone alerts** (15 or 30 minutes, with the app closed) and an **agenda widget** on both phones; see `IOS.md` and `ANDROID.md`.
- **Month view (all apps)** in place of the rolling four weeks, and a **Month widget** on both phones.
- **Automatic travel time on the phones**, with the same demo estimates as the Mac and the web.
- **The phone's own calendars** shown in Tokizora on both phones, read-only; see `IOS.md` and `ANDROID.md`.
- **Mac:** opens at login if asked to, and alerts have a "Running late" button; see `DESKTOP.md` section 7.
- **Web:** works offline after the first visit, with its Latin fonts included (Japanese text uses the device's font), and the top bar takes two rows on a phone.
- **Places in Quick Add:** grammar in `SPEC.md`.
- **Web form keeps overnight events:** saving an event that ended after midnight used to cut it to one hour; its length is now kept and the End label shows `(+1d)`.
- **Choice chips:** only the selected chip in a group is highlighted (Settings, sharing roles, calendar picker).
- **CI** (`.github/workflows/ci.yml`): core tests, clippy, the WASM engine both as committed and as built, and the web typecheck, tests and build on every push.
- **Tests:** 242 Rust workspace, 32 desktop, 292 web (vitest), 51 e2e specs x 2 viewports; clippy clean in both Rust workspaces.

### Feature Plan, Sections 1 and 2 (`FEATURE_PLAN.md`)
Rules in `SPEC.md`, "Later Features".
- **1.1 Backup and restore** (all apps), 2026-12-13.
- **1.2 Week start and clock** (all apps), 2026-12-13.
- **1.3 Public holidays** (all apps), 2026-12-13.
- **1.4 First-run setup** (all apps), 2026-12-13.
- **2.1 Free times as text** (all apps), 2026-12-14.
- **2.2 Alert per calendar** (all apps), 2026-12-14.
- **2.3 Countdowns** (all apps), 2026-12-14.
- **2.4 Busy shading** (all apps), 2026-12-14.
- **2.5 Phone shortcuts** (iPhone, Android), 2026-12-14.
- **2.6 Templates** (all apps), 2026-12-14.
- **2.7 Week and Agenda on phones** (iPhone, Android), 2026-12-14.
- **2.8 Scan a flyer** (iPhone), 2026-12-14.
- **2.9 Moon and sun** (all apps), 2026-12-14.
- **2.10 Travel times by Apple Maps** (iPhone), 2026-12-14.

### Second Feature List (`FEATURE_PLAN_2.md`)
Rules in `SPEC.md`, "Later Features".
- **1 Golden hour, blue hour, twilight** (all apps), 2026-12-14.
- **2 Dynamic sky** (all apps), 2026-12-14.
- **3 All-day drawer** (all apps), 2026-12-14.
- **4 Tentative** (all apps), 2026-12-14.
- **5 Soften repeating events** (all apps), 2026-12-14.
- **6 Running late, gently** (all apps), 2026-12-14.
- **7 After it is done, and counted years** (all apps), 2026-12-14.
- **8 This week and this month** (all apps), 2026-12-14.
- **9 Alarm-style alerts** (all apps), 2026-12-14.
- **10 Trips with stays and journeys** (all apps), 2026-12-14.
- **11 Day notes** (all apps), 2026-12-14.
- **12 When did I last…?** (all apps), 2026-12-14.
- **13 Year view** (all apps), 2026-12-14.
- **14 Duplicate to another day** (all apps), 2026-12-14.
- **15 Trash** (all apps), 2026-12-14.
- **16 Insights** (all apps), 2026-12-14.
- **17 Copies shown once** (all apps), 2026-12-14.

---

## 2. Recommended Next (Prioritized Backlog)

New features are planned in [`FEATURE_PLAN.md`](./FEATURE_PLAN.md); this list holds engineering follow-ups.

### High Priority
1. **Extend e2e coverage:** Asazora visual snapshots, and the desktop build through `tauri-driver`. (`.ics` drag-and-drop, Quick Add phrases, Running late, the TBD drawer and keyboard-only use are covered.)
2. **Damaged items on the phones:** the core leaves out single items with unreadable dates and lists them (`listUnreadable`); the web and Mac show them in Settings, the iPhone and Android apps only leave them out so far.

3. **Live travel provider:** Google Routes behind a server function (web) and the Tauri process with a keychain key (desktop), per TRAVEL.md section 6. Needs the network scope opened, an API key and a billing decision.

### Medium Priority
4. **Undo and the sync queue:** undoing a preference change does not recreate a pending entry dropped at flush while it was off (minor).
5. **NLP grammar extensions:** the list is done; what is left is other languages.
6. **Zero-flash paint:** inline pre-paint theme script. (Offline use and own fonts are done.)
7. **Keyboard use:** add modal focus traps and arrow-key card navigation.
7a. **±15 min buttons on web cards:** they show while the mouse is over a card, but moving the mouse onto them ends the card's hover (the Pressable's own hover) and hides them, so a mouse cannot press them. Tracking hover with pointer enter/leave on the whole card fixes that, but on a 30-minute card the buttons then cover its middle and a click meant to open it nudges it instead; the buttons need a place that leaves room to open the card. `one-occurrence.e2e.ts` presses them from the page for now.
8. **CI:** on macOS, `test:ios`. (The core, the WASM engine, the web app, the desktop Rust workspace and the browser tests run on every push.)
9. **Travel follow-ups:** per-occurrence estimates and staleness for repeating events (one estimate covers the whole series today), mark an estimate stale when the event loses its location, decide whether hidden calendars can be an Auto origin, a compact travel label at 375px, and `radio` semantics for chip groups.

---

## 3. Desktop Follow-ups (`docs/DESKTOP.md`)
- **macOS (Apple silicon): launch-verified** 2026-12-12 with `tauri build --bundles app`: v1 database upgraded to v3, Quick Add, edit, auto travel, Undo/Redo shortcuts, both themes, and data surviving a restart. Still to verify: `.ics` drag-and-drop in the native window, `tauri dev`, the `.dmg` installer, Windows and Linux.
- **Desktop extras: done** 2026-12-12 and checked in the running macOS app: Mac menu bar (calendar/text Undo), menu-bar agenda, system-wide Quick Add (`⌥⌘K`), event alerts. See DESKTOP.md section 7. Not yet seen: an alert banner on screen (macOS received the alert on time, but notification permission was still unanswered), and all of it on Windows and Linux.
- Still to build: opening `.ics` files on Windows and Linux (works on the Mac), OS keychain for future provider tokens, auto-update.
- Packaging, signing and notarization per DESKTOP.md section 8.

---

## 4. Deferred to Mobile & Cloud Sync (`docs/IOS.md`, `docs/ANDROID.md`, `docs/SYNC.md`)
- **iOS: first version done** 2026-12-12 (`apps/ios`, see IOS.md): Day, Month, To do, Quick Add, editor, undo/redo, running late, both themes, large text, brand fonts; checked in the iPhone 17 Pro simulator only (no iPhone available; a real-device check needs a tester, e.g. through TestFlight, before any release). Event alerts (same shared rules as the Mac) added the same day and seen arriving with the app closed. Month widget, EventKit (reading) and auto travel added 2026-12-13. iPad layouts added 2026-12-22 (iPad simulator only). Next: sharing calendars.
- **Android: first version done** 2026-12-12 (`apps/android`, see ANDROID.md): the same screens and features as the iPhone app, including event alerts, checked in a Pixel 6a emulator only. Month widget, CalendarContract (reading) and auto travel added 2026-12-13. Release signing for Play added 2026-12-15. Tablet layouts added 2026-12-22 (drawn at tablet sizes in tests only). Next: a physical phone and tablet through internal testing, sharing calendars.
- **Cloud Sync, Email & Social (`crates/tokizora-sync`):** Local SQLite outbox + 5-second debounce dispatcher, Google/Microsoft/CalDAV adapters, ICS feed poller (`calendar_subscriptions`), inbound email Edge Function (`inbound_email_drafts`), cross-account deduplication, privacy mirror loop guard (`x-tokizora-mirror-origin`), and Hoshizora friends/shared calendars over Supabase Realtime.
