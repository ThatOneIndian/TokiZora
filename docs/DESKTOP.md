# Tokizora (`時空`) — Desktop (Tauri v2) Build Plan (`docs/DESKTOP.md`)

> **Status:** Plan only. Nothing under `apps/desktop` exists yet. Do not scaffold it, add Tauri/SQLite code, or touch Cargo workspace members until the Round 2 work item that owns it starts. Phase legend used below: **R2** = Round 2 (first Tauri scaffold, must ship), **LATER** = after R2 (kept here so R2 does not paint us into a corner).
> Visual rules: see [BRAND.md](./BRAND.md). Wire contracts are derived from `crates/tokizora-wasm/src/lib.rs` and `apps/web/src/bridge/CoreBridge.ts` at the base commit. Sync: [SYNC.md](./SYNC.md).

## 0. Decisions (read first)

| Topic | Decision | Phase |
| :--- | :--- | :--- |
| Shell | **Tauri v2**, crate `apps/desktop/src-tauri` (`tokizora-desktop`), depends on `crates/tokizora-core` **in-process** (no WASM, no FFI) | R2 |
| Frontend | **Reuse `apps/web`** (Expo Web export, `react-native-web`) unchanged except the bridge layer. No second UI. | R2 |
| Engine of record | Rust `TokizoraEngine` inside the Tauri process, hydrated from SQLite at startup | R2 |
| Persistence | `rusqlite` (bundled SQLite), WAL, one DB file in `app_data_dir()` | R2 |
| Workspace | `apps/desktop/src-tauri` is **excluded** from the root Cargo workspace (own `Cargo.lock`) so `cargo test --workspace` stays pure-Rust and never needs WebKitGTK. Root `Cargo.toml` gets `exclude = ["apps/desktop/src-tauri"]` | R2 |
| Sync providers | None in R2. A `SyncSink` trait with a no-op implementation is wired to the 5s debounce hook; `tokizora-sync` plugs in later | R2 hook / LATER impl |
| Native extras (Mac menu, tray agenda, system-wide Quick Add, alerts) | Built: section 7 | DONE (deep links, keychain, auto-update LATER) |
| Updater, installers, signing in CI | Documented in section 8; first signed build is an R2 stretch, CI automation is LATER | R2 stretch / LATER |

## 1. Target Layout

```text
tokizora/
├── Cargo.toml                         # members unchanged; adds exclude = ["apps/desktop/src-tauri"]
├── crates/tokizora-core | tokizora-wasm   # untouched
├── apps/
│   ├── web/                           # reused as the desktop UI
│   │   └── src/bridge/                # R2 adds CoreTransport.ts, WasmTransport.ts, TauriTransport.ts, createBridge.ts
│   └── desktop/                       # NEW in R2
│       ├── package.json               # devDeps: @tauri-apps/cli; scripts: tauri, dev, build
│       └── src-tauri/
│           ├── Cargo.toml             # tokizora-core = { path = "../../../crates/tokizora-core" }, tauri 2, rusqlite (bundled), serde, serde_json
│           ├── Cargo.lock
│           ├── build.rs
│           ├── tauri.conf.json        # frontendDist = ../../web/dist, devUrl = http://localhost:8081
│           ├── capabilities/default.json
│           ├── icons/                 # generated from TokizoraIcon (BRAND.md section 4)
│           ├── migrations/0001_local.sql
│           └── src/
│               ├── main.rs            # calls tokizora_desktop_lib::run()
│               ├── lib.rs             # Builder, plugin registration, state setup
│               ├── state.rs           # DesktopState
│               ├── error.rs           # IpcError ({kind, message})
│               ├── commands.rs        # the IPC surface in section 3
│               ├── db.rs              # rusqlite repo + migrations
│               ├── debounce.rs        # 5s sync-debounce task (section 6)
│               └── clock.rs           # now_ms() from SystemTime
└── docs/
```

### Why reuse `apps/web` (evaluation)

- `npm --prefix apps/web run build:web` (`expo export --platform web`) emits a static `dist/` that loads the WASM from the root-relative URL `/wasm/tokizora_wasm_bg.wasm` (the `initWasm` default; `scripts/build-wasm.mjs` copies the binary to `apps/web/public/wasm/`). Tauri serves `frontendDist` from the app origin, so root-relative paths keep working unchanged. (On desktop the WASM is not loaded at all once the Tauri transport is active.)
- `apps/web/metro.config.js` already disables Watchman (macOS `Documents` EPERM crash). Keep that when `expo start --web` is the Tauri `devUrl` server.
- Pros: one UI, one theme (`theme/tokens.ts`), one test suite. Cons: WebView engines differ (WKWebView, WebView2, WebKitGTK). `backdrop-filter` needs the `-webkit-` prefix (already emitted by `glassBlurStyle`); WebKitGTK blur can be slow, so the documented fallback is `glassStrong` without blur (BRAND.md section 5.7).
- Rejected for R2: a separate Rust-native GUI (GPUI/Slint/Iced). Kept as the LATER migration path (section 11).

## 2. Transport Swap: `CoreBridge` Gets a Tauri-IPC Transport

### 2.1 What exists at base

`apps/web/src/bridge/CoreBridge.ts` exports a **class** `CoreBridge` (not an interface) with a private constructor and `static async create(options)`. It owns a `WasmEngine`, a synchronous `StorageAdapter` (`getItem/setItem/removeItem`, default: guarded `localStorage`), and `UserPreferences`. Persistence keys: `SNAPSHOT_STORAGE_KEY = 'tokizora.v1.snapshot'`, `PREFERENCES_STORAGE_KEY = 'tokizora.v1.preferences'`. Its public methods are **synchronous**:

`getVersion, projectDay, projectRange, listItems, listUnscheduled, getItem, parseQuickAdd, applyCommand, bulkShiftRemaining, undo, redo, canUndo, canRedo, pendingSyncCount, pendingSyncOperations, nextSyncDeadlineMs, flushDueSync, exportSnapshotJson, exportSnapshot, getPreferences, updatePreferences, resetDemoData, dispose`.

Tauri IPC (`invoke`) is **asynchronous**. That is the central design constraint.

### 2.2 Design (R2)

1. Add `apps/web/src/bridge/CoreTransport.ts`: an **async** interface covering the engine surface exactly as exported by `WasmEngine` (section 3): same method names, same argument order, `Promise<T>` returns. Types are re-used from `bridge/CoreBridge.ts` (`CalendarItem`, `Command`, `EngineMutationResult`, ...).
2. `WasmTransport` wraps the existing `WasmEngine`. `TauriTransport` calls `invoke('tokizora_<snake_name>', args)` from `@tauri-apps/api/core` (dynamic `import()` so the browser build never bundles it).
3. `createBridge()` picks the transport: Tauri when `isTauri()` (exported by `@tauri-apps/api/core`) is true, otherwise WASM. The WASM path must behave exactly as today (all current `apps/web/src/__tests__/bridge*.test.ts` stay green).
4. **Keep the React-facing surface synchronous by caching.** `useTokizoraEngine` currently reads synchronously. Recommended: an async facade that, after every awaited mutation, refreshes a small cache (`listItems`, `canUndo`, `canRedo`, `pendingSyncCount`, `nextSyncDeadlineMs`) and exposes the same getter names; projections (`projectDay` / `projectRange`) become awaited calls inside the hook's effect keyed by its `revision` counter. This change lives in `apps/web` (web area) and must be coordinated; the desktop crate depends only on the IPC contract in section 3.
5. `getPreferences` / `updatePreferences` on desktop go through `tokizora_get_preferences` / `tokizora_update_preferences` (SQLite `preferences` table). The same sanitisation rules as `sanitizePreferences` in `CoreBridge.ts` apply (valid IANA zone, at most `MAX_SECONDARY_TIMEZONES = 3` secondary zones, theme `yozora | asazora`, view mode `day | week | month`; a saved `rolling4w` becomes `month`).
6. On desktop, `CoreBridge.create()` skips `initWasm()` and `localStorage` hydration. `dispose()` is a no-op for the IPC transport. `resetDemoData(seed?)` maps to `tokizora_reset_engine` (section 3), which replaces both the engine and the SQLite contents.
7. Errors: `WasmEngine` throws a JS `Error` with `.kind: CoreErrorKind` (`TokizoraWasmError`). `TauriTransport` converts the `{ kind, message }` rejection (section 4) into the same `Error` shape so UI code is transport-agnostic.

