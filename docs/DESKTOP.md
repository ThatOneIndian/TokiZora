# Tokizora (`時空`) — Rust Desktop Architecture Blueprint (`docs/DESKTOP.md`)

> **Status:** Blueprint only (deferred beyond Phase 1). Do not scaffold `apps/desktop` until `tokizora-core` and `apps/web` Phase 1 verification passes.

## 1. Architectural Overview & Core Integration

Tokizora Desktop targets **macOS, Windows, and Linux** using **Tauri v2** (`apps/desktop/src-tauri`) linking `crates/tokizora-core` **directly in-process**. Because `tokizora-core` enforces `#![forbid(unsafe_code)]` with zero network, filesystem, SQLite, or DOM dependencies, the desktop host embeds `TokizoraEngine` natively with zero WASM/FFI serialization overhead while reusing the `apps/web` React Native Web UI bundle.

```text
┌──────────────────────────────────────────────────────────────────────┐
│ apps/web (React Native Web UI — Yozora / Asazora, Cormorant + Outfit)│
│   └─ CoreBridgeTransport (interface)                                 │
│        ├─ Web:     WasmEngine (crates/tokizora-wasm)                 │
│        └─ Desktop: TauriCoreTransport (window.__TAURI__.core.invoke) │
└────────────────────────────────┬─────────────────────────────────────┘
                                 │ IPC (JSON commands, coarse-grained)
┌────────────────────────────────▼─────────────────────────────────────┐
│ apps/desktop/src-tauri (Rust Process)                                │
│  ├─ DesktopState                                                     │
│  │   ├─ engine: RwLock<TokizoraEngine>   (crates/tokizora-core)      │
│  │   ├─ db: Mutex<rusqlite::Connection>  (WAL mode SQLite)           │
│  │   └─ sync: Arc<SyncCoordinator>       (crates/tokizora-sync)      │
│  ├─ tauri-plugin-global-shortcut        (Cmd+K / Ctrl+Shift+K)       │
│  ├─ TrayIcon / NSPanel                   (Agenda popover)            │
│  ├─ tauri-plugin-notification            (Prep & Travel alerts)      │
│  └─ keyring                              (OS Credential Store)       │
└──────────────────────────────────────────────────────────────────────┘
```

### Swapping `WasmEngine` Behind `CoreBridge`
In `apps/web/src/bridge/CoreBridge.ts`, `CoreBridge` currently wraps `WasmEngine` and `StorageAdapter` (`localStorage` under `SNAPSHOT_STORAGE_KEY = 'tokizora.v1.snapshot'` and `PREFERENCES_STORAGE_KEY = 'tokizora.v1.preferences'`). To share the entire UI codebase without conditional rendering in components:

1. Extract an async-capable `CoreBridgeTransport` interface in `apps/web/src/bridge/` covering the coarse-grained engine surface (`getVersion`, `projectDay`, `projectRange`, `listItems`, `listUnscheduled`, `getItem`, `parseQuickAdd`, `applyCommand`, `bulkShiftRemaining`, `undo`, `redo`, `flushDueSync`, `pendingSyncOperations`, `canUndo`, `canRedo`, `pendingSyncCount`, `nextSyncDeadlineMs`, `exportSnapshot`, `exportSnapshotJson`), plus lifecycle/preferences hooks (`resetDemoData`, `getPreferences`, `updatePreferences`, `dispose`).
2. Keep `WasmEngine` + `localStorage` as the browser transport (`tokizora.hoshizora.app`) and add `TauriCoreTransport` calling `invoke('tokizora_...', args)` when `isTauri()` is detected (`getPreferences` / `updatePreferences` read/write the SQLite `preferences` table instead of `PREFERENCES_STORAGE_KEY`, `resetDemoData` re-seeds `TokizoraEngine` and SQLite, and `dispose` releases IPC listeners rather than calling `WasmEngine.free()`).
3. On desktop, `CoreBridge.create()` skips `initWasm()` and `localStorage` snapshot hydration (`SNAPSHOT_STORAGE_KEY`)—state is hydrated directly from SQLite into `TokizoraEngine` at Rust startup.

### In-Process `TokizoraEngine` State Management
Hold `TokizoraEngine` in Tauri managed state alongside the SQLite handle:

```rust
use std::sync::{Mutex, RwLock};
use rusqlite::Connection;
use tokizora_core::{
    parse_quick_add, Command, EngineMutationResult, ParsedQuickAdd,
    ProjectedDay, ProjectedRange, QuietHoursConfig, TokizoraEngine,
};

pub struct DesktopState {
    pub engine: RwLock<TokizoraEngine>,
    pub db: Mutex<Connection>,
}

#[tauri::command]
pub fn tokizora_project_day(
    state: tauri::State<'_, DesktopState>,
    date_str: String,
    view_tz: String,
    quiet_hours: Option<QuietHoursConfig>,
) -> Result<ProjectedDay, tokizora_core::CoreError> {
    let engine = state.engine.read().expect("engine lock poisoned");
    engine.project_day(&date_str, &view_tz, quiet_hours.unwrap_or_default())
}

#[tauri::command]
pub fn tokizora_parse_quick_add(
    input: String,
    reference_local: String,
    view_tz: String,
) -> Result<ParsedQuickAdd, tokizora_core::CoreError> {
    parse_quick_add(&input, &reference_local, &view_tz)
}
```

