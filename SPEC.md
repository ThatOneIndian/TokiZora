# Tokizora Calendar — Master Architecture & Implementation Spec

## 1. Target Multi-Platform Architecture

| Layer / Platform | Tech Stack | Status |
| :--- | :--- | :--- |
| **Shared Engine** | **Rust** (`crates/tokizora-core`, `jiff`, `serde`) | **Built** |
| **Web Bridge** | **Rust → WASM** (`crates/tokizora-wasm`, `wasm-bindgen`) | **Built** |
| **Phone Bridge** | **Rust → Swift and Kotlin** (`crates/tokizora-uniffi`, UniFFI; JSON requests) | **Built** |
| **Website** (`tokizora.hoshizora.app`) | **React Native (Expo Web / `react-native-web`)** | **Built** (`apps/web`) |
| **Desktop App** (macOS/Win/Linux) | **Tauri v2**, the core in-process, local SQLite, the `apps/web` UI | **Built**, checked on macOS only (`apps/desktop`, `docs/DESKTOP.md`) |
| **iPhone App** | **Native Swift + SwiftUI** + WidgetKit + EventKit (reading) | **Built**, local only, checked in the simulator (`apps/ios`, `docs/IOS.md`) |
| **Android App** | **Native Kotlin + Jetpack Compose** + RemoteViews widgets + CalendarContract (reading) | **Built**, local only, checked in the emulator (`apps/android`, `docs/ANDROID.md`) |
| **iPad and Android tablet layouts** | The same two apps | First version (`docs/IOS.md`, `docs/ANDROID.md`) |
| **Sync & Cloud Backend** | **Rust (`tokizora-sync`)** + Supabase + Google/MS/CalDAV | **Document in `docs/SYNC.md` + SQL schema only** |

---

## 2. Repository Layout

```text
tokizora/
├── CLAUDE.md                          # Rules for every agent (AGENTS.md points here)
├── SPEC.md
├── Cargo.toml                         # Rust workspace: the three crates below
├── package.json                       # Root scripts (build:wasm, build:ios-core, build:android-core, test:*)
├── .github/workflows/ci.yml           # Rust, WASM and web checks on every push
├── scripts/                           # build-wasm.mjs, build-ios.sh, build-android.sh
├── crates/
│   ├── tokizora-core/                 # Pure Rust, #![forbid(unsafe_code)], zero I/O
│   │   ├── src/
│   │   │   ├── lib.rs                 # Public facade
│   │   │   ├── api.rs                 # EngineRequest / response: what every host sends
│   │   │   ├── engine.rs              # Stateful TokizoraEngine: items, layers, history, pending sync queue
│   │   │   ├── model.rs               # CalendarItem, ItemKind, TimeMode, Buffers, layers, preferences
│   │   │   ├── commands.rs            # Command enum, CommandHistory (Undo/Redo), BulkShift, Batch
│   │   │   ├── time.rs                # jiff FixedUtc vs FloatingLocal projection + quiet hours
│   │   │   ├── recurrence.rs          # Viewport-bounded RFC 5545 RRULE expansion + overrides
│   │   │   ├── series.rs              # Editing one, following or all occurrences
│   │   │   ├── layout.rs              # Overlap collision packing including attached buffer spans
│   │   │   ├── nlp.rs                 # Deterministic quick-add parser + live highlight tokens
│   │   │   ├── search.rs              # Item search
│   │   │   ├── find_time.rs           # Free times, in one or two zones
│   │   │   ├── alerts.rs              # When each event's alert is due
│   │   │   ├── trip.rs                # Day-by-day trip plans
│   │   │   ├── travel.rs              # Automatic travel: planner, estimates, demo minutes
│   │   │   ├── ics.rs                 # .ics import
│   │   │   └── ics_export.rs          # .ics export with Tokizora's extras
│   │   └── tests/                     # Integration and adversarial tests
│   ├── tokizora-wasm/                 # wasm-bindgen adapter + Node test of the built engine
│   └── tokizora-uniffi/               # UniFFI adapter for Swift and Kotlin
├── apps/
│   ├── web/                           # Expo Web + TypeScript; also the Mac app's UI
│   │   ├── src/
│   │   │   ├── bridge/                # CoreBridge, transports (WASM, Tauri), persistence
│   │   │   ├── desktop/               # What only the desktop app shows
│   │   │   ├── theme/                 # Yozora (dark) + Asazora (light) tokens & typography
│   │   │   ├── components/            # TopBar, TimeGrid, MonthGrid, EventCard, ItemInspector, QuickAddModal, sheets
│   │   │   ├── utils/, hooks/, travel/ # Pure helpers, the engine hook, travel estimates
│   │   │   ├── __tests__/             # Vitest, against the built engine
│   │   │   ├── wasm/                  # Built engine (npm run build:wasm)
│   │   │   └── data/defaults.ts       # Default zones and today's date
│   │   └── e2e/                       # Playwright
│   ├── desktop/src-tauri/             # Tauri host: SQLite store, IPC commands, alerts, menu bar, login item
│   ├── ios/
│   │   ├── Tokizora/                  # SwiftUI app (Model/, Views/)
│   │   ├── TokizoraWidget/            # Agenda and Month widgets
│   │   ├── Shared/                    # Theme, fonts and the files both of them read
│   │   ├── TokizoraCoreKit/           # Swift package around the Rust library: Engine.swift, Models.swift
│   │   └── TokizoraTests/, TokizoraUITests/
│   └── android/app/src/
│       ├── main/kotlin/app/hoshizora/tokizora/   # core/ (engine, models), model/ (store, alerts, widgets), ui/
│       └── test/, androidTest/
├── supabase/migrations/               # Reference Postgres DDL + RLS (0001-0003), not wired up
└── docs/                              # DESKTOP, IOS, ANDROID, SYNC, TRAVEL, BRAND, ROADMAP, FEATURE_PLAN
```