### 2.3 Fallback if the async refactor slips

Run the **existing WASM engine inside the WebView** and use Tauri only for persistence: implement a `StorageAdapter` (already injectable via `CoreBridgeOptions.storage`) that is pre-warmed asynchronously at startup (`tokizora_storage_get_all` into an in-memory map) and writes behind via `invoke('tokizora_storage_set', { key, value })`. No UI refactor, but the Rust engine would not own state, so tray/notification features (LATER) would need a second hydration. Prefer 2.2; keep this as an escape hatch only.

## 3. IPC Command Table (1:1 with the WASM export surface)

Naming rule: Rust `#[tauri::command] fn tokizora_<snake_case>`; JS `invoke('tokizora_<snake_case>', args)`. Tauri maps **camelCase JS argument keys to snake_case Rust parameters** by default, so request JSON uses the same camelCase keys as `WasmEngine`'s parameters. Response JSON is the same serde output as the WASM boundary: all core types use `#[serde(rename_all = "camelCase")]`, and tagged enums use `kind`.

`nowMs` is optional everywhere. **On desktop an omitted `nowMs` must resolve to `SystemTime` epoch milliseconds**: the core-side default in `tokizora-wasm` (`default_now_ms`) returns `0` off `wasm32`, so the Tauri handler must not reuse it. UniFFI adapters have the same obligation ([IOS.md](./IOS.md)).

Type names are the TS names from `tokizora_wasm.d.ts` / `bridge/CoreBridge.ts`.

| # | IPC command | `WasmEngine` / free fn | Request JSON (`invoke` args) | Response JSON | Notes |
| :-- | :--- | :--- | :--- | :--- | :--- |
| 1 | `tokizora_version` | `getVersion` / `wasm_version` | `{}` | `string` (`core_version()`, `"0.1.0"` at base) | |
| 2 | `tokizora_project_day` | `projectDay` | `{ dateStr: "YYYY-MM-DD", viewTz: string, quietHours?: QuietHoursConfig \| null }` | `ProjectedDay` | `QuietHoursConfig = { startMin?, endMin?, collapsed?, seamPx?, pxPerHour? }`, defaults `0, 360, true, 28, 64` |
| 3 | `tokizora_project_range` | `projectRange` | `{ startDate, endDate, viewTz, quietHours? }` | `ProjectedRange` | inclusive dates; recurrence expands only inside this window |
| 4 | `tokizora_list_items` | `listItems` | `{}` | `CalendarItem[]` | |
| 5 | `tokizora_list_unscheduled` | `listUnscheduled` | `{}` | `CalendarItem[]` | TBD / unscheduled backlog |
| 6 | `tokizora_get_item` | `getItem` | `{ itemId: string }` | `CalendarItem \| null` | |
| 7 | `tokizora_parse_quick_add` | `parseQuickAdd` (engine method and free fn) | `{ input: string, referenceLocal: "YYYY-MM-DDTHH:mm:ss", viewTz: string }` | `ParsedQuickAdd` = `{ draft: CalendarItem, tokens: ParsedToken[], summary: string }` | pure, no engine state |
| 8 | `tokizora_apply_command` | `applyCommand` | `{ command: Command, nowMs?: number \| null }` | `EngineMutationResult` | `Command`: `{kind:"createItem",item}`, `{kind:"updateItem",item}`, `{kind:"deleteItem",itemId}`, `{kind:"scheduleItem",itemId,timeMode}`, `{kind:"bulkShift",itemIds,deltaMin}` |
| 9 | `tokizora_bulk_shift_remaining` | `bulkShiftRemaining` | `{ dateStr, afterMinute: 0..65535, deltaMin: i32, viewTz, nowMs? }` | `EngineMutationResult` | atomic single `BulkShift`; non-integer / out-of-range -> `invalidArgument` |
| 10 | `tokizora_undo` | `undo` | `{ nowMs? }` | `EngineMutationResult \| null` | `null` when nothing to undo |
| 11 | `tokizora_redo` | `redo` | `{ nowMs? }` | `EngineMutationResult \| null` | |
| 12 | `tokizora_flush_due_sync` | `flushDueSync` | `{ nowMs? }` | `PendingSyncOperation[]` | drains ops with `deadlineMs <= nowMs`; flips `pendingPush` to `clean` |
| 13 | `tokizora_pending_sync_operations` | `pendingSyncOperations` | `{}` | `PendingSyncOperation[]` | `{ itemId, kind: "upsert" \| "delete", item: CalendarItem \| null, deadlineMs }` |
| 14 | `tokizora_can_undo` | `canUndo` | `{}` | `boolean` | |
| 15 | `tokizora_can_redo` | `canRedo` | `{}` | `boolean` | |
| 16 | `tokizora_pending_sync_count` | `pendingSyncCount` | `{}` | `number` | |
| 17 | `tokizora_next_sync_deadline_ms` | `nextSyncDeadlineMs` | `{}` | `number \| null` | `CoreBridge.nextSyncDeadlineMs()` returns `number \| undefined`; the transport maps `null` to `undefined` |
| 18 | `tokizora_export_snapshot` | `exportSnapshot` | `{}` | `EngineSnapshot` = `{ version?: number, items: CalendarItem[] }` | |
| 19 | `tokizora_export_snapshot_json` | `exportSnapshotJson` | `{}` | `string` | |
| 20 | `tokizora_load_snapshot` | `WasmEngine.fromSnapshot` | `{ snapshot: string \| EngineSnapshot }` | `void` | replaces engine + SQLite contents (import / restore) |
| 21 | `tokizora_reset_engine` | `new WasmEngine(initialItems)` (used by `resetDemoData`) | `{ initialItems?: CalendarItem[] \| null }` | `CalendarItem[]` | clears history and pending sync; rewrites SQLite |
| 22 | `tokizora_get_preferences` | `CoreBridge.getPreferences` | `{}` | `UserPreferences` = `{ theme, viewTz, secondaryTimeZones, viewMode, quietHoursCollapsed, tbdDrawerOpen }` | bridge-level, not an engine export |
| 23 | `tokizora_update_preferences` | `CoreBridge.updatePreferences` | `{ patch: Partial<UserPreferences> }` | `UserPreferences` | sanitised; same primary/secondary swap rule as `CoreBridge.updatePreferences` |

`EngineMutationResult` = `{ undoLabel: string, affectedIds: string[], pendingSyncDeadlineMs: number | null, canUndo: boolean, canRedo: boolean, pendingSyncCount: number }`. Rows 22-23 are the only commands without a `WasmEngine` twin. LATER additions (not R2): `tokizora_list_pending_outbox`, `tokizora_ack_sync` (once `tokizora-sync` exists).

### Rust handler shape (R2)

```rust
pub struct DesktopState {
    pub engine: std::sync::RwLock<tokizora_core::TokizoraEngine>,
    pub db: std::sync::Mutex<rusqlite::Connection>,
    pub debounce: DebounceHandle,           // section 6
}

#[tauri::command]
pub fn tokizora_apply_command(
    state: tauri::State<'_, DesktopState>,
    app: tauri::AppHandle,
    command: tokizora_core::Command,
    now_ms: Option<i64>,
) -> Result<tokizora_core::EngineMutationResult, IpcError> {
    let now = now_ms.unwrap_or_else(clock::now_ms);   // never core's wasm-only default of 0
    let mut engine = state.engine.write().map_err(IpcError::poisoned)?;
    let before = engine.clone();                       // restores on DB failure
    let res = engine.apply(command, now)?;             // CoreError -> IpcError via From
    if let Err(e) = state.persist(&engine, &res.affected_ids, now) {
        *engine = before;                              // keep engine and SQLite identical
        return Err(e);
    }
    state.debounce.rearm(&app, engine.next_sync_deadline_ms());
    Ok(res)
}
```

