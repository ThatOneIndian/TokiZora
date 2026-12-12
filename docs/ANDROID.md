# Tokizora (`時空`) — Native Android Blueprint (`docs/ANDROID.md`)

> **Status:** Blueprint only. Do not scaffold `apps/android` until the owning work item starts. `crates/tokizora-uniffi` now exists (built for iOS) and passes JSON through `dispatchJson`; where this page shows typed records or methods, follow [IOS.md](./IOS.md) section 1 instead.
> Visual rules: [BRAND.md](./BRAND.md). Wire contracts mirror `crates/tokizora-wasm/src/lib.rs` (`WasmEngine`) via the shared `TokizoraFfiEngine` defined in [IOS.md](./IOS.md) section 1 (including its wall-clock rule: `nowMs` defaults to real epoch milliseconds, never `0`).

## 1. `crates/tokizora-uniffi` + `cargo-ndk` JNI Pipeline

Android shares the exact same `crates/tokizora-uniffi` crate defined in [IOS.md](./IOS.md), compiled into native `.so` shared libraries (`libtokizora_uniffi.so`) and idiomatic Kotlin bindings with coroutine-friendly wrappers.

### Targets & Build Script (`scripts/build-android.sh`)
- `aarch64-linux-android` → `arm64-v8a` (all modern physical Android devices)
- `x86_64-linux-android` → `x86_64` (Android Studio desktop emulators)
- Optional `armv7-linux-androideabi` → `armeabi-v7a` if supporting legacy 32-bit hardware.

```bash
#!/usr/bin/env bash
set -euo pipefail

CRATE="tokizora-uniffi"
JNI_LIBS="apps/android/app/src/main/jniLibs"
KOTLIN_OUT="apps/android/core-bridge/src/main/kotlin"

cargo ndk \
  -t arm64-v8a \
  -t x86_64 \
  -o "$JNI_LIBS" \
  build --release -p "$CRATE"

cargo run -p tokizora-uniffi --features bindgen --bin uniffi-bindgen -- generate \
  "$JNI_LIBS/arm64-v8a/libtokizora_uniffi.so" \
  --language kotlin \
  --out-dir "$KOTLIN_OUT"
```