---

## 3. Rust Core Specification (`crates/tokizora-core`)

### Core Domain Types (`model.rs`)
All public types derive `Debug, Clone, PartialEq, Serialize, Deserialize` with `#[serde(rename_all = "camelCase")]` for clean JS/Swift/Kotlin ergonomics.

- `ItemKind`: `Context | Event | Task | TbdDraft`
- `TimeMode`:
  - `FixedUtc { start_utc: String, end_utc: String }` — RFC 3339 UTC strings parsed via `jiff::Timestamp`.
  - `FloatingLocal { start_local: String, end_local: String, origin_tz: Option<String> }` — Strict `YYYY-MM-DDTHH:mm:ss` (no offset) parsed via `jiff::civil::DateTime`.
  - `AllDay { start_date: String, end_date: String }` — `YYYY-MM-DD` (inclusive or half-open—document consistently).
  - `Unscheduled` — For backlog tasks and `TbdDraft` items.
- `Buffers`: `{ prep_min: u16, travel_min: u16, recovery_min: u16 }`
- `ChecklistItem`: `{ id: String, label: String, done: bool }`
- `CalendarItem`:
  - `id`, `calendar_id`, `external_id: Option<String>`, `ical_uid: Option<String>`
  - `kind: ItemKind`, `title`, `notes`, `location`
  - `time_mode: TimeMode`, `buffers: Buffers`
  - `rrule: Option<String>`, `recurrence_master_id: Option<String>`, `original_start_utc: Option<String>`
  - `is_completed: bool`, `checklist: Vec<ChecklistItem>`
  - `alert_lead_min: Option<i32>`: minutes of notice before prep and travel begin; none = the app's setting, negative = no alert
  - `color_hex: Option<String>`, `sync_state: SyncState`

### Dual-Time Projection (`time.rs`)
- Function: `project_day_items(items: &[CalendarItem], date: CivilDate, view_tz: &str, quiet_hours: QuietHoursConfig) -> ProjectedDay`
- Rules:
  - `FixedUtc`: Convert `Timestamp` into `jiff::tz::TimeZone::get(view_tz)`. Switching `America/Los_Angeles` → `Asia/Tokyo` shifts the block's rendered date/hour accordingly.
  - `FloatingLocal`: Interpret `civil::DateTime` directly as wall-clock time in `view_tz`. Switching `America/Los_Angeles` → `Asia/Tokyo` keeps a `19:00` dinner pinned at `19:00`.
  - **Quiet Hours Mapping:** Default quiet range `00:00–06:00` (360 min). If collapsed and no items fall inside it (or user keeps it collapsed), map `00:00–06:00` into a single `28px` horizon seam (`✦ 6 quiet hours`) and start linear hour-pixel coordinates cleanly at `06:00`.