Read-only commands take `read()`. Every mutating command (`apply_command`, `bulk_shift_remaining`, `undo`, `redo`, `flush_due_sync`, `load_snapshot`, `reset_engine`) takes `write()` and uses the same persist-then-rearm sequence.

## 4. Error Contract

- `tokizora_core::CoreError` already implements `Serialize` as `{ "kind": <camelCase>, "message": <string> }` (`#[serde(tag = "kind", content = "message", rename_all = "camelCase")]`). The 14 kinds: `invalidTimeZone`, `invalidTimestamp`, `invalidDateTime`, `invalidDate`, `invalidTimeRange`, `invalidRecurrenceRule`, `itemNotFound`, `invalidCommand`, `parseError`, `serializationError`, plus (r3) `layerReadOnly`, `layerNotFound`, `invalidLayer`, `seriesDaysFixed`. The WASM layer adds an 11th, boundary-only kind `invalidArgument` (`CoreErrorKind` in `tokizora_wasm.d.ts`).
- `IpcError` (new, `error.rs`) serializes as `{ kind: CoreErrorKind, message: string }` and implements `From<CoreError>`, `From<rusqlite::Error>`, and lock-poison. Argument deserialisation failures (Tauri rejects with a plain string before the handler runs) are mapped to `invalidArgument` in `TauriTransport`. SQLite failures map to `serializationError` with a `storage:` message prefix in R2; a dedicated `storageError` kind would require extending `CoreErrorKind` on every platform and is intentionally not added.
- `TauriTransport` throws `Object.assign(new Error(message), { kind })` so `error.kind` matches `TokizoraWasmError.kind` and the existing bridge QA tests can run against both transports.

## 5. SQLite Persistence Plan (R2)

`rusqlite` with the `bundled` feature (no system SQLite), file `<app_data_dir>/tokizora.db`.

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
```

Migrations: `PRAGMA user_version` + embedded `migrations/NNNN_*.sql` run in order at startup; never edit a shipped migration.

### 5.1 Local schema (`migrations/0001_local.sql`)

Local tables intentionally track `supabase/migrations/20261222023615_initial_schema.sql` column names so a future sync layer maps rows 1:1, with these **deliberate differences**: no `user_id`/RLS (single local user); **`id` and `calendar_id` are `TEXT`** because core ids are free-form strings (seed ids look like `seed-ctx-q4-sprint`, the default calendar id is `"local"`); enums use the Postgres snake_case spelling; booleans are `INTEGER 0/1`.

```sql
CREATE TABLE calendar_items (
  id                    TEXT PRIMARY KEY,
  calendar_id           TEXT NOT NULL DEFAULT 'local',
  external_id           TEXT,
  ical_uid              TEXT,
  etag                  TEXT,                       -- sync-only sidecar, not in core CalendarItem
  item_kind             TEXT NOT NULL CHECK (item_kind IN ('context','event','task','tbd_draft')),
  title                 TEXT NOT NULL,
  notes                 TEXT NOT NULL DEFAULT '',
  location              TEXT NOT NULL DEFAULT '',
  time_mode             TEXT NOT NULL DEFAULT 'unscheduled'
                          CHECK (time_mode IN ('fixed_utc','floating_local','all_day','unscheduled')),
  start_utc             TEXT, end_utc TEXT,         -- RFC 3339 strings exactly as core stores them
  start_local           TEXT, end_local TEXT,       -- YYYY-MM-DDTHH:mm:ss, no offset
  origin_tz             TEXT,
  start_date            TEXT, end_date TEXT,        -- YYYY-MM-DD, inclusive
  prep_min              INTEGER NOT NULL DEFAULT 0, -- u16 in core
  travel_min            INTEGER NOT NULL DEFAULT 0,
  recovery_min          INTEGER NOT NULL DEFAULT 0,
  checklist             TEXT NOT NULL DEFAULT '[]', -- JSON [{id,label,done}]
  color_hex             TEXT,
  rrule                 TEXT,
  recurrence_master_id  TEXT,                       -- exception overrides point at the master
  original_start_utc    TEXT,
  is_cancelled          INTEGER NOT NULL DEFAULT 0,
  is_completed          INTEGER NOT NULL DEFAULT 0,
  sync_state            TEXT NOT NULL DEFAULT 'local_only'
                          CHECK (sync_state IN ('local_only','clean','pending_push','conflict')),
  position              INTEGER NOT NULL,           -- preserves Vec order of engine.list_items()
  updated_at_ms         INTEGER NOT NULL
);
CREATE INDEX calendar_items_master_idx ON calendar_items (recurrence_master_id);
CREATE INDEX calendar_items_kind_idx   ON calendar_items (item_kind, time_mode);

CREATE TABLE sync_outbox (                         -- created in R2, consumed LATER (SYNC.md)
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id         TEXT,
  operation       TEXT NOT NULL CHECK (operation IN ('upsert','delete')),
  payload         TEXT NOT NULL DEFAULT '{}',       -- serialized PendingSyncOperation
  idempotency_key TEXT NOT NULL UNIQUE,
  not_before_ms   INTEGER NOT NULL,                 -- = PendingSyncOperation.deadlineMs
  attempt_count   INTEGER NOT NULL DEFAULT 0,
  last_error      TEXT,
  processed_at_ms INTEGER,
  cancelled_at_ms INTEGER
);
CREATE INDEX sync_outbox_active_idx ON sync_outbox (not_before_ms)
  WHERE processed_at_ms IS NULL AND cancelled_at_ms IS NULL;

