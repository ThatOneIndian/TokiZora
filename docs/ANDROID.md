# Tokizora (`時空`) — Native Android Blueprint (`docs/ANDROID.md`)

> **Status:** Blueprint only (deferred beyond Phase 1). Do not scaffold `crates/tokizora-uniffi` or `apps/android` Gradle projects until `tokizora-core` and `apps/web` Phase 1 verification passes.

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

cargo run -p uniffi-bindgen -- generate \
  --library "$JNI_LIBS/arm64-v8a/libtokizora_uniffi.so" \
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
// Mirrors apps/web/src/theme/tokens.ts verbatim
data class TokizoraColors(
    val sky: Color,
    val surface: Color,
    val elevated: Color,
    val glass: Color,
    val border: Color,
    val borderHover: Color,
    val gridLine: Color,
    val textPrimary: Color,
    val textSecondary: Color,
    val textMuted: Color,
    val gold: Color,   // Primary accent, Today, current-time horizon + ✦, context ribbons
    val blue: Color,   // FixedUtc / synced work meetings
    val teal: Color,   // FloatingLocal / travel events
    val rose: Color,   // Personal / milestones
    val coral: Color,  // Conflicts / sync warnings
)

val YozoraColors = TokizoraColors(
    sky = Color(0xFF0B0C1A),
    surface = Color(0xFF101224),
    elevated = Color(0xFF171A33),
    glass = Color(0xB8151830),         // rgba(21, 24, 48, 0.72)
    border = Color(0x14FFFFFF),        // rgba(255, 255, 255, 0.08)
    borderHover = Color(0x52E8C87A),   // rgba(232, 200, 122, 0.32)
    gridLine = Color(0x0DFFFFFF),      // rgba(255, 255, 255, 0.05)
    textPrimary = Color(0xFFF3F4FA),
    textSecondary = Color(0xFF9CA3C4),
    textMuted = Color(0xFF5B6282),
    gold = Color(0xFFE8C87A),
    blue = Color(0xFF7C9EF8),
    teal = Color(0xFF64D2C5),
    rose = Color(0xFFE684A7),
    coral = Color(0xFFF07178),
)