### Collision Layout with Attached Buffers (`layout.rs`)
- For each projected `Event`/`Task` on a day:
  - Effective top minute = `start_min - (prep_min + travel_min)` (clamped at `0`).
  - Effective bottom minute = `end_min + recovery_min` (clamped at `1440`).
- Pack overlapping items into non-overlapping columns (`column_index`, `column_count`) using the **effective span (including buffers)** so a commute wing never collides invisibly with an earlier meeting.
- Return exact normalized coordinates for the core card AND separate top/bottom buffer wings (`prep_wing`, `travel_wing`, `recovery_wing`).

### Deterministic NLP Quick-Add (`nlp.rs`)
- Function: `parse_quick_add(input: &str, reference_local: &str, view_tz: &str) -> ParsedQuickAdd`
- Returns:
  - `draft: CalendarItem` (ready to commit)
  - `tokens: Vec<ParsedToken>` (for rendering live colored chips in the `Cmd+K` UI)
- Grammar support:
  - **Dates:** `today`, `tonight` (19:00 unless a time is given), `tomorrow`, `mon`–`sun`, `next mon`, `in 3 days`, `Dec 18`, `18 Dec`, `12/18`, with an optional year (`Dec 18 2027`, `12/18/27`). Spans: `Dec 14-18`, `Dec 28 to Jan 3`, `tomorrow until Fri`, `all day`.
  - **Times & Durations:** `2pm`, `2 pm`, `14:30`, `noon`, `midnight` (the end of that day), `2pm-3:30pm`, `2 to 3pm`, `in 20 min`, `90m`, `90 min`, `1.5h`, `2 hours`, `1 hr 30 min`.
  - **Repeats:** `every day`, `every weekday`, `every Tue, Thu`, `every other week`, `every 3 days`; `daily`/`weekly`/`monthly` after the title; `until Apr 30` ends them.
  - **Warnings:** impossible dates and times (`2/30`, `25:00`) stay in the title and are pointed out; so is a time that has already passed today.
  - **Buffers:** `+25m drive`, `+30m travel`, `+15m prep`, `-15m recovery` (trailing).
  - **Places:** `@ Blue Bottle`, or `at Studio 4`, `at the Museum of Modern Art` after a title. `at` takes only names and the numbers after them, so "Meet at the station" stays a title.
  - **Time Mode:** `floating` or `local` → `FloatingLocal`; default → `FixedUtc`.
  - **Kind:** prefix/keyword `tbd`/`draft` → `TbdDraft`; `task`/`todo` → `Task`; `trip:`/`context:` → `Context`.
- Required test case: `"Dentist Thu 2pm 1h +25m drive floating"` → title `"Dentist"`, `Event`, `FloatingLocal`, 60 min duration, `travel_min: 25`.

### Command Stack, Bulk Shift & Sync Grace Hook (`commands.rs` & `engine.rs`)
- `Command`: `CreateItem`, `UpdateItem`, `DeleteItem`, `ScheduleItem` (promote `TbdDraft`/`Task` onto grid), `BulkShift { item_ids, delta_min }`.
- `TokizoraEngine`:
  - `apply(cmd) -> EngineMutationResult` (returns `undo_label`, `affected_ids`, `pending_sync_deadline_ms` set to `now + 5000`).
  - `undo() -> Option<EngineMutationResult>` (restores exact prior snapshot; cancels any un-flushed pending sync jobs for those items).
  - `redo() -> Option<EngineMutationResult>`.
  - `bulk_shift_remaining(date, after_minute, delta_min, view_tz)`: finds all non-completed `Event`/`Task` items starting at or after `after_minute` on `date` and executes a single atomic `BulkShift` command.