### Kotlin Coroutine & State Repository Wrapper
UniFFI exports `TokizoraFfiEngine` (mirroring `WasmEngine` and `FfiCoreError`, which maps the 10 `tokizora_core::CoreError` variants—`InvalidTimeZone`, `InvalidTimestamp`, `InvalidDateTime`, `InvalidDate`, `InvalidTimeRange`, `InvalidRecurrenceRule`, `ItemNotFound`, `InvalidCommand`, `ParseError`, `SerializationError`—plus the FFI-boundary `InvalidArgument` variant matching `tokizora-wasm`'s `'invalidArgument'`). Wrap it in a Hilt-injected `@Singleton` `TokizoraRepository`:
- Dispatches blocking Room/SQLite + `TokizoraFfiEngine` calls on `Dispatchers.IO` (or a dedicated single-writer `Mutex` for mutations).
- Exposes `StateFlow<ProjectedDay>` / `StateFlow<ProjectedRange>` and `StateFlow<List<CalendarItem>>` (unscheduled backlog) to Compose `ViewModel`s.
- Mirrors `CoreBridge.ts`'s `applyCommand`, `bulkShiftRemaining`, `undo`, `redo`, and `flushDueSync` semantics, scheduling a 5-second `SYNC_GRACE_WINDOW_MS` coroutine timer before enqueuing `WorkManager`.

---

## 2. Jetpack Compose UI & Hoshizora Design Tokens

Tokizora Android implements the Hoshizora Design System natively in **Jetpack Compose** (`Material3` base with custom `TokizoraTheme` `CompositionLocalProvider`)—supporting **Yozora** (default dark) and **Asazora** (light) dynamically:

```kotlin
// Mirrors apps/web/src/theme/tokens.ts (ThemeTokens) field for field. Alpha bytes: round(a * 255).
// Generate this file from tokens.ts in CI rather than editing by hand (see BRAND.md section 9).
data class TokizoraColors(
    val sky: Color, val surface: Color, val elevated: Color,
    val glass: Color, val glassStrong: Color,
    val border: Color, val borderHover: Color,
    val gridLine: Color, val gridHalfLine: Color,
    val textPrimary: Color, val textSecondary: Color, val textMuted: Color,
    val gold: Color,  val goldSoft: Color,   // Primary accent, Today, current-time horizon + ✦, context ribbons
    val blue: Color,  val blueSoft: Color,   // FixedUtc / synced work meetings
    val teal: Color,  val tealSoft: Color,   // FloatingLocal / travel events
    val rose: Color,  val roseSoft: Color,   // Personal / milestones
    val coral: Color, val coralSoft: Color,  // Conflicts / sync warnings
)

val YozoraColors = TokizoraColors(
    sky = Color(0xFF0B0C1A), surface = Color(0xFF101224), elevated = Color(0xFF171A33),
    glass = Color(0xB8151830),                 // rgba(21, 24, 48, 0.72)
    glassStrong = Color(0xE0151830),           // rgba(21, 24, 48, 0.88)
    border = Color(0x14FFFFFF),                // rgba(255, 255, 255, 0.08)
    borderHover = Color(0x52E8C87A),           // rgba(232, 200, 122, 0.32)
    gridLine = Color(0x0DFFFFFF),              // rgba(255, 255, 255, 0.05)
    gridHalfLine = Color(0x06FFFFFF),          // rgba(255, 255, 255, 0.025)
    textPrimary = Color(0xFFF3F4FA), textSecondary = Color(0xFF9CA3C4), textMuted = Color(0xFF5B6282),
    gold = Color(0xFFE8C87A),  goldSoft = Color(0x24E8C87A),   // 0.14
    blue = Color(0xFF7C9EF8),  blueSoft = Color(0x247C9EF8),   // 0.14
    teal = Color(0xFF64D2C5),  tealSoft = Color(0x2464D2C5),   // 0.14
    rose = Color(0xFFE684A7),  roseSoft = Color(0x24E684A7),   // 0.14
    coral = Color(0xFFF07178), coralSoft = Color(0x29F07178),  // 0.16
)

val AsazoraColors = TokizoraColors(
    sky = Color(0xFFF6F5F0), surface = Color(0xFFEFEDE6), elevated = Color(0xFFFFFFFF),
    glass = Color(0xD9FFFFFF),                 // rgba(255, 255, 255, 0.85)
    glassStrong = Color(0xF5FFFFFF),           // rgba(255, 255, 255, 0.96)
    border = Color(0x1A14162B),                // rgba(20, 22, 43, 0.10)
    borderHover = Color(0x6BB58B2E),           // rgba(181, 139, 46, 0.42)
    gridLine = Color(0x1214162B),              // rgba(20, 22, 43, 0.07)
    gridHalfLine = Color(0x0914162B),          // rgba(20, 22, 43, 0.035)
    textPrimary = Color(0xFF14162B), textSecondary = Color(0xFF525874), textMuted = Color(0xFF8A90AB),
    gold = Color(0xFFB58B2E),  goldSoft = Color(0x24B58B2E),   // 0.14
    blue = Color(0xFF4A6FE0),  blueSoft = Color(0x1F4A6FE0),   // 0.12
    teal = Color(0xFF1E8F85),  tealSoft = Color(0x1F1E8F85),   // 0.12
    rose = Color(0xFFC7537F),  roseSoft = Color(0x1FC7537F),   // 0.12
    coral = Color(0xFFD94B54), coralSoft = Color(0x24D94B54),  // 0.14
)
```

### Typography & Grid Fidelity
- **Fonts:** Bundle `Cormorant Garamond` (`res/font/cormorant_garamond_*.ttf`, strictly for Month/Year hero, `時空` mark, and empty states) and `Outfit` + `Noto Sans JP` for UI and event cards.
- **Tabular Figures:** Apply `fontFeatureSettings = "tnum"` on every `TextStyle` used in hour gutters, `startLabel`/`endLabel` timestamps, buffer wings, and countdown badges.
- **Layered Canvas Rendering:**
  - Read `ProjectedDay.quietHours` (`gridStartMin`, `totalGridPx`, `seamPx`, `hiddenItemCount`, `label`; the core emits `"✦ 6 quiet hours"` for the default 00:00-06:00 range) to render the collapsible `28.dp` quiet-hours horizon seam above `06:00`.
  - Render `ProjectedTimedItem.prepWing`, `travelWing`, and `recoveryWing` as flush diagonally-hatched `Canvas` strips directly above/below `coreSpan` with `3.dp` left accent bars (`blue` for `FixedUtc`, `teal` + `LOCAL` pill for `FloatingLocal`).
  - Render Rolling 4-Week cells with **scannable event title pills** (`maxLines = 1, overflow = TextOverflow.Ellipsis`)—never untitled colored dots.
  - Render `QuickAddModal` as a `ModalBottomSheet` invoking `parseQuickAdd` on every character change to display live `ParsedToken` chips (`Kind`, `Title`, `Date`, `Time`, `Duration`, `Buffer`, `TimeMode`, `Location`).

---

## 3. `CalendarContract` Local Sync Bridge & Sidecar Isolation

Android devices often carry corporate Work Profile calendars (MDM-managed Exchange/Google) or local device calendars accessible only via `android.provider.CalendarContract`.

### Permissions & Reactivity
- Request runtime `Manifest.permission.READ_CALENDAR` and `Manifest.permission.WRITE_CALENDAR`.
- Register a `ContentObserver` on `CalendarContract.Events.CONTENT_URI` via a foreground-aware observer / `WorkManager` `ContentUriTrigger` (`Constraints.Builder().addContentUriTrigger(CalendarContract.Events.CONTENT_URI, true)`) so external edits trigger incremental re-reads.

### Mapping `CalendarContract.Events` ↔ `CalendarItem` (Sidecar Pattern)
Tokizora stores all data in its local **Room** (SQLite WAL) database whose `calendar_items` table follows the local schema in [DESKTOP.md](./DESKTOP.md) section 5.1 (same columns as `supabase/migrations/0001_initial_schema.sql`, but `TEXT` ids because core ids are free-form strings; see [SYNC.md](./SYNC.md) section 3.1), keeping `CalendarContract.Events.DESCRIPTION` clean of Tokizora metadata:

| `CalendarItem` Field | `CalendarContract.Events` Column | Tokizora Room Sidecar (`calendar_items`) |
| :--- | :--- | :--- |
| `externalId` | `_ID` (as string) | `external_id` |
| `icalUid` | `UID_2445` (verify the minimum API level for this column against the Android reference when choosing `minSdk`; fall back to the sync adapter's `_SYNC_ID`) | `ical_uid` |
| `title`, `location`, `notes` | `TITLE`, `EVENT_LOCATION`, `DESCRIPTION` (plain notes only) | Mirrored in Room |
| `timeMode` (`FixedUtc`) | `DTSTART`, `DTEND` (epoch ms UTC), `EVENT_TIMEZONE = viewTz` | `time_mode = 'fixed_utc'`, `start_utc`, `end_utc` |
| `timeMode` (`FloatingLocal`) | `DTSTART`, `DTEND`, `EVENT_TIMEZONE = originTz ?: viewTz` (local wall-clock preserved in sidecar) | **`time_mode = 'floating_local'`, `start_local`, `end_local`, `origin_tz`** |
| `timeMode` (`AllDay`) | `ALL_DAY = 1`, `EVENT_TIMEZONE = "UTC"`, UTC-midnight `DTSTART` / **exclusive** `DTEND` (core `AllDay.endDate` is inclusive: add one day on write, subtract on read) | `time_mode = 'all_day'`, inclusive `start_date`/`end_date` |
| `buffers` | Never stuffed in `DESCRIPTION` (optional `Reminders` row at `prep_min + travel_min`) | **`prep_min`, `travel_min`, `recovery_min`** |
| `kind`, `checklist` | Only `Event` syncs to `CalendarContract` | **`item_kind`, `checklist` JSON** |
| `rrule` | `RRULE` | `rrule` |
| `recurrenceMasterId`, `originalStartUtc`, `isCancelled` (exception overrides) | `ORIGINAL_ID` / `ORIGINAL_SYNC_ID`, `ORIGINAL_INSTANCE_TIME`, `STATUS_CANCELED` | `recurrence_master_id`, `original_start_utc`, `is_cancelled` |
| `syncState`, `colorHex` | — (`CALENDAR_COLOR` / `EVENT_COLOR` at most) | `sync_state`, `color_hex` |

---

## 4. Jetpack Glance Home-Screen Widgets

Using `androidx.glance:glance-appwidget`:
1. **`AgendaGlanceWidget`:** Reads Room `calendar_items` directly on-device, constructs/queries `TokizoraFfiEngine.projectDay(...)`, and renders today's context ribbons + timed cards with buffer departure indicators (`tabular-nums` via remote-view bitmap/custom typography or system tabular font). Includes an `ActionCallback` button for `+15m Running Late` (`bulkShiftRemaining`) and task completion checkboxes.
2. **`RollingMonthGlanceWidget`:** Calls `projectRange(...)` for the visible 4-week matrix and renders **scannable truncated event title pills** inside each cell (**zero mystery dots**), respecting `Yozora` / `Asazora` color tokens.
3. **Refresh Hook:** Every repository mutation (`applyCommand`, `bulkShiftRemaining`, `undo`, `redo`, sync pull) invokes `GlanceAppWidgetManager(context).updateAll(...)`.

---

## 5. `WorkManager` Background Sync & Buffer Departure Alarms

### `SyncOutboxWorker` (`CoroutineWorker`)
- **Debounce Alignment:** When `applyCommand` runs, `TokizoraFfiEngine` sets `deadlineMs = nowMs + 5_000` (`SYNC_GRACE_WINDOW_MS`). Enqueue a `OneTimeWorkRequest` with `setInitialDelay(5, TimeUnit.SECONDS)` and `ExistingWorkPolicy.REPLACE` keyed by `"tokizora-outbox-flush"`. If the user hits `undo()` within 5 seconds, `cancelUniqueWork("tokizora-outbox-flush")` or `flushDueSync` finds 0 due ops and `sync_outbox.cancelled_at_ms` is stamped (local schema, DESKTOP.md section 5.1)—preventing wasted network calls.
- **Constraints:** `NetworkType.CONNECTED` on both workers; `setRequiresBatteryNotLow(true)` only on the periodic pull. The debounced flush is a plain delayed request with no battery constraint (do not make it expedited: expedited work cannot have an initial delay, and `OutOfQuotaPolicy` only applies to expedited requests).
- **Backoff:** `BackoffPolicy.EXPONENTIAL` starting at `30s` (`WorkRequest.DEFAULT_BACKOFF_DELAY_MILLIS`; `MIN_BACKOFF_MILLIS` is 10s, the lowest allowed) for transient `429` / `5xx` errors, tracking `attempt_count` and `last_error` in `sync_outbox`.
- **Periodic Delta Sync:** `PeriodicWorkRequest` every 15 minutes (`PeriodicWorkRequest.MIN_PERIODIC_INTERVAL_MILLIS`) calling `tokizora-sync` incremental `syncToken` / `deltaLink` / `caldav_ctag` pulls.

### Buffer Departure Alerts (`AlarmManager`)
Because `WorkManager` is unsuitable for exact-minute departure notifications, schedule exact alerts via `AlarmManager.setAndAllowWhileIdle` (or `setExactAndAllowWhileIdle` with `SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM` for calendar apps) at `effective_start_min = start_min - (prep_min + travel_min)`. Notifications include a quick-action `PendingIntent` to trigger `bulkShiftRemaining(+15m)` without opening the app.