> **Error serialization:** `tokizora_core::CoreError` already implements `Serialize` with `#[serde(tag = "kind", content = "message", rename_all = "camelCase")]`, producing the 10 core `CoreErrorKind` discriminants (`invalidTimeZone`, `invalidTimestamp`, `invalidDateTime`, `invalidDate`, `invalidTimeRange`, `invalidRecurrenceRule`, `itemNotFound`, `invalidCommand`, `parseError`, `serializationError`) expected by `CoreBridge.ts` and `TokizoraWasmError` (with `invalidArgument` reserved as the 11th `CoreErrorKind` discriminant for boundary validation in `WasmEngine` / `TauriCoreTransport`).

---

## 2. Local SQLite Persistence (`rusqlite` + WAL Mode)

Desktop storage uses **SQLite** via `rusqlite` (bundled SQLCipher optional for encrypted-at-rest local caches) stored in Tauri's `app_data_dir()` (`tokizora.db`).

### Connection Pragmas
```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
```

### Local Schema Mirroring `supabase/migrations/0001_initial_schema.sql`
The local SQLite schema mirrors the canonical Postgres tables verbatim so `tokizora-sync` maps rows 1:1 without lossy translation:
- `connected_accounts` (`id`, `user_id`, `provider`, `provider_account_id`, `account_email`, `display_name`, `vault_secret_id`, `scopes`, `status`, `last_synced_at`, `last_error`)
- `calendars` (`id`, `user_id`, `connected_account_id`, `external_calendar_id`, `name`, `description`, `color_hex`, `default_time_zone`, `is_primary`, `is_visible`, `is_read_only`, `google_sync_token`, `google_channel_id`, `google_channel_expiration`, `ms_delta_link`, `ms_subscription_id`, `ms_subscription_expiration`, `caldav_url`, `caldav_ctag`, `last_synced_at`)
- `calendar_items` (`id`, `user_id`, `calendar_id`, `external_id`, `ical_uid`, `etag`, `item_kind`, `title`, `notes`, `location`, `time_mode`, `start_utc`, `end_utc`, `start_local`, `end_local`, `origin_tz`, `start_date`, `end_date`, `prep_min`, `travel_min`, `recovery_min`, `checklist`, `color_hex`, `rrule`, `recurrence_master_id`, `original_start_utc`, `is_cancelled`, `is_completed`, `sync_state`, `mirror_origin_item_id`, `mirror_origin_key`, `fuzzy_dedup_hash`)
- `item_dedup_links`, `privacy_mirror_rules`, `mirror_instances`, and `sync_outbox` (`id`, `user_id`, `calendar_id`, `item_id`, `target_item_id`, `operation`, `payload`, `idempotency_key`, `not_before_at`, `attempt_count`, `last_error`, `processed_at`, `cancelled_at`).
- Plus a desktop-only `preferences` key-value table replacing `PREFERENCES_STORAGE_KEY` (`theme`, `viewTz`, `viewMode`, `quietHoursCollapsed`, `tbdDrawerOpen`).

### Atomic Mutation + Outbox Transaction Pattern
Every mutating Tauri command (`apply_command`, `bulk_shift_remaining`, `undo`, `redo`) runs under a single write flow so SQLite and in-memory `TokizoraEngine` never diverge:

1. Acquire `engine.write()` and apply `engine.apply(cmd, now_ms)` (or `undo(now_ms)` / `redo(now_ms)` / `bulk_shift_remaining(...)`).
2. Inside a single `rusqlite::Transaction`:
   - Upsert or delete affected `calendar_items` rows identified by `EngineMutationResult.affected_ids`.
   - For items still in `engine.pending_sync_operations()`, upsert `sync_outbox` rows with `not_before_at = deadline_ms` (where `deadline_ms = now_ms + SYNC_GRACE_WINDOW_MS` = `+5000ms`).
   - For items **removed** from `pending_sync_operations()` due to `undo(now_ms)` within the 5-second grace window, set `cancelled_at = now_ms` on any un-processed `sync_outbox` rows for those `item_id`s.
3. Commit the SQLite transaction; if SQLite commit fails, roll back the in-memory `TokizoraEngine` by restoring a pre-mutation `engine.clone()` (preserving `CommandHistory` and `pending_sync` without polluting the redo stack) and return `CoreError::SerializationError`.
4. Schedule a Rust timer (`tokio::time::sleep_until`) at `next_sync_deadline_ms()` to call `engine.flush_due_sync(now_ms)` and wake `SyncCoordinator`.

---

## 3. Native OS Integrations