### Required Rust Unit Tests (`cargo test --workspace`)
1. **Timezone Switch Test:** A `FixedUtc` call + a `FloatingLocal` 19:00 Tokyo dinner viewed in `America/Los_Angeles` vs `Asia/Tokyo`—assert `FixedUtc` shifts by exact offset while `FloatingLocal` remains at `19:00`.
2. **DST Transition Test:** Verify US spring-forward / fall-back dates project accurately with `jiff`.
3. **Buffer Collision Test:** Event A ends at 14:00 with 15m recovery; Event B starts at 14:30 with 30m travel (effective start 14:00) → assert overlap/adjacency handled accurately and no overlap false-positives when buffers don't collide.
4. **RRULE Window Test:** Weekly repeating event expanded only inside a 14-day window with one cancelled instance and one time-shifted override instance.
5. **NLP Parser Test:** Multiple inputs including `"Dentist Thu 2pm 1h +25m drive floating"`, `"tbd Dinner with Sam next week"`, `"task Finish lab report 45m tomorrow 10am"`.
6. **Bulk Shift + Undo Test:** Shift 3 afternoon events by +30m (mixing `FixedUtc` and `FloatingLocal`), verify new times, call `undo()`, verify byte-identical original state and cancelled pending-sync entry.

---

## 4. Visual Identity & React Native Web UI (`apps/web`)

### Hoshizora Suite Theme Tokens (`apps/web/src/theme/tokens.ts`)
- **Yozora (Default Dark):**
  - `sky: '#0B0C1A'`, `surface: '#101224'`, `elevated: '#171A33'`, `glass: 'rgba(21, 24, 48, 0.72)'`
  - `border: 'rgba(255, 255, 255, 0.08)'`, `borderHover: 'rgba(232, 200, 122, 0.32)'`
  - `textPrimary: '#F3F4FA'`, `textSecondary: '#9CA3C4'`, `textMuted: '#5B6282'`
  - `gold: '#E8C87A'`, `blue: '#7C9EF8'`, `teal: '#64D2C5'`, `rose: '#E684A7'`, `coral: '#F07178'`
- **Asazora (Optional Light):**
  - `sky: '#F6F5F0'`, `surface: '#EFEDE6'`, `elevated: '#FFFFFF'`, `glass: 'rgba(255, 255, 255, 0.85)'`
  - `textPrimary: '#14162B'`, `textSecondary: '#525874'`, `textMuted: '#8A90AB'`
  - `gold: '#B58B2E'`, `blue: '#4A6FE0'`, `teal: '#1E8F85'`, `rose: '#C7537F'`, `coral: '#D94B54'`
- **Tokizora Icon SVG (`TokizoraIcon.tsx`):** `#0B0C1A` rounded square, `#E8C87A` calendar frame with solid top bar + two top pill binding cutouts, `#151830` interior with 3 staggered horizontal bars (slate `#686C8E`, periwinkle `#7C9EF8`, gold `#E8C87A`), and a pure white 4-pointed `✦` sparkle at the upper-right corner.