val AsazoraColors = TokizoraColors(
    sky = Color(0xFFF6F5F0),
    surface = Color(0xFFEFEDE6),
    elevated = Color(0xFFFFFFFF),
    glass = Color(0xD9FFFFFF),         // rgba(255, 255, 255, 0.85)
    border = Color(0x1A14162B),
    borderHover = Color(0x6BB58B2E),   // rgba(181, 139, 46, 0.42)
    gridLine = Color(0x1214162B),
    textPrimary = Color(0xFF14162B),
    textSecondary = Color(0xFF525874),
    textMuted = Color(0xFF8A90AB),
    gold = Color(0xFFB58B2E),
    blue = Color(0xFF4A6FE0),
    teal = Color(0xFF1E8F85),
    rose = Color(0xFFC7537F),
    coral = Color(0xFFD94B54),
)
```

### Typography & Grid Fidelity
- **Fonts:** Bundle `Cormorant Garamond` (`res/font/cormorant_garamond_*.ttf`, strictly for Month/Year hero, `時空` mark, and empty states) and `Outfit` + `Noto Sans JP` for UI and event cards.
- **Tabular Figures:** Apply `fontFeatureSettings = "tnum"` on every `TextStyle` used in hour gutters, `startLabel`/`endLabel` timestamps, buffer wings, and countdown badges.
- **Layered Canvas Rendering:**
  - Read `ProjectedDay.quietHours` (`gridStartMin`, `totalGridPx`, `label = "✦ 6 quiet hours"`) to render the collapsible `28.dp` quiet-hours horizon seam above `06:00`.
  - Render `ProjectedTimedItem.prepWing`, `travelWing`, and `recoveryWing` as flush diagonally-hatched `Canvas` strips directly above/below `coreSpan` with `3.dp` left accent bars (`blue` for `FixedUtc`, `teal` + `LOCAL` pill for `FloatingLocal`).
  - Render Rolling 4-Week cells with **scannable event title pills** (`maxLines = 1, overflow = TextOverflow.Ellipsis`)—never untitled colored dots.
  - Render `QuickAddModal` as a `ModalBottomSheet` invoking `parseQuickAdd` on every character change to display live `ParsedToken` chips (`Kind`, `Date`, `Time`, `Duration`, `Buffer`, `TimeMode`).

---

## 3. `CalendarContract` Local Sync Bridge & Sidecar Isolation

Android devices often carry corporate Work Profile calendars (MDM-managed Exchange/Google) or local device calendars accessible only via `android.provider.CalendarContract`.

### Permissions & Reactivity
- Request runtime `Manifest.permission.READ_CALENDAR` and `Manifest.permission.WRITE_CALENDAR`.
- Register a `ContentObserver` on `CalendarContract.Events.CONTENT_URI` via a foreground-aware observer / `WorkManager` `ContentUriTrigger` (`Constraints.Builder().addContentUriTrigger(CalendarContract.Events.CONTENT_URI, true)`) so external edits trigger incremental re-reads.

### Mapping `CalendarContract.Events` ↔ `CalendarItem` (Sidecar Pattern)
Tokizora stores all data in its local **Room** (SQLite WAL) database matching `supabase/migrations/0001_initial_schema.sql` (`calendar_items`), keeping `CalendarContract.Events.DESCRIPTION` clean of Tokizora metadata:

| `CalendarItem` Field | `CalendarContract.Events` Column | Tokizora Room Sidecar (`calendar_items`) |
| :--- | :--- | :--- |
| `externalId` | `_ID` (as string) | `external_id` |
| `icalUid` | `UID_2445` (API 17+ / vendor fallback `_SYNC_ID`) | `ical_uid` |
| `title`, `location`, `notes` | `TITLE`, `EVENT_LOCATION`, `DESCRIPTION` (plain notes only) | Mirrored in Room |
| `timeMode` (`FixedUtc`) | `DTSTART`, `DTEND`, `EVENT_TIMEZONE = viewTz` | `time_mode = 'fixed_utc'` |
| `timeMode` (`FloatingLocal`) | `DTSTART`, `DTEND`, `EVENT_TIMEZONE = originTz ?: viewTz` (local wall-clock preserved in sidecar) | **`time_mode = 'floating_local'`, `start_local`, `end_local`, `origin_tz`** |
| `timeMode` (`AllDay`) | `ALL_DAY = 1`, UTC-midnight `DTSTART` / exclusive `DTEND` | `time_mode = 'all_day'`, inclusive `start_date`/`end_date` |
| `buffers` | Never stuffed in `DESCRIPTION` (optional `Reminders` row at `prep_min + travel_min`) | **`prep_min`, `travel_min`, `recovery_min`** |
| `kind`, `checklist` | Only `Event` syncs to `CalendarContract` | **`item_kind`, `checklist` JSON** |
| `rrule` | `RRULE` | `rrule`, `ORIGINAL_INSTANCE_TIME` ↔ `original_start_utc` |

---

## 4. Jetpack Glance Home-Screen Widgets

Using `androidx.glance:glance-appwidget`:
1. **`AgendaGlanceWidget`:** Reads Room `calendar_items` directly on-device, constructs/queries `TokizoraFfiEngine.projectDay(...)`, and renders today's context ribbons + timed cards with buffer departure indicators (`tabular-nums` via remote-view bitmap/custom typography or system tabular font). Includes an `ActionCallback` button for `+15m Running Late` (`bulkShiftRemaining`) and task completion checkboxes.
2. **`RollingMonthGlanceWidget`:** Calls `projectRange(...)` for the visible 4-week matrix and renders **scannable truncated event title pills** inside each cell (**zero mystery dots**), respecting `Yozora` / `Asazora` color tokens.
3. **Refresh Hook:** Every repository mutation (`applyCommand`, `bulkShiftRemaining`, `undo`, `redo`, sync pull) invokes `GlanceAppWidgetManager(context).updateAll(...)`.

---

## 5. `WorkManager` Background Sync & Buffer Departure Alarms

### `SyncOutboxWorker` (`CoroutineWorker`)
- **Debounce Alignment:** When `applyCommand` runs, `TokizoraFfiEngine` sets `deadlineMs = nowMs + 5_000` (`SYNC_GRACE_WINDOW_MS`). Enqueue a `OneTimeWorkRequest` with `setInitialDelay(5, TimeUnit.SECONDS)` and `ExistingWorkPolicy.REPLACE` keyed by `"tokizora-outbox-flush"`. If the user hits `undo()` within 5 seconds, `cancelUniqueWork("tokizora-outbox-flush")` or `flushDueSync` finds 0 due ops and `sync_outbox.cancelled_at` is stamped—preventing wasted network calls.
- **Constraints:** `NetworkType.CONNECTED`, `setRequiresBatteryNotLow(true)` (for periodic pulls; immediate user-triggered flushes skip battery constraint via `OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST`).
- **Backoff:** `BackoffPolicy.EXPONENTIAL` starting at `30s` (`MIN_BACKOFF_MILLIS`) for transient `429` / `5xx` errors, tracking `attempt_count` and `last_error` in `sync_outbox`.
- **Periodic Delta Sync:** `PeriodicWorkRequest` every 15 minutes (`PeriodicWorkRequest.MIN_PERIODIC_INTERVAL_MILLIS`) calling `tokizora-sync` incremental `syncToken` / `deltaLink` / `caldav_ctag` pulls.

### Buffer Departure Alerts (`AlarmManager`)
Because `WorkManager` is unsuitable for exact-minute departure notifications, schedule exact alerts via `AlarmManager.setAndAllowWhileIdle` (or `setExactAndAllowWhileIdle` with `SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM` for calendar apps) at `effective_start_min = start_min - (prep_min + travel_min)`. Notifications include a quick-action `PendingIntent` to trigger `bulkShiftRemaining(+15m)` without opening the app.