| Capability | Crate / Plugin | Behavior & `tokizora-core` Hook |
| :--- | :--- | :--- |
| **Global Quick-Add** | `tauri-plugin-global-shortcut` | Registers `CmdOrCtrl+Shift+K` (or user-configured `Cmd+K` when focused / global hotkey). Opens a frameless translucent `QuickAddWindow` (`transparent: true`, macOS vibrancy) pre-focused on the NLP input, calling `tokizora_parse_quick_add` on every keystroke and committing via `Command::CreateItem`. |
| **Menu Bar / System Tray Agenda** | Tauri `TrayIconBuilder` + `tauri-plugin-positioner` | Displays next upcoming event title + countdown (`tabular-nums`) in the macOS status bar (`22px` monochrome `時空` template icon). Clicking opens a compact `360x480` popover calling `project_day(today, view_tz, QuietHoursConfig::default())`, showing `context_ribbons`, the `✦ 6 quiet hours` seam when collapsed, and upcoming `ProjectedTimedItem` rows with buffer badges. |
| **Buffer-Aware Departure Alerts** | `tauri-plugin-notification` + background timer | Projects the next 24 hours via `project_range`, computing departure triggers at `start_min - (prep_min + travel_min)` (`effective_start_min`). Fires OS notifications: `"Leave in 5m for Dentist (25m travel + 10m prep)"`, with an action button to invoke `bulk_shift_remaining(..., +15, ...)` directly from the notification! |
| **OS Keychain Secrets** | `keyring` crate | Stores Supabase refresh tokens and local encryption keys in macOS Keychain, Windows Credential Manager, or Linux Secret Service (D-Bus). OAuth provider tokens live server-side in Supabase Vault (`connected_accounts.vault_secret_id`) when cloud sync is enabled, or in OS keychain for local-only CalDAV accounts. |
| **Deep Links & `.ics` File Import** | `tauri-plugin-deep-link` + `tauri::ipc` | Handles `tokizora://` OAuth callbacks and double-clicked `.ics` files, parsing `VEVENT`s into `Command::CreateItem`. |

---

## 4. Architectural Evaluation: Pure Rust Native GUI Alternatives

While Tauri v2 minimizes time-to-ship by sharing `apps/web` behind `CoreBridge`, Tokizora's strict separation between `tokizora-core` and presentation makes a future pure-Rust native GUI migration clean. Below is the engineering trade-off analysis:

| Dimension | **Tauri v2** (Recommended) | **GPUI** (Zed's GPU UI) | **Slint** | **Iced** |
| :--- | :--- | :--- | :--- | :--- |
| **Rendering Backend** | OS WebView (WKWebView / WebView2 / WebKitGTK) | Custom Metal / Vulkan / DirectX GPU quads | Skia / FemtoVG / software | `wgpu` (Metal / Vulkan / DX12) |
| **Idle RAM** | ~90–140 MB (WebView process) | **~25–45 MB** | ~20–35 MB | ~30–50 MB |
| **Cold Startup** | ~350–600 ms | **< 120 ms** | < 100 ms | ~150 ms |
| **Binary Size** | ~8–12 MB (uses OS WebView) | ~18–25 MB | ~10–15 MB | ~12–20 MB |
| **Blur / Glassmorphism (`Yozora`)** | Native CSS `backdrop-filter: blur(14px)` | Requires custom shader pass / macOS `NSVisualEffectView` | Limited blur support | Experimental `wgpu` blur shader |
| **Code Reuse w/ `apps/web`** | **100%** (`CoreBridge` + `apps/web` bundle) | 0% UI (100% `tokizora-core`) | 0% UI (100% `tokizora-core`) | 0% UI (100% `tokizora-core`) |
| **Platform Maturity (mac/Win/Linux)** | Production-ready across all 3 | macOS & Linux strong; Windows maturing | Embedded & Desktop mature | Desktop mature; IME/a11y catching up |

### Migration Readiness (Hoshizora Design Tokens)
If Tokizora later migrates off WebView (e.g., to **GPUI** for sub-120ms launch and 120Hz timeline scrubbing):
- `tokizora-core` already outputs exact normalized and pixel coordinates in `LayoutSpan` (`start_min`, `end_min`, `duration_min`, `top_px`, `height_px`, `top_norm`, `height_norm`), `ProjectedTimedItem` (`column_index`, `column_count`, `prep_wing`, `travel_wing`, `recovery_wing`), and `QuietHoursSummary` (`grid_start_min`, `total_grid_px`, `label`). A GPUI/Iced canvas simply paints `core_span` and buffer wings directly without re-implementing layout math.
- All Hoshizora palette tokens in `apps/web/src/theme/tokens.ts` (`YOZORA_TOKENS` `#0B0C1A` / `#101224` / `#171A33`, `ASAZORA_TOKENS` `#F6F5F0` / `#EFEDE6` / `#FFFFFF`, and accents `#E8C87A`, `#7C9EF8`, `#64D2C5`, `#E684A7`, `#F07178`), editorial (`Cormorant Garamond`) vs UI (`Outfit`, `Noto Sans JP`) font roles, `tabular-nums`, and **no-mystery-dots** rolling multi-week pill rules translate 1:1 to native text shapers (`cosmic-text` / CoreText).
