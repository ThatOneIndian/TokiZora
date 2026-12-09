# Tokizora (`時空`) — Native iOS & iPadOS Blueprint (`docs/IOS.md`)

> **Status:** Blueprint only (deferred beyond Phase 1; not in Round 2). Do not scaffold `crates/tokizora-uniffi` or Xcode/SwiftUI projects until the owning work item starts.
> Visual rules: [BRAND.md](./BRAND.md) (token names, themes, no-mystery-dots, quiet-hours seam). Wire contracts mirror `crates/tokizora-wasm/src/lib.rs` (`WasmEngine`) and the IPC table in [DESKTOP.md](./DESKTOP.md) section 3; the UniFFI surface below is the same coarse-grained API rendered in Swift/Kotlin types.

## 1. `crates/tokizora-uniffi` Design & Coarse-Grained Swift API

`crates/tokizora-uniffi` is a thin adapter crate mirroring `crates/tokizora-wasm/src/lib.rs` (`WasmEngine`, method for method; the `tokizora_*` IPC commands in DESKTOP.md are the same surface) using **UniFFI** proc-macros (`uniffi = { version = "0.28" }`) so Swift and Kotlin receive identical coarse-grained types and never chat across FFI per field.

### Cargo & Module Structure
```toml
# crates/tokizora-uniffi/Cargo.toml
[package]
name = "tokizora-uniffi"
version.workspace = true
edition.workspace = true

[lib]
crate-type = ["staticlib", "cdylib"]

[dependencies]
tokizora-core = { path = "../tokizora-core" }
uniffi = { version = "0.28" }
thiserror = { workspace = true }   # FfiCoreError derive
serde_json = { workspace = true }
```