CREATE TABLE preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);  -- theme, viewTz, secondaryTimeZones (JSON), viewMode, quietHoursCollapsed, tbdDrawerOpen
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);         -- snapshot_version, seeded
```

Deferred to LATER (created when `tokizora-sync` lands): `connected_accounts`, `calendars`, `item_dedup_links`, `privacy_mirror_rules`, `mirror_instances` and the provider sync-token columns, copied from the Supabase migration. In R2 a single implicit calendar `local` exists.

### 5.1a Schema v2 (`migrations/0002_layers_prefs.sql`, shipped in r3)

v1 databases upgrade in place at startup (`PRAGMA user_version` 1 → 2):
- `calendar_items.recurrence_origin_tz TEXT` and `recurrence_tz_mode TEXT CHECK (… IN ('origin','follow_current'))` for recurring `FixedUtc` masters (separate from the FloatingLocal `origin_tz` column, matching Supabase `0003`).
- `layers` table: id, name, colour, sharing JSON (owner, members, roles, remote id) and the local subscription (`show_on_home`, `color_override`, `muted`).
- Engine preferences (`EnginePreferences` JSON: `syncLocalOnlyItems`, `defaultRecurrenceTzMode`) under `meta` key `engine_preferences`; host UI preferences stay separate.

**IPC additions (r3, at parity with `WasmEngine` / `WasmCoreTransport`):**
- `tokizora_list_layers` → `Layer[]`; `tokizora_get_engine_preferences` → `EnginePreferences`.
- `tokizora_import_ics { text, options? }` → `IcsImportSummary` (transport method `importIcs`), plus `tokizora_dispatch_json` for `EngineRequest` (used by the web code for `searchItems`, `adjustTime` and everything that goes through the transport's `ask`). Edit > Find… (⌘F) opens search through the `menu:search` event.
- `tokizora_project_day` / `tokizora_project_range` accept `includeHiddenLayers`.
- Layer and preference mutations go through `tokizora_apply_command` (`UpsertLayer`, `DeleteLayer`, `SetLayerSubscription`, `SetPreferences`).

**File drop:** `tauri.conf.json` sets `dragDropEnabled: false` so the webview's HTML5 drag-and-drop delivers `.ics` files to the shared web import UI (instead of Tauri's native drop event).

### 5.1b Schema v3 (`migrations/0003_travel.sql`)

Stores travel settings and per-item travel plans locally (never in the sync outbox). IPC: `tokizora_get_travel_state`, `tokizora_plan_travel_requests`, `tokizora_apply_travel_estimates`. See [TRAVEL.md](./TRAVEL.md).

### 5.1c Schema v4 (`migrations/0004_item_alerts.sql`)

Adds `calendar_items.alert_lead_min` (nullable integer): the notice for one item (`alertLeadMin`).

### 5.2 Core model to columns

| Core field (`CalendarItem`, camelCase JSON) | Column | Conversion |
| :--- | :--- | :--- |
| `id`, `calendarId`, `externalId`, `icalUid` | `id`, `calendar_id`, `external_id`, `ical_uid` | direct |
| `kind` (`context \| event \| task \| tbdDraft`) | `item_kind` (`context \| event \| task \| tbd_draft`) | camelCase to snake_case |
| `title`, `notes`, `location` | same | direct (`null` normalised to `''`, like core's `deserialize_null_string`) |
| `timeMode.kind` (`fixedUtc \| floatingLocal \| allDay \| unscheduled`) | `time_mode` (`fixed_utc \| floating_local \| all_day \| unscheduled`) | camelCase to snake_case |
| `timeMode.startUtc` / `endUtc` | `start_utc` / `end_utc` | strings as-is (never re-format; undo must be byte-identical) |
| `timeMode.startLocal` / `endLocal` / `originTz` | `start_local` / `end_local` / `origin_tz` | strings as-is |
| `timeMode.startDate` / `endDate` | `start_date` / `end_date` | inclusive dates |
| `buffers.prepMin` / `travelMin` / `recoveryMin` | `prep_min` / `travel_min` / `recovery_min` | `u16` to INTEGER |
| `checklist` | `checklist` | JSON text |
| `colorHex` | `color_hex` | direct |
| `rrule`, `recurrenceMasterId`, `originalStartUtc`, `isCancelled` | `rrule`, `recurrence_master_id`, `original_start_utc`, `is_cancelled` | master and exception overrides stored as rows; expansion stays in core, viewport-only |
| `isCompleted` | `is_completed` | bool to 0/1 |
| `syncState` (`localOnly \| clean \| pendingPush \| conflict`) | `sync_state` (`local_only \| clean \| pending_push \| conflict`) | camelCase to snake_case |

Everything Tokizora-specific (`buffers`, `checklist`, `kind`, floating times, `originTz`) lives only in these first-class columns (sidecar pattern); nothing is ever written into an external `notes` / `description` field.

### 5.3 Mutation + persistence transaction (R2)

For every mutating command, under the engine write lock:

1. `before = engine.clone()`; run the core call with `now = nowMs ?? clock::now_ms()`.
2. Open a `rusqlite::Transaction`:
   - For each id in `EngineMutationResult.affectedIds`: `engine.get_item(id)` then upsert the row, or `DELETE` when it returns `None`. Rewrite `position` for all rows when order changed (create/delete).
   - Reconcile `sync_outbox`: for each op in `engine.pending_sync_operations()`, upsert the active row for that `item_id` with `not_before_ms = op.deadlineMs`; for every active outbox row whose `item_id` is **no longer** in `pending_sync_operations()` (an undo returned it to baseline), set `cancelled_at_ms = now`.
3. Commit. On any SQLite error: roll back, restore `*engine = before`, return `IpcError { kind: "serializationError", message: "storage: ..." }`.
4. `debounce.rearm(...)` (section 6).

Cold start: read all rows ordered by `position`, then `TokizoraEngine::with_items(items)`. History and the pending-sync map are intentionally **not** persisted (runtime state in core). First launch with an empty DB: the frontend calls `tokizora_reset_engine` with no items (web's `resetCalendar([])`), which marks the database as used; the calendar starts empty and first-run setup is offered once. A new database's preferences use the Mac's own time zone with no companion zone.

## 6. The 5-Second Sync-Debounce Hook (R2)

Core contract: `SYNC_GRACE_WINDOW_MS = 5000`; `apply` / `undo` / `redo` / `bulk_shift_remaining` (re)set the per-item deadline to `now + 5000` (trailing debounce: a second edit to the same pending item pushes its deadline out again); an `undo` that restores an item's baseline removes it from the pending map (so it never flushes); `flush_due_sync(now)` drains ops with `deadline <= now` and flips `pendingPush` to `clean` (`localOnly` stays).

Rust side (`debounce.rs`), mirroring `useTokizoraEngine`'s timer (`setTimeout(nextSyncDeadlineMs - Date.now() + 30`, minimum 25 ms):

1. `DebounceHandle::rearm(app, deadline: Option<i64>)` cancels the previous `tauri::async_runtime` task and, if `Some(deadline)`, sleeps `max(25, deadline - now + 30)` ms.
2. On wake: take `engine.write()`, `ops = engine.flush_due_sync(now)`, persist the status changes (items now `clean`), mark matching outbox rows `processed_at_ms` (R2 no-op sink), emit the Tauri event `tokizora://sync-flushed` carrying `PendingSyncOperation[]`, then `rearm` again if deadlines remain.
3. `trait SyncSink { fn dispatch(&self, ops: Vec<PendingSyncOperation>); }` with `NoopSink` in R2. LATER: `tokizora-sync`'s `OutboxDispatcher` implements it ([SYNC.md](./SYNC.md)).
4. The frontend keeps the 5s Undo-toast countdown (`BulkShiftBar`); it may listen to `tokizora://sync-flushed` to refresh `pendingSyncCount` instead of polling.

Acceptance tests (Rust, in `src-tauri`): apply, then `pending_sync_count == 1`; `undo` inside the window gives `pending_sync_count == 0` and the outbox row has `cancelled_at_ms`; apply again, advance the clock 5 s, exactly one `upsert` flushes and the item is `clean`.

## 7. Native OS Integrations

Code: `src-tauri/src/shell.rs` (menu, tray, panel, shortcut, window behaviour), `alerts.rs`, `settings.rs`; web side in `apps/web/src/desktop/`.

- **Two windows.** `main` is the calendar. `panel` is a small frameless window used by both the tray and the shortcut. Both load the same bundle; `App.tsx` picks the root by window label. The panel talks to `TauriCoreTransport` directly (never `useTokizoraEngine`, which seeds demo data) and emits `tokizora://engine-changed` after adding, so `main` refreshes.
- **Menu events.** Native menu items emit `tokizora://menu` with an action id. Undo/Redo edit text when a field has focus, otherwise the calendar. A shortcut the page handles is `preventDefault`ed, so WebKit does not also run the menu item.
- **Closing `main` hides it.** Alerts, the tray and the shortcut keep working; the Dock icon brings it back; Quit exits.
- **Settings** (`desktop_settings` JSON in `meta`): alerts on/off (default off), alert lead time, shortcut on/off (default on). A change is saved only if the OS accepted it.
- `macOSPrivateApi` is on for the panel's transparent corners. This rules out the Mac App Store; direct notarized distribution (section 8) is unaffected.

| Capability | Plugin / crate | Behaviour |
| :--- | :--- | :--- |
| System-wide Quick Add (built) | `tauri-plugin-global-shortcut` | `CmdOrCtrl+Alt+K` opens the panel near the top of the screen the pointer is on. `Cmd+Shift+K` was dropped because common editors and chat apps use it |
| Menu-bar / tray agenda (built) | Tauri `TrayIconBuilder` | monochrome calendar-and-spark template icon; left click opens the panel under it (context ribbons, all-day items, today's events as titled rows; a row opens the event in `main`); right click shows the menu |
| Departure alerts (built) | `tauri-plugin-notification` + 15 s timer; rules in `tokizora_core::alerts` (shared with iOS) | one alert per occurrence at `start - prep - travel - lead`. Skips completed, muted, hidden and busy-only events. `lead` is the event's own choice (`alertLeadMin`, up to a week) or the app's setting. Catches up after sleep, or after the app was closed, if the event has not started (`last_alert_check_ms` in `meta`). On macOS the alert has a "Running late" button (15 or 30 min) that moves that event and the rest of its day, and a click opens the event; these go through `mac-notification-sys`, because the plugin has no buttons on desktop. Not yet seen on screen |
| Open at login (built, macOS 13+) | `SMAppService` in `src/login_item.rs` | a switch in Settings, off by default. macOS keeps the answer, so it is read from there each time; started this way, the window stays hidden. Not yet tried for real |
| Secrets (LATER) | `keyring` | Supabase refresh token / local encryption key; provider tokens live in Supabase Vault (`connected_accounts.vault_secret_id`) |
| Opening `.ics` files from Finder (built, macOS) | `fileAssociations` in `tauri.conf.json`, `src/files.rs` | double-click or "Open With"; files wait in Rust until the page collects them (`tokizora_take_opened_files`), and the page asks before adding. Windows and Linux pass the file as a start argument instead, which is not handled yet |
| Deep links (LATER) | `tauri-plugin-deep-link` | `tokizora://` callbacks |
| Auto-update (LATER) | `tauri-plugin-updater` | signed update manifests (section 8) |

Capabilities (`capabilities/default.json`): `core:default` for `main` and `panel`. Notifications and the shortcut are driven from Rust, so neither plugin is exposed to the page. No `fs`, `shell`, or `http` plugin.

## 7a. Backup and restore (item 1.1)

**What exists.** Settings has a **Backup** section (`BackupSection.tsx`); the Rust side is `src/backup.rs`.
- **Daily copy.** A background loop checks 5 s after start and then every minute. A copy is needed when no file in `backups/` (next to `tokizora.db`) carries today's date in the view zone. It is skipped for an empty calendar, so empty copies never push good ones out. File work runs off the window thread; the engine lock is held only while the text is made. Names are exactly `Tokizora YYYY-MM-DD HHMM.json` (digits checked); only regular files with that name are ever listed, read or pruned. The newest 14 are kept. Files are written to a temp name, synced, then renamed.
- **Chosen folder** (iCloud Drive works). Stored as a path in `meta` key `backup` with the last copy time and last error. It gets the same copy and the same pruning. Choosing a folder makes a copy there at once. If the folder vanished or cannot be written, the copy in `backups/` is still made and the failure is shown in coral in Settings. The same applies to a failure of `backups/` itself. After any failure, copies are retried about hourly, and at once by **Back up now**. One mutex serialises tick, Back up now, choose and stop.
- **Back up now** writes to `backups/` and the chosen folder (refused with a plain message for an empty calendar).
- **Restore.** The page passes backup text (a file, a daily copy read by name, or what the last restore replaced). Under the engine write lock the host restores on a clone, writes what is replaced to `before-restore.json` in the data folder (never matches the copy pattern), then replaces the SQLite contents and empties `sync_outbox` in one transaction, then swaps the engine. Any error leaves engine, database and the earlier `before-restore.json` as they were. Undo history is cleared; the debounce is rearmed with no deadline. **Bring back** restores `before-restore.json` through the same question.
- **Seeding.** The page seeds the demo only when `tokizora_is_new_database` is true (no `meta.seeded`, no items, no layers), so an emptied or restored calendar is never refilled. `replace_all_items` and restore both write `seeded`.
- Commands: `tokizora_backup_status | _now | _choose_folder | _stop_folder | _list | _read`, `tokizora_restore_backup`, `tokizora_replaced_backup`, `tokizora_is_new_database`. The page never sends a path. Error kind `invalidBackup` carries a message for the user.
- The backup reminder note of the web app never shows here.

**Not verified.** The folder picker (`NSOpenPanel` through `objc2-app-kit`, completion handler on the main thread) compiles but was never opened or clicked through, and the iCloud Drive folder was never tried. The page is tested against a stubbed host (`e2e/desktopHost.ts`), the host against real files and SQLite (`tests/backup_desktop.rs`).

## 7b. Week start and clock style (item 1.2)

What exists:
- The week starts on the day the device says (Sunday, Monday or Saturday) and times are written in the device's clock (`2:30 PM` or `14:30`). Settings has "Week starts on" (As on this device, Sunday, Monday, Saturday); the choice is the `weekStart` preference and "As on this device" clears it.
- The engine is told the device facts with `setDeviceLocale {hour12, weekStart}`. They are never stored, so a backup restored on another machine follows that machine. Web reads `Intl` (`resolvedOptions().hourCycle`, `Locale.getWeekInfo()`). The Mac host asks macOS directly (`src-tauri/src/locale.rs`: `NSDateFormatter dateFormatFromTemplate:"j"` and `NSCalendar firstWeekday`) through the new `tokizora_sync_device_locale` command, and re-asks on window focus and on every alert tick. Off macOS it uses the page's answer.
- Month and week views come from the engine: `projectMonth {month, viewTz}` returns whole weeks (4 to 6). Labels, alerts, Find a time, trips and Quick Add (including "next week") follow the same clock and first day. The time fields in the item form show the device clock and accept either style.
- Week cards write `2:30–3:30 PM` when both ends share AM/PM; in 24-hour it is `14:30–15:30`.

Behaviour notes:
- I used the autoupdating NSCalendar and NSLocale variants, so a change in System Settings is seen without a restart.
- Tests: `week-and-clock.test.ts`, `week-and-clock.e2e.ts` (en-US, de-DE, a changing device, 375 px, Mac stub), `tests/locale_desktop.rs`. Older e2e files that assert 24-hour text pin `locale: 'en-GB'`.

Not verified: the real macOS toggle for 24-hour time and first weekday (only the pure parsing and a "answers something" test run), and `Locale.getWeekInfo()` in Firefox (falls back to Monday-first when missing).

## 7c. Built-in holidays (item 1.3)

What exists:
- Calendars has a "Holidays" card with one switch each for Japan and the United States (several can be on). The switches write the `holidays` engine preference with the usual reversible `setPreferences` command, so they back up, restore and survive a restart like every other setting. Nothing about them reaches a sync queue.
- The days are worked out by the core for the range on screen and arrive as all-day items with ids and calendar ids starting `holidays:`. They are shown in Day, Week and Month, and found by Search (the next one of each). They are never stored, exported, counted in conflicts or plans, or alerted about.
- Japanese holidays show the English name with the Japanese name under it (`lang="ja"`) on Day and Week cards; Month pills show the English name only. A holiday that falls on the same day as your own all-day event sits beside it.
- Pressing a holiday (mouse, Enter on a focused pill, or a Search result) opens a small read-only card: name, Japanese name, date, calendar. There is no form, so nothing can edit, move, delete, complete, duplicate or export one. The one check is `isBuiltInItem` (`holidays:` and `device:` ids), made in `handleSelectItem` before the inspector is ever considered.
- `listHolidayCalendars` is a transport method (web and Mac) and part of every view snapshot.

Tests: `holidays.test.ts` (names, both calendars, read-only refusals, backup round trip), `holidays.e2e.ts` (week and month, keyboard, Search, reload, off again), `tests/holidays_desktop.rs` (the choice survives a restart, no row is ever written, edits are refused).

Not verified: the real Mac app (the host tests run against SQLite without the window). Turning holidays on or off reads "Change sync & timezone preferences" in the Undo toast: that label is the core's (`engine.rs`) and a more fitting one needs a core change.

## 7d. First-run setup (item 1.4)

What exists:
- A calendar that has just been made opens "Make it yours" ("You can change all of this later in Settings."): Theme (Yozora or Asazora, shown at once), Week starts on, Holidays (None, Japan, United States, several allowed) and, in the Mac app only, "Alert me before events". Every row starts on its calm default. Done keeps the choices; Skip, Escape, the backdrop and the close button all count as Skip and put the theme back.
- Shown once. Web: the browser has no saved calendar when the engine starts, and `tokizora.v1.setupSeen` is written before the sheet appears (a browser that will not keep the mark never shows it). Mac: `tokizora_is_new_database` was true before the demo was seeded. Never after saved data, a recovery from damaged data, or a restored backup; the backup reminder and everything else wait while it is open.
- All engine choices go in one `setPreferences` command, then the engine is rebuilt from its own snapshot (`reloadFromSnapshot`: web engine swap, Mac `tokizora_export_snapshot_json` then `tokizora_load_snapshot`). The choices are where the calendar starts: Undo is disabled, no toast says "changed", nothing is queued for sync, and the device locale is kept. A Done with every default stores nothing.
- The Mac alert switch asks nothing until Done; then it uses the Settings path (`tokizora_update_desktop_settings`), so the system asks for notification permission once. A refusal leaves alerts off and shows nothing.

Tests: `setup.test.ts`, `setup.e2e.ts` (once, Skip, Escape, Done and reload, nothing to undo, saved data, recovery, 375 px, Mac stub), and `loading_the_own_snapshot_after_setup_leaves_nothing_to_undo_and_keeps_everything` in `tests/holidays_desktop.rs`. `openApp` in the e2e fixtures marks setup as seen unless `setup: true` is passed.

Not verified: the real macOS notification permission prompt, and a real first launch of the built Mac app (never opened by this work).

## 7e. Features on the shared engine (section 2)

Requests that need no host code of their own go through one transport method, `ask(request)` (`src/bridge/ask.ts` lists them with their answers), which is `tokizora_dispatch_json` on the Mac and `dispatchJson` plus a save in the browser. Components reach the engine through `useEngine()` and `useAnswer(request)` (`src/hooks/engineContext.ts`). `setDeviceLocale` now carries the device's time zone: the host reads macOS, the web `Intl`.

- **Copy free times (2.1):** Find a time has **Copy as text**: one line per time shown, with the comparison zone in brackets. The text is asked for before the press, because WebKit only allows copying within it. The clipboard inside the real Mac app is not verified.
- **Alert per calendar (2.2):** in the Mac app only, each calendar in Calendars has an **Alert** row with the choices of an event (first: As in Settings), stored as `subscription.alertLeadMin`; As in Settings sends `null`, so the stored value really goes away. Not offered for `device:` or holiday calendars. The event form's first alert choice says which value applies ("As in Work: 30 min before", else "As in Settings: 5 min before") and follows the calendar picked in the form. Covered by a host test that an event without a lead of its own is alerted at its calendar's, also after a restart. The real notification timing is not verified.
- **Countdowns (2.3):** `CountdownLine` shows up to two of `countdowns` at the right end of the TopBar's first row from 1000 px wide (gold star, title cut at 180 px, "tomorrow" or "in 12 days" worked out from `days`); on narrower screens Day view gets one entry in a slim row under the TopBar, and nothing is drawn when there is nothing to count. Pressing opens a trip's sheet or the item's form. It asks again when the day changes. The item form has **Count down the days** (not for daily repeats or unscheduled items); `countdown` is written only when it differs from the kind's default (trips yes, others no). The trip sheet's head says "Tomorrow" or "in 12 days" before it begins, and the ribbon's label and tooltip carry the same words; a trip with `countdown: false` says nothing. The ribbon tooltip (`title`) is not verified in the Mac webview.
- **Busy shading (2.4):** each Month cell takes the gold-soft token at 20, 38 or 55 percent of its strength for busy levels 1, 2 and 3 (`src/utils/busyShade.ts`); today's cell shows its own level, the dimmed days of other months keep their dimming, and the day's spoken name gains "busy" (2) or "very busy" (3), whatever the switch says. `src/__tests__/view-views.test.ts` computes the contrast of day numbers, pill titles and times, ribbons and today's mark on every strength in both themes; the strengths are the largest that keep `textTertiary` at 4.5:1. Settings > Appearance > **Shade busy days** is on by default and is the first of the yes/no view choices, kept together as `UserPreferences.switches` (typed `ViewSwitch`, defaults in `src/bridge/preferences.ts`, `engine.setSwitch(name, on)`). In the browser a patch merges key by key and drops unknown names and non-booleans; the Mac host stores the same as one JSON value under the `switches` preference key and accepts any name with a boolean, so later switches need no host change. Older saved preferences load with none set. Not verified: the Mac app itself, only the host's tests and the browser against a faked host.
- **Templates (2.6):** the event form has **Save as template…** (a small dialog with the title suggested and selected; Enter saves; a name that exists is replaced and the dialog says so), through `templateFromItem` and `upsertTemplate`, undo note "Saved template “Gym”". Quick Add and the Mac's quick panel show up to 8 template chips under the field while it is empty or starts with a slash, narrowed by what follows; a press fills the field with `/Name ` and leaves the caret at the end. The chip inserts the dashed form (`/Team-sync `), which the core takes as one word for "Team sync"; the core also takes the words separated by spaces and the joined form. Settings has a **Templates** list; a row opens **TemplateEditor** (name, title, kind, calendar, timed / all day / no time, length, prep / travel / recovery, location, notes) with Save and Delete, both undoable; a taken name is refused in words. The panel's chips are covered against the stubbed host only, not in the real panel window.
- **Moon and sun (2.9):** Settings has **Moon and sun**: "Off" or the chosen city with **Change…**, which opens a search field and about a screen of `listCities` (names that start with the text first, accents and case ignored; **Off** is the first choice while the field is empty). The city is the engine preference `skyCity`; clearing it sends `null`, which the web engine and the Mac host both really clear (`tests/sky_desktop.rs` restarts the host between choosing and clearing). `useSky(start, end)` gives the days of the shown range, only with a city. `MoonDisc` (react-native-svg) draws the lit share as a half circle plus a half ellipse (`src/utils/moon.ts`), lit on the right while waxing and mirrored for cities south of the equator, never an emoji. The Day header shows the moon and "06:47 ↑  16:44 ↓" (the core's labels, or its polar text) as one element read as "Waxing crescent, 14% lit. Sunrise 6:47, sunset 16:44."; Week shows nothing. Month shows a 10 px moon beside the number on the four principal phases (the core names each on exactly one day) and adds the phase name to the day's spoken label. Not verified: the Mac app itself, very large text in the Day header.

## 7f. The second list

- **Golden hour, blue hour, twilight (L2.1):** with a city chosen, the Day header's sky line is a button that opens a small Sky card (moon with its lit share, sunrise, sunset, then the bands with the core's labels, morning first; the polar text when the sun does not rise). Settings > Moon and sun adds **Show golden and blue hour** (view switch `goldenHours`, off) and **Golden hour ends at the horizon** (`goldenAboveHorizon`). With the switch on, 3 px marks at the right edge of the hour gutter show golden (gold), blue (periwinkle) and astronomical twilight (dim) for the day, or for today (else the first day) in Week; they follow the grid's own minute-to-pixel mapping. Looked at in Chrome only; the Mac WebView is not run.
- **Dynamic sky (L2.2):** the stored `theme` may be `dynamic` (the web preferences and the host's `db.rs` accept it; the drawn `ThemeMode` is still Yozora or Asazora). The engine hook resolves it once, high up, from `skyLight` of now (Asazora at half light or more), again every minute; before the first answer, or when refused, day is 7:00 to 18:00. Settings > Appearance has three chips, the TopBar button and the Mac menu switch between the two fixed themes (from dynamic: the opposite of what is shown), and the quick panel resolves it too. With it chosen, Day and Week columns get a gradient between the two canvas colours through the grid's minute mapping (today's light, else the first day's), cards and buffer wings get an opaque ground, and grid lines change ink with the light; `sky-theme.test.ts` checks the theme's primary text at 4.5:1 on all 97 stops. Looked at in Chrome only; no animated flip was built.
- **All-day drawer (L2.3):** Day and Week show at most 3 all-day items per day (2 under 600 px wide) in the core's order, then **+N more**, which opens the rest in place and turns into **Show less**; the choice is kept per day while the app is open, not saved. A conflict is never hidden and a lone leftover item is shown instead of "+1 more". The opened row takes at most 40% of the height, then scrolls. Looked at in Chrome only; trip ribbons are a separate row and not counted.
- **Tentative events (L2.4):** the item form has a **Tentative** switch ("Holds the time, but may still change.") for anything with a day, not for unscheduled items; a read-only item shows it as a line of text. A tentative timed card, all-day pill and trip ribbon get a dashed 1px edge in their own colour (coral when in conflict), their fill at half strength, and a small "?" in the secondary colour beside the title, so it stays when the title is cut; the spoken label ends ", tentative". Month pills and the quick panel's rows show only the "?". Buffer wings are unchanged. Quick Add's word `tentative` stays in the draft and the preview shows a TENTATIVE badge. Text contrast on the softer fill is checked against canvas and grid well in both themes by a unit test. Not verified in the real Mac window or with a screen reader.
- **Soften repeating events (L2.5):** Settings > Appearance has **Soften repeating events** (view switch `softenRepeating`, off). With it on, event cards, month pills and all-day items of a series (`isRecurring`, `recurrenceMasterId` or `rrule`) keep 60% of their fill and half of their border, with the text unchanged and the border never dashed; busy blocks are left as they are. A tentative item keeps its own dashed look and is not softened further. Looked at in Chrome only.
- **Running late moves what can move (L2.6):** the item form has **Can move if I’m late** for timed events and tasks (`isFlexible`, written only when it differs from the kind's default: tasks yes, events no). When today is among the days shown, the dock's +15 and +30 call `runLate` from now in the view zone and show the core's summary as the note (what moved as title, "Stopped before …" as detail), with Undo; **Move everything** swaps in the old +15 +30 +60 and **Back**. The Mac alert's Running late button does the same from now and its notification repeats the summary, adding "Undo in Tokizora to put it back." only when something moved. Not verified: the real notification on macOS.
- **After it is done, and counted years (L2.7):** for tasks the form's Repeats row adds **Days after it is done…** (`repeatAfterDays`, 14 at first, 1 to 3650; it clears `rrule`, any other choice clears it, and so does changing the kind; unscheduled tasks get only Never and this choice). Saving it asks no scope question. Ticking off such a task, by any route, shows `Done “Water plants”. Next: 27 Dec` (or "week of 11 Jan", "January"), worked out from the item the core added, in the view zone, in one place (`pushToastFromMutation`). Yearly items get **Counts from** (four digits, not after the item's year). Every shown title goes through `shownTitle(item)` (`displayTitle ?? title`), and `displayTitle` and `copies` are removed from anything sent to the engine in `toAsyncTransport`. Not verified: the Mac app itself.
- **This week and this month (L2.8):** the TBD drawer's sections come from `taskBuckets`: This week, This month, Later (hidden when empty, folded at first) and Someday, each with its count, a fold button (`aria-expanded`, kept while the app is open) and a quiet line when empty; they replace the earlier "TBD drafts" and "Tasks" groups and the empty-drawer card, since drafts and tasks sit in the same places. Each card keeps Schedule and drag and gains **Move to…** (the places it is not in) through `setBucket`; the "+" at a section's head opens the form for a task already there. In the form an unscheduled item has **For: This week / This month / Someday**, and the bucket is dropped when it gets a time. Quick Add's preview says THIS WEEK or THIS MONTH. Not verified: the Mac app itself, a screen reader on the folds.
- **Ring like an alarm (L2.9):** timed items get **Ring like an alarm** (`isUrgent`) under Alert. On the Mac the notification is sent again each minute, at most 5 times, until it is opened, snoozed or dismissed or its start is more than 5 minutes past (`urgent_step`, tested); its main button snoozes for 5 minutes, its close button dismisses, and the Running late choices stay in the dropdown. On the web an open page rings from `upcomingAlerts` (5 minutes notice unless the item says otherwise, until 5 minutes past the start or the snooze) in a dialog with **Snooze 5 min** and **Dismiss** (Esc dismisses) and a soft Web Audio chime that stops on answer and after 5 minutes; blocked audio stays silent, and the Mac app does not run it. Not verified: the real notifications and sound on macOS.
- **Trips with stays and journeys (L2.10):** the trip sheet has **Share** (Copy as text, Save as text…, Save as Markdown… from `tripText`, asked for before the press so the clipboard accepts it) and **Add to this trip** (a search over items nearest to the trip first, never read-only, trips, built-in or already-on-trip items; or **New item** on the first day with no plans). Stays are a quiet line at the top of each day, a journey's `zoneLabel` replaces its times in the sheet and on timeline cards, and `outside` shows as "Before and after". The form's `TripRows` has **Trip** chips (None, trips not over), **This is** (Nothing special, Stay, Journey) and, for a journey, "Leaves in" and "Arrives in" (stored only when both are chosen). On the Mac `tokizora_save_ics` also accepts `.txt` and `.md` names. Looked at in Chrome only; the Mac save is covered by its Rust test, not run in the window.
- **Day notes (L2.11):** Day and Week get a slim strip under the all-day area with each day's notes in small type beside a drawn pencil (two lines at most, the full text in the label); it takes no room when no shown day has a note. Pressing a note turns it into a text field: Enter or leaving saves, Esc cancels, empty text deletes (`upsertDayNote` / `deleteDayNote`, one undo step, with a note). A quiet pencil beside each day number in the header ("Add a note for Tuesday 8 December") opens a new one; Month has no button and no mark, its day label only ends ", 1 note". Looked at in Chrome only, not with a screen reader.
- **When did I last (L2.12):** Search asks `searchLog` and shows **Last time**, **Coming up** and **Open**, leaving out empty ones. The first past hit is larger ("4 months ago" and its date, then the title); the others show title, then "3 months ago · Aug 12". Enter opens the first hit; a note hit closes the search and shows its day in Day view. A repeating hit says "Repeats" only from 600 px wide (the spoken label always says "repeating"). The engine hook's `searchItems` is gone from the UI; the bridge method stays. Looked at in Chrome only.
- **Year view (L2.13):** **Year** joins Day, Week and Month (Cmd+4 on the Mac, `known_view_mode` accepts it). `projectYear` feeds twelve small months (4 across from 1000 px, 3 from 600, else 2 and scrolling), days shaded by busy level with Month's tint (off with the busy shading switch), today ringed, holidays in the holiday colour and bold. Plans are bars under their week (trips gold, two lanes, then "+N"); marks are lines under the month, four at most then "+N more" which opens the month. Calendar chips filter and are kept while the app is open; a day opens Day, a month name opens Month, the arrows move by year. One tab stop per month with arrow keys, Home and End. The Running Late bar is hidden here. To keep the phone's top bar in two rows, Redo moved into its More menu. Looked at in Chrome only; the Mac menu item is not run.
- **Duplicate to another day (L2.14):** **Duplicate to…** in an item's form asks for a date (and a time for timed items, its own at first), asks the core's `duplicateTo`, creates the copy and opens nothing; the note is `Duplicated to 1 Jul` with undo. Cmd/Ctrl C on a focused card keeps it in memory (the system clipboard is untouched); Cmd/Ctrl V puts a copy on the focused day or slot, else the one last pressed, else the day shown, and in Month keeps the time. Idle while typing, with text selected or a sheet open. The template editor has **Ring like an alarm**. There is no shortcut list in the app to add them to.
- **Trash (L2.15):** Settings > Trash ("Kept for 30 days.") opens a sheet of the core's `listTrash` lines: title, kind in words, its date, the item count of a calendar, days left; **Restore** (`restoreFromTrash`, with undo) and **Delete for good** or **Empty trash** (`purgeTrash`), both asking "This can’t be undone." in the row first. Deletes of items, repeats and calendars say "Moved to Trash" with their undo; `purgeTrash` runs once after loading and shows nothing. The host test `the_trash_keeps_restores_and_purges_across_restarts` covers a restart. Not verified: the real Mac window.
- **Insights (L2.16):** Settings > Appearance has **Insights** (view switch `insights`, off); with it on, an **Insights** button sits with Calendars and Settings (in the More menu on a phone) and opens a sheet with Week and Month chips, arrows to earlier periods (never past the current one), the range as title, the total with the core's `changeLabel`, one gold bar per day (each labelled with its day and time), a share bar per calendar in its own colour, then Travel and Tasks done. An empty range says "Nothing planned in this time." Looked at in Chrome only.
- **Copies shown once (L2.17):** an event the core merged from several calendars carries `copies`; its timeline card, all-day pill and month pill get a 3 px strip in each other calendar's colour at the right edge (three at most), and the spoken label ends ", also in Work, Family" (all names). The item form and the holiday card say "Also in Work, Family". Calendars has **Show every copy** (`showEveryCopy`, off), which turns the merging off. Looked at in Chrome only.

## 8. Packaging, Signing, Notarization

Verify flag names against the Tauri v2 docs of the pinned version when implementing. All credentials are CI secrets or the developer's keychain; never commit them.

| Platform | Artifacts (`bundle.targets`) | Signing / notarization | Prereqs |
| :--- | :--- | :--- | :--- |
| macOS (arm64 + x64, `--target universal-apple-darwin`) | `.app`, `.dmg` | **Developer ID Application** certificate (`APPLE_CERTIFICATE` base64 p12, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`), hardened runtime, entitlements file (network client only once sync lands). **Notarize** with `notarytool`: either `APPLE_ID` + `APPLE_PASSWORD` (app-specific) + `APPLE_TEAM_ID`, or `APPLE_API_ISSUER` + `APPLE_API_KEY` + `APPLE_API_KEY_PATH`. Tauri signs, submits, and staples when these are set. | Xcode CLT, Apple Developer Program |
| Windows (x64, arm64 optional) | NSIS `.exe` (default) and/or WiX `.msi` | Authenticode: `bundle.windows.certificateThumbprint` or a custom `signCommand` (Azure Trusted Signing / HSM-backed cert), with timestamp URL. WebView2: `bundle.windows.webviewInstallMode` = `downloadBootstrapper` (default) or `offlineInstaller` for air-gapped installs. | MSVC build tools, WebView2 runtime |
| Linux (x64, arm64) | `.deb`, `.rpm`, `.AppImage` | no OS-level signing; sign update artifacts with the Tauri updater key (`TAURI_SIGNING_PRIVATE_KEY` + password) and publish checksums | `libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `libssl-dev`, `build-essential`, `patchelf` |

- App identifier `app.hoshizora.tokizora`; product name `Tokizora`; window title `Tokizora 時空`; default size 1280x820, minimum 960x640; `transparent` only for the `panel` window.
- Icons: export from the `TokizoraIcon` geometry (BRAND.md section 4) with `npx tauri icon <1024.png>`; the macOS tray uses a separate monochrome template asset.
- CI (LATER): GitHub Actions matrix (`macos-latest`, `windows-latest`, `ubuntu-22.04`), `tauri-apps/tauri-action`, draft releases, updater JSON.

## 9. Round 2 Step-by-Step

Each step ends with a command the implementer must see pass before the next step.

1. **Prereqs** (R2): Rust stable + `rustup target add wasm32-unknown-unknown`, Node 20+, `wasm-pack`, platform build deps (section 8). Baseline: `cargo test --workspace && npm run build:wasm && npm run typecheck:web && npm run test:web && npm run build:web`.
2. **Workspace exclude** (R2): add `exclude = ["apps/desktop/src-tauri"]` to the root `[workspace]`. Re-run `cargo test --workspace`.
3. **Scaffold** (R2): `apps/desktop/package.json` (`@tauri-apps/cli` v2) and `src-tauri` (`Cargo.toml`, `build.rs`, `tauri.conf.json` with `build.frontendDist = "../../web/dist"`, `build.devUrl = "http://localhost:8081"`, `beforeDevCommand = "npm --prefix ../web run web"`, `beforeBuildCommand = "npm --prefix ../.. run build:web"`). Check: `cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml`.
4. **State, errors, clock** (R2): `DesktopState`, `IpcError`, `clock::now_ms()`. Unit-test that `From<CoreError>` yields `{ kind, message }` for all 10 core kinds.
5. **SQLite repo** (R2): `migrations/0001_local.sql`, load/persist functions, transaction wrapper (section 5.3). Test: apply, persist, reload gives a byte-identical `export_snapshot_json`; undo restores byte-identical rows.
6. **IPC commands** (R2): implement rows 1-23 of section 3. Test each against `tokizora_core` directly (no webview), using the JSON from the `engine_snapshot_and_command_json_contracts` test in `crates/tokizora-wasm/src/lib.rs` as the golden contract.
7. **Debounce hook** (R2): section 6 including the acceptance tests.
8. **Bridge transports** (R2, touches `apps/web/src/bridge`): `CoreTransport`, `WasmTransport`, `TauriTransport`, `createBridge`, async facade + hook refactor (section 2.2). Check: `npm run typecheck:web && npm run test:web` (WASM path unchanged).
9. **Contract-parity test** (R2): replay one scripted sequence (create floating event, `bulkShift`, undo, redo, flush) through `WasmEngine` (vitest) and through the Rust commands (cargo test); diff the JSON.
10. **Run** (R2): `cd apps/desktop && npx tauri dev`. Smoke: add an event with `Cmd+K` (`Dentist Thu 2pm 1h +25m drive floating`), switch `viewTz` (floating stays pinned), Running Late +30m, Undo inside 5s (outbox row cancelled), quit and relaunch (state persists), toggle Yozora/Asazora.
11. **Debug bundle** (R2): `cd apps/desktop && npx tauri build --debug`.
12. **Signed release build** (R2 stretch): section 8 with local keychain or CI secrets.
13. **Native extras, updater, CI** (LATER): sections 7 and 8.

## 10. Final Verification (R2 acceptance)

```bash
cargo test --workspace                                              # core + wasm (desktop excluded)
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml        # desktop crate: db, ipc, debounce
cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings
wasm-pack build crates/tokizora-wasm --target web                   # or: npm run build:wasm
npm --prefix apps/web run typecheck
npm --prefix apps/web run test
npm run build:web                                                   # expo export, produces apps/web/dist
cd apps/desktop && npx tauri build --debug                          # unsigned debug bundle
```

## 11. Appendix: Pure-Rust GUI Alternatives (LATER, no commitment)

If Tokizora ever leaves the WebView, `tokizora-core` already emits pixel-ready geometry (`LayoutSpan`: `startMin`, `endMin`, `durationMin`, `topPx`, `heightPx`, `topNorm`, `heightNorm`; `ProjectedTimedItem`: `columnIndex`, `columnCount`, `coreSpan`, `prepWing`, `travelWing`, `recoveryWing`; `QuietHoursSummary`: `gridStartMin`, `totalGridPx`, `label`), so a native canvas only paints.

| Dimension | **Tauri v2** (chosen) | GPUI | Slint | Iced |
| :--- | :--- | :--- | :--- | :--- |
| Rendering | OS WebView (WKWebView / WebView2 / WebKitGTK) | custom GPU (Metal/Vulkan/DX) | Skia / FemtoVG / software | `wgpu` |
| UI reuse with `apps/web` | 100% | 0% UI, 100% core | 0% UI, 100% core | 0% UI, 100% core |
| Glass / blur (Yozora) | CSS `backdrop-filter` | custom shader / `NSVisualEffectView` | limited | experimental |
| Maturity (mac/Win/Linux) | production-ready | macOS/Linux strong, Windows maturing | mature | mature; a11y/IME catching up |

Resource figures (idle RAM, startup, binary size) are deliberately omitted: any number here would be an unmeasured estimate. Measure on the R2 debug build before deciding on a migration. Tokens translate 1:1 (BRAND.md section 9).