### Required Phase 1 UI Features
1. **TopBar:** Month/Year in `Cormorant Garamond`, `TokizoraIcon` + `時空`, View switcher (`Day` | `Week` | `Month`), **Time-Zone Preview Selector** (`America/Los_Angeles`, `Asia/Tokyo`, `America/New_York`, `UTC`), subtle Sync Status pill (`Local-first · Ready`), and `Yozora / Asazora` toggle.
2. **Layered Day/Week Grid:**
   - Top **Context Ribbons** (`#E8C87A` frosted pills for multi-day trips/sprints).
   - Collapsible **Quiet Hours Seam** (`✦ 6 quiet hours`).
   - **Event Cards** with solid `3px` left accent bar (periwinkle for `FixedUtc`, teal for `FloatingLocal` with subtle `LOCAL` badge, rose for personal) + flush diagonally hatched **Buffer Wings** above/below.
   - Gold `1.5px` **Current-Time Horizon** with `✦` gutter anchor.
   - Interactive time adjustment (click-to-inspect/move/resize or quick +/-15m nudge controls + click empty slot to create).
   - **Drag to choose a time:** dragging over empty time, up or down, highlights it in quarter hours with its times and opens the new-item form with that start and end. A mouse drags at once; a finger holds first, so swiping still scrolls. Near the top or bottom edge the day scrolls; folded quiet hours stop the drag; Escape cancels. The iPhone and Android day views do the same.
   - **Drag to move or resize:** dragging an event moves it (in Week view also to another day); dragging its lower edge changes when it ends. It snaps to quarter hours, but within 8 minutes of where it started it keeps its exact time. A finger holds first and uses the lower part of a tall card to resize. Folded quiet hours stop the drag. On phones, change the day in the form.
   - **Repeating items:** changing, moving or deleting one occurrence asks "Only this one", "This and following" or "All of them". The question leaves out choices that make no sense (a new repeat rule cannot apply to one), and is skipped when only "Done" changed. Moving all of a series with set weekdays to another day is refused with an explanation.
   - **Search:** `/` on web, ⌘F on the Mac, the magnifying glass everywhere. Finds titles, places, notes and checklists; shows upcoming, then undated, then earlier items, with one result per series at its next date.
   - **Trips:** a context item covering several days opens as a plan (request `tripPlan`): one section per day with what is on it, how many days are still empty, and an Add button per day. "Edit" leads to the form.
   - **Find a time:** lists open gaps of a chosen length between two dates and hours, optionally also within hours in a second zone, counting prep and travel around events (`find_time.rs`, request `findTime`). Picking one opens the new-item form.
   - **Alert for one event (Mac, iPhone, Android):** Automatic (the app's setting), None, On time, or 5 minutes to 1 week early, counted from when prep and travel begin. With more than an hour's notice the text says "Allow 20 min travel" instead of "Time to leave soon", and names the day if it is another one. The web app shows no alerts, so it has no choice, but keeps the value. It is saved in and read from our own `.ics` files.
   - **Duplicate:** in the form of any item; opens a copy, with what is typed so far, as a new item. The copy does not repeat and is not tied to the series, file or account of the first (request `duplicateItem`).
   - **Automatic travel time (all apps):** opt in under Settings, then per event; see `docs/TRAVEL.md`. Times are demo estimates until a map provider is connected.
   - **The phone's own calendars (iPhone, Android):** off until turned on under Calendars, when the phone asks for access. Events of the phone's calendar app, Google and iCloud ones included, show next to Tokizora's from a year ago to two years ahead, with a switch per calendar. They are read-only, never saved, exported or alerted about, and a tap opens them in the phone's own calendar (request `setDeviceCalendars`).
   - **`.ics` export:** all calendars, one calendar or one event as a file (`ics_export.rs`), which Tokizora and other calendars can read back.
3. **Month View:** One month in whole weeks, Monday first, with days of the neighbouring months dimmed. **Scannable event title pills** (no mystery dots), context ribbons and floating/fixed color coding; a busy day ends in `+N`. A tap on a day opens it. Saved preferences from before it existed (`rolling4w`) open the month.
4. **Collapsible TBD & Tasks Drawer:** Right-hand glass drawer showing dashed-border `TbdDraft` items and checkable `Task` items with one-click or drag-to-schedule onto the grid.
5. **`Cmd/Ctrl+K` Quick-Add Modal:** Live calls `tokizora-wasm`'s `parse_quick_add` on every keystroke, rendering parsed badges (time, duration, buffer, `Floating` vs `Fixed`) before hitting Enter.
6. **"Running Late" Bulk Shift + Undo Toast:** Quick toolbar action (`+15m` / `+30m` / `+60m` remaining today) that triggers Rust `bulk_shift_remaining`, popping a glass Undo toast (`Cmd/Ctrl+Z`) with an animated **5-second sync grace countdown bar**.
7. **Local Persistence:** Persist serialized engine state (`items` + preferences) to `localStorage` so edits survive page reload, starting empty on first run (the old demo calendar is a test fixture now, `src/__tests__/fixtures/demoSeed.ts`).

### Later Features
Rules shared by the apps; names in `code` are the core's.
- **Backup and restore (all apps).** One JSON file (`Tokizora 2026-12-13 1830.json`) with everything stored except app settings and sync state (`backup.rs`, requests `exportBackup`, `inspectBackup`, `restoreBackup`). A restore asks first, replaces the whole calendar, clears undo, and keeps what it replaced so it can be brought back. Damaged or newer files change nothing and say so. Phones copy weekly into a folder the user picks and keep 8; the Mac copies daily next to its database and keeps 14; the web reminds about once a month.
- **Week start and clock (all apps).** The week starts on Sunday, Monday or Saturday: the user's choice (`preferences.weekStart`), else the device's, which hosts send with `setDeviceLocale {hour12, weekStart}` and which is never stored. The same request picks 14:30 or 2:30 PM for every label the core makes. `projectMonth` returns the whole weeks of a month.
- **Public holidays (all apps).** Japan and the United States, worked out by rule for 2000 to 2099 (`holidays.rs`), off until switched on under Calendars. They are read-only all-day items (ids start with `holidays:`) with the Japanese name in `notes`; never stored, exported or counted.
- **First-run setup (all apps).** One sheet on a new install, "Make it yours": theme, week start, holidays and, where they exist, the phone's calendars and alerts. Skipping it changes nothing, and it never comes back.
- **Free times as text (all apps).** Find a time copies its results as lines for a chat, with a second zone when one is set (`share_times.rs`, request `formatSlots`).
- **Alert per calendar (all apps).** A calendar can have its own notice (`subscription.alertLeadMin`). The event's choice wins, then the calendar's, then the app's.
- **Countdowns (all apps).** `item.countdown` shows the days until it; trips have it unless it is turned off (`countdown.rs`, request `countdowns`). On phones also as a small widget that turns over at midnight, on iPhone on the lock screen too.
- **Busy shading (all apps).** Days carry `busyMin` and `busyLevel` 0 to 3 (from 1, 3 and 6 busy hours, buffers included, quiet hours not). Month shades them in soft gold; a setting turns it off.
- **Phone shortcuts (iPhone, Android).** iPhone: Siri and Shortcuts actions, a Control Center control, sharing text into Quick Add, ticking tasks in the widget. Android: a Quick Settings tile, shortcuts on the icon, sharing text. Quick Add opens filled in and nothing is added without a tap.
- **Templates (all apps).** Saved from an event's menu and kept with the calendar (`templates.rs`, commands `upsertTemplate`, `deleteTemplate`). `/name` in Quick Add fills in its title, length, calendar, buffers, alert, checklist and place; everything else typed wins.
- **Week and Agenda on phones (iPhone, Android).** Week shows three days upright and seven in landscape with the same dragging as Day; Agenda is a list by day from today on.
- **Scan a flyer (iPhone).** A photo's text is read on the device and turned into drafts to review (`nlp/find_events.rs`, request `findEventsInText`; English and Japanese). Not on Android yet: it would need ML Kit, a new dependency.
- **Moon and sun (all apps).** For a chosen city, worked out on the device (`sky.rs`, requests `listCities` and `sky`, preference `skyCity`). Day shows the moon, sunrise and sunset; Month the four principal phases. Off until a city is chosen; no location permission.
- **Travel times by Apple Maps (iPhone).** Optional provider `apple_mapkit` behind the same contract as the demo one (TRAVEL.md). Off until turned on, with a line saying that addresses go to Apple.
- **Golden hour, blue hour, twilight (all apps).** `SkyDay.bands`: golden from 6 degrees above the horizon to 4 below (or to the horizon, by preference), blue from 4 to 6 below, astronomical twilight from 12 to 18 below.
- **Dynamic sky (all apps).** A third theme choice: the timeline's background goes from Yozora to Asazora and back with the sun's height (request `skyLight`).
- **All-day drawer (all apps).** Two or three all-day items show, the rest behind `+N more`. Stays and longer items come first.
- **Tentative (all apps).** `item.isTentative`: dashed, softer, with a `?`. It holds its time and counts for conflicts. Quick Add knows the word; `.ics` files keep it as `STATUS:TENTATIVE`.
- **Soften repeating events (all apps).** A setting, off at first, that lowers the contrast of repeating items so that one-off plans stand out.
- **Running late, gently (all apps).** `runLate` moves the day's flexible plans one after another and stops before the first that would run into a fixed plan or the getting ready for it (`run_late.rs`). Tasks can move unless told otherwise, events only when `isFlexible` is set. One undo step and one line that says what moved.
- **After it is done, and counted years (all apps).** `repeatAfterDays` brings a task back some days after it was ticked off, with the same time of day or in the same kind of week or month; unticking takes it away again. `startYear` gives `displayTitle` such as "Mom's 60th Birthday".
- **This week and this month (all apps).** Unscheduled items can be meant for a week or month (`bucket`, command `setBucket`, request `taskBuckets`). What was not done moves on to the current one.
- **Alarm-style alerts (all apps).** `isUrgent` rings until it is snoozed or dismissed, for five minutes at most; how loud depends on what each system allows (see the platform guides).
- **Trips with stays and journeys (all apps).** Items are put on a trip with `tripId`. A stay (`tripRole: lodging`) is at the top of each of its days and takes no hours; a journey (`transit`, two `zones`) shows `10:30 PST → 15:20 JST (+1)`. `tripText` writes the plan as text or Markdown, without notes.
- **Day notes (all apps).** Short lines about a day (`day_notes.rs`, commands `upsertDayNote`, `deleteDayNote`) that take no time and no room among the all-day items.
- **When did I last…? (all apps).** Search puts the last time first, "4 months ago · Aug 12", then what is coming up (`life_log.rs`, request `searchLog`). It covers events, finished tasks and day notes.
- **Year view (all apps).** Twelve months shaded by busyness, with bars for trips and longer plans, holidays and titled dates (`year.rs`, request `projectYear`).
- **Duplicate to another day (all apps).** `duplicateTo` copies an item to a date, at its own time of day or a given one.
- **Trash (all apps).** Deleted items, series, single days of a series, calendars and day notes are kept for 30 days (`trash.rs`, requests `listTrash`, `purgeTrash`, command `restoreFromTrash`). Restoring can be undone; emptying cannot.
- **Insights (all apps).** A page that is off at first: planned time per day and per calendar, travel and finished tasks for a week or month, beside the one before (`insights.rs`). Worked out on the device.
- **Copies shown once (all apps).** The same event in several calendars (same invitation id and start, or same title and times) is drawn once, from the user's own calendar first, and names the others (`copies.rs`, `item.copies`). Nothing stored changes; a preference shows every copy.

---

## 5. Platform Documents (`docs/`)

The original brief for each guide. The desktop and phone apps are built since; their guides say what exists. Sync is still documentation only.

1. **`docs/DESKTOP.md` (Rust Desktop App):**
   - Recommended Tauri v2 architecture linking `crates/tokizora-core` directly (zero WASM/FFI overhead) + `rusqlite` local SQLite storage + native OS features (global `Cmd+K` capture shortcut, macOS menu bar agenda popover, native notifications).
   - Alternative note on pure Rust GUI (`GPUI`/`Slint`/`Iced`) if ever decoupling from web UI.
2. **`docs/IOS.md` (Native Swift / SwiftUI):**
   - `crates/tokizora-uniffi` setup generating Swift bindings + `XCFramework` (`aarch64-apple-ios`, `aarch64-apple-ios-sim`).
   - App Group shared SQLite container so **WidgetKit** (scannable text month & agenda widgets) reads directly from local storage without network calls.
   - **EventKit** two-way bridge guidelines (preserving sidecar metadata without polluting Apple Calendar notes).
3. **`docs/ANDROID.md` (Native Kotlin / Jetpack Compose):**
   - `crates/tokizora-uniffi` + `cargo-ndk` JNI build pipeline (`arm64-v8a`, `x86_64`) generating idiomatic Kotlin bindings.
   - **CalendarContract** local sync bridge + **Jetpack Glance** scannable home-screen widgets + WorkManager background sync.
4. **`docs/SYNC.md` (Multi-Provider Sync & Privacy Mirroring):**
   - Full `crates/tokizora-sync` architecture: local SQLite outbox, 5-second command debounce flush, Sidecar Metadata pattern.
   - Google Calendar (`syncToken`, ETag, webhooks), Microsoft Graph (`deltaLink`), and CalDAV/iCloud adapters.
   - Cross-account deduplication (`ical_uid` + fuzzy title/time hash) and Privacy Mirroring (`x-tokizora-mirror-origin` extended property loop guard).
   - Reference to `supabase/migrations/20261222023615_initial_schema.sql` (include full DDL + RLS in that migration file).