### Exposed UniFFI Types & `TokizoraFfiEngine` Object
All domain structs and enums mirror `tokizora_core::model` and `tokizora_core::commands` 1:1 via `#[derive(uniffi::Record)]` and `#[derive(uniffi::Enum)]` (with `From` conversions to/from `tokizora_core` types; prefixed `Ffi*` in the Rust adapter below to disambiguate from `tokizora_core::*`, and mapped cleanly to Swift domain names via UniFFI type configuration):
- **Enums:** `ItemKind` (`Context`, `Event`, `Task`, `TbdDraft`), `SyncState` (`LocalOnly`, `Clean`, `PendingPush`, `Conflict`), `TimeMode` (`FixedUtc`, `FloatingLocal`, `AllDay`, `Unscheduled`), `Command` (`CreateItem`, `UpdateItem`, `DeleteItem`, `ScheduleItem`, `BulkShift`), `SyncOperationKind` (`Upsert`, `Delete`), `ParsedTokenKind` (`Kind`, `Title`, `Date`, `Time`, `Duration`, `Buffer`, `TimeMode`, `Location`).
- **Records:** `Buffers`, `ChecklistItem`, `CalendarItem`, `QuietHoursConfig`, `QuietHoursSummary`, `LayoutSpan`, `ProjectedTimedItem`, `ProjectedDay`, `ProjectedRange`, `ParsedToken`, `ParsedQuickAdd`, `PendingSyncOperation`, `EngineMutationResult`, `EngineSnapshot`.
- **Error Mapping (`tokizora_core::CoreError` [10 variants] + FFI `InvalidArgument` → Swift `Error`):**
  The first 10 variants map 1:1 from `tokizora_core::CoreError`, while `InvalidArgument` is added at the FFI boundary (mirroring `tokizora-wasm`'s `'invalidArgument'` `CoreErrorKind`) for malformed inputs or lock poisoning:

```rust
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum FfiCoreError {
    #[error("invalid time zone: {msg}")]
    InvalidTimeZone { msg: String },
    #[error("invalid timestamp: {msg}")]
    InvalidTimestamp { msg: String },
    #[error("invalid date time: {msg}")]
    InvalidDateTime { msg: String },
    #[error("invalid date: {msg}")]
    InvalidDate { msg: String },
    #[error("invalid time range: {msg}")]
    InvalidTimeRange { msg: String },
    #[error("invalid recurrence rule: {msg}")]
    InvalidRecurrenceRule { msg: String },
    #[error("item not found: {msg}")]
    ItemNotFound { msg: String },
    #[error("invalid command: {msg}")]
    InvalidCommand { msg: String },
    #[error("parse error: {msg}")]
    ParseError { msg: String },
    #[error("serialization error: {msg}")]
    SerializationError { msg: String },
    #[error("invalid argument: {msg}")]
    InvalidArgument { msg: String },
}
```

- **Wall-clock rule (important):** every mutating method takes `now_ms: Option<i64>`. `tokizora-wasm` defaults an omitted value to `Date.now()` only on `wasm32`; off-wasm its default is `0`. The UniFFI adapter must therefore default `None` to `SystemTime::now()` epoch milliseconds (never `0`), otherwise the 5-second sync deadline (`SYNC_GRACE_WINDOW_MS`) lands in 1970.
- **Argument validation:** `after_minute` is `u16` and `delta_min` is `i32` in Rust, so UniFFI rejects out-of-range values at the boundary. Return `FfiCoreError::InvalidArgument` for the failures `tokizora-wasm` reports as `invalidArgument` (malformed inputs, lock poisoning).
- **Record fidelity:** `CalendarItem` includes `is_cancelled` (needed for exception overrides, see section 4); `QuietHoursConfig` fields are optional with core defaults `start_min = 0`, `end_min = 360`, `collapsed = true`, `seam_px = 28`, `px_per_hour = 64`; `EngineSnapshot.version` defaults to `1`. Also export the free functions `parse_quick_add(input, reference_local, view_tz)` and `core_version()` (the `wasm_version()` equivalent).
- **Thread-Safe Engine Wrapper (`#[derive(uniffi::Object)]`):** `TokizoraFfiEngine` wraps `std::sync::RwLock<tokizora_core::TokizoraEngine>` so Swift actors and background WidgetKit timeline providers can share an instance safely (`Send + Sync`):

```rust
#[derive(uniffi::Object)]
pub struct TokizoraFfiEngine {
    inner: std::sync::RwLock<tokizora_core::TokizoraEngine>,
}

#[uniffi::export]
impl TokizoraFfiEngine {
    #[uniffi::constructor]
    pub fn new(initial_items: Option<Vec<FfiCalendarItem>>) -> Self { /* ... */ }

    #[uniffi::constructor]
    pub fn from_snapshot(snapshot: FfiEngineSnapshot) -> Self { /* ... */ }

    #[uniffi::constructor]
    pub fn from_snapshot_json(json: String) -> Result<Self, FfiCoreError> { /* ... */ }

    pub fn export_snapshot(&self) -> FfiEngineSnapshot { /* ... */ }
    pub fn export_snapshot_json(&self) -> Result<String, FfiCoreError> { /* ... */ }
    pub fn get_version(&self) -> String { tokizora_core::core_version().to_string() }

    pub fn list_items(&self) -> Vec<FfiCalendarItem> { /* ... */ }
    pub fn list_unscheduled(&self) -> Vec<FfiCalendarItem> { /* ... */ }
    pub fn get_item(&self, item_id: String) -> Option<FfiCalendarItem> { /* ... */ }

    pub fn project_day(
        &self,
        date_str: String,
        view_tz: String,
        quiet_hours: Option<FfiQuietHoursConfig>,
    ) -> Result<FfiProjectedDay, FfiCoreError> { /* ... */ }

    pub fn project_range(
        &self,
        start_date: String,
        end_date: String,
        view_tz: String,
        quiet_hours: Option<FfiQuietHoursConfig>,
    ) -> Result<FfiProjectedRange, FfiCoreError> { /* ... */ }

    pub fn parse_quick_add(
        &self,
        input: String,
        reference_local: String,
        view_tz: String,
    ) -> Result<FfiParsedQuickAdd, FfiCoreError> { /* ... */ }

    pub fn apply_command(
        &self,
        command: FfiCommand,
        now_ms: Option<i64>,
    ) -> Result<FfiEngineMutationResult, FfiCoreError> { /* ... */ }

    pub fn bulk_shift_remaining(
        &self,
        date_str: String,
        after_minute: u16,
        delta_min: i32,
        view_tz: String,
        now_ms: Option<i64>,
    ) -> Result<FfiEngineMutationResult, FfiCoreError> { /* ... */ }

    pub fn undo(&self, now_ms: Option<i64>) -> Option<FfiEngineMutationResult> { /* ... */ }
    pub fn redo(&self, now_ms: Option<i64>) -> Option<FfiEngineMutationResult> { /* ... */ }
    pub fn flush_due_sync(&self, now_ms: Option<i64>) -> Vec<FfiPendingSyncOperation> { /* ... */ }
    pub fn pending_sync_operations(&self) -> Vec<FfiPendingSyncOperation> { /* ... */ }
    pub fn can_undo(&self) -> bool { /* ... */ }
    pub fn can_redo(&self) -> bool { /* ... */ }
    pub fn pending_sync_count(&self) -> u64 { /* ... */ }
    pub fn next_sync_deadline_ms(&self) -> Option<i64> { /* ... */ }
}
```

---

## 2. Swift Bindings & `XCFramework` Build Pipeline

Target architectures:
- `aarch64-apple-ios` (physical iPhone / iPad)
- `aarch64-apple-ios-sim` (Apple Silicon Simulator)
- `x86_64-apple-ios` (optional Intel Simulator slice, lipo'd into the simulator static library)

### Build Script (`scripts/build-ios.sh`)
```bash
#!/usr/bin/env bash
set -euo pipefail

CRATE="tokizora-uniffi"
LIB="libtokizora_uniffi.a"
OUT="apps/ios/Packages/TokizoraCoreKit"

cargo build --release -p "$CRATE" --target aarch64-apple-ios
cargo build --release -p "$CRATE" --target aarch64-apple-ios-sim

# Generate Swift sources, modulemap, and C headers from the compiled library
cargo run -p uniffi-bindgen -- generate \
  --library "target/aarch64-apple-ios/release/$LIB" \
  --language swift \
  --out-dir "$OUT/Generated"

mkdir -p "$OUT/Headers"
cp "$OUT/Generated/tokizora_uniffiFFI.h" "$OUT/Headers/"
cp "$OUT/Generated/tokizora_uniffiFFI.modulemap" "$OUT/Headers/module.modulemap"
mv "$OUT/Generated/tokizora_uniffi.swift" "$OUT/Sources/TokizoraCoreKit/"

rm -rf "$OUT/TokizoraCoreFFI.xcframework"
xcodebuild -create-xcframework \
  -library "target/aarch64-apple-ios/release/$LIB" \
  -headers "$OUT/Headers" \
  -library "target/aarch64-apple-ios-sim/release/$LIB" \
  -headers "$OUT/Headers" \
  -output "$OUT/TokizoraCoreFFI.xcframework"
```

Consume `TokizoraCoreKit` as a local Swift Package (`Package.swift`) declaring `.binaryTarget(name: "TokizoraCoreFFI", path: "TokizoraCoreFFI.xcframework")` and `.target(name: "TokizoraCoreKit", dependencies: ["TokizoraCoreFFI"])`, linked into both the **main iOS app target** and the **WidgetKit extension target**.

---

## 3. App Group Shared SQLite Container & WidgetKit

Widgets must render **immediately with zero network calls** and stay strictly consistent with local edits made in the main app or interactive widget intents.

### Shared Storage Layout
- **App Group ID:** `group.app.hoshizora.tokizora`
- **Database Path:** `FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.app.hoshizora.tokizora")!.appendingPathComponent("tokizora.sqlite")`
- **Concurrency:** Open SQLite with `PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;` (using GRDB.swift or `SQLite.swift`). Wrap multi-step snapshot or migration writes inside `NSFileCoordinator` when crossing between app and extension processes.
- **Invalidation:** Whenever `apply_command`, `bulk_shift_remaining`, `undo`, `redo`, or background sync commits to SQLite, call `WidgetCenter.shared.reloadAllTimelines()`.

### WidgetKit Extensions (No Mystery Dots!)
Per Hoshizora design rules, **never render untitled colored dots** in month/multi-week widgets:
1. **Today Agenda Widget (`systemSmall`, `systemMedium`, `systemLarge`):**
   - Reads `calendar_items` from the App Group SQLite database into `TokizoraFfiEngine`, calls `projectDay(dateStr: today, viewTz: activeTz, quietHours: nil)`, and renders `contextRibbons`, the seam text from `quietHours.label` (`✦ 6 quiet hours`; `hiddenItemCount` says how many timed items sit inside the collapsed range), and `timedItems` with buffer pills (`25m travel`).
   - Interactive iOS 17+ `AppIntent` buttons for `+15m Running Late` (calling `bulkShiftRemaining`) and task completion (`UpdateItem`).
2. **Scannable Rolling Month / Multi-Week Widget (`systemLarge`, `systemExtraLarge` on iPadOS):**
   - Calls `projectRange(startDate, endDate, viewTz, quietHours: nil)` and renders **compact, scannable truncated event title pills** inside each day cell—coloured `blue` (Starlight Periwinkle) for `fixedUtc`, `teal` (Moonlit Teal) with a crisp `LOCAL` tag for `floatingLocal`, `gold` (Celestial Gold) for `context` ribbons, and `rose` (Sakura Rose) for personal events, using the active theme's token values.
3. **Typography & Theme Tokens:**
   - Implement a `TokizoraTheme` Swift struct whose fields are exactly the `ThemeTokens` names (`sky`, `surface`, `elevated`, `glass`, `glassStrong`, `border`, `borderHover`, `gridLine`, `gridHalfLine`, `textPrimary`, `textSecondary`, `textMuted`, `gold`, `blue`, `teal`, `rose`, `coral`, plus the `*Soft` tints) with the **Yozora** and **Asazora** values from [BRAND.md](./BRAND.md) section 2 (Asazora accents are the darker set, for example `gold #B58B2E`). Widgets read the active theme from App Group `UserDefaults` (`theme = yozora | asazora`).
   - `Cormorant Garamond` strictly on the Month/Year header and `時空` mark; `Outfit` / `Noto Sans JP` for event pills; `.monospacedDigit()` (`tabular-nums`) on all timestamps and buffer durations (BRAND.md section 3).

---

## 4. Two-Way EventKit Bridge (`EKEventStore`) & Sidecar Pattern

iOS users frequently have local iOS calendars (Exchange MDM, subscribed feeds, iCloud) accessible only via `EventKit`.

### Permissions & Reactivity
- Declare `NSCalendarsFullAccessUsageDescription` (iOS 17+ full access; `NSCalendarsWriteOnlyAccessUsageDescription` fallback is insufficient for two-way reads) in `Info.plist`.
- Observe `NotificationCenter.default.publisher(for: .EKEventStoreChanged)` on an async background actor, debouncing bursts (300ms) before diffing changed events within the rolling window (`visible_range ± 14 days`).

### Mapping `EKEvent` ↔ `CalendarItem` (Strict Sidecar Isolation)
**Rule:** Never serialize Tokizora metadata (`Buffers`, `ItemKind`, `ChecklistItem[]`, the `FloatingLocal` flag, `colorHex`) into `EKEvent.notes` or `EKEvent.url`.

| `CalendarItem` Field | `EKEvent` Target | Tokizora SQLite Sidecar (`calendar_items`) |
| :--- | :--- | :--- |
| `id` | — | Primary key (`id`, `TEXT`: core ids are free-form strings, not UUIDs) |
| `externalId` | `ekEvent.eventIdentifier` (device-local; may change after a calendar resync, so re-match by `icalUid` on a miss) | `external_id` (unique per calendar) |
| `icalUid` | `ekEvent.calendarItemExternalIdentifier` (server-side iCalendar UID for CalDAV/iCloud/Exchange) | `ical_uid` |
| `title`, `location`, `notes` | `ekEvent.title`, `location`, `notes` (user notes only!) | Mirrored in SQLite |
| `timeMode` (`FixedUtc`) | `startDate`, `endDate`, `timeZone = TimeZone(identifier: viewTz)` | `time_mode = 'fixed_utc'`, `start_utc`, `end_utc` |
| `timeMode` (`FloatingLocal`) | `startDate`, `endDate`, **`ekEvent.timeZone = nil`** (iOS native floating representation!) | `time_mode = 'floating_local'`, `start_local`, `end_local`, `origin_tz` |
| `timeMode` (`AllDay`) | `isAllDay = true`, `startDate`, `endDate` (EventKit all-day `endDate` is the last day and core `AllDay.endDate` is inclusive too, so no +1 day conversion on iOS) | `time_mode = 'all_day'`, `start_date`, `end_date` |
| `buffers` (`prepMin`, `travelMin`, `recoveryMin`) | Optional `EKAlarm(relativeOffset: -(travelMin + prepMin) * 60)` only | **`prep_min`, `travel_min`, `recovery_min`** |
| `kind` (`Context`, `Task`, `TbdDraft`) | Only `Event` (or promoted `TbdDraft`) pushes to `EKEventStore` | **`item_kind` (`context`/`task`/`tbd_draft`)** |
| `checklist` | Never written to `EKEvent` | **`checklist` JSON column** |
| `rrule` | `EKRecurrenceRule` | `rrule` |
| `recurrenceMasterId`, `originalStartUtc`, `isCancelled` (exception overrides) | detached occurrence (`isDetached`, `occurrenceDate`); a cancelled occurrence is a removed instance | `recurrence_master_id`, `original_start_utc`, `is_cancelled` |
| `syncState` | — | `sync_state` (`local_only` / `clean` / `pending_push` / `conflict`) |
| `colorHex` | — (calendar colour only) | `color_hex` |

When `EKEventStoreChanged` fires, match incoming `EKEvent`s by `(calendar_id, external_id)` first, then `ical_uid`. Merge standard calendar fields (`title`, `location`, `notes`, `start`/`end`) while **preserving** the local SQLite sidecar columns (`prep_min`, `travel_min`, `recovery_min`, `checklist`, `item_kind`, `origin_tz`).

### Local Storage Note (ids)

The local SQLite tables follow the schema in [DESKTOP.md](./DESKTOP.md) section 5.1 (`TEXT` ids, snake_case enums, `calendar_items` + `sync_outbox` + preferences). Core ids are free-form strings, while the reference Postgres schema uses `uuid`; read the gap list in [SYNC.md](./SYNC.md) section 3.1 before wiring cloud sync.
